import { describe, expect, it } from 'vitest';
import { bandFor, cashTrend, collections, managerPerformance } from './bossFinance';
import type { BillingRow } from './billingReports';
import type { Followup } from './paymentAttention';
import type { User, Project, Deliverable, ClientProfile, ServiceCyclePayment, Task } from '../types';

const bill = {cycleId:'nov',clientId:'co',review:{},verified:true,dueDate:'2026-11-30',billingDate:'2026-11-30',total:20000,outstanding:10000,received:10000} as BillingRow;
const receipt = {cycleId:'nov',clientId:'co',paymentDate:'2027-01-01',amountMinor:10000} as ServiceCyclePayment;

describe('Boss financial overview', () => {
  it('compares bill month with actual cash month across a year boundary', () => {
    const months = cashTrend([bill], [receipt, {...receipt,voidedAt:'2027-01-03'}, {...receipt,clientId:'other'}], '2027-01',6);
    expect(months.map(m => m.key)).toEqual(['2026-08','2026-09','2026-10','2026-11','2026-12','2027-01']);
    expect(months[3]).toMatchObject({billed:20000,cash:0});
    expect(months[5]).toMatchObject({billed:0,cash:10000});
    expect(cashTrend([],[],'2026-12',12)[0].key).toBe('2026-01');
  });
  it('keeps every day in exactly one age band', () => {
    expect([-1,0,1,7,8,14,15,30,31].map(bandFor)).toEqual([-1,0,1,1,2,2,3,3,4]);
  });
  it('uses the latest scoped note and excludes paid and future bills', () => {
    const note = {client_id:'co',cycle_id:'nov',actor_id:'pm',created_at:'2026-12-11T10:00:00Z',next_date:'2027-02-01'} as Followup;
    const list = collections([bill,{...bill,outstanding:0},{...bill,dueDate:'2027-01-02',billingDate:'2027-01-02'}],
      [note,{...note,created_at:'2026-12-09T10:00:00Z'},{...note,client_id:'other',created_at:'2026-12-31T10:00:00Z'}],'2027-01-01');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({days:32,band:4,last:note,action:null});
  });
  it('keeps projects separate at a shared company and rejects ambiguous legacy names', () => {
    const users = ['a','b'].map(id => ({id,name:id,role:'Project Manager'} as User));
    const clients = [{id:'co',clientName:'Same'}, {id:'two',clientName:'Same'}] as ClientProfile[];
    const projects = [
      {id:'p1',clientId:'co',projectManagerIds:['a']},
      {id:'p2',clientId:'co',createdBy:'a',projectManagerIds:['b']},
      {id:'old',clientName:'Same',projectManagerIds:['b']},
    ] as Project[];
    const tasks = [{projectId:'p2',createdBy:'a',status:'Completed',completedAt:'2026-11-09T12:00:00'}] as Task[];
    const team = managerPerformance(users,clients,projects,tasks,[bill],'2026-11','2027-01-01',[]);
    expect(team.map(p => [p.member.id,p.companies.map(c => c.id),p.completed])).toEqual([['a',['co'],0],['b',['co'],1]]);
  });
  it('counts a shared client once per manager and excludes Boss from PM performance', () => {
    const users = ['a','b','boss'].map(id => ({id,name:id,role:'Project Manager',isSuperAdmin:id==='boss'} as User));
    const clients = [{id:'co',clientName:'A'}] as ClientProfile[];
    const projects = ['p1','p2'].map(id => ({id,clientId:'co',projectManagerIds:['a','b']} as Project));
    const tasks = [{id:'t',projectId:'p1',status:'Completed',completedAt:'2026-11-09T12:00:00'}] as Task[];
    const delivered = {id:'one',clientId:'co',status:'Delivered',deliveredAt:'2026-10-31T17:00:00Z',taskIds:['t','t2']} as Deliverable;
    const team = managerPerformance(users,clients,projects,tasks,[bill],'2026-11','2027-01-01',[delivered]);
    expect(team.map(p => p.delivered)).toEqual([1,1]);
    expect(team.map(p => [p.member.id,p.companies.length,p.active,p.completed,p.outstanding])).toEqual([['a',1,2,1,10000],['b',1,2,1,10000]]);
  });
});
