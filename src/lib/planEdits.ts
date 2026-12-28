// PMs edit a running plan, add one-off add-ons to a month and delete plans
// (client feedback, 14 Dec 2026). The server does the same in
// supabase/migrations/20261214100000_pm_plan_edit_delete_addons.sql; these
// helpers apply it to the local workspace and check input before sending.
import type { ClientServicePlan, CycleComment, Deliverable, ServiceCycle, ServiceCyclePayment, ServiceItem, ServicePricingSnapshot, Task } from '../types';
import { makePricingSnapshot } from './serviceManagement';

export type PlanEditState = {
  clientPlans: ClientServicePlan[];
  serviceCycles: ServiceCycle[];
  deliverables: Deliverable[];
  cycleComments: CycleComment[];
  servicePricingSnapshots: ServicePricingSnapshot[];
  serviceCyclePayments: ServiceCyclePayment[];
  tasks: Task[];
};

export type PlanPricing = Pick<ClientServicePlan, 'discountType' | 'discountValue' | 'taxRateBps'>;
type Result<T> = { ok: true; value: T; error?: undefined } | { ok: false; error: string; value?: undefined };

export const MONTH_PAID_MESSAGE = 'This month has a payment recorded. Void the payment before changing its services or price.';

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export const cleanServiceItems = (items: ServiceItem[]): Result<ServiceItem[]> => {
  if (!items.length) return fail('Add at least one service item.');
  if (items.length > 100) return fail('A plan can have at most 100 services.');
  if (new Set(items.map(item => item.id.trim())).size !== items.length || items.some(item => !item.id.trim())) return fail('Service items must have unique identities.');
  if (items.some(item => !item.name.trim() || !item.unit.trim() || item.name.length > 160 || item.unit.length > 80)) return fail('Every service item needs a name and unit.');
  if (items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 400)) return fail('Each service needs a quantity from 1 to 400.');
  if (items.some(item => !Number.isSafeInteger(item.unitPriceMinor) || item.unitPriceMinor < 0)) return fail('Unit prices must be non-negative.');
  if (items.reduce((sum, item) => sum + item.quantity, 0) > 400) return fail('A month can have at most 400 deliveries.');
  return { ok: true, value: items.map(item => ({ ...item, name: item.name.trim(), unit: item.unit.trim(), platforms: item.platforms || [] })) };
};

export const checkPlanPricing = (pricing: PlanPricing): string | undefined => {
  if (!['none', 'percent', 'fixed'].includes(pricing.discountType)) return 'Choose a valid discount type.';
  if (!Number.isSafeInteger(pricing.discountValue) || pricing.discountValue < 0 || (pricing.discountType === 'percent' && pricing.discountValue > 10_000)) return 'Choose a valid discount.';
  if (!Number.isInteger(pricing.taxRateBps) || pricing.taxRateBps < 0 || pricing.taxRateBps > 10_000) return 'Choose a tax rate from 0 to 100%.';
  return undefined;
};

export const isDeliveryStarted = (delivery: Deliverable, tasks: readonly Task[]) => (
  delivery.status !== 'Planned'
  || delivery.taskIds.length > 0
  || delivery.attachments.length > 0
  || tasks.some(task => task.deliverableId === delivery.id)
);

export const hasActivePayment = (payments: readonly ServiceCyclePayment[], cycleIds: ReadonlySet<string>) => (
  payments.some(payment => cycleIds.has(payment.cycleId) && !payment.voidedAt)
);

/** A blank service for the edit and add-on forms. */
export const newServiceItem = (prefix = 'SI'): ServiceItem => ({
  id: `${prefix}-${crypto.randomUUID().replace(/-/g, '')}`,
  name: '',
  platforms: [],
  unit: '',
  quantity: 1,
  unitPriceMinor: 0,
});

/** Gives a month a new list of services and price, as the server's aitask_set_month_services does. */
export const setMonthServices = <S extends PlanEditState>(state: S, cycleId: string, items: ServiceItem[], pricing: PlanPricing, now: string, allowClosed = false): Result<S> => {
  const cycle = state.serviceCycles.find(item => item.id === cycleId);
  if (!cycle) return fail('Month not found.');
  if (cycle.status !== 'Draft' && cycle.status !== 'Published' && !(allowClosed && cycle.status === 'Completed')) return fail('Only an open month can change its services. Reopen it first.');
  // Only services that are removed or get a new quantity change their deliveries.
  const quantity = new Map(items.map(item => [item.id, item.quantity]));
  const oldQuantity = new Map(cycle.serviceItems.map(item => [item.id, item.quantity]));
  const changed = (serviceItemId: string) => oldQuantity.has(serviceItemId) && quantity.get(serviceItemId) !== oldQuantity.get(serviceItemId);
  const monthDeliveries = state.deliverables.filter(item => item.cycleId === cycleId)
    .sort((left, right) => left.serviceItemId.localeCompare(right.serviceItemId) || left.sequence - right.sequence);
  const removed = monthDeliveries.filter(item => changed(item.serviceItemId) && item.sequence > (quantity.get(item.serviceItemId) || 0));
  const started = removed.find(item => isDeliveryStarted(item, state.tasks));
  if (started) return fail(`Delivery "${started.title}" already has work, so its service and quantity must stay. Lower the quantity only for deliveries not started.`);
  const removedIds = new Set(removed.map(item => item.id));
  let deliverables = state.deliverables.filter(item => !removedIds.has(item.id));

  for (const item of items) {
    const before = cycle.serviceItems.find(value => value.id === item.id);
    const hasWorkflowTasks = state.tasks.some(task => task.generatedFromDeliverable
      && deliverables.some(delivery => delivery.id === task.deliverableId && delivery.cycleId === cycleId && delivery.serviceItemId === item.id));
    if (before && hasWorkflowTasks && JSON.stringify(before.workflow ?? null) !== JSON.stringify(item.workflow ?? null)) {
      return fail(`"${item.name}" already has workflow tasks this month, so its task workflow must stay.`);
    }
    if (before && before.name !== item.name) {
      deliverables = deliverables.map(delivery => delivery.cycleId === cycleId && delivery.serviceItemId === item.id && delivery.title === `${before.name} ${delivery.sequence}`
        ? { ...delivery, title: `${item.name} ${delivery.sequence}`, updatedAt: now } : delivery);
    }
    if (before && before.quantity === item.quantity) continue;
    const highest = deliverables.filter(delivery => delivery.cycleId === cycleId && delivery.serviceItemId === item.id)
      .reduce((max, delivery) => Math.max(max, delivery.sequence), before ? Math.min(before.quantity, item.quantity) : 0);
    for (let slot = highest + 1; slot <= item.quantity; slot += 1) {
      deliverables = [...deliverables, {
        id: `DL-${crypto.randomUUID().replace(/-/g, '')}`,
        clientId: cycle.clientId,
        clientName: cycle.clientName,
        planId: cycle.planId,
        cycleId,
        serviceItemId: item.id,
        sequence: slot,
        title: `${item.name} ${slot}`,
        status: 'Planned',
        taskIds: [],
        attachments: [],
        createdAt: now,
        updatedAt: now,
      }];
    }
  }

  const discountValue = pricing.discountType === 'none' ? 0 : pricing.discountValue;
  const snapshotId = cycle.pricingSnapshotId || `PRICE-${crypto.randomUUID().replace(/-/g, '')}`;
  const existing = state.servicePricingSnapshots.find(item => item.id === snapshotId);
  const snapshot = { ...makePricingSnapshot({ id: snapshotId, clientId: cycle.clientId, parentType: 'service_cycle', parentId: cycleId, items, discountType: pricing.discountType, discountValue, taxRateBps: pricing.taxRateBps, now }), createdAt: existing?.createdAt || now };
  return {
    ok: true,
    value: {
      ...state,
      deliverables,
      serviceCycles: state.serviceCycles.map(item => item.id === cycleId
        ? { ...item, serviceItems: items, discountType: pricing.discountType, discountValue, taxRateBps: pricing.taxRateBps, pricingSnapshotId: snapshotId, updatedAt: now } : item),
      servicePricingSnapshots: existing
        ? state.servicePricingSnapshots.map(item => item.id === snapshotId ? snapshot : item)
        : [...state.servicePricingSnapshots, snapshot],
    },
  };
};

/** The month a plan edit applies to: the open month running today, else the next open one. */
export const monthForPlanEdit = (cycles: readonly ServiceCycle[], planId: string, today: string) => cycles
  .filter(cycle => cycle.planId === planId && (cycle.status === 'Draft' || cycle.status === 'Published') && cycle.periodEnd >= today)
  .sort((left, right) => Number(left.periodStart > today) - Number(right.periodStart > today) || left.periodStart.localeCompare(right.periodStart))[0];

const writePlanPricing = (snapshots: ServicePricingSnapshot[], plan: ClientServicePlan, items: ServiceItem[], pricing: PlanPricing, now: string) => {
  const existing = snapshots.find(item => item.parentType === 'client_plan' && item.parentId === plan.id);
  const snapshot = { ...makePricingSnapshot({ id: existing?.id || `PRICE-${crypto.randomUUID().replace(/-/g, '')}`, clientId: plan.clientId, parentType: 'client_plan', parentId: plan.id, items, discountType: pricing.discountType, discountValue: pricing.discountType === 'none' ? 0 : pricing.discountValue, taxRateBps: pricing.taxRateBps, now }), createdAt: existing?.createdAt || now };
  return existing ? snapshots.map(item => item.id === existing.id ? snapshot : item) : [...snapshots, snapshot];
};

export const MONTH_CHANGED_MESSAGE = 'This month was changed by someone else while you had it open. Close this window and open it again to see the latest.';
export const PLAN_CHANGED_MESSAGE = 'This plan was changed by someone else while you had it open. Close this window and open it again to see the latest.';

/** True when a record's services or price are no longer what the edit window opened with, nor what it is saving. */
export const termsChangedElsewhere = (opened: PlanPricing & { serviceItems: ServiceItem[] }, saved: (PlanPricing & { serviceItems: ServiceItem[] }) | undefined, edit: PlanPricing & { serviceItems: ServiceItem[] }) => {
  if (!saved) return false;
  const key = (value: PlanPricing & { serviceItems: ServiceItem[] }) => JSON.stringify([value.serviceItems, value.discountType, value.discountValue, value.taxRateBps]);
  return key(saved) !== key(opened) && key(saved) !== key(edit);
};

/** True once a month was given services or a price of its own; its one-off add-ons do not count. */
export const monthHasOwnTerms = (month: ServiceCycle, plan: ClientServicePlan) => {
  const terms = (value: ServiceCycle | ClientServicePlan) => JSON.stringify([value.serviceItems.filter(item => !item.oneOff), value.discountType, value.discountValue, value.taxRateBps]);
  return terms(month) !== terms(plan);
};

export type RunningPlanEdit = PlanPricing & { name: string; serviceItems: ServiceItem[] };
export type RunningPlanEditOutcome = { month: 'updated' | 'paid' | 'kept' | 'none'; monthId?: string; nextPlan: 'kept' | 'none' };

/** Edits a running plan from this month, as aitask_edit_running_plan does. */
export const editRunningPlan = <S extends PlanEditState>(state: S, planId: string, edit: RunningPlanEdit, today: string, now: string): Result<{ state: S; outcome: RunningPlanEditOutcome }> => {
  const plan = state.clientPlans.find(item => item.id === planId);
  if (!plan) return fail('Plan not found.');
  if (plan.status !== 'Active') return fail('Only a running plan can be edited here. Edit a draft plan from its details.');
  if (!edit.name.trim() || edit.name.length > 160) return fail('Give the plan a name.');
  const cleaned = cleanServiceItems(edit.serviceItems);
  if (!cleaned.ok) return fail(cleaned.error ?? '');
  const pricingError = checkPlanPricing(edit);
  if (pricingError) return fail(pricingError);
  const items = cleaned.value.map(item => { const copy = { ...item }; delete copy.oneOff; return copy; });
  const pricing: PlanPricing = { discountType: edit.discountType, discountValue: edit.discountType === 'none' ? 0 : edit.discountValue, taxRateBps: edit.taxRateBps };

  // Next month's plan is its own plan: this edit never changes it.
  const nextPlan: RunningPlanEditOutcome['nextPlan'] = state.clientPlans.some(item => item.status === 'Draft' && item.supersedesPlanId === planId) ? 'kept' : 'none';
  const next: S = {
    ...state,
    clientPlans: state.clientPlans.map(item => item.id === planId ? { ...item, name: edit.name.trim(), serviceItems: items, ...pricing, updatedAt: now } : item),
    servicePricingSnapshots: writePlanPricing(state.servicePricingSnapshots, plan, items, pricing, now),
  };

  const month = monthForPlanEdit(state.serviceCycles, planId, today);
  if (!month) return { ok: true, value: { state: next, outcome: { month: 'none', nextPlan } } };
  if (hasActivePayment(state.serviceCyclePayments, new Set([month.id]))) {
    return { ok: true, value: { state: next, outcome: { month: 'paid', monthId: month.id, nextPlan } } };
  }
  if (monthHasOwnTerms(month, plan)) {
    return { ok: true, value: { state: next, outcome: { month: 'kept', monthId: month.id, nextPlan } } };
  }
  const monthItems = cleanServiceItems([...items, ...month.serviceItems.filter(item => item.oneOff)]);
  if (!monthItems.ok) return fail(monthItems.error ?? '');
  const updated = setMonthServices(next, month.id, monthItems.value, pricing, now);
  if (!updated.ok) return fail(updated.error ?? '');
  return { ok: true, value: { state: updated.value, outcome: { month: 'updated', monthId: month.id, nextPlan } } };
};

/** Changes one month's services and price, as aitask_edit_month_services does. The plan and the other months stay as they are. */
export const editMonthServices = <S extends PlanEditState>(state: S, cycleId: string, items: ServiceItem[], pricing: PlanPricing, now: string): Result<S> => {
  const cycle = state.serviceCycles.find(value => value.id === cycleId);
  if (!cycle) return fail('Month not found.');
  if (cycle.status === 'Cancelled') return fail('This month has been removed.');
  if (hasActivePayment(state.serviceCyclePayments, new Set([cycleId]))) return fail(MONTH_PAID_MESSAGE);
  const cleaned = cleanServiceItems(items);
  if (!cleaned.ok) return fail(cleaned.error ?? '');
  const pricingError = checkPlanPricing(pricing);
  if (pricingError) return fail(pricingError);
  const updated = setMonthServices(state, cycleId, cleaned.value, pricing, now, true);
  if (!updated.ok || cycle.status !== 'Completed') return updated;
  // A closed month that gains a delivery is open again, as the database does.
  const open = updated.value.deliverables.some(item => item.cycleId === cycleId && item.status !== 'Delivered');
  return open ? { ok: true, value: { ...updated.value, serviceCycles: updated.value.serviceCycles.map(item => item.id === cycleId ? { ...item, status: 'Published' } : item) } } : updated;
};

export const addMonthAddon = <S extends PlanEditState>(state: S, cycleId: string, item: ServiceItem, now: string): Result<S> => {
  const cycle = state.serviceCycles.find(value => value.id === cycleId);
  if (!cycle) return fail('Month not found.');
  const items = cleanServiceItems([...cycle.serviceItems, { ...item, oneOff: true }]);
  if (!items.ok) return fail(items.error ?? '');
  return setMonthServices(state, cycleId, items.value, cycle, now);
};

export const removeMonthAddon = <S extends PlanEditState>(state: S, cycleId: string, itemId: string, now: string): Result<S> => {
  const cycle = state.serviceCycles.find(value => value.id === cycleId);
  if (!cycle) return fail('Month not found.');
  if (!cycle.serviceItems.some(item => item.id === itemId && item.oneOff)) return fail('Only an add-on can be removed from a month.');
  const items = cycle.serviceItems.filter(item => item.id !== itemId);
  if (!items.length) return fail('A month needs at least one service.');
  return setMonthServices(state, cycleId, items, cycle, now);
};

/**
 * The plans deleted with this one: the plan itself, and any next-month plan
 * copied from it that has not started (a draft). Earlier versions stay.
 */
export const planDeletionPlans = (plans: readonly ClientServicePlan[], planId: string) => {
  const ids = new Set([planId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const plan of plans) {
      if (!ids.has(plan.id) && plan.status === 'Draft' && plan.supersedesPlanId && ids.has(plan.supersedesPlanId)) { ids.add(plan.id); grew = true; }
    }
  }
  return ids;
};

/** What deleting a plan takes with it, and whether it may be deleted. */
export const planDeletionScope = (state: PlanEditState, planId: string) => {
  const plans = planDeletionPlans(state.clientPlans, planId);
  const cycleIds = new Set(state.serviceCycles.filter(cycle => plans.has(cycle.planId)).map(cycle => cycle.id));
  return {
    plans,
    cycleIds,
    months: cycleIds.size,
    deliveries: state.deliverables.filter(item => cycleIds.has(item.cycleId)).length,
    tasks: state.tasks.filter(task => task.serviceCycleId && cycleIds.has(task.serviceCycleId)).length,
    paid: hasActivePayment(state.serviceCyclePayments, cycleIds),
  };
};

/** Removes a plan, its unstarted next-month plan, their months, deliveries and month comments from the local workspace. */
export const deleteClientPlan = <S extends PlanEditState>(state: S, planId: string): Result<S> => {
  if (!state.clientPlans.some(plan => plan.id === planId)) return fail('Plan not found.');
  const scope = planDeletionScope(state, planId);
  if (scope.paid) return fail('This plan has a payment recorded. Void its payments before deleting the plan.');
  return {
    ok: true,
    value: {
      ...state,
      clientPlans: state.clientPlans.filter(plan => !scope.plans.has(plan.id)),
      serviceCycles: state.serviceCycles.filter(cycle => !scope.cycleIds.has(cycle.id)),
      deliverables: state.deliverables.filter(item => !scope.cycleIds.has(item.cycleId)),
      cycleComments: state.cycleComments.filter(item => !scope.cycleIds.has(item.cycleId)),
      servicePricingSnapshots: state.servicePricingSnapshots.filter(item => !scope.cycleIds.has(item.parentId) && !scope.plans.has(item.parentId)),
    },
  };
};
