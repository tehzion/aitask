import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClientServicePlan, User } from '../types';
import { canEditClientPlanDates, canManageClientPlans } from '../lib/access';
import { useStore } from './index';

const initialState = useStore.getState();

const pm: User = { id: 'pm-p', name: 'PM Plans', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const hod: User = { id: 'hod-p', name: 'HOD Plans', role: 'HOD', departments: ['Video Editor'], department: 'Video Editor' };
const staff: User = { id: 'staff-p', name: 'Staff Plans', role: 'Staff', departments: ['Video Editor'], department: 'Video Editor' };
const client: User = { id: 'client-p', name: 'Client Plans', role: 'Client', companyName: 'Plan Co', departments: ['Client'], department: 'Client' };

const plan = (status: ClientServicePlan['status'], id = `plan-${status}`): ClientServicePlan => ({
  id, clientId: 'plan-co', clientName: 'Plan Co', name: 'Monthly videos', status, revision: 1,
  startDate: '2026-10-01', billingDay: 1, contractEndDate: '2027-09-30', serviceItems: [],
  discountType: 'none', discountValue: 0, taxRateBps: 0, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
} as unknown as ClientServicePlan);

const seed = (user: User) => useStore.setState({
  ...initialState,
  currentUser: user,
  users: [pm, hod, staff, client],
  clients: [{ id: 'plan-co', clientName: 'Plan Co', createdBy: pm.id, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }],
  clientPlans: [plan('Active'), plan('Draft')],
  rolePermissions: [],
  backend: { ...initialState.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
}, true);

const saved = (id: string) => useStore.getState().clientPlans.find(item => item.id === id)!;

describe('plan dates for PMs and HODs', () => {
  beforeEach(() => seed(hod));
  afterEach(() => useStore.setState(initialState, true));

  it('lets a PM and an HOD change plan dates, but only a PM manage plans', () => {
    expect([pm, hod, staff, client].map(user => canEditClientPlanDates(user))).toEqual([true, true, false, false]);
    expect([pm, hod, staff, client].map(user => canManageClientPlans(user))).toEqual([true, false, false, false]);
  });

  it('lets the HOD move the dates of a running plan and nothing else', async () => {
    await expect(useStore.getState().changeClientPlanDates('plan-Active', { startDate: '2026-10-05', billingDay: 5, contractEndDate: '2027-10-04' }))
      .resolves.toEqual({ ok: true });
    expect(saved('plan-Active')).toMatchObject({ startDate: '2026-10-05', billingDay: 5, contractEndDate: '2027-10-04', name: 'Monthly videos', status: 'Active' });
  });

  it('keeps drafts and the full plan editor with the PM', async () => {
    await expect(useStore.getState().changeClientPlanDates('plan-Draft', { startDate: '2027-01-05', billingDay: 5 }))
      .resolves.toEqual({ ok: false, error: 'Edit the dates on the draft plan.' });
    expect(useStore.getState().updateActivePlanDates('plan-Active', { billingDay: 9 })).toEqual({ ok: false, error: 'You cannot edit client plans.' });
    expect(saved('plan-Active').billingDay).toBe(1);
  });

  it('refuses invalid dates without changing the plan', async () => {
    await expect(useStore.getState().changeClientPlanDates('plan-Active', { startDate: '2026-10-05', billingDay: 5, contractEndDate: '2026-09-01' }))
      .resolves.toEqual({ ok: false, error: 'Contract end date cannot be before the start date.' });
    expect(saved('plan-Active').startDate).toBe('2026-10-01');
  });

  it('refuses Staff and clients', async () => {
    for (const user of [staff, client]) {
      seed(user);
      await expect(useStore.getState().changeClientPlanDates('plan-Active', { startDate: '2026-10-05', billingDay: 5 }))
        .resolves.toEqual({ ok: false, error: 'Only a Project Manager or HOD can change plan dates.' });
    }
  });
});
