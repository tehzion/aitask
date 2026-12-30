import { describe,it,expect } from 'vitest';
import type { BillingRow } from './billingReports';
import { clientStatement, statementTable } from './clientStatement';
import { activeAssignments,alertDate,billingQueues,collectionAlert,type Followup } from './paymentAttention';

const bill = {clientId:'c',cycleId:'j',dueDate:'2027-01-01',billingDate:'2026-12-26',verified:true,review:{invoice_no:'INV',issued_on:'2026-12-26'},
  periodStart:'2026-12-01',periodEnd:'2026-12-31',gross:20000,credit:2000,received:5000,total:18000,outstanding:13000,unverified:0,disputed:0,status:'partial',receipts:[]} as unknown as BillingRow;
const note = {client_id:'c',cycle_id:'j',created_at:'2026-12-20T05:00:00Z',pic_id:'fin',promised_on:'2027-01-03'} as Followup;

describe('collection priorities',()=>{
  it('uses the date of the displayed alert, including local midnight for voids',()=>{
    const both={...note,next_date:'2027-01-02'};
    expect(alertDate(bill,'Payment promise due',both)).toBe('2027-01-03');
    expect(alertDate(bill,'Follow-up due',both)).toBe('2027-01-02');
    expect(alertDate(bill,'Critical collection',both)).toBe(bill.dueDate);
    expect(alertDate({...bill,lastVoid:'2027-01-03T16:00:00Z'},'Payment voided',both)).toBe('2027-01-04');
  });
  it('separates active assignments from unassigned balances using the latest note',()=>{
    const other={...bill,cycleId:'other'};
    const rows=[bill,other,{...bill,outstanding:0},{...bill,verified:false}];
    const queues=billingQueues(rows,'2027-01-02',[note,{...note,client_id:'another',cycle_id:'other'}],'fin');
    expect(queues.mine).toEqual([bill]);
    expect(queues.unassigned).toEqual([other]);
    expect(billingQueues(rows,'2027-01-02',[note],'pm').mine).toEqual([]);
    const released={...note,created_at:'2027-01-01',pic_id:null};
    expect(billingQueues(rows,'2027-01-02',[released,note],'fin').unassigned).toEqual([bill,other]);
    expect(billingQueues([bill],'2027-01-02',[{...released,contact_status:'disputed'}]).unassigned).toEqual([]);
  });
  it('routes each milestone once per open bill and keeps escalation separate',()=>{
    const alert=(day:string,role:'boss'|'finance'|'pm')=>collectionAlert(bill,day,undefined,role,'me');
    expect(alert('2026-12-29','finance')).toBe('Due soon');
    expect(alert('2026-12-29','pm')).toBeNull();
    expect(alert('2027-01-01','pm')).toBe('Due today');
    expect(alert('2027-01-04','finance')).toBe('Payment follow-up');
    expect(alert('2027-01-08','pm')).toBe('Priority follow-up');
    expect(alert('2027-01-14','boss')).toBeNull();
    expect(alert('2027-01-15','boss')).toBe('Urgent follow-up');
    expect(alert('2027-01-31','boss')).toBe('Critical collection');
    expect(collectionAlert(bill,'2027-01-03',note,'finance','fin')).toBe('Payment promise due');
    expect(collectionAlert(bill,'2027-01-03',note,'pm','me')).toBeNull();
    for(const row of [{...bill,outstanding:0},{...bill,verified:false}]) {
      expect(collectionAlert(row,'2027-02-01',note,'boss','me')).toBeNull();
    }
  });
  it('forecasts seven inclusive calendar days using one latest promise per invoice',()=>{
    const rows=[bill,{...bill,cycleId:'later',dueDate:'2027-01-08'},{...bill,cycleId:'last',dueDate:'2027-01-07'}];
    const queues=billingQueues(rows,'2027-01-01',[note,note]);
    expect(queues.forecast.map(r=>r.cycleId)).toEqual(['j','last']);
    const paused=billingQueues([bill],'2027-01-04',[{...note,contact_status:'disputed'}]);
    expect(paused.disputed).toHaveLength(1);
    expect(paused.actions).toHaveLength(0);
    expect(paused.missed).toHaveLength(0);
  });
  it('restricts statement to the selected company and period, including later receipts',()=>{
    const statement=clientStatement([bill,{...bill,clientId:'another'},{...bill,billingDate:'2027-01-01'}],'c','2026-12-26','2026-12-31','2027-01-02');
    expect(statement.selected).toEqual([bill]);
    expect(Object.fromEntries(statement.metrics)).toMatchObject({'Net invoiced':18000,'Credits and waivers':2000,'Total received':5000,Outstanding:13000,Overdue:13000});
    expect(statementTable(statement,s=>s)[1].slice(-7)).toEqual(['200.00','20.00','180.00','50.00','130.00','0.00','0.00']);
  });
});

it('keeps assignments and internal notes actionable and routes orphan promises back to Finance',()=>{
  const today='2027-01-01';
  const assigned={...note,created_at:today,contact_made:false,promised_on:null};
  expect(collectionAlert(bill,today,assigned,'finance','fin')).toBe('Due today');
  const rows=activeAssignments([assigned,{...note,created_at:'2027-01-02'}],()=>false);
  expect(rows[0]).toMatchObject({pic_id:null,previous_pic_id:'fin'});
  expect(rows[1].pic_id).toBe('fin');
  expect(billingQueues([bill],'2027-01-04',rows,'other').unassigned).toEqual([bill]);
  expect(collectionAlert(bill,'2027-01-04',rows[0],'finance','other')).toBe('Payment promise due');
});
