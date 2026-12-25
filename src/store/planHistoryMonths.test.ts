import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../types';
import { useStore } from './index';

const initial = useStore.getState();
const pm: User = { id: 'months-pm', name: 'Months PM', role: 'Project Manager', department: 'Management', departments: ['Management'] };
const hod: User = { id: 'months-hod', name: 'Months HOD', role: 'HOD', department: 'Video Editor', departments: ['Video Editor'] };
const staff: User = { id: 'months-staff', name: 'Months Staff', role: 'Staff', department: 'Video Editor', departments: ['Video Editor'] };
// Noon in Malaysia, the business calendar, whatever timezone the computer uses.
const setDay = (year: number, month: number, day: number) => vi.setSystemTime(new Date(Date.UTC(year, month - 1, day, 4)));

/** A plan with two months, 1 Nov and 1 Dec, the way the client's RM3000 plan looked. */
const twoMonths = () => {
  const created = useStore.getState().createClientWithPlan({
    clientName: 'Months Company', planName: 'RM3000 package', origin: 'custom', startDate: '2026-11-01', billingDay: 1,
    serviceItems: [{ id: 'months-service', name: 'Management', platforms: [], unit: 'month', quantity: 1, unitPriceMinor: 300000 }],
    discountType: 'none', discountValue: 0, taxRateBps: 0,
  });
  expect(created.ok).toBe(true);
  const planId = created.planId!;
  expect(useStore.getState().activateClientPlan(planId).ok).toBe(true);
  const revision = useStore.getState().createClientPlanRevision(planId);
  const draft = useStore.getState().clientPlans.find(item => item.id === revision.planId)!;
  expect(useStore.getState().scheduleClientPlanRevision(revision.planId!, draft.startDate).ok).toBe(true);
  setDay(2026, 12, 3);
  useStore.getState().generateDueLocalServiceCycles();
  const [november, december] = [...useStore.getState().serviceCycles].sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  expect(november).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-11-30' });
  expect(december).toMatchObject({ periodStart: '2026-12-01', periodEnd: '2026-12-31' });
  useStore.setState(state => ({ serviceCycles: state.serviceCycles.map(item => ({ ...item, status: 'Published', publishedAt: '2026-11-01T00:00:00Z' })) }));
  return { november, december, revisionId: revision.planId! };
};

beforeEach(() => {
  vi.useFakeTimers(); setDay(2026, 10, 20);
  useStore.setState({ ...initial, currentUser: pm, users: [pm, staff], clients: [], projects: [], tasks: [], clientPlans: [], serviceCycles: [], deliverables: [], cycleComments: [], serviceCyclePayments: [], servicePricingSnapshots: [], rolePermissions: [],
    backend: { ...initial.backend, mode: 'local', status: 'local', isLoading: false, hasLocalChanges: false, pendingMutations: 0 } }, true);
});
afterEach(() => { useStore.setState(initial, true); vi.useRealTimers(); });

describe('Plan History months', () => {
  it('locks a past month for an HOD 7 days after it ends; a PM can still edit it', async () => {
    const { november, december } = twoMonths();
    useStore.setState({ currentUser: hod, users: [pm, staff, hod] });
    setDay(2026, 12, 7);
    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-11-02', '2026-11-30')).toEqual({ ok: true });

    setDay(2026, 12, 8);
    const locked = { ok: false, error: expect.stringContaining('more than 7 days ago') };
    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-11-03', '2026-11-30')).toMatchObject(locked);
    expect(await useStore.getState().removeServiceMonth(november.id)).toMatchObject(locked);
    // Nor can December's work move into the locked November.
    expect(await useStore.getState().removeServiceMonth(december.id, november.id)).toMatchObject(locked);
    expect(useStore.getState().serviceCycles.find(item => item.id === december.id)?.status).not.toBe('Cancelled');
    expect(useStore.getState().serviceCycles.find(item => item.id === november.id)?.periodStart).toBe('2026-11-02');

    setDay(2027, 3, 1);
    useStore.setState({ currentUser: pm });
    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-11-01', '2026-11-30')).toEqual({ ok: true });
    expect(await useStore.getState().addMonthAddon(november.id, { id: 'late-addon', name: 'Extra reel', platforms: [], unit: 'video', quantity: 1, unitPriceMinor: 10000 })).toEqual({ ok: true });
  });

  it('removes a month, moving its deliveries to the month kept, then stretches the kept month', async () => {
    const { november, december, revisionId } = twoMonths();
    const decemberDeliveries = useStore.getState().deliverables.filter(item => item.cycleId === december.id).map(item => item.id);
    expect(decemberDeliveries.length).toBeGreaterThan(0);

    expect(await useStore.getState().removeServiceMonth(december.id)).toMatchObject({ ok: false, error: expect.stringContaining('Choose the month') });
    expect(await useStore.getState().removeServiceMonth(december.id, november.id)).toEqual({ ok: true });
    let state = useStore.getState();
    expect(state.serviceCycles.find(item => item.id === december.id)?.status).toBe('Cancelled');
    decemberDeliveries.forEach(id => expect(state.deliverables.find(item => item.id === id)?.cycleId).toBe(november.id));
    expect(state.clientPlans.find(item => item.id === revisionId)?.nextCycleStart).toBe('2026-12-01');

    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-11-01', '2026-12-31')).toEqual({ ok: true });
    state = useStore.getState();
    expect(state.serviceCycles.find(item => item.id === november.id)).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-12-31', serviceItems: november.serviceItems });
    expect(state.clientPlans.find(item => item.id === revisionId)?.nextCycleStart).toBe('2027-01-01');
  });

  it('refuses dates that overlap another month, or end before they start', async () => {
    const { november } = twoMonths();
    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-11-01', '2026-12-05')).toMatchObject({ ok: false, error: expect.stringContaining('overlap') });
    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-11-10', '2026-11-01')).toMatchObject({ ok: false, error: 'The month cannot end before it starts.' });
    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-10-25', '2026-11-30')).toEqual({ ok: true });
  });

  it('keeps a month that has a payment recorded', async () => {
    const { november, december } = twoMonths();
    useStore.setState({ serviceCyclePayments: [{ id: 'pay-1', cycleId: december.id, clientId: december.clientId, amountMinor: 1000, paymentDate: '2026-12-02', createdBy: pm.id, createdAt: '2026-12-02T00:00:00Z' }] });
    expect(await useStore.getState().removeServiceMonth(december.id, november.id)).toMatchObject({ ok: false, error: expect.stringContaining('payment recorded') });
    expect(useStore.getState().serviceCycles.find(item => item.id === december.id)?.status).toBe('Published');
  });

  it('leaves months to the PM and HOD', async () => {
    const { november, december } = twoMonths();
    useStore.setState({ currentUser: staff });
    expect(await useStore.getState().removeServiceMonth(december.id, november.id)).toMatchObject({ ok: false, error: 'Only a Project Manager or HOD can change months in Plan History.' });
    expect(await useStore.getState().updateServiceMonthDates(november.id, '2026-11-01', '2026-11-29')).toMatchObject({ ok: false });
  });
});
