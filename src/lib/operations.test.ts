import { expect,it } from 'vitest';
import type { ClientProfile,ClientServicePlan, Deliverable, ServiceCycle, Task, User } from '../types';
import type { Entry } from './renewalTypes';
import { resolveTaskClient,health,packageProgress,pipeline,workloads } from './operations';

const today='2026-12-15';
it('shares effort once and includes seven days, with completed work counted by KL month',()=>{
  const users=[{id:'a'},{id:'b'}] as User[];
  const task={assignedTo:'a',secondaryAssigneeId:'b',effort:'L',startDate:today,dueDate:'2026-12-21'} as Task;
  const result=workloads(users,[task,{...task,startDate:'2026-12-22',dueDate:'2026-12-22'},
    {...task,status:'Completed',completedAt:'2026-11-30T16:15:00Z'},
    {...task,status:'Completed',completedAt:'2026-12-31T16:00:00Z'},
    {...task,status:'Cancelled'},{...task,effort:undefined}],today,'2026-12',3);
  expect(result[0]).toMatchObject({hours:4,unsized:1,primary:3,support:0,completed:1,status:'Over capacity'});
  expect(result[1]).toMatchObject({hours:4,unsized:1,primary:0,support:3,completed:1});
});

it('separates purchased units, reviews and missing items and excludes older cycles',()=>{
  const c={id:'c',clientId:'co',periodStart:'2026-12-01',status:'Published',serviceItems:[{id:'s',quantity:4}]} as ServiceCycle;
  const d={clientId:'co',cycleId:'c',serviceItemId:'s',status:'Planned',taskIds:['a','b']} as Deliverable;
  const tasks=['a','b'].map(id=>({id,status:'Waiting Approval'} as Task));
  expect(packageProgress([c,{...c,periodStart:'2026-11-01'},{...c,status:'Draft'}],
    [d,{...d,status:'Delivered'},{...d,taskIds:[]}],tasks,'2026-12')).toMatchObject([
    {total:4,delivered:1,reviewing:1,planned:1,remaining:3,gap:1}
  ]);
});

it('keeps latest term decisions separate and assigns each deadline to one band',()=>{
  const plans=[-1,0,30,31,60,61,90,91].map(days=>({
    clientId:'a',id:String(days),status:'Active',contractEndDate:new Date(Date.parse(today)+days*86400000).toISOString().slice(0,10)
  } as ClientServicePlan));
  const r={client_id:'a',plan_id:'0',term_end:today,revision:1,stage:'declined'} as Entry;
  const result=pipeline(plans,[{...r,stage:'renewed',revision:2},r,{...r,client_id:'other'}],today);
  expect(result.decisions.map(d=>d.stage)).toEqual(['renewed']);
  expect(result.upcoming.map(d=>d.band)).toEqual(['0–30','0–30','31–60','31–60','61–90','61–90']);
  expect(result.upcoming.filter(d=>d.pending)).toHaveLength(5);
});

it('withholds scores without reliable payment data and caps penalties',()=>{
  const input={late:99,revisions:99,behind:99,ending:true,paymentRisk:0,incomplete:false};
  expect(health(input)).toBe(0);
  expect(health({...input,incomplete:true})).toBeNull();
  expect(health({...input,paymentRisk:3})).toBeNull();
});

it('attributes legacy tasks only to unique names and prefers client IDs',()=>{
  const resolve=resolveTaskClient([{id:'1',clientName:'North'},{id:'2',clientName:'north'},{id:'3',clientName:'South'}] as ClientProfile[],[],[]);
  expect(resolve({clientName:' North '} as Task)).toBeUndefined();
  expect(resolve({clientName:' south '} as Task)).toBe('3');
  expect(resolve({clientName:'South',clientId:'1'} as Task)).toBe('1');
});

it('counts pending client reviews and reverse task links once, excluding delivered outputs',()=>{
  const c={id:'c',clientId:'co',periodStart:'2026-12-01',status:'Published',serviceItems:[{id:'s',quantity:3}]} as ServiceCycle;
  const d={id:'d',clientId:'co',cycleId:'c',serviceItemId:'s',status:'Planned',taskIds:[]} as Deliverable;
  const tasks=[{id:'a',deliverableId:'d',status:'Waiting Approval'},{id:'b',status:'Approved',clientApprovalStatus:'Pending'}] as Task[];
  const result=packageProgress([c],[d,{...d,id:'e',primaryTaskId:'b'},{...d,id:'f',taskIds:['b'],status:'Delivered'}],tasks,'2026-12');
  expect(result[0]).toMatchObject({reviewing:2,planned:0,delivered:1,remaining:2});
});
