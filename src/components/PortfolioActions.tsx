import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import type {ClientProfile,ClientServicePlan,ServiceCycle,Task} from '../types';
import type {BillingRow} from '../lib/billingReports';
import type {Entry} from '../lib/renewalTypes';
import {getMonthHousekeeping} from '../lib/monthHousekeeping';
import {dayGap} from '../lib/paymentAttention';
import {isTaskOpen} from '../lib/taskCompletion';
import {isAwaitingClientReview} from '../lib/clientPortal';
import {managerPortfolios} from '../lib/managerPortfolio';
import {packageProgress,resolveTaskClient} from '../lib/operations';
import {invoiceLink} from '../lib/financeChecks';
import {canManageServiceCycles} from '../lib/access';
import {supabase} from '../lib/supabaseClient';
import {SECURE_WORKSPACE_ID} from '../lib/secureWorkspaceIds';
import {useStore} from '../store';
import {useI18n} from './I18nProvider';
import {cardBase,inputBase} from './uiTokens';

type Decision={cycle_id:string;details:{item?:string;action:string;reason:string}};
type Action={kind:string;company:string;name:string;date:string;href:string;owner?:string};
type Props={clients:ClientProfile[];plans:ClientServicePlan[];cycles:ServiceCycle[];tasks:Task[];today:string;rows:BillingRow[];renewals:Entry[];finance:boolean;renewalsReady:boolean};
export function PortfolioActions({clients,plans,cycles,tasks,today,rows,renewals,finance,renewalsReady}:Props){
  const s=useStore();
  const {t}=useI18n();
  const [params,update]=useSearchParams();
  const user=s.currentUser;
  const actor=user?.id;
  const secure=s.backend.mode==='supabase';
  const manage=canManageServiceCycles(user,s.rolePermissions);
  const [version,refresh]=useState(0);
  const [decisions,setDecisions]=useState<Decision[]>([]);
  const [failed,setFailed]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [open,setOpen]=useState(params.has('actionKind'));
  const panel=useRef<HTMLDetailsElement>(null);
  const targeted=params.has('actionKind');
  useEffect(()=>{
    if(!targeted)return;
    setOpen(true);
    const frame=requestAnimationFrame(()=>panel.current?.scrollIntoView({block:'center'}));
    return ()=>cancelAnimationFrame(frame);
  },[targeted]);
  const ids=JSON.stringify(cycles.map(c=>c.id));

  useEffect(()=>{
    if(!manage)return;
    let gone=false;
    async function read(){
      const all:Decision[]=[];
      setLoaded(false);
      try{
        if(secure){
          for(;;){
            const {data,error}=await supabase.from('aitask_month_actions').select('cycle_id,details')
              .eq('workspace_id',SECURE_WORKSPACE_ID).order('created_at',{ascending:false}).order('id',{ascending:false}).range(all.length,all.length+199);
            if(gone)return;
            if(error || !data)throw Error();
            all.push(...data);
            if(data.length<200)break;
          }
        }else for(const id of JSON.parse(ids)){
          const saved=JSON.parse(localStorage.getItem(JSON.stringify(['aitask_month_actions',actor,id]))||'[]');
          for(const item of saved)all.push({cycle_id:id,details:item.details});
        }
        if(!gone){setDecisions(all);setFailed(false);setLoaded(true);}
      }catch{if(!gone){setDecisions([]);setFailed(true);}}
    }
    void read();
    const reload=()=>refresh(n=>n+1);
    window.addEventListener('aitask-month-changed',reload);
    window.addEventListener('focus',reload);
    return ()=>{gone=true;window.removeEventListener('aitask-month-changed',reload);window.removeEventListener('focus',reload);};
  },[ids,secure,actor,version,manage]);
  const kind=params.get('actionKind')||'';
  const owner=params.get('actionOwner')||'';
  const customer=params.get('actionCompany')||'';
  function filter(key:string,value:string){
    update(old=>{
      const p=new URLSearchParams(old);
      p.delete('renewalPlan');p.delete('renewalQueue');p.delete('renewalOwner');
      p.set('actionKind',kind);
      p.set(key,value);
      return p;
    },{replace:true,preventScrollReset:true});
  }
  const companies=new Map(clients.map(c=>[c.id,c.clientName]));
  const portfolio=managerPortfolios(s.clients,s.projects);
  const managers=s.users.filter(u=>u.role==='Project Manager' && !u.isSuperAdmin && u.hasLogin!==false && (user?.isSuperAdmin || u.id===actor));
  const owners=new Map(managers.map(u=>[u.id,portfolio(u).clientIds]));
  const actions:Action[]=[];
  const monthLink=(c:ServiceCycle)=>manage?'/reports?view=operations&closingStatus=&closingMonth='+encodeURIComponent(c.id):'/clients/'+encodeURIComponent(c.clientId)+'?cycleId='+encodeURIComponent(c.id);
  for(const c of cycles){
    const state=getMonthHousekeeping(c,s.deliverables,today).kind;
    if(state!=='none')actions.push({kind:state==='never-published'?'Past drafts':state==='ready-to-close'?'Ready to close':'Overdue deliveries',company:c.clientId,name:c.periodStart,date:c.periodEnd,href:monthLink(c)});
  }
  for(const p of packageProgress(cycles,s.deliverables,tasks,''))if(p.gap){
    actions.push({kind:'Quantity gap',company:p.cycle.clientId,name:p.service.name+' · '+p.total+' / '+(p.total-p.gap),date:p.cycle.periodStart,href:monthLink(p.cycle)});
  }
  const seen=new Set<string>();
  for(const {cycle_id,details:d} of decisions){
    const key=JSON.stringify([cycle_id,d.item]);
    if(!d.item || d.action==='reopen' || seen.has(key))continue;
    seen.add(key);
    const c=cycles.find(v=>v.id===cycle_id);
    if(!c || !['charge','duplicate'].includes(d.action))continue;
    const item=s.deliverables.find(v=>v.id===d.item && v.cycleId===c.id);
    actions.push({kind:d.action==='charge'?'Extra charge requested':'Possible duplicate',company:c.clientId,name:(item?.title||d.item)+' · '+d.reason,date:c.periodStart,href:monthLink(c)});
  }
  for(const p of plans){
    if(p.status!=='Active' || !p.contractEndDate)continue;
    const entry=renewalsReady?renewals.find(r=>r.client_id===p.clientId && r.plan_id===p.id && r.term_end===p.contractEndDate):undefined;
    const days=dayGap(today,p.contractEndDate);
    const base={company:p.clientId,name:p.name,date:p.contractEndDate,owner:entry?.pic_id||undefined,
      href:finance?'/reports?view=operations&renewalPlan='+encodeURIComponent(p.id):'/clients/'+encodeURIComponent(p.clientId)};
    if(entry?.stage==='renewed' || entry?.stage==='declined'){
      actions.push({...base,kind:entry.stage==='renewed'?'Renewed, check contract dates':'Not renewing, check plan status'});
      continue;
    }
    if(days<=30)actions.push({...base,kind:days<0?'Contract expired':days<=7?'Ends within 7 days':days<=14?'Ends within 14 days':'Ends within 30 days'});
    if(entry?.next_date && entry.next_date<=today)actions.push({...base,date:entry.next_date,kind:'Follow-up due'});
  }
  const resolve=resolveTaskClient(s.clients,s.projects,s.serviceCycles);
  for(const task of tasks.filter(isTaskOpen)){
    const base={company:resolve(task)||'',date:task.dueDate||'',name:task.title,href:'/tasks?taskId='+encodeURIComponent(task.id)};
    if(!task.assignedTo)actions.push({...base,kind:'Unassigned'});
    if(!task.dueDate)actions.push({...base,kind:'Missing due date'});
    if(isAwaitingClientReview(task))actions.push({...base,kind:'Waiting for client'});
  }
  for(const row of rows){
    if(!row.verified || (row.outstanding>0 && row.dueDate && row.dueDate<=today))
      actions.push({kind:row.status==='disputed'?'Disputed':!row.verified?'Unverified':'Payment due',company:row.clientId,date:row.dueDate||row.periodStart,name:row.review?.invoice_no||row.packageName,href:invoiceLink(row)});
  }
  const scoped=actions.filter(a=>(!customer || a.company===customer) && (!owner || (a.owner?a.owner===owner:owners.get(owner)?.has(a.company))));
  const visible=scoped.filter(a=>!kind || a.kind===kind).sort((a,b)=>a.date.localeCompare(b.date));
  return <details ref={panel} className={cardBase+' min-w-0 p-4 text-sm'} open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{t('Portfolio actions')} · {visible.length}</summary>
    {open && <>
      <p className="my-2">{t('Counts are actions, not unique clients. Contract decisions require a separate plan update.')}</p>
      {manage && !loaded && <p role="status">{t(failed?'Check access and reload the latest records before retrying.':'Loading...')}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label>{t('Action type')}<select className={inputBase} value={kind} onChange={e=>filter('actionKind',e.target.value)}>
          <option value="">{t('All')} · {scoped.length}</option>
          {[...new Set([kind,...actions.map(a=>a.kind)].filter(Boolean))].map(k=><option key={k} value={k}>{t(k)} · {scoped.filter(a=>a.kind===k).length}</option>)}
        </select></label>
        <label>{t('Company')}<select className={inputBase} value={customer} onChange={e=>filter('actionCompany',e.target.value)}>
          <option value="">{t('All')}</option>{clients.map(c=><option key={c.id} value={c.id}>{c.clientName} · {c.id.slice(-6)}</option>)}
        </select></label>
        {user?.isSuperAdmin && <label>{t('Project Manager')}<select className={inputBase} value={owner} onChange={e=>filter('actionOwner',e.target.value)}>
          <option value="">{t('All')}</option>{managers.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
        </select></label>}
      </div>
      <div className="mt-3 max-h-96 divide-y divide-line overflow-auto">
        {!visible.length && <p>{t('No matching records.')}</p>}
        {visible.map((a,i)=><Link key={i} className="grid min-h-11 gap-1 break-words py-3 hover:underline sm:grid-cols-[1fr_2fr_auto]" to={a.href}>
          <strong>{t(a.kind)}</strong><span data-i18n-skip>{companies.get(a.company)} · {a.name}</span><span>{a.date}</span>
        </Link>)}
      </div>
    </>}
  </details>;
}
