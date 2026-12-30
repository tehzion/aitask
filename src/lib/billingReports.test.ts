import { billingExport } from './billingExport';
import { serializeCsv } from './csv';
import { describe, expect, it } from 'vitest';
import type { ClientProfile, ClientServicePlan, ServiceCycle, ServiceCyclePayment, ServicePricingSnapshot } from '../types';
import { getBillingGroups, getBillingReminders, getBillingRows, getBillingTotals, getClientPaymentRecords } from './billingReports';

const company = { id: 'company', clientName: 'Studio' } as ClientProfile;
const plan = { id: 'plan', clientId: company.id, name: 'Original package' } as ClientServicePlan;
const cycle = (id: string, periodStart: string, status: ServiceCycle['status'] = 'Published', clientId = company.id) => ({
  id, clientId, planId: plan.id, periodStart, periodEnd: periodStart, status,
  serviceItems: [], discountType: 'none', discountValue: 0, taxRateBps: 0,
}) as ServiceCycle;
const snapshot = (parentId: string, totalMinor: number) => ({ parentId, totalMinor, parentType: 'service_cycle', clientId: company.id }) as ServicePricingSnapshot;
const receipt = (id: string, cycleId: string, amountMinor: number, clientId = company.id, voidedAt?: string) => ({
  id, cycleId, clientId, amountMinor, voidedAt, paymentDate: '2026-12-20', createdAt: '2026-12-20T10:00:00Z',
}) as ServiceCyclePayment;

const old = cycle('nov', '2026-11-01', 'Completed');
const current = cycle('dec', '2026-12-01');
const paid = cycle('paid', '2026-12-10');
const draft = cycle('draft', '2026-12-17', 'Draft');
const cancelled = cycle('cancelled', '2026-12-21', 'Cancelled');
const foreign = cycle('foreign', '2026-12-01', 'Published', 'other');
const prices = [snapshot('nov', 8_000), snapshot('dec', 12_000), snapshot('paid', 5_000), snapshot('draft', 999_999), { ...snapshot('dec', 999_999), clientId: 'other' }];
const payments = [receipt('partial', 'dec', 4_000), receipt('voided', 'dec', 7_000, company.id, '2026-12-23'), receipt('foreign-receipt', 'dec', 999_999, 'other'), receipt('paid', 'paid', 5_000)];

import {receiptSet,type InvoiceReview} from './reconciliation';
const reviews = [current,old,paid].map(c=>({
  cycle_id:c.id,client_id:company.id,issued_on:c.periodStart,due_on:c.periodEnd,decision:'verified',
  gross_minor: prices.find(p=>p.parentId===c.id)!.totalMinor,credit_minor:0,
  receipts:receiptSet(payments.filter(p=>p.cycleId===c.id && p.clientId===company.id)),
} as InvoiceReview));
const rows = () => getBillingRows([company], [current, old, paid, cancelled, draft, foreign], [plan], prices, payments,reviews);

describe('monthly billing reports', () => {
  it('separates stale, disputed and credited balances from cash and verified collections',()=>{
    const review = {...reviews[0],credit_minor:2000,issued_on:'2027-01-02'};
    const read=(changes: Partial<InvoiceReview>)=>getBillingRows([company],[current],[plan],prices,payments,[{...review,...changes}])[0];
    expect(read({})).toMatchObject({billingDate:'2027-01-02',total:10000,received:4000,outstanding:6000});
    expect(read({decision:'disputed'})).toMatchObject({disputed:8000,outstanding:0});
    expect(read({receipts:{partial:false,voided:false}})).toMatchObject({status:'pending',unverified:6000,outstanding:0});
    expect(read({gross_minor:15000})).toMatchObject({credit:0,unverified:8000,outstanding:0});
    expect(read({decision:'waived',credit_minor:8000})).toMatchObject({status:'waived',received:4000,outstanding:0});
  });
  it('exports only the selection, separates cash from credits and escapes spreadsheet formulas',()=>{
    const [bill] = getBillingRows([{...company,clientName:'=SUM(1,2)'}],[current],[plan],prices,payments,[{...reviews[0],credit_minor:2000}]);
    const table = billingExport([bill],'2026-12-15', s=>s);
    expect(table).toHaveLength(2);
    expect(table[1].slice(-8)).toEqual([14,'120.00','20.00','100.00','40.00','60.00','0.00','0.00']);
    expect(serializeCsv(table)).toContain(`"'=SUM(1,2)"`);
    const pending = getBillingRows([company],[current],[plan],prices,payments);
    expect(billingExport(pending,'2026-12-15',s=>s)[1].slice(-8)).toEqual(['','120.00','0.00','120.00','40.00','0.00','80.00','0.00']);
  });
  it('retains each month’s saved price and counts only valid receipts from that company and cycle', () => {
    expect(rows()).toMatchObject([
      { cycleId: 'nov', packageName: 'Original package', total: 8_000, received: 0, outstanding: 8_000, status: 'unpaid' },
      { cycleId: 'dec', total: 12_000, received: 4_000, outstanding: 8_000, status: 'partial' },
      { cycleId: 'paid', total: 5_000, received: 5_000, outstanding: 0, status: 'paid' },
    ]);
    const december = rows().filter(row => row.billingDate.startsWith('2026-12-'));
    expect(getBillingTotals(december)).toMatchObject({ total: 17_000, received: 9_000, outstanding: 8_000 });
    expect(getBillingGroups(december)).toMatchObject([{ outstanding: 8_000 }]);
  });

  it('keeps earlier balances out of the selected month and leaves voided receipts in history', () => {
    const reminders = getBillingReminders(rows(), '2026-12', '2026-12-29');
    expect(reminders.selected.map(row => row.cycleId)).toEqual(['dec']);
    expect(reminders.older.map(row => row.cycleId)).toEqual(['nov']);
    const history = getClientPaymentRecords(company.id, [current, paid, foreign], payments);
    expect(history.map(row => row.payment.id)).toEqual(['partial', 'voided', 'paid']);
  });
});

it('preserves only approved credits through later proposals and drops them for a new price',()=>{
  const approved={...reviews[0],revision:1,credit_minor:1000};
  const draft={...approved,revision:2,decision:'pending' as const,credit_minor:8000};
  const read=(history:InvoiceReview[])=>getBillingRows([company],[current],[plan],prices,payments,history)[0];
  expect(read([draft])).toMatchObject({credit:0,unverified:8000});
  expect(read([draft,approved])).toMatchObject({credit:1000,unverified:7000});
  expect(read([draft,{...approved,gross_minor:20000}]).credit).toBe(0);
});
