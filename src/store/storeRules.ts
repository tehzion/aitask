// Small rules shared by the store and its parts. No state is kept here.
import type { AppNotification, ClientServicePlan, Department, ServiceCycle, ServiceCycleStatus } from '../types';
import { DEPARTMENTS } from '../lib/departments';
import { canOpenServiceClient, isBossKoo } from '../lib/access';
import { addDays } from '../lib/serviceManagement';
import { enrichNotificationMetadata } from '../modules/notifications/services/notificationCenter';
import type { NotificationDraft, StoreState } from './index';

export const nowId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export const pendingMutationMessage = 'Changes are temporarily unavailable while AiTask resolves a pending save or completes a system update.';

export const allowedDepartments = new Set<Department>(DEPARTMENTS);

export const normalizeClientKey = (value?: string | null) => value?.trim().toLowerCase() || '';

export const isValidIsoDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export const recordLocalPlanDateActivity = (state: StoreState, before: ClientServicePlan, next: ClientServicePlan) => {
  if (state.backend.mode !== 'local' || !state.currentUser) return next;
  const changes = (['startDate', 'billingDay', 'contractEndDate'] as const).flatMap(field => {
    const previous = before[field];
    const updated = next[field];
    return (previous ?? '') === (updated ?? '') ? [] : [{
      field,
      before: previous == null || previous === '' ? null : String(previous),
      after: updated == null || updated === '' ? null : String(updated),
    }];
  });
  if (!changes.length) return next;
  return { ...next, localDateActivity: [{
    id: nowId('PLAN-DATE'),
    planName: next.name,
    actorName: state.currentUser.name,
    occurredAt: next.updatedAt,
    changes,
  }, ...(before.localDateActivity || [])] };
};

export const cleanProfileText = (value?: string, maxLength = 5000) => value?.trim().slice(0, maxLength) || undefined;

// Capabilities authorize an operation; PM ownership authorizes its target.
// Recheck current scope at the mutation boundary, including after an owner transfer.
export const isServiceClientInScope = (state: Pick<StoreState, 'currentUser' | 'clients' | 'tasks' | 'projects' | 'rolePermissions'>, clientId: string) => {
  const actor = state.currentUser;
  if (!actor) return false;
  if (isBossKoo(actor) || actor.role !== 'Project Manager') return true;
  const client = state.clients.find(item => item.id === clientId);
  if (!client) return false;
  // Authorize the exact record by id. When the company has an owner, a matching
  // name must never widen the portfolio: a duplicate "Acme" owned by another PM
  // is out of scope unless this PM participates via work bound to this clientId.
  if (client.createdBy) {
    if (client.createdBy === actor.id) return true;
    return state.tasks.some(task => task.clientId === clientId && (task.createdBy === actor.id || task.assignedTo === actor.id))
      || state.projects.some(project => project.clientId === clientId && project.createdBy === actor.id);
  }
  // Legacy/discovered records carry no owner, so fall back to the name-based check.
  return canOpenServiceClient(actor, client.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, client.id);
};

export const serviceClientScopeError = 'This company is outside your portfolio.';

/** A plan and its revisions (linked by supersedesPlanId) form one line of months. */
export const planLineage = (plans: ClientServicePlan[], planId: string) => {
  const ids = new Set([planId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const plan of plans) {
      const linked = ids.has(plan.id) || Boolean(plan.supersedesPlanId && ids.has(plan.supersedesPlanId));
      if (!linked) continue;
      for (const id of [plan.id, plan.supersedesPlanId]) if (id && !ids.has(id)) { ids.add(id); grew = true; }
    }
  }
  return ids;
};

/** After a month changes, the running plan continues the day after its last month. */
export const realignNextMonth = <T extends { clientPlans: ClientServicePlan[]; serviceCycles: ServiceCycle[] }>(state: T, planId: string): T => {
  const lineage = planLineage(state.clientPlans, planId);
  const last = state.serviceCycles
    .filter(item => lineage.has(item.planId) && item.status !== 'Cancelled')
    .reduce((latest, item) => item.periodEnd > latest ? item.periodEnd : latest, '');
  if (!last) return state;
  const next = addDays(last, 1);
  return {
    ...state,
    clientPlans: state.clientPlans.map(plan => lineage.has(plan.id) && plan.status === 'Active' && plan.nextCycleStart !== next ? { ...plan, nextCycleStart: next } : plan),
  };
};

export const checkServiceMonthDates = (
  state: Pick<StoreState, 'serviceCycles' | 'clientPlans' | 'currentUser' | 'clients' | 'tasks' | 'projects' | 'rolePermissions'>,
  cycleId: string, periodStart: string, periodEnd: string,
): { ok: true; cycle: ServiceCycle } | { ok: false; error: string } => {
  const cycle = state.serviceCycles.find(item => item.id === cycleId);
  if (!cycle) return { ok: false, error: 'Cycle not found.' };
  if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
  if (cycle.status === 'Cancelled') return { ok: false, error: 'This month has been removed.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) return { ok: false, error: 'Choose a valid start and end date for this month.' };
  if (periodEnd < periodStart) return { ok: false, error: 'The month cannot end before it starts.' };
  if (addDays(periodStart, 366) < periodEnd) return { ok: false, error: 'A month can cover at most one year.' };
  const lineage = planLineage(state.clientPlans, cycle.planId);
  const overlaps = state.serviceCycles.some(item => item.id !== cycleId && lineage.has(item.planId) && item.status !== 'Cancelled'
    && item.periodStart <= periodEnd && item.periodEnd >= periodStart);
  if (overlaps) return { ok: false, error: 'These dates overlap another month of this plan. Change or remove that month first.' };
  return { ok: true, cycle };
};

export const allowedServiceCycleTransitions: Record<ServiceCycleStatus, readonly ServiceCycleStatus[]> = {
  Draft: ['Published', 'Cancelled'],
  Published: ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};

export const makeNotification = (data: NotificationDraft): AppNotification | null => {
  const targetUserId = data.targetUserId?.trim() || undefined;
  const targetClient = data.targetClient?.trim() || undefined;
  const audienceCount = [targetUserId, data.targetRole, targetClient].filter(Boolean).length;

  // Keep malformed drafts out of both the local store and secure workspace
  // commands. The database enforces the same one-audience invariant for Staff
  // commands; enforcing it here avoids blank-target rows and retry loops.
  if (audienceCount !== 1) return null;

  return enrichNotificationMetadata({
    ...data,
    targetUserId,
    targetClient,
    id: nowId('N'),
    isRead: false,
    readByUserIds: [],
    createdAt: new Date().toISOString(),
  });
};
