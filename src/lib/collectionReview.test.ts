import { describe, expect, it } from 'vitest';
import { collectionReview, monthPerformance } from './collectionReview';
import type { BillingRow } from './billingReports';
import type { Followup } from './paymentAttention';
import type { ClientServicePlan, ServiceCycle, ServiceCyclePayment } from '../types';

const payment={paymentDate:'2027-01-03',amountMinor:10000,reference:'bank-01'} as ServiceCyclePayment;
const bill={clientId:'c',cycleId:'a',billingDate:'2026-12-01',dueDate:'2026-12-22',verified:true,
  review:{invoice_no:'INV'},receipts:[],received:0,total:10000,outstanding:10000} as unknown as BillingRow;
const settled={...bill,received:10000,outstanding:0,receipts:[payment]};
const review=(rows:BillingRow[],notes:Followup[]=[])=>collectionReview(rows,notes,[],[],'2027-01-01','pm');
describe('collection review',()=>{
  it('separates later cash from invoice cohort and excludes voids',()=>{
    const rows=[{...settled,receipts:[payment,{...payment,voidedAt:'2027-01-05'}]}];
    expect(monthPerformance(rows,'2026-12')).toMatchObject({cash:0,rate:100,average:33});
    expect(monthPerformance(rows,'2027-01')).toMatchObject({cash:10000,rate:null,average:null});
  });
  it('uses the latest promise once, excluding paused balances and day 31',()=>{
    const notes=['2027-01-01','2027-01-31'].map((promised_on,i)=>({promised_on,client_id:'c',cycle_id:'a',created_at:'2026-12-'+(20-i)}) as Followup);
    expect(review([bill],notes.reverse())).toMatchObject({expected:10000,forecast:10000});
    expect(review([bill],[notes[0]])).toMatchObject({expected:0,forecast:0});
    expect(review([bill],[{...notes[1],contact_status:'disputed'}]).daily).toEqual([]);
    expect(review([{...bill,dueDate:'2027-01-30'}]).forecast).toBe(10000);
  });
  it('detects six exception types within the supplied portfolio without altering payments',()=>{
    const over={...settled,cycleId:'b',received:11000,verified:false,receipts:[{...payment,amountMinor:11000}]};
    const partial={...bill,received:5000,outstanding:5000,receipts:[{...payment,amountMinor:5000}]};
    const {exceptions}=collectionReview([partial,over],[],[{id:'a',planId:'p',clientId:'c'} as ServiceCycle],
      [{id:'p',clientId:'c',contractEndDate:'2026-12-31'} as ClientServicePlan],'2027-01-01','pm');
    expect(new Set(exceptions.flatMap(e=>e.flags))).toEqual(new Set(['Duplicate invoice number','Repeated receipt reference','Excess payment','Receipts awaiting verification','Due without collector','Balance after contract end']));
    expect(review([{...settled,receipts:[payment,{...payment,voidedAt:'2027-01-04'}]}]).exceptions).toEqual([]);
  });
  it('requires sufficient paid history and counts distinct missed promises, not copied notes',()=>{
    const paid={...settled,receipts:[{...payment,paymentDate:'2026-12-20'}]};
    expect(review([paid]).risks[0].level).toBe('Insufficient data');
    expect(review([paid,paid,paid]).risks[0].level).toBe('Low risk');
    const promise={cycle_id:'a',client_id:'c',created_at:'2026-12-19',promised_on:'2026-12-20'} as Followup;
    const repeated={...promise,created_at:'2026-12-21'};
    expect(review([bill],[promise,repeated]).risks[0]).toMatchObject({missed:1,level:'Medium risk'});
    expect(review([bill],[promise,{...repeated,promised_on:'2026-12-25'}]).risks[0].level).toBe('High risk');
    expect(review([{...bill,dueDate:'2026-12-01'}]).risks[0].level).toBe('Critical risk');
  });
});

it('uses PM routing and keeps disputed debt aged without sending reminders',()=>{
  const due={...bill,dueDate:'2027-01-04'};
  expect(collectionReview([due],[],[],[],'2027-01-01','pm','pm').daily).toEqual([]);
  expect(review([due]).daily[0].label).toBe('Due soon');
  const disputed=review([bill],[{cycle_id:'a',client_id:'c',contact_status:'disputed'} as Followup]);
  expect(disputed.daily).toEqual([]);
  expect(disputed.risks[0]).toMatchObject({balance:10000,overdue:10,disputed:1});
});
it('separates expired unverified exposure from collectable balances and ignores fully paid months',()=>{
  const pending={...bill,verified:false,review:undefined,outstanding:0};
  const run=(row:BillingRow)=>collectionReview([row],[],[{id:'a',planId:'p',clientId:'c'} as ServiceCycle],
    [{id:'p',clientId:'c',contractEndDate:'2026-12-31'} as ClientServicePlan],'2027-01-01','pm');
  expect(run(pending)).toMatchObject({expired:[pending],daily:[],forecast:0});
  expect(run({...pending,received:10000}).expired).toEqual([]);
});
it('flags equal receipts without references only within the same client and day',()=>{
  const r={...settled,receipts:[{...payment,reference:''}]};
  expect(review([r,{...r,cycleId:'second'}]).exceptions[0].flags).toContain('Check same-day equal receipts');
  expect(review([r,{...r,clientId:'other'}]).exceptions[0].flags).not.toContain('Check same-day equal receipts');
});
