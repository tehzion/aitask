import type { ClientProfile, ClientServicePlan, ServiceCycle, ServiceCyclePayment, ServicePricingSnapshot } from '../types';
import { cyclePaymentSummary } from './cyclePayments';
import { parseDateOnlyLocal } from './utils';

export type BillingStatus = 'unpaid' | 'partial' | 'paid' | 'no-charge';

export const billingStatusLabels: Record<BillingStatus, string> = {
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
    const status = total === 0 ? 'no-charge' : remaining === 0 ? 'paid' : received > 0 ? 'partial' : 'unpaid';
    return [{
      cycleId: cycle.id,
      clientId: client.id,
      clientName: client.clientName,
      packageName: plan?.clientId === client.id ? plan.name : '',
      billingDate: cycle.periodStart,
      periodEnd: cycle.periodEnd,
      total,
      received,
      outstanding: remaining,
      lastVoid: receipts.map(r => r.voidedAt).filter((at): at is string => !!at).sort().at(-1),
      status,
    }];
  }).sort((a, b) => a.billingDate.localeCompare(b.billingDate) || a.clientName.localeCompare(b.clientName) || a.cycleId.localeCompare(b.cycleId));
};

export const getBillingTotals = (rows: BillingRow[]) => rows.reduce((totals, row) => ({
  total: totals.total + row.total,
  received: totals.received + row.received,
  outstanding: totals.outstanding + row.outstanding,
}), { total: 0, received: 0, outstanding: 0 });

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
