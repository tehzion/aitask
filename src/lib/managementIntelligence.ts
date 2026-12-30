import { isTaskAssignee } from './taskAssignees';
import { addDays } from 'date-fns/addDays';
import { endOfMonth } from 'date-fns/endOfMonth';
import { endOfDay } from 'date-fns/endOfDay';
import { isBefore } from 'date-fns/isBefore';
import { isWithinInterval } from 'date-fns/isWithinInterval';
import { startOfDay } from 'date-fns/startOfDay';
import { startOfMonth } from 'date-fns/startOfMonth';
import type {
  ClientServicePlan,
  Deliverable,
  Project,
  ServiceCycle,
  Task,
  User,
} from '../types';
import { getClientTaskStage } from './clientPortal';
import { assessProjectHealth, getPortfolioReviewQueues, isStaleApproval } from './pmDashboard';
import { projectStatus } from './projectManagement';
import { isDeliverableWorkDone } from './serviceManagement';
import { isTaskCompleted } from './taskCompletion';
import { getOperationsPeriod, getWorkloadSignal, isOpenWithoutDueDate, isTaskOpen, isTaskOverdue } from './taskReporting';
import { parseOptionalDate } from './utils';

export type ManagementAttentionSeverity = 'information' | 'attention' | 'critical';

export type ManagementAttentionKind = 'projectRisk' | 'review' | 'completion' | 'renewal' | 'deliverable' | 'clientReview' | 'task';

export interface ManagementAttentionItem {
  id: string;
  kind: ManagementAttentionKind;
  severity: ManagementAttentionSeverity;
  /** English fallback copy; the UI composes localized text from the fields below. */
  title: string;
  detail: string;
  /** Record name shown verbatim (task, project, client, or deliverable). */
  subject: string;
  /** Company or plan context shown verbatim. */
  context?: string;
  overdueCount?: number;
  openCount?: number;
  revisionCount?: number;
  blocked?: boolean;
  waitingReview?: boolean;
  to: string;
  dueDate?: string;
}

export interface ManagementProjectRow {
  project: Project;
  health: ReturnType<typeof assessProjectHealth>;
}

export interface ProjectManagerOverview {
  member: User;
  projects: number;
  openTasks: number;
  overdueTasks: number;
  pendingReviews: number;
  atRiskProjects: number;
}

export interface ManagementSnapshot {
  activeProjects: number;
  completedProjects: number;
  atRiskProjects: number;
  overdueTasks: number;
  pendingApprovals: number;
  /** Waiting for approval for more than a week. */
  staleApprovals: number;
  /** Open work with no due date, which never counts as due or overdue. */
  noDueDateTasks: number;
  /** Finished deliverables not yet delivered to the client. */
  readyToDeliver: number;
  activeMonthlyPlans: number;
  upcomingRenewals: number;
  overdueRenewals: number;
  overdueDeliverables: number;
  projectRows: ManagementProjectRow[];
  projectManagers: ProjectManagerOverview[];
}

export interface MonthlyOperationalReport {
  monthStart: Date;
  monthEnd: Date;
  /** The month is over. Figures that only describe today (active, outstanding,
   * waiting, overdue, contracts ending) cannot be given for it. */
  isPast: boolean;
  activeProjects: number;
  completedTasks: number;
  outstandingTasks: number;
  completedDeliverables: number;
  totalDeliverables: number;
  /** Waiting for one of our reviewers. */
  withReviewers: number;
  /** Waiting for the client's answer. */
  withClient: number;
  renewals: number;
  delayedMilestones: number;
  overdueItems: number;
  projectRows: Array<{
    project: Project;
    completedTasks: number;
    outstandingTasks: number;
    delayedMilestones: number;
    overdueItems: number;
  }>;
}

export interface ManagementIntelligenceInput {
  projects: readonly Project[];
  tasks: readonly Task[];
  deliverables: readonly Deliverable[];
  clientPlans: readonly ClientServicePlan[];
  serviceCycles: readonly ServiceCycle[];
  users?: readonly User[];
  now?: Date;
}

/** A renewal is the end of the contract. The next monthly cycle is not one:
 * every running plan has that. A plan with no end date never needs renewing. */
const planRenewalDate = (plan: ClientServicePlan) => parseOptionalDate(plan.contractEndDate);

const cycleEndById = (cycles: readonly ServiceCycle[]) => new Map(
  cycles.map(cycle => [cycle.id, parseOptionalDate(cycle.periodEnd)]),
);

/**
 * Past-month deliverables that still need the PM. Linking tasks is optional,
 * so a delivery is not flagged when its month was never published, when its
 * linked tasks are all done, or (unlinked) when the company's work for that
 * month is finished with nothing still open.
 */
export const getOverdueDeliverables = (
  deliverables: readonly Deliverable[],
  serviceCycles: readonly ServiceCycle[],
  now = new Date(),
  tasks: readonly Task[] = [],
) => {
  const today = startOfDay(now);
  const ends = cycleEndById(serviceCycles);
  const cyclesById = new Map(serviceCycles.map(cycle => [cycle.id, cycle]));
  const dayOf = (value?: string) => (value ? value.slice(0, 10) : '');
  return deliverables.filter(deliverable => {
    if (deliverable.status === 'Delivered') return false;
    const cycle = cyclesById.get(deliverable.cycleId);
    const cycleEnd = ends.get(deliverable.cycleId);
    if (!cycle || !cycleEnd || !isBefore(cycleEnd, today)) return false;
    if (cycle.status === 'Draft') return false;
    const linked = tasks.filter(task => task.deliverableId === deliverable.id || deliverable.taskIds?.includes(task.id));
    if (linked.length) return !linked.every(isTaskCompleted);
    const companyTasks = tasks.filter(task => (task.clientId ? task.clientId === deliverable.clientId : task.clientName === deliverable.clientName) && !task.deliverableId);
    const doneInMonth = companyTasks.some(task => isTaskCompleted(task) && dayOf(task.completedAt) >= cycle.periodStart && dayOf(task.completedAt) <= cycle.periodEnd);
    const openFromMonth = companyTasks.some(task => isTaskOpen(task) && (!task.startDate || task.startDate <= cycle.periodEnd));
    return !(doneInMonth && !openFromMonth);
  });
};

export const getManagementSnapshot = ({
  projects,
  tasks,
  deliverables,
  clientPlans,
  serviceCycles,
  users = [],
  now = new Date(),
}: ManagementIntelligenceInput): ManagementSnapshot => {
  const projectRows = projects
    .filter(project => projectStatus(project) !== 'Closed')
    .map(project => ({ project, health: assessProjectHealth(project, tasks, now) }));
  const activePlans = clientPlans.filter(plan => plan.status === 'Active');
  const today = startOfDay(now);
  const renewalWindowEnd = endOfDay(addDays(today, 30));
  const renewalDates = activePlans.map(planRenewalDate);
  const overdueDeliverables = getOverdueDeliverables(deliverables, serviceCycles, now, tasks);
  // Boss Koo administers the workspace; only real Project Managers run projects.
  const projectManagerUsers = users.filter(user => user.role === 'Project Manager' && !user.isSuperAdmin && !user.directoryOnly);
  const projectManagers = projectManagerUsers.map(member => {
    const memberProjects = projects.filter(project => (
      project.projectManagerIds !== undefined
        ? project.projectManagerIds.includes(member.id)
        : project.createdBy === member.id
    ));
    const projectIds = new Set(memberProjects.map(project => project.id));
    const memberTasks = tasks.filter(task => task.projectId && projectIds.has(task.projectId));
    const memberRows = projectRows.filter(row => projectIds.has(row.project.id));
    return {
      member,
      projects: memberProjects.length,
      openTasks: memberTasks.filter(isTaskOpen).length,
      overdueTasks: memberTasks.filter(task => isTaskOverdue(task, now)).length,
      pendingReviews: getPortfolioReviewQueues(memberTasks).waitingCount,
      atRiskProjects: memberRows.filter(row => row.health.health === 'atRisk').length,
    };
  }).sort((left, right) => right.atRiskProjects - left.atRiskProjects
    || right.overdueTasks - left.overdueTasks
    || left.member.name.localeCompare(right.member.name));

  return {
    activeProjects: projects.filter(project => projectStatus(project) === 'Active').length,
    completedProjects: projects.filter(project => projectStatus(project) === 'Completed' || projectStatus(project) === 'Closed').length,
    atRiskProjects: projectRows.filter(row => row.health.health === 'atRisk').length,
    overdueTasks: tasks.filter(task => isTaskOverdue(task, now)).length,
    pendingApprovals: getPortfolioReviewQueues(tasks).waitingCount,
    staleApprovals: tasks.filter(task => isStaleApproval(task, now)).length,
    noDueDateTasks: tasks.filter(isOpenWithoutDueDate).length,
    readyToDeliver: deliverables.filter(item => item.status === 'Ready').length,
    activeMonthlyPlans: activePlans.length,
    upcomingRenewals: renewalDates.filter(date => Boolean(date && !isBefore(date, today) && date <= renewalWindowEnd)).length,
    overdueRenewals: renewalDates.filter(date => Boolean(date && isBefore(date, today))).length,
    overdueDeliverables: overdueDeliverables.length,
    projectRows,
    projectManagers,
  };
};

export const getManagementAttentionItems = ({
  projects,
  tasks,
  deliverables,
  clientPlans,
  serviceCycles,
  now = new Date(),
  persona,
  userId,
  reviewQueue,
  completionQueue = [],
  excludeProjectRisks = false,
}: ManagementIntelligenceInput & {
  persona: 'boss' | 'projectManager' | 'operation' | 'account' | 'production' | 'client';
  userId?: string;
  /** Reviews awaiting this user's decision. Defaults to every internal review in scope. */
  reviewQueue?: readonly Task[];
  /** Approved work this user can complete now. */
  completionQueue?: readonly Task[];
  /** Set when the page already shows a project-risk panel next to this list. */
  excludeProjectRisks?: boolean;
}) => {
  const today = startOfDay(now);
  const inThreeDays = endOfDay(addDays(today, 3));
  const items: ManagementAttentionItem[] = [];
  const seen = new Set<string>();
  const add = (item: ManagementAttentionItem) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    items.push(item);
  };

  const visibleTasks = userId && persona === 'production'
    ? tasks.filter(task => isTaskAssignee(task, userId))
    : userId && persona === 'client'
      ? tasks.filter(task => getClientTaskStage(task) === 'awaiting_review')
      : tasks;
  const projectRows = projects.map(project => ({ project, health: assessProjectHealth(project, tasks, now) }));
  const overdueDeliverables = getOverdueDeliverables(deliverables, serviceCycles, now, tasks);
  const cycleEndByIdMap = cycleEndById(serviceCycles);
  const activePlans = clientPlans.filter(plan => plan.status === 'Active');

  if (persona === 'boss' || persona === 'projectManager') {
    if (!excludeProjectRisks) projectRows
      .filter(row => row.health.health === 'atRisk')
      .sort((left, right) => right.health.overdueCount - left.health.overdueCount)
      .forEach(row => add({
        id: `project-risk:${row.project.id}`,
        kind: 'projectRisk',
        severity: 'critical',
        title: `${row.project.projectName} needs attention`,
        detail: `${row.health.overdueCount} overdue · ${row.health.openCount} open`,
        subject: row.project.projectName,
        context: row.project.clientName,
        overdueCount: row.health.overdueCount,
        openCount: row.health.openCount,
        to: `/tasks?projectId=${encodeURIComponent(row.project.id)}`,
      }));
    (reviewQueue ?? getPortfolioReviewQueues(visibleTasks).internal).slice(0, 6).forEach(task => add({
      id: `review:${task.id}`,
      kind: 'review',
      severity: 'attention',
      title: task.title,
      detail: `${task.clientName} · waiting for internal review`,
      subject: task.title,
      context: task.clientName,
      to: `/tasks?taskId=${encodeURIComponent(task.id)}`,
      dueDate: task.dueDate,
    }));
    completionQueue.slice(0, 4).forEach(task => add({
      id: `completion:${task.id}`,
      kind: 'completion',
      severity: 'attention',
      title: task.title,
      detail: `${task.clientName} · ready to complete`,
      subject: task.title,
      context: task.clientName,
      to: `/tasks?taskId=${encodeURIComponent(task.id)}`,
      dueDate: task.dueDate,
    }));
    activePlans
      .map(plan => ({ plan, renewal: planRenewalDate(plan) }))
      .filter(item => Boolean(item.renewal && item.renewal <= inThreeDays))
      .sort((left, right) => (left.renewal?.getTime() || 0) - (right.renewal?.getTime() || 0))
      .forEach(({ plan, renewal }) => add({
        id: `renewal:${plan.id}`,
        kind: 'renewal',
        severity: renewal && isBefore(renewal, today) ? 'critical' : 'attention',
        title: plan.clientName,
        detail: `${plan.name} · renewal ${renewal?.toISOString().slice(0, 10) || 'date missing'}`,
        subject: plan.clientName,
        context: plan.name,
        to: `/clients/${encodeURIComponent(plan.clientId)}`,
        dueDate: planRenewalDate(plan)?.toISOString(),
      }));
    overdueDeliverables.forEach(deliverable => add({
      id: `deliverable:${deliverable.id}`,
      kind: 'deliverable',
      severity: 'critical',
      title: deliverable.title,
      detail: `${deliverable.clientName} · cycle ended`,
      subject: deliverable.title,
      context: deliverable.clientName,
      to: `/clients/${encodeURIComponent(deliverable.clientId)}`,
      dueDate: cycleEndByIdMap.get(deliverable.cycleId)?.toISOString(),
    }));
  } else if (persona === 'client') {
    visibleTasks.slice(0, 8).forEach(task => add({
      id: `client-review:${task.id}`,
      kind: 'clientReview',
      severity: 'attention',
      title: task.title,
      detail: `${task.clientName} · ready for your review`,
      subject: task.title,
      context: task.clientName,
      to: `/tasks?taskId=${encodeURIComponent(task.id)}`,
      dueDate: task.dueDate,
    }));
  } else {
    visibleTasks
      .filter(task => isTaskOpen(task) && (isTaskOverdue(task, now) || parseOptionalDate(task.dueDate) && parseOptionalDate(task.dueDate)! <= inThreeDays || task.revisionCount > 0 || task.workState?.blocker || task.status === 'Waiting Approval'))
      .sort((left, right) => Number(isTaskOverdue(right, now)) - Number(isTaskOverdue(left, now))
        || (parseOptionalDate(left.dueDate)?.getTime() || Number.MAX_SAFE_INTEGER) - (parseOptionalDate(right.dueDate)?.getTime() || Number.MAX_SAFE_INTEGER))
      .forEach(task => add({
        id: `task:${task.id}`,
        kind: 'task',
        severity: isTaskOverdue(task, now) || task.workState?.blocker ? 'critical' : 'attention',
        title: task.title,
        detail: task.workState?.blocker ? 'Blocked work' : task.status === 'Waiting Approval' ? 'Waiting review' : task.revisionCount > 0 ? `Revision ${task.revisionCount}` : task.clientName,
        subject: task.title,
        context: task.clientName,
        blocked: Boolean(task.workState?.blocker),
        waitingReview: task.status === 'Waiting Approval',
        revisionCount: task.revisionCount,
        to: `/tasks?taskId=${encodeURIComponent(task.id)}`,
        dueDate: task.dueDate,
      }));
  }

  return items.slice(0, 8);
};

export const getMonthlyOperationalReport = ({
  month,
  projects,
  tasks,
  deliverables,
  clientPlans,
  serviceCycles,
  now = new Date(),
}: ManagementIntelligenceInput & { month: Date }) : MonthlyOperationalReport => {
  const monthStart = startOfMonth(month);
  const monthEnd = endOfMonth(month);
  const isPast = monthEnd < startOfDay(now);
  const inMonth = (value?: string) => {
    const date = parseOptionalDate(value);
    return Boolean(date && isWithinInterval(date, { start: monthStart, end: monthEnd }));
  };
  const monthTasks = tasks.filter(task => {
    const due = parseOptionalDate(task.dueDate);
    const updated = parseOptionalDate(task.updatedAt);
    return Boolean((due && due <= monthEnd) || (updated && updated <= monthEnd));
  });
  // Finished in the month, whenever it was due or last edited.
  const completedTasks = tasks.filter(task => isTaskCompleted(task) && inMonth(task.completedAt));
  const outstandingTasks = monthTasks.filter(task => isTaskOpen(task));
  // A service month that runs across two calendar months belongs to the one it
  // starts in, and a month still in draft has promised nothing yet.
  const reportCycleIds = new Set(serviceCycles
    .filter(cycle => cycle.status !== 'Draft' && cycle.status !== 'Cancelled' && inMonth(cycle.periodStart))
    .map(cycle => cycle.id));
  const reportDeliverables = deliverables.filter(item => reportCycleIds.has(item.cycleId));
  // Deliverables belong to a company, not a project, so a company with two
  // projects has its late ones counted on the first only.
  const companiesCounted = new Set<string>();
  // Same rule as the portfolio, client home and delivery tracker: this month's
  // deliveries, with finished work (Ready) counted the same as Delivered.
  const completedDeliverables = reportDeliverables.filter(isDeliverableWorkDone);
  const reviews = getPortfolioReviewQueues(monthTasks);
  const renewals = clientPlans.filter(plan => (plan.status === 'Active' || plan.status === 'Paused') && inMonth(plan.contractEndDate)).length;
  const projectRows = projects.map(project => {
    const projectTasks = monthTasks.filter(task => task.projectId === project.id);
    const countCompany = Boolean(project.clientId) && !companiesCounted.has(project.clientId!);
    if (countCompany) companiesCounted.add(project.clientId!);
    const projectDeliverables = countCompany ? reportDeliverables.filter(item => item.clientId === project.clientId) : [];
    const projectOverdue = projectTasks.filter(task => isTaskOverdue(task, now)).length
      + getOverdueDeliverables(projectDeliverables, serviceCycles, now, tasks).length;
    const delayedMilestones = (project.milestones || []).filter(milestone => (
      inMonth(milestone.targetDate) && milestone.status !== 'Completed'
    )).length;
    return {
      project,
      completedTasks: completedTasks.filter(task => task.projectId === project.id).length,
      outstandingTasks: projectTasks.filter(isTaskOpen).length,
      delayedMilestones,
      overdueItems: projectOverdue,
    };
  }).filter(row => row.completedTasks || row.delayedMilestones || (!isPast && (row.outstandingTasks || row.overdueItems)));

  return {
    monthStart,
    monthEnd,
    isPast,
    activeProjects: projects.filter(project => projectStatus(project) === 'Active').length,
    completedTasks: completedTasks.length,
    outstandingTasks: outstandingTasks.length,
    completedDeliverables: completedDeliverables.length,
    totalDeliverables: reportDeliverables.length,
    withReviewers: reviews.internal.length,
    withClient: reviews.client.length,
    renewals,
    delayedMilestones: projectRows.reduce((sum, row) => sum + row.delayedMilestones, 0),
    overdueItems: projectRows.reduce((sum, row) => sum + row.overdueItems, 0),
    projectRows,
  };
};

export const getSharedEmployeeWorkload = (
  tasks: readonly Task[],
  users: readonly User[],
  now = new Date(),
) => users
  .filter(user => user.role !== 'Client' && !user.directoryOnly)
  .map(member => {
    const week = getOperationsPeriod(now);
    const assigned = tasks.filter(task => isTaskAssignee(task, member.id));
    const open = assigned.filter(isTaskOpen);
    const overdue = open.filter(task => isTaskOverdue(task, now));
    // Due this work week, the same window as the Team workload table (gap audit).
    const dueSoon = open.filter(task => {
      const due = parseOptionalDate(task.dueDate);
      return Boolean(due && due >= week.start && due <= week.end);
    });
    const projectIds = new Set(assigned.map(task => task.projectId).filter(Boolean));
    // Same rule and words as the Team workload table (week view), so a person
    // is never "Busy" on the card and "Available" in the table (role audit).
    const signal = getWorkloadSignal('week', dueSoon.length, overdue.length, open.length);
    return { member, open: open.length, overdue: overdue.length, dueSoon: dueSoon.length, projects: projectIds.size, signal } as const;
  });

