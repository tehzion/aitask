import { describe, expect, it } from 'vitest';
import { paymentAttention } from './paymentAttention';
import type { BillingRow } from './billingReports';
import type { Followup } from './paymentAttention';

describe('internal billing reminders', () => {
  const row = { billingDate: '2026-12-05', outstanding: 500 } as BillingRow;
  it.each([
    ['01', null], ['02','Upcoming billing'], ['05','Billing today'], ['06',null],
    ['08','Payment follow-up'], ['12','Priority follow-up'], ['19','Urgent follow-up'],
  ])('uses billing date thresholds on December %s', (day, expected) => {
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
