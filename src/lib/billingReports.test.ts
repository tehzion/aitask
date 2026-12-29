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

const rows = () => getBillingRows([company], [current, old, paid, cancelled, draft, foreign], [plan], prices, payments);

describe('monthly billing reports', () => {
  it('retains each month’s saved price and counts only valid receipts from that company and cycle', () => {
    expect(rows()).toMatchObject([
      { cycleId: 'nov', packageName: 'Original package', total: 8_000, received: 0, outstanding: 8_000, status: 'unpaid' },
      { cycleId: 'dec', total: 12_000, received: 4_000, outstanding: 8_000, status: 'partial' },
      { cycleId: 'paid', total: 5_000, received: 5_000, outstanding: 0, status: 'paid' },
    ]);
    const december = rows().filter(row => row.billingDate.startsWith('2026-12-'));
    expect(getBillingTotals(december)).toEqual({ total: 17_000, received: 9_000, outstanding: 8_000 });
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
