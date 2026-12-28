import { describe, expect, it } from 'vitest';
import type { ClientServicePlan, Deliverable, ServiceCycle, ServiceItem } from '../types';
import { addMonthAddon, deleteClientPlan, editMonthServices, editRunningPlan, planDeletionScope, removeMonthAddon, type PlanEditState, termsChangedElsewhere } from './planEdits';

const now = '2026-12-14T00:00:00.000Z';
const reel: ServiceItem = { id: 'reel', name: 'Reel', unit: 'video', quantity: 2, unitPriceMinor: 50_000, platforms: ['IG'] };
const plan = (patch: Partial<ClientServicePlan> = {}): ClientServicePlan => ({
  id: 'plan', clientId: 'co', clientName: 'Co', name: 'RM3000', origin: 'manual' as ClientServicePlan['origin'], revision: 1, status: 'Active', currency: 'MYR',
  serviceItems: [reel], discountType: 'none', discountValue: 0, taxRateBps: 0, startDate: '2026-11-01', billingDay: 1,
  createdBy: 'pm', createdAt: now, updatedAt: now, ...patch,
});
const month = (id: string, start: string, end: string, patch: Partial<ServiceCycle> = {}): ServiceCycle => ({
  id, clientId: 'co', clientName: 'Co', planId: 'plan', planRevision: 1, periodStart: start, periodEnd: end, status: 'Published', currency: 'MYR',
  serviceItems: [reel], discountType: 'none', discountValue: 0, taxRateBps: 0, pricingSnapshotId: `price-${id}`, createdAt: now, updatedAt: now, ...patch,
});
const delivery = (id: string, cycleId: string, sequence: number, patch: Partial<Deliverable> = {}): Deliverable => ({
  id, clientId: 'co', clientName: 'Co', planId: 'plan', cycleId, serviceItemId: 'reel', sequence, title: `Reel ${sequence}`, status: 'Planned',
  taskIds: [], attachments: [], createdAt: now, updatedAt: now, ...patch,
});
const state = (patch: Partial<PlanEditState> = {}): PlanEditState => ({
  clientPlans: [plan()],
  serviceCycles: [month('nov', '2026-11-01', '2026-11-30', { status: 'Completed' }), month('dec', '2026-12-01', '2026-12-31')],
  deliverables: [delivery('d1', 'dec', 1, { status: 'In Progress' }), delivery('d2', 'dec', 2)],
  cycleComments: [],
  servicePricingSnapshots: [],
  serviceCyclePayments: [],
  tasks: [],
  ...patch,
});
const titles = (value: PlanEditState, cycleId: string) => value.deliverables.filter(item => item.cycleId === cycleId).map(item => item.title).sort();

describe('editing a running plan from this month', () => {
  it('updates the plan and this month, adds deliveries and recomputes the price', () => {
    const result = editRunningPlan(state(), 'plan', {
      name: 'RM4000', serviceItems: [{ ...reel, quantity: 3 }, { id: 'post', name: 'Post', unit: 'post', quantity: 1, unitPriceMinor: 20_000, platforms: [] }],
      discountType: 'percent', discountValue: 1000, taxRateBps: 0,
    }, '2026-12-14', now);
    expect(result.ok).toBe(true);
    const next = result.value!.state;
    expect(result.value!.outcome).toMatchObject({ month: 'updated', monthId: 'dec' });
    expect(next.clientPlans[0].name).toBe('RM4000');
    expect(titles(next, 'dec')).toEqual(['Post 1', 'Reel 1', 'Reel 2', 'Reel 3']);
    expect(next.servicePricingSnapshots.find(item => item.parentId === 'dec')?.totalMinor).toBe(153_000);
    expect(next.serviceCycles.find(item => item.id === 'nov')?.serviceItems[0].quantity).toBe(2);
  });

  it('refuses to remove a delivery that has work', () => {
    const result = editRunningPlan(state(), 'plan', { name: 'RM3000', serviceItems: [{ ...reel, id: 'other', name: 'Other' }], discountType: 'none', discountValue: 0, taxRateBps: 0 }, '2026-12-14', now);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('Delivery "Reel 1" already has work') });
  });

  it('removes only unstarted deliveries when the quantity drops', () => {
    const result = editRunningPlan(state(), 'plan', { name: 'RM3000', serviceItems: [{ ...reel, quantity: 1 }], discountType: 'none', discountValue: 0, taxRateBps: 0 }, '2026-12-14', now);
    expect(titles(result.value!.state, 'dec')).toEqual(['Reel 1']);
  });

  it('leaves a paid month at its price', () => {
    const result = editRunningPlan(state({ serviceCyclePayments: [{ id: 'pay', cycleId: 'dec', clientId: 'co', amountMinor: 100, paymentDate: '2026-12-02', createdBy: 'pm', createdAt: now }] }), 'plan',
      { name: 'RM3000', serviceItems: [{ ...reel, quantity: 3 }], discountType: 'none', discountValue: 0, taxRateBps: 0 }, '2026-12-14', now);
    expect(result.value!.outcome.month).toBe('paid');
    expect(titles(result.value!.state, 'dec')).toEqual(['Reel 1', 'Reel 2']);
    expect(result.value!.state.clientPlans[0].serviceItems[0].quantity).toBe(3);
  });

  it('keeps the month’s add-ons', () => {
    const added = addMonthAddon(state(), 'dec', { id: 'extra', name: 'Event', unit: 'event', quantity: 1, unitPriceMinor: 30_000, platforms: [] }, now);
    const edited = editRunningPlan(added.value!, 'plan', { name: 'RM3000', serviceItems: [reel], discountType: 'none', discountValue: 0, taxRateBps: 0 }, '2026-12-14', now);
    const items = edited.value!.state.serviceCycles.find(item => item.id === 'dec')!.serviceItems;
    expect(items.map(item => [item.id, Boolean(item.oneOff)])).toEqual([['reel', false], ['extra', true]]);
    expect(edited.value!.state.clientPlans[0].serviceItems.some(item => item.id === 'extra')).toBe(false);
  });
});

describe('each month keeps its own services and price', () => {
  const none = { discountType: 'none' as const, discountValue: 0, taxRateBps: 0 };
  const total = (value: PlanEditState, id: string) => value.servicePricingSnapshots.find(item => item.parentId === id)?.totalMinor;

  it('changes one closed month without touching the plan or the running month', () => {
    const before = state();
    const result = editMonthServices(before, 'nov', [{ ...reel, unitPriceMinor: 86_400 }], none, now);
    expect(total(result.value!, 'nov')).toBe(172_800);
    expect(result.value!.serviceCycles.find(item => item.id === 'dec')).toBe(before.serviceCycles[1]);
    expect(result.value!.clientPlans).toBe(before.clientPlans);
    expect(total(result.value!, 'dec')).toBeUndefined();
  });

  it('opens a closed month again when it gains a delivery', () => {
    const result = editMonthServices(state(), 'nov', [reel, { ...reel, id: 'post', name: 'Post', quantity: 1 }], none, now);
    expect(titles(result.value!, 'nov')).toEqual(['Post 1']);
    expect(result.value!.serviceCycles.find(item => item.id === 'nov')?.status).toBe('Published');
  });

  it('is refused for a month with a payment', () => {
    const paid = state({ serviceCyclePayments: [{ id: 'pay', cycleId: 'nov', clientId: 'co', amountMinor: 100, paymentDate: '2026-12-02', createdBy: 'pm', createdAt: now }] });
    expect(editMonthServices(paid, 'nov', [reel], none, now)).toMatchObject({ ok: false, error: expect.stringContaining('has a payment recorded') });
  });

  it('a later plan edit leaves a month with its own price alone', () => {
    const own = editMonthServices(state(), 'dec', [{ ...reel, unitPriceMinor: 70_000 }], none, now).value!;
    const edited = editRunningPlan(own, 'plan', { name: 'RM3000', serviceItems: [{ ...reel, unitPriceMinor: 10_000 }], ...none }, '2026-12-14', now);
    expect(edited.value!.outcome.month).toBe('kept');
    expect(total(edited.value!.state, 'dec')).toBe(140_000);
    expect(total(edited.value!.state, 'plan')).toBe(20_000);
  });

  it('a plan edit never rewrites next month’s plan, even an unchanged copy', () => {
    const next = plan({ id: 'next', status: 'Draft', supersedesPlanId: 'plan' });
    const edited = editRunningPlan(state({ clientPlans: [plan(), next] }), 'plan', { name: 'RM3000', serviceItems: [{ ...reel, unitPriceMinor: 10_000 }], ...none }, '2026-12-14', now);
    expect(edited.value!.outcome.nextPlan).toBe('kept');
    expect(edited.value!.state.clientPlans.find(item => item.id === 'next')).toBe(next);
  });
});

describe('two people editing at once', () => {
  const terms = (unitPriceMinor: number) => ({ serviceItems: [{ id: 'reel', name: 'Reel', platforms: [], unit: 'video', quantity: 1, unitPriceMinor }], discountType: 'none' as const, discountValue: 0, taxRateBps: 0 });

  it('stops a save over a change made while the window was open', () => {
    expect(termsChangedElsewhere(terms(100), terms(200), terms(300))).toBe(true);
    expect(termsChangedElsewhere(terms(100), terms(100), terms(300))).toBe(false);
    // The same edit already saved, after a lost reply.
    expect(termsChangedElsewhere(terms(100), terms(300), terms(300))).toBe(false);
  });
});

describe('month add-ons', () => {
  it('adds deliveries and price, and removes them again', () => {
    const added = addMonthAddon(state(), 'dec', { id: 'extra', name: 'Event', unit: 'event', quantity: 2, unitPriceMinor: 30_000, platforms: [] }, now);
    expect(titles(added.value!, 'dec')).toEqual(['Event 1', 'Event 2', 'Reel 1', 'Reel 2']);
    expect(added.value!.servicePricingSnapshots.find(item => item.parentId === 'dec')?.totalMinor).toBe(160_000);
    const removed = removeMonthAddon(added.value!, 'dec', 'extra', now);
    expect(titles(removed.value!, 'dec')).toEqual(['Reel 1', 'Reel 2']);
    expect(removeMonthAddon(removed.value!, 'dec', 'reel', now)).toMatchObject({ ok: false, error: 'Only an add-on can be removed from a month.' });
  });

  it('leaves the other services’ deliveries alone', () => {
    const short = state({ deliverables: [delivery('d1', 'dec', 1)] });
    const added = addMonthAddon(short, 'dec', { id: 'extra', name: 'Event', unit: 'event', quantity: 1, unitPriceMinor: 0, platforms: [] }, now);
    expect(titles(added.value!, 'dec')).toEqual(['Event 1', 'Reel 1']);
    const raised = editRunningPlan(short, 'plan', { name: 'RM3000', serviceItems: [{ ...reel, quantity: 3 }], discountType: 'none', discountValue: 0, taxRateBps: 0 }, '2026-12-14', now);
    expect(titles(raised.value!.state, 'dec')).toEqual(['Reel 1', 'Reel 3']);
  });

  it('is refused on a closed month', () => {
    expect(addMonthAddon(state(), 'nov', { id: 'x', name: 'X', unit: 'x', quantity: 1, unitPriceMinor: 0, platforms: [] }, now))
      .toMatchObject({ ok: false, error: 'Only an open month can change its services. Reopen it first.' });
  });
});

describe('deleting a plan', () => {
  it('removes only the chosen plan and its unstarted next-month plan; earlier versions stay', () => {
    const withRevision = state({ clientPlans: [
      plan({ status: 'Ended' }),
      plan({ id: 'rev', status: 'Active', supersedesPlanId: 'plan', revision: 2 }),
      plan({ id: 'next', status: 'Draft', supersedesPlanId: 'rev', revision: 3 }),
    ] });
    const scope = planDeletionScope(withRevision, 'rev');
    expect([...scope.plans].sort()).toEqual(['next', 'rev']);
    expect(scope).toMatchObject({ months: 0, deliveries: 0, paid: false });
    const result = deleteClientPlan(withRevision, 'rev');
    expect(result.value!.clientPlans.map(item => item.id)).toEqual(['plan']);
    expect(result.value!.serviceCycles).toEqual(withRevision.serviceCycles);
    expect(result.value!.deliverables).toEqual(withRevision.deliverables);
  });

  it('deletes only next month’s plan; the running plan and its months stay', () => {
    const withNext = state({ clientPlans: [
      plan({ status: 'Active' }),
      plan({ id: 'next', status: 'Draft', supersedesPlanId: 'plan', revision: 2 }),
    ] });
    const scope = planDeletionScope(withNext, 'next');
    expect([...scope.plans]).toEqual(['next']);
    expect(scope).toMatchObject({ months: 0, deliveries: 0, paid: false });
    const result = deleteClientPlan(withNext, 'next');
    expect(result.value!.clientPlans.map(item => [item.id, item.status])).toEqual([['plan', 'Active']]);
    expect(result.value!.serviceCycles).toEqual(withNext.serviceCycles);
  });

  it('removes the plan with its months and deliveries', () => {
    const result = deleteClientPlan(state(), 'plan');
    expect(result.value!.clientPlans).toEqual([]);
    expect(result.value!.serviceCycles).toEqual([]);
    expect(result.value!.deliverables).toEqual([]);
  });

  it('is not blocked by a payment on an earlier version', () => {
    const withRevision = state({
      clientPlans: [plan({ status: 'Ended' }), plan({ id: 'rev', status: 'Active', supersedesPlanId: 'plan', revision: 2 })],
      serviceCyclePayments: [{ id: 'pay', cycleId: 'nov', clientId: 'co', amountMinor: 100, paymentDate: '2026-11-02', createdBy: 'pm', createdAt: now }],
    });
    expect(deleteClientPlan(withRevision, 'rev').ok).toBe(true);
  });

  it('is refused while a payment is recorded', () => {
    const paid = state({ serviceCyclePayments: [{ id: 'pay', cycleId: 'nov', clientId: 'co', amountMinor: 100, paymentDate: '2026-11-02', createdBy: 'pm', createdAt: now }] });
    expect(deleteClientPlan(paid, 'plan')).toMatchObject({ ok: false, error: 'This plan has a payment recorded. Void its payments before deleting the plan.' });
  });
});
