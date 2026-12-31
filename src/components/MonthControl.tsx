import { useEffect,useRef,useState } from 'react';
import { Link,useSearchParams } from 'react-router-dom';
import type { ServiceCycle,Task } from '../types';
import { useStore } from '../store';
import { supabase } from '../lib/supabaseClient';
import { SECURE_WORKSPACE_ID as workspace } from '../lib/secureWorkspaceIds';
import { captureWorkspaceSession,isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { getMonthHousekeeping } from '../lib/monthHousekeeping';
import { packageProgress } from '../lib/operations';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase,cardBase } from './uiTokens';

const labels={close:'Close month',reopen:'Reopen delivery and month',complimentary:'Complimentary',charge:'Extra charge requested',duplicate:'Possible duplicate',restore:'Clear classification'};
type Action=keyof typeof labels;
type RecordItem={id:string;actor_id:string;created_at:string;details:{action:Action;reason:string;item?:string}};
const table='aitask_month_actions';

export function MonthControl({cycles,tasks,today}:{cycles:ServiceCycle[];tasks:Task[];today:string}){
  const {t}=useI18n();
  const s=useStore();
  const [params,setParams]=useSearchParams();
  const filter=params.get('closingStatus')||'';
  const selected=params.get('closingMonth')||'';
  const root=useRef<HTMLDetailsElement>(null);

  useEffect(()=>{
    if(!selected)return;
    if(root.current)root.current.open=true;
    const frame=requestAnimationFrame(()=>root.current?.scrollIntoView({block:'center'}));
    return ()=>cancelAnimationFrame(frame);
  },[selected]);
  // A second selection can arrive before router navigation commits.
  const pendingFilter=useRef(filter);
  useEffect(()=>{pendingFilter.current=filter;},[filter,selected]);
  const selectMonth=(id:string,status=pendingFilter.current)=>setParams(p=>{
    pendingFilter.current=status;
    p.set('closingStatus',status);
    if(id) p.set('closingMonth',id); else p.delete('closingMonth');
    return p;
  },{replace:true,preventScrollReset:true});
  const [busy,setBusy]=useState(false);
  const progress=packageProgress(cycles,s.deliverables,tasks,'');
  const gaps=new Set(progress.filter(r=>r.gap).map(r=>r.cycle.id));
  const list=cycles.filter(c=>c.status!=='Cancelled' && (!filter || (filter==='gap'?gaps.has(c.id):
    filter===c.status || getMonthHousekeeping(c,s.deliverables,today).kind===filter))).sort((a,b)=>b.periodStart.localeCompare(a.periodStart));
  const cycle=list.find(c=>c.id===selected);
  const carried=new Set(tasks.filter(task=>task.serviceCycleId===selected && task.carriedFromCycleId && task.status!=='Cancelled').map(task=>task.id));
  return <details ref={root} open={params.has('closingStatus')} className={cardBase+' min-w-0 p-4 text-sm'}>
    <summary className="cursor-pointer font-semibold">{t('Month closing centre')} · {list.length}</summary>
    <div className="my-3 grid gap-3 md:grid-cols-2">
      <label>{t('Month status')}<select className={inputBase} disabled={busy} value={filter} onChange={e=>{selectMonth('',e.target.value);}}>
        {Object.entries({'':'All','never-published':'Past drafts',overdue:'Overdue','ready-to-close':'Ready to close',Completed:'Completed',gap:'Quantity gap'}).map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}
      </select></label>
      <label>{t('Choose service month')}<select className={inputBase} disabled={busy} value={selected} onChange={e=>selectMonth(e.target.value)}>
        <option value="">—</option>{list.map(c=><option key={c.id} value={c.id}>{c.clientName} · {c.periodStart} · {t(c.status)} · {c.id.slice(-6)}</option>)}
      </select></label>
    </div>
    {cycle && <>
      <Link className="underline" to={'/clients/'+encodeURIComponent(cycle.clientId)+'?cycleId='+encodeURIComponent(cycle.id)}>{t('Open deliveries, carry forward and add-ons')}</Link>
      <p className="py-2">{t('Tasks carried into this month')} · {carried.size}</p>
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left">
        <thead><tr>{['Service item','Purchased','Planned','In Progress','Waiting Approval','Ready','Delivered','Remaining','Extra','Quantity gap'].map(name=><th className="p-2" key={name}>{t(name)}</th>)}</tr></thead>
        <tbody>{progress.filter(p=>p.cycle===cycle).map(p=><tr className="border-t border-line" key={p.service.id}>
          {[p.service.name,p.total,p.planned,p.total-p.gap-p.planned-p.reviewing-p.ready-p.delivered,p.reviewing,p.ready,p.delivered,p.remaining,Math.max(0,-p.gap),p.gap].map((v,i)=><td key={i} className="p-2">{v}</td>)}
        </tr>)}</tbody>
      </table></div>
      {cycle.status!=='Draft' && <Decisions key={JSON.stringify([s.currentUser?.id,s.backend.mode,cycle.id])} cycle={cycle} busy={busy} setBusy={setBusy}/>}
    </>}
  </details>;
}

function Decisions({cycle,busy,setBusy}:{cycle:ServiceCycle;busy:boolean;setBusy:(busy:boolean)=>void}){
  const {t}=useI18n();
  const s=useStore();
  const actor=s.currentUser!.id;
  const secure=s.backend.mode==='supabase';
  const key=JSON.stringify([table,actor,cycle.id]);
  const [history,setHistory]=useState<RecordItem[]>();
  const [refresh,reload]=useState(0);
  const [error,setError]=useState(false);
  const [action,choose]=useState<Action|''>('');
  const [item,select]=useState('');
  const [reason,change]=useState('');
  const lock=useRef(false);
  const attempt=useRef({input:'',id:''});
  const items=s.deliverables.filter(d=>d.cycleId===cycle.id && d.clientId===cycle.clientId);
  const selected=items.find(d=>d.id===item);
  const previous=history?.find(r=>r.details.item===item)?.id;
  const gaps=packageProgress([cycle],items,s.tasks,'');
  const missing=gaps.some(p=>p.gap>0);
  const closeable=!missing && cycle.status==='Published' && items.length>0 && items.every(d=>d.status==='Delivered');
  useEffect(()=>{
    let cancelled=false;
    async function read(){
      try{
        const rows:RecordItem[]=secure?[]:JSON.parse(localStorage.getItem(key)||'[]');
        if(secure) for(;;){
          const {data,error}=await supabase.from(table).select('id,actor_id,created_at,details').eq('workspace_id',workspace)
            .eq('cycle_id',cycle.id).order('created_at',{ascending:false}).order('id',{ascending:false}).range(rows.length,rows.length+199);
          if(cancelled) return;
          if(error || !data) throw Error();
          rows.push(...data);
          if(data.length<200) break;
        }
        if(!cancelled) setHistory(rows);
      }catch{if(!cancelled){setHistory(undefined);setError(true);}}
    }
    void read();
    return ()=>{cancelled=true;};
  },[cycle.id,key,secure,refresh]);
  const latest=(id:string)=>history?.find(r=>r.details.item===id && r.details.action!=='reopen')?.details.action;
  const eligible=(id:string)=>action!=='restore' || (!!latest(id) && latest(id)!=='restore');
  const allowed=(a:Action)=>a==='close'?closeable:a==='reopen'?cycle.status==='Completed':
    a==='restore'?items.some(d=>latest(d.id) && latest(d.id)!=='restore'):true;
  const valid=history && action!=='' && allowed(action) && !!reason.trim() &&
    (action==='close' || (selected && eligible(selected.id) && (action!=='reopen'||selected.status==='Delivered')));
  async function save(){
    if(!valid || busy || lock.current) return;
    const session=captureWorkspaceSession();
    const input={action,reason:reason.trim(),cycle_id:cycle.id,client_id:cycle.clientId,version:cycle.version,before:cycle.status,
      ...(action==='close'?{}:{item,itemVersion:selected?.version,previous})};
    const signature=JSON.stringify(input);
    if(signature!==attempt.current.input) attempt.current={input:signature,id:crypto.randomUUID()};
    const id=attempt.current.id;
    setBusy(true);lock.current=true;setError(false);
    try{
      if(secure){
        if(s.backend.pendingMutations || s.backend.hasLocalChanges || !cycle.version || (action!=='close' && !selected?.version)) throw Error();
        const {data,error}=await supabase.rpc('aitask_decide_month',{w:workspace,request_id:id,input});
        if(!isWorkspaceSessionCurrent(session)) return;
        if(error || !data?.ok || data.id!==id) throw Error();
        await useStore.getState().pullBackendNow({force:true,silent:true});
      }else{
        const saved:RecordItem[]=JSON.parse(localStorage.getItem(key)||'[]');
        if(saved[0]?.id!==history?.[0]?.id) throw Error();
        if(action==='close' && !s.setServiceCycleStatus(cycle.id,'Completed').ok) throw Error();
        if(action==='reopen' && !s.updateDeliverableStatus(item,'Ready').ok) throw Error();
        localStorage.setItem(key,JSON.stringify([{id,actor_id:actor,details:input,created_at:new Date().toISOString()},...saved]));
      }
      if(isWorkspaceSessionCurrent(session)){window.dispatchEvent(new Event('aitask-month-changed'));change('');choose('');select('');setHistory(undefined);reload(n=>n+1);}
    }catch{if(isWorkspaceSessionCurrent(session)) setError(true);}
    finally{lock.current=false;if(isWorkspaceSessionCurrent(session)) setBusy(false);}
  }
  return <div className="mt-3 grid min-w-0 gap-3">
    {missing && <p role="alert">{t('Missing purchased deliveries. Review the service month before closing.')}</p>}
    {gaps.some(p=>p.gap<0) && <p role="status">{t('Extra items need a decision. Clearing a classification requires a resolution note.')}</p>}
    {history && items.filter(d=>['charge','duplicate'].includes(latest(d.id)||'')).map(d=><div key={d.id} className="rounded-control bg-inset p-3">
      <span>{d.title} · {t(labels[latest(d.id)!])}</span>
      <button className="ml-3 min-h-11 underline" disabled={busy} onClick={()=>{choose('restore');select(d.id);change('');}}>{t('Record resolution')}</button>
    </div>)}
    <p>{t('Classifications only record a decision. They do not delete work or change invoices. Reopening returns one delivery to Ready.')}</p>
    <label>{t('Month action')}<select className={inputBase} disabled={!history || busy} value={action} onChange={e=>{choose(e.target.value as Action);select('');change('');}}>
      <option value="">—</option>{(Object.keys(labels) as Action[]).filter(allowed).map(a=><option key={a} value={a}>{t(labels[a])}</option>)}
    </select></label>
    {action!=='' && <>
      {action!=='close' && <label>{t('Select delivery')}<select className={inputBase} disabled={busy} value={item} onChange={e=>select(e.target.value)}>
        <option value="">—</option>{items.filter(d=>eligible(d.id) && (action!=='reopen'||d.status==='Delivered')).map(d=><option key={d.id} value={d.id}>{d.title} · {d.sequence} · {t(d.status)}{latest(d.id) && latest(d.id)!=='restore'?' · '+t(labels[latest(d.id)!]):''}</option>)}
      </select></label>}
      <label>{t('Decision reason')}<textarea className={inputBase} maxLength={500} disabled={busy} value={reason} onChange={e=>change(e.target.value)}/></label>
      <Button disabled={!valid || busy} onClick={()=>void save()}>{t('Confirm decision')}</Button>
    </>}
    {error && <p role="alert">{t('Check access and reload the latest records before retrying.')} <button disabled={busy} className="underline" onClick={()=>{setHistory(undefined);setError(false);reload(n=>n+1);if(secure)void s.pullBackendNow({force:true,silent:true});}}>{t('Refresh')}</button></p>}
    {history && <button className="justify-self-start underline" disabled={busy} onClick={()=>{choose('');change('');select('');setHistory(undefined);reload(n=>n+1);}}>{t('Refresh decision history')}</button>}
    {history?.map(r=><p className="break-words border-t border-line pt-2" key={r.id}>{t(labels[r.details.action])} · {items.find(d=>d.id===r.details.item)?.title || r.details.item} · {r.details.reason} · {s.users.find(u=>u.id===r.actor_id)?.name||t('Unavailable member')} · {new Date(r.created_at).toLocaleString()}</p>)}
  </div>;
}
