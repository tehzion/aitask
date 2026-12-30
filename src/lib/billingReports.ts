import type { ClientProfile, ClientServicePlan, ServiceCycle, ServiceCyclePayment, ServicePricingSnapshot } from '../types';
import { reconciliation, type InvoiceReview } from './reconciliation';
import { cyclePaymentSummary } from './cyclePayments';
import { parseDateOnlyLocal } from './utils';

export type BillingStatus = 'pending' | 'disputed' | 'waived' | 'unpaid' | 'partial' | 'paid' | 'no-charge';

export const billingStatusLabels: Record<BillingStatus, string> = {
  pending: 'Unverified',
  waived: 'Waived',
  disputed: 'Disputed',
  unpaid: 'Unpaid',
  partial: 'Partly paid',
  paid: 'Paid in full',
  'no-charge': 'No payment due',
};

export interface BillingRow {
  cycleId: string;
  clientId: string;
  clientName: string;
  packageName: string;
  periodStart: string;
  dueDate?: string;
  review?: InvoiceReview;
  credit: number;
  gross: number;
  verified: boolean;
  unverified: number;
  disputed: number;
  receipts: ServiceCyclePayment[];
  billingDate: string;
  periodEnd: string;
  total: number;
  received: number;
  outstanding: number;
  lastVoid?: string;
  status: BillingStatus;
}

export const getBillingRows = (
  clients: ClientProfile[],
  cycles: ServiceCycle[],
  plans: ClientServicePlan[],
  snapshots: ServicePricingSnapshot[],
  payments: ServiceCyclePayment[],
  reviews: InvoiceReview[] = [],
): BillingRow[] => {
  const clientsById = new Map(clients.map(client => [client.id, client]));
  const plansById = new Map(plans.map(plan => [plan.id, plan]));
  const snapshotsByCycle = new Map<string, ServicePricingSnapshot[]>();
  for (const snapshot of snapshots) {
    if (snapshot.parentType !== 'service_cycle') continue;
    const cycleSnapshots = snapshotsByCycle.get(snapshot.parentId) || [];
    cycleSnapshots.push(snapshot);
    snapshotsByCycle.set(snapshot.parentId, cycleSnapshots);
  }
  const paymentsByCycle = new Map<string, ServiceCyclePayment[]>();
  for (const payment of payments) {
    const receipts = paymentsByCycle.get(payment.cycleId) || [];
    receipts.push(payment);
    paymentsByCycle.set(payment.cycleId, receipts);
  }

  return cycles.flatMap<BillingRow>(cycle => {
    const client = clientsById.get(cycle.clientId);
    if (!client || (cycle.status !== 'Published' && cycle.status !== 'Completed') || !parseDateOnlyLocal(cycle.periodStart)) return [];
    const plan = plansById.get(cycle.planId);
    const { total, received, remaining, receipts } = cyclePaymentSummary(
      cycle, snapshotsByCycle.get(cycle.id) || [], paymentsByCycle.get(cycle.id) || [],
    );
    const {review,credit,verified,decision} = reconciliation(client.id,cycle.id,total,receipts,reviews);
    const balance = Math.max(0,remaining-credit);
    const status = decision === 'waived' || (verified && credit === total && total > 0) ? 'waived' : decision === 'disputed' ? 'disputed' :
      total === 0 ? 'no-charge' : !verified ? 'pending' : balance === 0 ? 'paid' : received > 0 ? 'partial' : 'unpaid';
    return [{
      cycleId: cycle.id,
      clientId: client.id,
      clientName: client.clientName,
      packageName: plan?.clientId === client.id ? plan.name : '',
      periodStart: cycle.periodStart,
      billingDate: review?.issued_on || cycle.periodStart,
      dueDate: review?.due_on,
      gross: total, review, verified, credit, receipts,
      unverified: status === 'pending' ? balance : 0,
      disputed: status === 'disputed' ? balance : 0,
      periodEnd: cycle.periodEnd,
      total: total-credit,
      received,
      outstanding: verified ? balance : 0,
      lastVoid: receipts.map(r => r.voidedAt).filter((at): at is string => !!at).sort().at(-1),
      status,
    }];
  }).sort((a, b) => a.billingDate.localeCompare(b.billingDate) || a.clientName.localeCompare(b.clientName) || a.cycleId.localeCompare(b.cycleId));
};

export const getBillingTotals = (rows: BillingRow[]) => rows.reduce((totals, row) => ({
  total: totals.total + (row.review ? row.total : 0),
  unissued: totals.unissued + (row.review ? 0 : row.total),
  received: totals.received + (row.review ? row.received : 0),
  unissuedReceived: totals.unissuedReceived + (row.review ? 0 : row.received),
  outstanding: totals.outstanding + row.outstanding,
  unverified: totals.unverified + (row.unverified || 0),
  disputed: totals.disputed + (row.disputed || 0),
  credit: totals.credit + (row.credit || 0),
}), { total: 0, unissued: 0, unissuedReceived: 0, received: 0, outstanding: 0, disputed: 0, unverified: 0, credit: 0 });

export const getBillingGroups = (rows: BillingRow[]) => {
  const groups = new Map<string, BillingRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.clientId, row.packageName]);
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups].map(([key, invoices]) => ({ key, first: invoices[0], statuses: [...new Set(invoices.map(row => row.status))], ...getBillingTotals(invoices) }));
};

export const getBillingReminders = (rows: BillingRow[], month: string, today: string) => {
  const unpaid = rows.filter(row => row.outstanding > 0);
  return {
    selected: unpaid.filter(row => row.billingDate.startsWith(`${month}-`)),
    older: unpaid.filter(row => row.billingDate < `${month}-01` && row.billingDate <= today),
  };
};

export const getClientPaymentRecords = (clientId: string, cycles: ServiceCycle[], payments: ServiceCyclePayment[]) => {
  const cyclesById = new Map(cycles.filter(cycle => cycle.clientId === clientId).map(cycle => [cycle.id, cycle]));
  return payments.flatMap(payment => {
    const cycle = cyclesById.get(payment.cycleId);
    return cycle && payment.clientId === clientId ? [{ payment, cycle }] : [];
  }).sort((a, b) => b.payment.paymentDate.localeCompare(a.payment.paymentDate) || b.payment.createdAt.localeCompare(a.payment.createdAt));
};
