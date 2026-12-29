import type { ClientProfile, ClientServicePlan, Task } from '../types';
import { getContractDaysRemaining } from './dashboardData';
import { getTaskBlockers, getUnavailableTaskDependencyCount } from './staffWorkspace';
import { isTaskInRevision, isTaskOpen, isTaskOverdue } from './taskReporting';
import { getTodayInputDate, parseOptionalDate } from './utils';

// The caller supplies its queue scope and all permission-visible dependency tasks.
export const getStaffDashboardMetrics = (
  tasks: Task[],
  visibleTasks: Task[],
  plans: ClientServicePlan[],
  today: Date,
  clients: Pick<ClientProfile, 'id' | 'clientName'>[] = [],
) => {
  const todayKey = getTodayInputDate(today);
  // IDs survive renames. Resolve name-only legacy records only when that name
  // identifies one company across the supplied profiles and work records.
  const idsByName = new Map<string, Set<string>>();
  const identityRecords = [...clients.map(client => ({ clientId: client.id, clientName: client.clientName })), ...tasks, ...plans];
  for (const record of identityRecords) {
    const name = record.clientName.trim().toLowerCase();
    if (!record.clientId || !name) continue;
    const ids = idsByName.get(name) || new Set<string>();
    ids.add(record.clientId);
    idsByName.set(name, ids);
  }
  const getClientKey = (record: { clientId?: string; clientName: string }) => {
    if (record.clientId) return `id:${record.clientId}`;
    const name = record.clientName.trim().toLowerCase();
    if (!name) return undefined;
    const ids = idsByName.get(name);
    return ids?.size === 1 ? `id:${[...ids][0]}` : `name:${name}`;
  };
  const clientKeys = new Set(tasks.map(getClientKey).filter((key): key is string => Boolean(key)));
  const activePlans = plans.filter(plan => {
    // A legacy assignment may still be counted by name, but an ambiguous
    // name cannot establish that an ID-less plan belongs to that company.
    if (!plan.clientId && (idsByName.get(plan.clientName.trim().toLowerCase())?.size || 0) > 1) return false;
    const key = getClientKey(plan);
    return plan.status === 'Active' && key !== undefined && clientKeys.has(key);
  });
  const renewalPlans = activePlans
    .map(plan => ({ plan, daysLeft: getContractDaysRemaining(plan.contractEndDate, today) }))
    .filter((item): item is { plan: ClientServicePlan; daysLeft: number } => item.daysLeft !== null && item.daysLeft >= 0 && item.daysLeft <= 30)
    .sort((left, right) => left.daysLeft - right.daysLeft);
  const overdueTasks = tasks.filter(task => isTaskOverdue(task, today));
  const todayTasks = tasks.filter(task => {
    const due = parseOptionalDate(task.dueDate);
    return isTaskOpen(task) && due && getTodayInputDate(due) === todayKey;
  });
  return {
    overdueTasks, todayTasks,
    blockedCount: tasks.filter(task => getTaskBlockers(task, visibleTasks).length > 0 || (isTaskOpen(task) && task.workState?.blocker)).length,
    unavailableDependencyTaskCount: tasks.filter(task => getUnavailableTaskDependencyCount(task, visibleTasks) > 0).length,
    assignedClientCount: clientKeys.size,
    activePlanCount: activePlans.length,
    renewals: renewalPlans.length,
    /** Plans ending in the next 30 days, soonest first (Account home, role audit). */
    renewalPlans,
    linkedOutputs: new Set(tasks.filter(task => task.status !== 'Cancelled').map(task => task.deliverableId).filter(Boolean)).size,
    dueToday: todayTasks.length,
    waitingReview: tasks.filter(task => isTaskOpen(task) && task.status === 'Waiting Approval').length,
    revisions: tasks.filter(isTaskInRevision).length,
  };
};
