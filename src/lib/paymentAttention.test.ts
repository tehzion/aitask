import { describe, expect, it } from 'vitest';
import { paymentAttention, billingQueues } from './paymentAttention';
import type { BillingRow } from './billingReports';
import type { Followup } from './paymentAttention';

describe('internal billing reminders', () => {
  const row = { verified:true, dueDate:'2026-12-05', billingDate: '2026-11-01', outstanding: 500 } as BillingRow;
  it('keeps earlier reminders and payment promises independent, excluding stale reviews',()=>{
    const bill = {...row,cycleId:'c',clientId:'company',receipts:[]};
    const last = {client_id:'company',cycle_id:'c',promised_on:'2026-12-08',next_date:'2026-12-05'} as Followup;
    expect(paymentAttention(bill,'2026-12-05',last)).toBe('Follow-up due');
    expect(paymentAttention(bill,'2026-12-08',last)).toBe('Payment promise due');
    const queues = billingQueues([bill,{...bill,verified:false,status:'pending'}],'2026-12-08',[last]);
    expect(queues.promise).toEqual([bill]);
    expect(queues.promisedToday).toEqual([bill]);
    expect(queues.missed).toEqual([]);
    expect(billingQueues([bill],'2026-12-09',[last]).missed).toEqual([bill]);
    const later = {...last,created_at:'2026-12-07',promised_on:'2026-12-12'};
    expect(billingQueues([bill],'2026-12-09',[{...last,created_at:'2026-12-05'},later]).missed).toEqual([]);
    expect(queues.overdue).toEqual([bill]);
    expect(queues.pending).toHaveLength(1);
    expect(queues.today).toEqual([]);
  });
  it.each([
    ['01', null], ['02','Due soon'], ['05','Due today'], ['06','Payment follow-up'],
    ['08','Payment follow-up'], ['12','Priority follow-up'], ['19','Urgent follow-up'],
  ])('uses due date thresholds on December %s', (day, expected) => {
    expect(paymentAttention(row,'2026-12-' + day)).toBe(expected);
  });
  it('snoozes without removing the balance, and excludes fully paid bills', () => {
    const note = { created_at: '2026-12-30T04:00:00Z', next_date: '2027-01-02' } as Followup;
    expect(paymentAttention({...row, lastVoid: '2026-12-31T04:00:00Z'},'2027-01-01',note)).toBe('Payment voided');
    expect(paymentAttention(row,'2027-01-01',note)).toBeNull();
    expect(paymentAttention(row,'2027-01-02',note)).toBe('Follow-up due');
    expect(paymentAttention({...row, outstanding: 0},'2027-01-02',note)).toBeNull();
    expect(paymentAttention(row,'2026-12-19',{created_at:'2026-12-18T16:00:00Z'} as Followup)).toBeNull();
  });
});
