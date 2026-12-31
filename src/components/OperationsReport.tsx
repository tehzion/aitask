import { useState } from 'react';
import { Link,useSearchParams } from 'react-router-dom';
import type { Task } from '../types';
import { useStore } from '../store';
import { useBillingToday } from '../hooks/useBillingToday';
import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { stages,useRenewals } from '../hooks/useRenewals';
import { canOpenServiceClient,canViewServicePrices,isBossKoo } from '../lib/access';
import { getBillingRows } from '../lib/billingReports';
import { PortfolioActions } from './PortfolioActions';
import { MonthControl } from './MonthControl';
import { getClientKey,canManageServiceCycles } from '../lib/access';
import { isTaskOpen } from '../lib/taskCompletion';
import { getTodayInputDate } from '../lib/utils';
import { formatMoney } from '../lib/serviceManagement';
import { getLocalizedDepartment } from '../lib/localeLabels';
import { collectionReview,monthPerformance } from '../lib/collectionReview';
import { getOverdueDeliverables } from '../lib/managementIntelligence';
import { getTaskAssigneeIds } from '../lib/taskAssignees';
import { isTaskOverdue } from '../lib/taskReporting';
import { managerPortfolios } from '../lib/managerPortfolio';
import { RenewalTracker } from './RenewalTracker';
import { resolveTaskClient,health,packageProgress,pipeline,workloads } from '../lib/operations';
import { captureWorkspaceSession,isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { cardBase,inputBase } from './uiTokens';

type Section={title:string;labels:string[];data:string[][];links?:string[];hint?:string};
function Breakdown({title,labels,data,links,hint}:Section){
  const [issue,filter]=useState('');
  const {t}=useI18n();
  const quality=title===t('Data quality');
  const matches=data.map((row,i)=>({row,i})).filter(({row})=>!quality || !issue || row[1]===issue);
  return <details className={cardBase+' min-w-0 p-4'}>
    <summary className="cursor-pointer font-semibold">{title} · {data.length}</summary>
    {hint && <p className="mt-2 text-sm text-muted">{hint}</p>}
    {quality && <label className="mt-3 block text-sm">{t('Issue')}<select className={inputBase} value={issue} onChange={e=>filter(e.target.value)}>
      <option value="">{t('All')}</option>
      {[...new Set(data.map(row=>row[1]))].map(name=><option key={name} value={name}>{name} · {data.filter(row=>row[1]===name).length}</option>)}
    </select></label>}
    {!matches.length?<p className="pt-3">{t('No matching records.')}</p>:
      <div className="mt-3 max-h-96 overflow-auto">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead><tr>{labels.map(label=><th className="px-3 py-2 text-muted" key={label}>{label}</th>)}</tr></thead>
          <tbody data-i18n-skip>{matches.map(({row,i})=><tr key={i} className="border-t border-line">
            {row.map((cell,j)=><td key={j} className="px-3 py-3">{!j && links?.[i]?<Link className="underline" to={links[i]}>{cell}</Link>:cell}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
  </details>;
}

export function OperationsReport({tasks}:{tasks:Task[]}){
  const s=useStore();
  const user=s.currentUser;
  const boss=isBossKoo(user);
  const portfolio=boss || user?.role==='Project Manager';
  const finance=portfolio && canViewServicePrices(user,s.rolePermissions);
  const invoices=useInvoiceReviews(finance);
  const notes=usePaymentFollowups(finance);
  const renewals=useRenewals(finance);
  const ready=finance && invoices.ready && notes.ready && renewals.ready;
  const now=useBillingToday();
  const today=getTodayInputDate(now);
  const [params,setParams]=useSearchParams();
  const requested=params.get('operationsMonth')||'';
  const month=/^\d{4}-(0[1-9]|1[012])$/.test(requested)?requested:today.slice(0,7);
  const setMonth=(value:string)=>setParams(prev=>{prev.set('operationsMonth',value);return prev;},{replace:true,preventScrollReset:true});
  const [capacity,setCapacity]=useState(40);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const {t,locale}=useI18n();
  const money=(n:number)=>formatMoney(n,'MYR',locale);
  const visible=new Set(tasks.flatMap(getTaskAssigneeIds));
  const people=s.users.filter(u=>u.role!=='Client' && u.hasLogin!==false && (boss || visible.has(u.id) || user?.id===u.id));
  const team=workloads(people,tasks,today,month,capacity);
  const department=(u:typeof people[number])=>{
    const dept=u.departments?.[0] || u.department;
    return dept?getLocalizedDepartment(dept,locale):t('Unassigned');
  };
  const clients=portfolio?s.clients.filter(c=>canOpenServiceClient(user,c.clientName,s.tasks,s.rolePermissions,s.clients,s.projects,c.id)):[];
  const ids=new Set(clients.map(c=>c.id));
  const plans=s.clientPlans.filter(p=>ids.has(p.clientId));
  const cycles=s.serviceCycles.filter(c=>ids.has(c.clientId));
  const packages=packageProgress(cycles,s.deliverables,tasks,month);
  const rows=finance && invoices.ready?getBillingRows(clients,cycles,plans,s.servicePricingSnapshots,s.serviceCyclePayments,invoices.rows):[];
  const perf=monthPerformance(rows,month);
  const {risks}=collectionReview(rows,notes.rows,cycles,plans,today,user?.id||'');
  const {upcoming,decisions}=pipeline(plans,renewals.rows,today);
  const closed=decisions.filter(d=>d.term_end.startsWith(month+'-'));
  const pending=upcoming.filter(p=>p.pending);
  const overdue=getOverdueDeliverables(s.deliverables,cycles,now,tasks);
  const clientForTask=resolveTaskClient(s.clients,s.projects,s.serviceCycles);
  const scores=ready?clients.map(c=>{
    const work=tasks.filter(task=>task.status!=='Cancelled' && clientForTask(task)===c.id);
    const late=work.filter(task=>isTaskOverdue(task,now)).length;
    const revisions=work.reduce((n,task)=>n+(task.revisionCount||0),0);
    const behind=overdue.filter(d=>d.clientId===c.id).length;
    const ending=pending.some(p=>p.plan.clientId===c.id && p.days<=30);
    const risk=risks.find(r=>r.id===c.id);
    const incomplete=rows.some(r=>r.clientId===c.id && !r.verified && r.gross>0);
    const score=health({late,revisions,behind,ending,paymentRisk:risk?.rank??3,incomplete});
    return {c,score,late,revisions,behind,ending,level:incomplete?'Insufficient data':risk?.level};
  }).sort((a,b)=>(a.score??101)-(b.score??101)):[];
  const link=(id:string)=>'/clients/'+encodeURIComponent(id);
  const managers=managerPortfolios(s.clients,s.projects);
  const monthly:Section[]=[{
    title:t('Completed assignments'),labels:[t('Staff'),t('Department'),t('Completed')],
    data:team.map(r=>[r.user.name,department(r.user),String(r.completed)]),
    hint:t('Shared tasks count once per assignee. Only dated completions are included.')
  }];
  if(portfolio) monthly.push({
    title:t('Package delivery'),labels:['Company','Service start','Service item','Purchased','Delivered','Waiting Approval','Planned','In progress or ready','Remaining','Quantity gap'].map(v=>t(v)),
    data:packages.map(p=>[p.cycle.clientName,p.cycle.periodStart,p.service.name,p.total,p.delivered,p.reviewing,p.planned,p.total-p.gap-p.delivered-p.reviewing-p.planned,p.remaining,p.gap].map(String)),
    links:packages.map(p=>link(p.cycle.clientId)+'?cycleId='+encodeURIComponent(p.cycle.id)),
    hint:t('Current progress for service months starting in this period. Gap is purchased quantity minus created items.')
  });
  if(finance && renewals.ready) monthly.push({
    title:t('Renewal decisions'),labels:['Company','Plan','Contract end','Status','Reason'].map(v=>t(v)),
    data:closed.map(d=>{const p=plans.find(p=>p.id===d.plan_id)!;return [p.clientName,p.name,d.term_end,t(stages[d.stage]),d.reason||'—'];}),
    links:closed.map(d=>link(d.client_id))
  },{
    title:t('PM renewal rate'),labels:['Project Manager','Renewed','Not renewing','Success rate'].map(v=>t(v)),
    hint:t('By contract end month and current portfolio. Shared clients appear under each PM. Undecided terms are excluded.'),
    data:s.users.filter(u=>u.role==='Project Manager' && !isBossKoo(u) && (boss || u.id===user?.id)).map(u=>{
      const owned=managers(u).clientIds;
      const terms=closed.filter(d=>owned.has(d.client_id));
      const won=terms.filter(d=>d.stage==='renewed').length;
      return [u.name,String(won),String(terms.length-won),terms.length?Math.round(100*won/terms.length)+'%':'—'];
    })
  });
  const live:Section[]=[{
    title:t('Staff capacity'),labels:['Staff','Department','Primary','Supporting','Overdue','Next 7 days','Hours','Unestimated','Status'].map(v=>t(v)),
    data:team.map(r=>[r.user.name,department(r.user),r.primary,r.support,r.late,r.upcoming,r.hours,r.unsized,t(r.status)].map(String)),
    hint:t('Open assignments and estimated hours over the next seven days. Shared work splits equally. S, M and L count as 1, 4 and 8 hours. Leave is excluded.')
  },{
    title:t('Department capacity'),labels:['Department','Staff','Hours','Capacity','Unestimated'].map(v=>t(v)),
    data:[...new Set(team.map(r=>department(r.user)))].map(dept=>{
      const group=team.filter(r=>department(r.user)===dept);
      return [dept,group.length,group.reduce((n,r)=>n+r.hours,0),group.length*capacity,group.reduce((n,r)=>n+r.unsized,0)].map(String);
    })
  }];
  if(ready) live.push({
    title:t('Client health'),labels:['Company','Score','Payment risk','Overdue tasks','Late deliverables','Revisions','Ending within 30 days'].map(v=>t(v)),
    data:scores.map(r=>[r.c.clientName,r.score??'—',t(r.level||'Insufficient data'),r.late,r.behind,r.revisions,t(r.ending?'Yes':'No')].map(String)),
    links:scores.map(r=>link(r.c.id)),
    hint:t('From 100 subtract payment risk (35/25/10), late items (5 each, max 25), late tasks (5 each, max 20), revisions (2 each, max 10) and pending renewal within 30 days (10). Missing evidence leaves the score blank.')
  });
  if(finance && renewals.ready) live.push({
    title:t('Renewal forecast'),labels:['Days','Pending','Known estimate','Missing estimate'].map(v=>t(v)),
    data:['0–30','31–60','61–90'].map(band=>{
      const group=pending.filter(p=>p.band===band);
      return [band,String(group.length),money(group.reduce((n,p)=>n+(p.entry?.expected_minor??0),0)),String(group.filter(p=>p.entry?.expected_minor==null).length)];
    })
  },{
    title:t('Renewal pipeline'),labels:['Company','Plan','Contract end','Days','Status','Expected amount'].map(v=>t(v)),
    data:upcoming.map(p=>[p.plan.clientName,p.plan.name,p.plan.contractEndDate!,String(p.days),t(p.entry?stages[p.entry.stage]:'Pending'),p.pending && p.entry?.expected_minor!=null?money(p.entry.expected_minor):'—']),
    links:upcoming.map(p=>'/reports?view=operations&operationsMonth='+month+'&renewalPlan='+encodeURIComponent(p.plan.id))
  });
  if(portfolio){
    const issues:{record:string;issue:string;id:string;to:string}[]=[];
    const add=(record:string,issue:string,id:string,to=link(id))=>issues.push({record,issue:t(issue),id,to});
    const assigned=new Set(s.users.filter(u=>u.role==='Project Manager' && !isBossKoo(u) && u.hasLogin!==false).flatMap(u=>[...managers(u).clientIds]));
    for(const c of clients){
      if(clients.some(b=>b.id!==c.id && getClientKey(c.clientName)===getClientKey(b.clientName))) add(c.clientName,'Same name, check company ID',c.id);
      if(!c.clientSince) add(c.clientName,'Missing client start date',c.id);
      if(!assigned.has(c.id)) add(c.clientName,'Missing project manager',c.id);
    }
    for(const p of plans) if(p.status==='Active' && p.contractEndDate && p.contractEndDate<today) add(p.clientName+' · '+p.name,'Contract expired',p.id,link(p.clientId));
    const prices=new Set(s.servicePricingSnapshots.filter(r=>r.parentType==='service_cycle').map(r=>r.parentId));
    for(const c of cycles) if(finance && ['Published','Completed'].includes(c.status) && !prices.has(c.id))
      add(c.clientName+' · '+c.periodStart,'Missing pricing snapshot',c.id,link(c.clientId)+'?cycleId='+encodeURIComponent(c.id));
    for(const p of packageProgress(cycles,s.deliverables,tasks,'')) if(p.gap)
      add(p.cycle.clientName+' · '+p.cycle.periodStart+' · '+p.service.name+' ('+p.gap+')','Quantity gap',p.cycle.id,link(p.cycle.clientId)+'?cycleId='+encodeURIComponent(p.cycle.id));
    for(const task of tasks.filter(isTaskOpen)){
      const to='/tasks?taskId='+encodeURIComponent(task.id);
      if(!task.dueDate) add(task.title,'Missing due date',task.id,to);
      if(!getTaskAssigneeIds(task).length) add(task.title,'Unassigned',task.id,to);
      if(!task.effort) add(task.title,'Unestimated',task.id,to);
    }
    for(const r of rows) if(!r.verified) add(r.clientName+' · '+r.periodStart,'Unverified billing record',r.cycleId,
      '/reports?view=billing&billingView=reconciliation&billingQueue=all&billingCompany='+encodeURIComponent(r.clientId)+'#invoice-'+encodeURIComponent(r.cycleId));
    live.push({title:t('Data quality'),labels:['Record','Issue','ID'].map(v=>t(v)),data:issues.map(i=>[i.record,i.issue,i.id]),links:issues.map(i=>i.to)});
  }
  const started=clients.filter(c=>{
    if(c.discovered) return false;
    const day=c.clientSince || '';
    return day.startsWith(month+'-');
  });
  const lost=clients.filter(c=>{
    const latest=decisions.filter(d=>d.client_id===c.id).map(d=>d.term_end).sort().at(-1);
    return latest && latest.startsWith(month+'-') && latest<today
      && !decisions.some(d=>d.client_id===c.id && d.term_end===latest && d.stage==='renewed')
      && !plans.some(p=>p.clientId===c.id && (p.status==='Paused' || (p.status==='Active' && (!p.contractEndDate || p.contractEndDate>=today))));
  });
  if(finance && renewals.ready) monthly.push({
    title:t('Client changes'),labels:[t('Company'),t('Status')],
    data:[...started.map(c=>[c.clientName,t('New clients')]),...lost.map(c=>[c.clientName,t('Possible exits')])],
    links:[...started,...lost].map(c=>link(c.id))
  });
  const metrics=[
    [t('Net invoiced'),money(perf.total)],[t('Cash received'),money(perf.cash)],
    [t('New clients'),String(started.length)],
    [t('Possible exits'),String(lost.length)],
    [t('Delivered'),String(packages.reduce((n,p)=>n+p.delivered,0))],
    [t('Remaining'),String(packages.reduce((n,p)=>n+p.remaining,0))],
    [t('Renewed'),String(closed.filter(d=>d.stage==='renewed').length)],
    [t('Not renewing'),String(closed.filter(d=>d.stage==='declined').length)]
  ];
  if(finance){
    const period=rows.filter(r=>r.periodStart.startsWith(month+'-'));
    metrics.push([t('Verified service months'),invoices.ready?period.filter(r=>r.verified).length+'/'+period.length:'—']);
    if(!invoices.ready || !rows.some(r=>r.review && r.billingDate.startsWith(month+'-'))) metrics[0][1]='—';
    if(!invoices.ready) metrics[1][1]='—';
    if(!renewals.ready) for(const i of [3,6,7]) metrics[i][1]='—';
  }
  const title=t('Monthly management report');
  const basis=t('New clients require a recorded client start date.')+' '+t('Net invoices use issue dates. Cash uses receipt dates and excludes voids. Possible exits are declined, expired terms without an ongoing plan or later renewal.');
  async function save(format:'pdf'|'xlsx'){
    if(!boss || !ready || busy) return;
    const session=captureWorkspaceSession();
    setBusy(true);
    setError(false);
    try{
      const {workbook,download}=await import('../lib/portalWorkbook');
      const groups=[...monthly,...live];
      const period=(g:Section)=>monthly.includes(g)?month:t('As of')+' '+today;
      const blob=format==='xlsx'?workbook([[title,month],[basis],...metrics,...groups.flatMap(g=>[[g.title,period(g),g.hint||''],g.labels,...g.data])]):
        await (await import('../lib/statementPdf')).statementPdf(title,t('Operations')+' · '+t('As of')+' '+today,month,metrics,[
          [t('Section'),t('Record'),t('Details')],
          [month,t('Reporting basis'),basis],
          ...groups.flatMap(g=>g.data.map(row=>[g.title+' · '+period(g),row[0],row.slice(1).map((v,i)=>g.labels[i+1]+' '+v).join(' · ')]))
        ]);
      if(isWorkspaceSessionCurrent(session)) download(blob,'AiTask-'+month+'.'+format);
    }catch{setError(true);}
    finally{setBusy(false);}
  }
  return <div className="grid min-w-0 grid-cols-1 gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label>{t('Report month')}<input type="month" className={inputBase} value={month} onChange={e=>{if(/^\d{4}-(0[1-9]|1[012])$/.test(e.target.value)) setMonth(e.target.value);}}/></label>
      {boss && finance && <div className="flex flex-wrap gap-2">{(['pdf','xlsx'] as const).map(f=><Button key={f} variant="secondary" disabled={!ready || busy} onClick={()=>void save(f)}>{t(f==='pdf'?'Download management PDF':'Download management Excel')}</Button>)}</div>}
    </div>
    {error && <p role="alert">{t('Export failed')}</p>}
    {finance && !ready && <p role="status">{[invoices.failed && t('Invoice reviews unavailable'),notes.failed && t('Follow-up history unavailable'),renewals.failed && t('Renewal history unavailable')].filter(Boolean).join(' · ') || t('Loading...')}</p>}
    {finance && <section className={cardBase+' p-4'}>
      <h2 className="font-semibold">{title} · {month}</h2>
      <dl className="my-4 grid grid-cols-2 gap-4 lg:grid-cols-4">{metrics.map(([label,value])=><div key={label}><dt className="text-sm text-muted">{label}</dt><dd className="break-words text-lg font-semibold tabular-nums">{value}</dd></div>)}</dl>
      <p className="text-sm text-muted">{basis}</p>
    </section>}
    {portfolio && <PortfolioActions clients={clients} plans={plans} cycles={cycles} tasks={tasks} today={today} rows={rows} renewals={renewals.rows} finance={finance} renewalsReady={renewals.ready}/>}
    {monthly.map(g=><Breakdown key={g.title} {...g}/>)}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="font-semibold">{t('As of')} · {today}</h2>
      <label>{t('Weekly hours per person')}<select className={inputBase} value={capacity} onChange={e=>setCapacity(Number(e.target.value))}>{[20,24,32,35,40,44,48].map(h=><option key={h}>{h}</option>)}</select></label>
    </div>
    {live.map(g=><Breakdown key={g.title} {...g}/>)}
    {portfolio && canManageServiceCycles(user,s.rolePermissions) && <MonthControl cycles={cycles} tasks={tasks} today={today}/>}
    {finance && <RenewalTracker key={JSON.stringify([params.get('renewalPlan'),params.get('renewalQueue')])} feed={renewals} plans={plans} today={today} horizon={90}/>}
  </div>;
}
