import { isAwaitingClientReview } from './clientPortal';
import { getClientKey } from './access';
import type { ClientProfile, Project, ClientServicePlan, Deliverable, ServiceCycle, Task, User } from '../types';
import { getTaskAssigneeIds, isTaskAssignee } from './taskAssignees';
import { isTaskOpen, isTaskCompleted } from './taskCompletion';
import { TASK_EFFORT_HOURS } from './taskEffort';
import { dayGap } from './paymentAttention';
import { isTaskOverdue } from './taskReporting';
import { getBillingToday } from './monthlyRecords';
import type { Entry } from './renewalTypes';

// Legacy tasks can lack both IDs. Never guess between names shared by companies.
export function resolveTaskClient(clients:ClientProfile[],projects:Project[],cycles:ServiceCycle[]){
  const names=new Map<string,string | undefined>();
  for(const c of clients){
    const key=getClientKey(c.clientName);
    if(key) names.set(key,names.has(key)?undefined:c.id);
  }
  const byProject=new Map(projects.map(p=>[p.id,p.clientId || names.get(getClientKey(p.clientName))]));
  const byCycle=new Map(cycles.map(c=>[c.id,c.clientId]));
  return (task:Task)=>task.clientId || byCycle.get(task.serviceCycleId||'') ||
    byProject.get(task.projectId||'') || names.get(getClientKey(task.clientName));
}

export function workloads(users:User[],tasks:Task[],today:string,month:string,capacity:number){
  const date=new Date(today+'T12:00:00');
  return users.map(user=>{
    const assigned=tasks.filter(t=>isTaskAssignee(t,user.id));
    const open=assigned.filter(isTaskOpen);
    const upcoming=open.filter(t=>{
      const due=dayGap(today,t.dueDate?.slice(0,10)||'');
      const start=dayGap(today,t.startDate?.slice(0,10)||'');
      return (due>=0 && due<7) || (start<7 && (due>=0 || start>=0));
    });
    const hours=upcoming.reduce((sum,t)=>sum+(t.effort?TASK_EFFORT_HOURS[t.effort]/new Set(getTaskAssigneeIds(t)).size:0),0);
    const unsized=upcoming.filter(t=>!t.effort).length;
    const late=open.filter(t=>isTaskOverdue(t,date)).length;
    const completed=assigned.filter(t=>isTaskCompleted(t) && t.completedAt && Number.isFinite(Date.parse(t.completedAt)) && getBillingToday(new Date(t.completedAt)).startsWith(month)).length;
    const primary=open.filter(t=>t.assignedTo===user.id).length;
    const status=hours>capacity?'Over capacity':late || unsized || open.some(t=>!t.dueDate)?'Review workload':hours===capacity?'At capacity':'Below capacity';
    return {user,primary,support:open.length-primary,late,completed,upcoming:upcoming.length,hours,unsized,status};
  }).sort((a,b)=>b.hours-a.hours || b.late-a.late);
}

export function packageProgress(cycles:ServiceCycle[],deliverables:Deliverable[],tasks:Task[],month:string){
  const awaiting=tasks.filter(t=>(isTaskOpen(t) && t.status==='Waiting Approval') || isAwaitingClientReview(t));
  const waiting=new Set(awaiting.map(t=>t.id));
  const byOutput=new Set(awaiting.flatMap(t=>t.deliverableId?[t.deliverableId]:[]));
  const inReview=(d:Deliverable)=>byOutput.has(d.id) || (d.primaryTaskId && waiting.has(d.primaryTaskId)) ||
    d.taskIds?.some(id=>waiting.has(id));
  return cycles.filter(c=>['Published','Completed'].includes(c.status) && (!month || c.periodStart.startsWith(month+'-'))).flatMap(c=>{
    const actual=deliverables.filter(d=>d.cycleId===c.id && d.clientId===c.clientId);
    return (c.serviceItems || []).map(service=>{
      const items=actual.filter(d=>d.serviceItemId===service.id);
      const total=service.quantity;
      const delivered=items.filter(d=>d.status==='Delivered').length;
      const reviewing=items.filter(d=>d.status!=='Delivered' && inReview(d)).length;
      const planned=items.filter(d=>d.status==='Planned' && !inReview(d)).length;
      const ready=items.filter(d=>d.status==='Ready' && !inReview(d)).length;
      return {cycle:c,service,total,delivered,reviewing,planned,ready,remaining:Math.max(0,total-delivered),gap:total-items.length};
    });
  });
}

export function pipeline(plans:ClientServicePlan[],history:Entry[],today:string){
  const latest=new Map<string,Entry>();
  for(const entry of history){
    const id=JSON.stringify([entry.client_id,entry.plan_id,entry.term_end]);
    if((latest.get(id)?.revision||0)<entry.revision) latest.set(id,entry);
  }
  const decisions=[...latest.values()].filter(r=>plans.some(p=>p.id===r.plan_id && p.clientId===r.client_id) && ['declined','renewed'].includes(r.stage));
  const upcoming=plans.flatMap(plan=>{
    if(plan.status!=='Active' || !plan.contractEndDate) return [];
    const days=dayGap(today,plan.contractEndDate);
    if(!(days>=0 && days<=90)) return [];
    const entry=latest.get(JSON.stringify([plan.clientId,plan.id,plan.contractEndDate]));
    const pending=!entry || !['declined','renewed'].includes(entry.stage);
    return [{plan,days,entry,pending,band:days<=30?'0–30':days<=60?'31–60':'61–90'}];
  }).sort((a,b)=>a.days-b.days);
  return {decisions,upcoming};
}

export function health(input:{late:number;revisions:number;behind:number;ending:boolean;paymentRisk:number;incomplete:boolean}){
  const {late,revisions,behind,ending,paymentRisk,incomplete}=input;
  if(incomplete || paymentRisk===3) return null;
  const payment=[35,25,10,0,0][paymentRisk]||0;
  return 100-payment-Math.min(25,behind*5)-Math.min(20,late*5)-Math.min(10,revisions*2)-(ending?10:0);
}
