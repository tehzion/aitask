import { isTaskAssignee } from '../lib/taskAssignees';
import { usePageMemory } from '../hooks/usePageMemory';
import '../lib/pageCopy';
import { getAssignmentStateLabel, isAwaitingHodAssignment } from '../lib/taskWorkflowAccess';
import React from 'react';
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronDown, Clock3, FileCheck2, UsersRound, WalletCards } from 'lucide-react';
import { Link } from 'react-router-dom';
import { isBefore } from 'date-fns/isBefore';
import { useStore } from '../store';
import { useShallow } from 'zustand/react/shallow';
import { canLinkTaskDelivery, canViewServicePrices, getClientKey, getDashboardPersona, getOwnedPortfolioClientKeys, getVisibleClientNames, getVisibleProjects, getVisibleTasks, isProjectAssignedToUser } from '../lib/access';
import { formatMoney } from '../lib/serviceManagement';
import { planMonthlyMinor } from '../lib/cyclePayments';
import { getBillingToday } from '../lib/monthlyRecords';
import { cn, getTodayInputDate, parseOptionalDate } from '../lib/utils';
import { getRoleWorkSummary } from '../lib/roleWorkSummary';
import { getMonthHousekeeping, getMonthsToTidy } from '../lib/monthHousekeeping';
import { isTaskLinkedToDeliverable, rankLinkCandidates, scoreLinkCandidate } from '../lib/deliveryLinks';
import { projectHasNoHod } from '../lib/taskWorkflowAccess';
import { canManageServiceCycles } from '../lib/access';
import MonthsToTidyPanel from './MonthsToTidyPanel';
import StaffingGapsPanel from './StaffingGapsPanel';
import { isTaskCompleted } from '../lib/taskCompletion';
import { isTaskInRevision, isTaskOpen } from '../lib/taskReporting';
import Fold from './Fold';
import { CountLabel, DataRow, MetricStrip, ProgressBar, StatGroup, StatusChip, Surface } from './ui';
import { formatLocalizedDate } from '../lib/i18n';
import { useI18n } from './I18nProvider';
import { cardBase } from './uiTokens';
import { useLocalToday } from '../hooks/useLocalToday';
import { getContractDaysRemaining, getPlanDeliverySummary, getCompanyTaskActivity } from '../lib/dashboardData';
import { assessProjectHealth, getPersonalReviewQueues, getPortfolioReviewQueues } from '../lib/pmDashboard';
import { projectStatus } from '../lib/projectManagement';
import { getCyclePace, type CyclePace } from '../lib/opsSignals';
import NeedsMyAttention from './NeedsMyAttention';
import RenewalSignals from './RenewalSignals';
import StuckWorkPanel from './StuckWorkPanel';

type WorkspaceTask = ReturnType<typeof useStore.getState>['tasks'][number];

const DeliveryReviewPanel = React.lazy(() => import('./DeliveryReviewPanel'));

const WorkbenchHeader = ({ id, title, action }: { id: string; title: string; action?: React.ReactNode }) => (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
    <div><h2 id={id} className="text-xl font-semibold tracking-tight text-ink">{title}</h2></div>
    {action}
  </div>
);

const SpotlightMetric = ({ label, value, icon: Icon, detail, tone = 'accent' }: { label: string; value: React.ReactNode; icon: React.ComponentType<{ className?: string }>; detail: React.ReactNode; tone?: 'accent' | 'danger' }) => (
  <div className={`calm-raised min-h-44 border-l-2 p-5 sm:p-6 ${tone === 'danger' ? 'border-red-500' : 'border-accent'}`}>
    <div className="flex h-full flex-col justify-between gap-8">
      <div className="flex items-center justify-between gap-3"><p className="text-sm font-medium text-muted">{label}</p><span className={tone === 'danger' ? 'rounded-control bg-red-50 p-2 text-red-700' : 'rounded-control bg-accent-soft p-2 text-accent'}><Icon className="h-5 w-5" /></span></div>
      <div><p className="calm-number text-4xl font-semibold tracking-tight text-ink">{value}</p><p className="mt-2 text-xs leading-5 text-muted">{detail}</p></div>
    </div>
  </div>
);

const CompactStat = ({ label, value, icon: Icon, tone = 'neutral' }: { label: string; value: React.ReactNode; icon: React.ComponentType<{ className?: string }>; tone?: 'neutral' | 'danger' | 'warning' | 'success' }) => {
  const toneClass = tone === 'danger' ? 'bg-red-50 text-red-700' : tone === 'warning' ? 'bg-amber-50 text-amber-700' : tone === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-accent-soft text-accent';
  return <div className="min-h-36 p-5"><div className={`inline-flex rounded-control p-2 ${toneClass}`}><Icon className="h-4 w-4" /></div><p className="calm-number mt-5 text-2xl font-semibold tracking-tight text-ink">{value}</p><p className="mt-1 text-xs font-medium text-muted">{label}</p></div>;
};

const paceDisplay: Record<CyclePace, { label: string; tone: 'emerald' | 'amber' | 'red' }> = {
  done: { label: 'All delivered', tone: 'emerald' },
  onTrack: { label: 'On track', tone: 'emerald' },
  atRisk: { label: 'At risk', tone: 'amber' },
  missed: { label: 'Missed', tone: 'red' },
};

const PaceChip = ({ pace }: { pace: CyclePace }) => {
  const { t } = useI18n();
  return <StatusChip tone={paceDisplay[pace].tone}>{t(paceDisplay[pace].label)}</StatusChip>;
};

const TaskQueue = ({ title, tasks, empty }: { title: string; tasks: WorkspaceTask[]; empty: string }) => (
  <TaskQueueContent title={title} tasks={tasks} empty={empty} />
);

const TaskQueueContent = ({ title, tasks, empty }: { title: string; tasks: WorkspaceTask[]; empty: string }) => {
  const { locale, t } = useI18n();
  const users = useStore(state => state.users);
  return <Surface className="overflow-hidden">
    <div className="flex items-center justify-between border-b border-line/70 px-5 py-4"><h3 className="font-semibold text-ink">{title}</h3><CountLabel>{tasks.length}</CountLabel></div>
    <div className="divide-y divide-line/60">
      {tasks.slice(0, 6).map(task => {
        const dueDate = parseOptionalDate(task.dueDate);
        const assignmentOverdue = isAwaitingHodAssignment(task) && Boolean(dueDate && isBefore(dueDate, new Date()));
        return <DataRow
          key={task.id}
          titleI18nSkip={false}
          descriptionI18nSkip={false}
          title={<Link to={`/tasks?taskId=${encodeURIComponent(task.id)}`} className="min-h-6 hover:text-accent"><span data-i18n-skip>{task.title}</span></Link>}
          description={<><span data-i18n-skip>{task.clientName}</span> · {dueDate ? formatLocalizedDate(dueDate, locale) : t('No deadline')}</>}
          meta={task.responsibleHodId
            ? `${t('Responsible HOD')}: ${users.find(user => user.id === task.responsibleHodId)?.name || t('Unavailable member')} · ${t(getAssignmentStateLabel(task))}${assignmentOverdue ? ` · ${t('Overdue assignment')}` : ''}`
            : task.assignedTo ? `${t('Assigned to')} ${users.find(user => user.id === task.assignedTo)?.name || t('Unavailable member')}` : t('Unassigned')}
          action={<StatusChip tone={task.isCompleted ? 'emerald' : task.status === 'Waiting Approval' ? 'amber' : 'slate'}>{t(task.status)}</StatusChip>}
        />;
      })}
      {tasks.length === 0 && <p className="px-5 py-10 text-center text-sm text-muted">{empty}</p>}
    </div>
  </Surface>
};

const CompanyTaskActivity = ({ activity }: { activity: ReturnType<typeof getCompanyTaskActivity> }) => {
  const { t } = useI18n();
  const renderHandler = (handler: typeof activity.handlers[number]) => <li key={handler.id} className="flex items-start justify-between gap-3">
    <span className="min-w-0 break-words">{handler.name ? <span data-i18n-skip>{handler.name}</span> : t('Assigned member unavailable')}</span>
    <span className="shrink-0">{t(handler.open === 1 ? '{count} open task' : '{count} open tasks', { count: handler.open })}</span>
  </li>;
  return <div className="mt-3 border-t border-line/60 pt-3 text-xs text-muted">
    <p className="font-medium text-ink">{t('Tasks completed this month')}: <span className="calm-number">{activity.completedThisMonth}</span></p>
    {activity.completionDateUnavailable > 0 && <p className="mt-1">{t('Completion date unavailable')}: {activity.completionDateUnavailable}</p>}
    <p className="mt-2 font-medium text-ink">{t('Currently handled by')}</p>
    <ul className="mt-1 space-y-1">{activity.handlers.slice(0, 3).map(renderHandler)}</ul>
    {activity.handlers.length > 3 && <details className="mt-1">
      <summary className="cursor-pointer py-2 font-medium text-accent">{t('Show more handlers')} ({activity.handlers.length - 3})</summary>
      <ul className="space-y-1">{activity.handlers.slice(3).map(renderHandler)}</ul>
    </details>}
    {activity.unassignedOpen > 0 && <p className="mt-1">{t('Unassigned open tasks')}: {activity.unassignedOpen}</p>}
    {activity.handlers.length === 0 && activity.unassignedOpen === 0 && <p className="mt-1">{t('No open company tasks')}</p>}
  </div>;
};

/** How many companies a list names before the rest wait behind "Show more". */
const FIRST_ROWS = 5;

const ServiceRoleDashboard = () => {
  const store = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    tasks: state.tasks,
    clients: state.clients,
    projects: state.projects,
    clientPlans: state.clientPlans,
    servicePricingSnapshots: state.servicePricingSnapshots,
    deliverables: state.deliverables,
    serviceCycles: state.serviceCycles,
    users: state.users,
  })));
  const { locale, t } = useI18n();
  const [showPortfolio, setShowPortfolio] = usePageMemory('portfolio', false);
  const [showAllBehind, setShowAllBehind] = usePageMemory('all-behind', false);
  const [showAllHealth, setShowAllHealth] = usePageMemory('all-health', false);
  const persona = getDashboardPersona(store.currentUser);
  const canSeePrices = canViewServicePrices(store.currentUser, store.rolePermissions);
  const now = useLocalToday();
  const visibleTasks = React.useMemo(
    () => getVisibleTasks(store.currentUser, store.tasks, store.rolePermissions, { clients: store.clients, projects: store.projects }),
    [store.currentUser, store.rolePermissions, store.tasks, store.clients, store.projects],
  );
  const visibleProjects = React.useMemo(
    () => getVisibleProjects(store.currentUser, store.projects, store.tasks, store.rolePermissions, { clients: store.clients, projects: store.projects }),
    [store.currentUser, store.rolePermissions, store.tasks, store.clients, store.projects],
  );
  const visibleClientKeys = React.useMemo(() => new Set(
    getVisibleClientNames(store.currentUser, store.tasks, store.projects, store.rolePermissions, { clients: store.clients, projects: store.projects }).map(getClientKey)
  ), [store.currentUser, store.projects, store.rolePermissions, store.tasks, store.clients]);
  // Assigned projects determine the PM's delivery and commercial scope.
  const commercialClientKeys = React.useMemo(
    () => persona === 'projectManager' && store.currentUser
      ? getOwnedPortfolioClientKeys(store.currentUser, { clients: store.clients, projects: store.projects })
      : visibleClientKeys,
    [persona, store.currentUser, store.clients, store.projects, visibleClientKeys],
  );
  const serviceTasks = React.useMemo(() => visibleTasks.filter(task => Boolean(task.clientId)), [visibleTasks]);
  const myTasks = React.useMemo(() => serviceTasks.filter(task => isTaskAssignee(task, store.currentUser?.id)), [serviceTasks, store.currentUser?.id]);
  // Project Manager visibility already applies their portfolio boundary and
  // also includes directly created/assigned legacy or independent tasks that
  // may not have a clientId. Keep those tasks in the PM's delivery queues.
  const scopeTasks = persona === 'production'
    ? myTasks
    : persona === 'boss' || persona === 'projectManager'
      ? visibleTasks
      : serviceTasks;
  const workSummary = getRoleWorkSummary(scopeTasks, now);
  const overdue = workSummary.overdue;
  const dueToday = workSummary.dueToday;
  // Project Managers are scoped by canonical client ids, not duplicate display
  // names. Legacy rows without an id keep the normalized-name fallback.
  const pmOwnedClientIds = React.useMemo(() => {
    if (persona !== 'projectManager' || !store.currentUser) return null;
    const ids = new Set<string>();
    store.projects
      .filter(project => isProjectAssignedToUser(store.currentUser, project, store.rolePermissions))
      .forEach(project => { if (project.clientId) ids.add(project.clientId); });
    store.clients
      .filter(client => client.createdBy === store.currentUser?.id && client.id)
      .forEach(client => ids.add(client.id));
    return ids;
  }, [persona, store.currentUser, store.projects, store.clients, store.rolePermissions]);
  const inCommercialScope = (item: { clientId?: string; clientName: string }) => (
    persona === 'projectManager' && pmOwnedClientIds
      ? (item.clientId ? pmOwnedClientIds.has(item.clientId) : commercialClientKeys.has(getClientKey(item.clientName)))
      : commercialClientKeys.has(getClientKey(item.clientName))
  );
  const activePlans = store.clientPlans.filter(plan => plan.status === 'Active' && inCommercialScope(plan));
  const delivered = store.deliverables.filter(item => item.status === 'Delivered' && inCommercialScope(item));
  const monthKey = getTodayInputDate(now).slice(0, 7);
  const deliveredThisMonth = delivered.filter(item => item.deliveredAt && getBillingToday(new Date(item.deliveredAt)).startsWith(monthKey)).length;
  const portfolioReviews = getPortfolioReviewQueues(scopeTasks);
  const waitingInternal = portfolioReviews.internal;
  const waitingClient = portfolioReviews.client;
  const awaitingStaffAssignment = scopeTasks.filter(isAwaitingHodAssignment);
  const revisions = scopeTasks.filter(isTaskInRevision);
  const completed = workSummary.done;
  const renewalPlans = activePlans.filter(plan => plan.contractEndDate).sort((a, b) => (a.contractEndDate || '').localeCompare(b.contractEndDate || ''));
  const workers = store.users.filter(user => user.role === 'Staff' || user.role === 'HOD').map(user => ({
    user,
    open: serviceTasks.filter(task => isTaskAssignee(task, user.id) && isTaskOpen(task)).length,
    completed: serviceTasks.filter(task => isTaskAssignee(task, user.id) && isTaskCompleted(task)).length,
    delivered: delivered.filter(item => serviceTasks.some(task => isTaskAssignee(task, user.id) && task.deliverableId === item.id)).length,
  }));
  const activeCompanies = React.useMemo(() => activePlans.map(plan => {
    return {
      clientId: plan.clientId,
      clientName: plan.clientName,
      plan,
      ...getPlanDeliverySummary(plan, store.serviceCycles, store.deliverables, visibleTasks, now),
      taskActivity: getCompanyTaskActivity(plan.clientId, visibleTasks, store.users, now),
    };
  }).map(item => ({ ...item, pace: item.currentCycle ? getCyclePace(item.currentCycle, item.delivered + item.ready, item.total, now) : undefined })),
  [activePlans, store.deliverables, store.serviceCycles, visibleTasks, store.users, now]);
  // A month can have its own price, so the running month counts before the plan.
  const monthlyValue = new Map(activeCompanies.map(item => [item.plan.id, planMonthlyMinor(item.plan, item.currentCycle || item.draftCycle, store.servicePricingSnapshots)]));
  const contractedMonthly = canSeePrices ? activePlans.reduce((sum, plan) => sum + (monthlyValue.get(plan.id) || 0), 0) : 0;
  const monthsToTidy = getMonthsToTidy(store.serviceCycles.filter(cycle => commercialClientKeys.has(getClientKey(cycle.clientName))), store.deliverables, getTodayInputDate(now));
  const plansAtRisk = activeCompanies.filter(item => item.pace === 'atRisk' || item.pace === 'missed');
  const riskValues = plansAtRisk.map(item => monthlyValue.get(item.plan.id));
  const riskValue = riskValues.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const riskValueKnown = riskValues.every(value => value !== undefined);
  const todayKey = getTodayInputDate(now);
  const unlinkedWork = React.useMemo(() => scopeTasks.filter(task => task.clientId && task.dueDate && task.dueDate.slice(0, 7) === todayKey.slice(0, 7)
    && task.status !== 'Cancelled' && !task.generatedFromDeliverable && !isTaskLinkedToDeliverable(task, store.deliverables)
    && canLinkTaskDelivery(store.currentUser, task, store.rolePermissions, { clients: store.clients, projects: store.projects })).map(task => {
      const candidates = isTaskOpen(task) ? store.deliverables.flatMap(item => {
        const cycle = store.serviceCycles.find(c => c.id === item.cycleId && c.clientId === task.clientId && c.status === 'Published' && c.periodStart <= todayKey && c.periodEnd >= todayKey);
        if (!cycle || item.status === 'Delivered') return [];
        const service = cycle.serviceItems.find(entry => entry.id === item.serviceItemId);
        if (item.workflowGeneratedAt || service?.workflow) return [];
        const peers = scopeTasks.filter(other => other.clientId === task.clientId && isTaskOpen(other) && !other.generatedFromDeliverable && !isTaskLinkedToDeliverable(other, store.deliverables));
        if (rankLinkCandidates(peers, item, cycle, service?.name).suggestion?.id !== task.id) return [];
        return [{ item, cycle, score: scoreLinkCandidate(task, item, cycle, service?.name) }];
      }).sort((a, b) => b.score - a.score) : [];
      const [best, second] = candidates;
      return { task, suggestion: best && best.score >= 3 && (!second || best.score > second.score) ? best : undefined };
    }), [scopeTasks, store.deliverables, store.serviceCycles, store.currentUser, store.rolePermissions, store.clients, store.projects, todayKey]);
  const monthsToPublish = store.serviceCycles.filter(cycle => cycle.status === 'Draft' && cycle.periodStart <= todayKey && cycle.periodEnd >= todayKey && inCommercialScope(cycle));
  const renewingSoon = renewalPlans
    .map(plan => ({ plan, days: getContractDaysRemaining(plan.contractEndDate, now) }))
    .filter((item): item is { plan: typeof item.plan; days: number } => item.days !== null && item.days >= 0 && item.days <= 30);

  const clientHealth = store.currentUser?.isSuperAdmin ? store.clients.map(client => {
        const item = { clientId: client.id, clientName: client.clientName };
        const months = getMonthsToTidy(store.serviceCycles.filter(cycle => cycle.clientId === item.clientId), store.deliverables, todayKey);
        const overdueMonths = months.filter(cycle => getMonthHousekeeping(cycle, store.deliverables, todayKey).kind === 'overdue').length;
        const unpublished = months.filter(cycle => getMonthHousekeeping(cycle, store.deliverables, todayKey).kind === 'never-published').length;
        const missingHod = visibleProjects.filter(project => project.clientId === item.clientId && projectStatus(project) === 'Active' && projectHasNoHod(project)).length;
        const oldReviews = visibleTasks.filter(task => task.clientId === item.clientId && task.status === 'Waiting Approval' && task.workState?.reviewRequestedAt && Date.parse(task.workState.reviewRequestedAt) < Date.now() - 2 * 86400000).length;
        return { item, overdueMonths, unpublished, missingHod, oldReviews };
  }).filter(row => row.overdueMonths || row.unpublished || row.missingHod || row.oldReviews)
    // A late month or an old review waits on someone now; a project without an HOD can still move.
    .sort((left, right) => (right.overdueMonths + right.oldReviews) - (left.overdueMonths + left.oldReviews)) : [];
  if (persona === 'client') return null;

  if (persona === 'production') {
    const open = myTasks.filter(isTaskOpen);
    return <section className="space-y-5" aria-labelledby="production-workbench-title">
      <WorkbenchHeader id="production-workbench-title" title={t('Assigned production work')} />
      <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]"><SpotlightMetric label={t('My open tasks')} value={open.length} icon={Clock3} detail={t('Only tasks assigned to you are included.')} /><StatGroup className="grid-cols-3"><CompactStat label={t('Overdue')} value={overdue.length} icon={AlertTriangle} tone="danger" /><CompactStat label={t('Revisions')} value={revisions.length} icon={FileCheck2} tone="warning" /><CompactStat label={t('Completed')} value={completed.length} icon={CheckCircle2} tone="success" /></StatGroup></div>
      <div className="grid gap-4 xl:grid-cols-[1.25fr_1fr]"><TaskQueue title={t('Deadline')} tasks={[...open].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))} empty={t('No assigned deadlines.')} /><TaskQueue title={t('Revision / internal review')} tasks={[...revisions, ...waitingInternal.filter(task => !revisions.some(item => item.id === task.id))]} empty={t('No revision or review work.')} /></div>
      <React.Suspense fallback={null}><DeliveryReviewPanel /></React.Suspense>
  </section>;
  }

  if (persona === 'operation') return <section className="space-y-5" aria-labelledby="operation-workbench-title">
    <WorkbenchHeader id="operation-workbench-title" title={t('Production queue')} action={<Link to="/calendar" className="inline-flex min-h-10 items-center gap-2 rounded-control px-3 text-sm font-semibold text-accent hover:bg-accent-soft"><CalendarDays className="h-4 w-4" />{t('Open schedule')}</Link>} />
    <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]"><SpotlightMetric label={t('Due today')} value={dueToday.length} icon={Clock3} detail={<>{overdue.length} {t('overdue tasks require attention.')}</>} /><StatGroup className="grid-cols-3"><CompactStat label={t('Overdue')} value={overdue.length} icon={AlertTriangle} tone="danger" /><CompactStat label={t('Internal review')} value={waitingInternal.length} icon={FileCheck2} tone="warning" /><CompactStat label={t('Client approval')} value={waitingClient.length} icon={UsersRound} /></StatGroup></div>
    <div className="grid gap-4 xl:grid-cols-3"><TaskQueue title={t('Urgent today')} tasks={[...overdue, ...dueToday]} empty={t('No urgent production work.')} /><TaskQueue title={t('Internal review')} tasks={waitingInternal} empty={t('The internal review queue is clear.')} /><TaskQueue title={t('Client approval')} tasks={waitingClient} empty={t('No client approval is waiting.')} /></div>
    <Surface className="overflow-hidden"><div className="border-b border-line/70 px-5 py-4"><h3 className="font-semibold text-ink">{t('Team handoffs')}</h3></div><div className="grid divide-y divide-line/60 sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4">{workers.slice(0, 4).map(item => <div key={item.user.id} className="p-4"><p data-i18n-skip className="font-semibold text-ink">{item.user.name}</p><p className="mt-1 text-xs text-muted">{item.open} {t('open')} · {item.completed} {t('completed')}</p><ProgressBar className="mt-4" label={t('Delivered output')} value={item.delivered} max={Math.max(1, item.completed)} /></div>)}</div></Surface>
    <React.Suspense fallback={null}><DeliveryReviewPanel /></React.Suspense>
  </section>;

  if (persona === 'account') return <section className="space-y-5" aria-labelledby="account-workbench-title">
    <WorkbenchHeader id="account-workbench-title" title={t('Accounts')} />
    <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]"><SpotlightMetric label={t('Monthly management value')} value={canSeePrices ? formatMoney(contractedMonthly, 'MYR', locale) : t('Restricted')} icon={WalletCards} detail={<>{activePlans.length} {t(activePlans.length === 1 ? 'active client package.' : 'active client packages.')}</>} /><StatGroup className="grid-cols-3"><CompactStat label={t('Active packages')} value={activePlans.length} icon={UsersRound} /><CompactStat label={t('Contract reminders')} value={renewalPlans.length} icon={CalendarDays} tone="warning" /><CompactStat label={t('Delivered outputs')} value={delivered.length} icon={CheckCircle2} tone="success" /></StatGroup></div>
    <div className="grid gap-4 xl:grid-cols-2"><Surface className="overflow-hidden"><div className="border-b border-line/70 px-5 py-4"><h3 className="font-semibold text-ink">{t('Plans and renewals')}</h3></div><div className="divide-y divide-line/60">{activePlans.map(plan => { const contractEnd = parseOptionalDate(plan.contractEndDate); return <DataRow key={plan.id} titleI18nSkip={false} descriptionI18nSkip={false} title={<Link to={`/clients/${encodeURIComponent(plan.clientId)}`} className="hover:text-accent"><span data-i18n-skip>{plan.clientName}</span></Link>} description={<><span data-i18n-skip>{plan.name}</span> · {t('renewal')} {contractEnd ? formatLocalizedDate(contractEnd, locale) : t('not set')}</>} action={canSeePrices ? <span className="calm-number text-sm font-semibold text-ink">{formatMoney(monthlyValue.get(plan.id) || 0, 'MYR', locale)}</span> : undefined} />; })}</div></Surface><Surface className="overflow-hidden"><div className="border-b border-line/70 px-5 py-4"><h3 className="font-semibold text-ink">{t('Delivery output by worker')}</h3></div><div className="divide-y divide-line/60">{workers.map(item => <DataRow key={item.user.id} titleI18nSkip={false} descriptionI18nSkip={false} title={<span data-i18n-skip>{item.user.name}</span>} description={<span data-i18n-skip>{item.user.workerType || t('employee')}</span>} action={<span className="calm-number text-xs text-muted">{item.completed} {t('tasks')} · {item.delivered} {t('delivered')}</span>} />)}</div></Surface></div>
    <React.Suspense fallback={null}><DeliveryReviewPanel /></React.Suspense>
  </section>;

  if (persona === 'projectManager') {
    // Decisions for this PM only: reviews in their lane and work they can finalize.
    const personal = getPersonalReviewQueues(scopeTasks, { user: store.currentUser, users: store.users, roles: store.rolePermissions, scope: { clients: store.clients, projects: store.projects, users: store.users } });
    const waitingOnOthers = [
      { title: t('With department review'), tasks: personal.department },
      { title: t('Awaiting Staff Assignment'), tasks: awaitingStaffAssignment },
      { title: t('Client review (optional)'), tasks: personal.client },
    ].filter(item => item.tasks.length > 0);
    const projectRows = visibleProjects
      .filter(project => projectStatus(project) !== 'Closed')
      .map(project => ({ project, health: assessProjectHealth(project, visibleTasks, now) }))
      .sort((left, right) => {
        const rank = { atRisk: 0, attentionRequired: 1, onTrack: 2 } as const;
        return rank[left.health.health] - rank[right.health.health] || right.health.overdueCount - left.health.overdueCount;
      });
    const notAssignedTasks = scopeTasks.filter(task => isTaskOpen(task) && !task.assignedTo);
    const foldedCounts = [
      [monthsToPublish.length, 'Months to start'],
      [plansAtRisk.length, 'Monthly plans at risk'],
      [renewingSoon.length, 'Contracts ending'],
    ].filter(([count]) => Number(count) > 0);
    return <section className="space-y-6" aria-labelledby="portfolio-workbench-title">
      <h2 id="portfolio-workbench-title" className="sr-only">{t('Portfolio delivery')}</h2>
      <MetricStrip scrollOnPhone label={t('Portfolio summary')} items={[
        { label: t('Open tasks'), value: scopeTasks.filter(isTaskOpen).length, to: '/tasks' },
        { label: t('Overdue'), value: overdue.length, to: '/tasks?focus=overdue', tone: 'danger' },
        { label: t('Due today'), value: dueToday.length, to: `/tasks?dueFrom=${todayKey}&dueTo=${todayKey}` },
        { label: t('Awaiting your review'), value: personal.mine.length, to: '/manage?tab=review', tone: 'warning' },
        { label: t('Ready to finalize'), value: personal.completion.length, to: '/manage?tab=review', tone: 'warning' },
        { label: t('Not assigned yet'), value: notAssignedTasks.length, to: '/tasks?focus=unassigned', tone: 'warning' },
      ]} />
      {/* Reviews, closing and overdue work live on Manage work; the task list below comes first here. */}
      <details open={showPortfolio} className={cn(cardBase, 'group')} data-testid="pm-portfolio-details" onToggle={event => setShowPortfolio(event.currentTarget.open)}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-panel px-5 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 text-sm font-semibold text-ink">{t('Months, plans and projects')}{foldedCounts.length > 0 && <span className="font-normal text-muted"> · {foldedCounts.map(([count, label]) => `${t(String(label))} ${count}`).join(' · ')}</span>}</span>
          <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
        </summary>
        {showPortfolio && <div className="space-y-6 border-t border-line/70 p-4 sm:p-5">
      <div className="space-y-4">
        <Surface className="overflow-hidden"><div className="flex items-center justify-between border-b border-line/70 px-5 py-4"><h3 className="font-semibold text-ink">{t('Months to start')}</h3></div>
          <ul className="divide-y divide-line/60">{monthsToPublish.map(cycle => <li key={cycle.id} className="px-5 py-3 text-sm"><Link to={`/clients/${encodeURIComponent(cycle.clientId)}?tab=delivery&cycleId=${encodeURIComponent(cycle.id)}#cycle-${encodeURIComponent(cycle.id)}`} className="font-medium text-accent hover:underline"><span data-i18n-skip>{cycle.clientName}</span> · {t('Not started yet')}</Link></li>)}</ul>
          {monthsToPublish.length === 0 && <p className="px-5 py-4 text-sm text-muted">{t('No months waiting to start.')}</p>}
        </Surface>
        <MonthsToTidyPanel months={monthsToTidy} deliverables={store.deliverables} todayKey={todayKey} canManage={canManageServiceCycles(store.currentUser, store.rolePermissions)} />
        <Surface className="overflow-hidden"><div className="flex items-center justify-between border-b border-line/70 px-5 py-4"><h3 className="font-semibold text-ink">{t('Unlinked work this month')}</h3><CountLabel>{unlinkedWork.length}</CountLabel></div>
          <ul className="divide-y divide-line/60">{unlinkedWork.map(({ task, suggestion }) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
            <Link to={`/tasks?taskId=${encodeURIComponent(task.id)}`} data-i18n-skip className="font-medium text-ink hover:text-accent">{task.title}</Link>
            {suggestion ? <Link to={`/clients/${encodeURIComponent(suggestion.cycle.clientId)}?tab=delivery&cycleId=${encodeURIComponent(suggestion.cycle.id)}#cycle-${encodeURIComponent(suggestion.cycle.id)}`} className="text-accent hover:underline">{t('Suggested deliverable')}: <span data-i18n-skip>{suggestion.item.title}</span></Link> : <span className="text-muted">{t('No clear suggestion')}</span>}
          </li>)}</ul>{unlinkedWork.length === 0 && <p className="px-5 py-4 text-sm text-muted">{t('No unlinked work this month.')}</p>}
        </Surface>
      </div>
      {/* Unassigned work needs the PM to act, so it is listed here, not under waiting on others. */}
      <StuckWorkPanel tasks={scopeTasks} />
      {plansAtRisk.length > 0 && <Surface className="overflow-hidden" aria-labelledby="pm-plans-risk-title">
        <div className="flex items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
          <div><h3 id="pm-plans-risk-title" className="font-semibold text-ink">{t('Monthly plans at risk')}</h3><p className="mt-1 text-sm text-muted">{t('Deliveries are behind the calendar for this month.')}</p></div>
          <CountLabel>{plansAtRisk.length}</CountLabel>
        </div>
        <ul className="divide-y divide-line/60">{plansAtRisk.map(item => <li key={item.plan.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
          <Link to={`/clients/${encodeURIComponent(item.clientId)}`} className="min-h-6 min-w-0 truncate leading-6 text-sm font-semibold text-ink hover:text-accent"><span data-i18n-skip>{item.clientName}</span></Link>
          <span className="flex items-center gap-2 text-xs text-muted">{item.delivered}/{item.total} {t('Delivered')} {item.pace && <PaceChip pace={item.pace} />}</span>
        </li>)}</ul>
      </Surface>}
      {renewingSoon.length > 0 && <Surface className="overflow-hidden" aria-labelledby="pm-renewals-title">
        <div className="flex items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
          <div><h3 id="pm-renewals-title" className="font-semibold text-ink">{t('Renewals in the next 30 days')}</h3></div>
          <CountLabel>{renewingSoon.length}</CountLabel>
        </div>
        <ul className="divide-y divide-line/60">{renewingSoon.map(({ plan, days }) => <li key={plan.id} className="flex items-start justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <Link to={`/clients/${encodeURIComponent(plan.clientId)}`} className="block min-h-6 truncate text-sm font-semibold leading-6 text-ink hover:text-accent"><span data-i18n-skip>{plan.clientName} · {plan.name}</span></Link>
            <RenewalSignals plan={plan} />
          </div>
          <StatusChip tone={days <= 7 ? 'red' : 'amber'}>{days === 0 ? t('Ends today') : `${days} ${t('days left')}`}</StatusChip>
        </li>)}</ul>
      </Surface>}
      <NeedsMyAttention excludeProjectRisks taskDecisions={false} hideWhenEmpty />
      {waitingOnOthers.length > 0 && <section aria-labelledby="pm-waiting-title" className="space-y-3">
        <div><h2 id="pm-waiting-title" className="text-lg font-semibold text-ink">{t('Waiting on others')}</h2><p className="mt-1 text-sm text-muted">{t('Follow up if these stall. No decision is needed from you yet.')}</p></div>
        <div className="grid gap-4 xl:grid-cols-2">
          {waitingOnOthers.map(item => <TaskQueue key={item.title} title={item.title} tasks={item.tasks} empty="" />)}
        </div>
      </section>}
      <Surface className="overflow-hidden" aria-labelledby="project-health-title">
        <div className="flex items-center justify-between gap-3 border-b border-line/70 px-5 py-4">
          <div><h3 id="project-health-title" className="font-semibold text-ink">{t('Your projects')}</h3></div>
          <CountLabel>{projectRows.length}</CountLabel>
        </div>
        <div className="divide-y divide-line/60">
          {projectRows.slice(0, 6).map(({ project, health }) => {
            const tone = health.health === 'atRisk' ? 'red' : health.health === 'attentionRequired' ? 'amber' : 'emerald';
            const label = health.health === 'atRisk' ? 'At risk' : health.health === 'attentionRequired' ? 'Attention required' : 'On track';
            return <div key={project.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(230px,0.9fr)] sm:items-center sm:px-5">
              <div className="min-w-0">
                <Link to={`/tasks?projectId=${encodeURIComponent(project.id)}&project=${encodeURIComponent(project.projectName)}`} className="truncate text-sm font-semibold text-ink hover:text-accent"><span data-i18n-skip>{project.projectName}</span></Link>
                <p className="mt-1 truncate text-xs text-muted"><span data-i18n-skip>{project.clientName}</span> · {t('Next deadline')}: {health.nextDueDate ? formatLocalizedDate(parseOptionalDate(health.nextDueDate)!, locale) : t('No deadline')}</p>
              </div>
              <div className="min-w-0">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <StatusChip tone={tone}>{t(label)}</StatusChip>
                  <span className="text-xs text-muted">{health.completedCount}/{health.taskCount} {t('tasks complete')}</span>
                </div>
                <ProgressBar label={`${t('Task progress')} ${health.progressPercent ?? 0}%`} value={health.progressPercent ?? 0} max={100} />
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                  <span>{t(health.openCount === 1 ? '{count} open task' : '{count} open tasks', { count: health.openCount })}</span>
                  {health.overdueCount > 0 && <span className="text-red-700">{health.overdueCount} {t('overdue')}</span>}
                  {health.pendingApprovalCount > 0 && <span>{health.pendingApprovalCount} {t('waiting review')}</span>}
                </div>
              </div>
            </div>;
          })}
          {projectRows.length === 0 && <p className="px-5 py-8 text-center text-sm text-muted">{t('No projects are assigned to you yet.')}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 px-5 py-3 text-sm">
          <Link to="/projects" className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline">{projectRows.length > 6 ? `${t('View all projects')} (${projectRows.length})` : t('View companies and projects')}</Link>
          <Link to="/clients" className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline">{t('Monthly deliverables in Delivery tracker')}</Link>
        </div>
      </Surface>
      <Surface variant="inset" className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"><div><p className="text-sm font-semibold text-ink">{t('Commercial summary')}</p><p className="mt-0.5 text-xs text-muted">{activePlans.length} {t(activePlans.length === 1 ? 'active client package.' : 'active client packages.')}</p></div><p className="calm-number text-xl font-semibold text-ink">{canSeePrices ? formatMoney(contractedMonthly, 'MYR', locale) : t('Restricted')}</p></Surface>
      <React.Suspense fallback={null}><DeliveryReviewPanel /></React.Suspense>
        </div>}
      </details>
    </section>;
  }

  // Months that are behind come first; the rest wait in one closed row.
  const behind = [...plansAtRisk].sort((left, right) => Number(right.pace === 'missed') - Number(left.pace === 'missed'));
  const behindShown = showAllBehind ? behind : behind.slice(0, FIRST_ROWS);
  const moreBehind = behind.length - behindShown.length;
  const notBehind = activeCompanies.filter(item => !plansAtRisk.includes(item));
  // A short list is read in one look, so nothing in it is folded.
  const fewCompanies = activeCompanies.length <= FIRST_ROWS;
  const withoutMonth = notBehind.filter(item => !item.currentCycle).length;
  const monthRow = (item: typeof activeCompanies[number]) => (
    <div key={item.plan.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(200px,auto)] sm:items-center sm:px-5">
      <div className="min-w-0">
        <Link to={`/clients/${encodeURIComponent(item.clientId)}`} data-i18n-skip className="block min-h-6 truncate leading-6 text-sm font-semibold text-ink hover:text-accent">{item.clientName}</Link>
        <p className="mt-1 truncate text-xs text-muted"><span data-i18n-skip>{item.plan.name}</span>{item.currentCycle ? <> · {formatLocalizedDate(parseOptionalDate(item.currentCycle.periodStart)!, locale)} – {formatLocalizedDate(parseOptionalDate(item.currentCycle.periodEnd)!, locale)}</> : <> · {t(item.draftCycle ? 'Current month not started' : 'No month in progress')}</>}</p>
      </div>
      <div className="min-w-0">
        {item.currentCycle && item.total > 0 ? <>
        {item.pace && <div className="mb-1.5"><PaceChip pace={item.pace} /></div>}
        <ProgressBar className="mb-1.5" label={`${t('Done')} ${item.delivered + item.ready}/${item.total}`} value={item.delivered + item.ready} max={Math.max(item.total, 1)} />
        <div className="flex flex-wrap gap-1.5 text-xs text-muted">
          {item.delivered > 0 && <StatusChip tone="emerald">{item.delivered} {t('Delivered')}</StatusChip>}
          {item.ready > 0 && <StatusChip tone="blue">{item.ready} {t('Ready')}</StatusChip>}
          {item.inProgress > 0 && <StatusChip tone="indigo">{item.inProgress} {t('In Progress')}</StatusChip>}
          {item.planned > 0 && <StatusChip tone="slate">{item.planned} {t('Planned')}</StatusChip>}
        </div>
        </> : <StatusChip tone="slate">{t(item.draftCycle
          ? 'Not started yet'
          : item.currentCycle ? 'No deliverables this month' : 'No month in progress')}</StatusChip>}
        <CompanyTaskActivity activity={item.taskActivity} />
      </div>
    </div>
  );
  const healthShown = showAllHealth ? clientHealth : clientHealth.slice(0, FIRST_ROWS);
  const moreHealth = clientHealth.length - healthShown.length;

  return <section className="space-y-4" aria-labelledby="management-workbench-title">
    <WorkbenchHeader id="management-workbench-title" title={t('Company operations')} />
    <MetricStrip label={t('Company operations')} items={[
      { label: t('Contracted monthly value'), value: formatMoney(contractedMonthly, 'MYR', locale) },
      { label: t('Active companies'), value: activePlans.length, to: '/clients' },
      { label: t('Delivered this month'), value: deliveredThisMonth, to: '/clients' },
      { label: t('Plans at risk this month'), value: plansAtRisk.length, to: '/clients', tone: plansAtRisk.length ? 'danger' : undefined },
      { label: t('Monthly contract value at risk'), value: !canSeePrices ? t('Restricted') : riskValueKnown ? formatMoney(riskValue, 'MYR', locale) : t('Unavailable') },
      { label: t('Months to tidy up'), value: monthsToTidy.length, to: '/clients', tone: monthsToTidy.length ? 'warning' : undefined },
    ]} />
    {store.currentUser?.isSuperAdmin && <Surface className="overflow-hidden" aria-labelledby="company-health-title">
      <div className="border-b border-line/70 px-5 py-4"><h3 id="company-health-title" className="font-semibold text-ink">{t('Company health')}</h3></div>
      {clientHealth.length ? <ul className="divide-y divide-line/60">{healthShown.map(({ item, overdueMonths, unpublished, missingHod, oldReviews }) => <li key={item.clientId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"><Link to={`/clients/${encodeURIComponent(item.clientId)}`} data-i18n-skip className="font-semibold text-ink hover:text-accent">{item.clientName}</Link><span className="text-muted">{([['Overdue months', overdueMonths], ['Never started', unpublished], ['Projects without HOD', missingHod], ['Reviews over 2 days', oldReviews]] as const).filter(([, count]) => count > 0).map(([label, count]) => `${t(label)}: ${count}`).join(' · ')}</span></li>)}
        {moreHealth > 0 && <li className="px-5 py-2"><button type="button" className="min-h-11 text-sm font-semibold text-accent hover:underline" onClick={() => setShowAllHealth(true)}>{t('ui.showMore', { count: moreHealth })}</button></li>}
      </ul> : <p className="px-5 py-4 text-sm text-muted">{t('No open issues.')}</p>}
    </Surface>}
    <MonthsToTidyPanel months={monthsToTidy} deliverables={store.deliverables} todayKey={getTodayInputDate(now)} canManage={canManageServiceCycles(store.currentUser, store.rolePermissions)} />
    {store.currentUser?.isSuperAdmin && <StaffingGapsPanel users={store.users} projects={store.projects} tasks={store.tasks} />}
    <Surface className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-line/70 px-5 py-4">
        <div><h3 className="font-semibold text-ink">{t('Monthly deliverables')}</h3>{activeCompanies.length > 0 && <p className="mt-1 text-sm text-muted">{t('Progress counts completed work.')} {t('Company-wide task activity; separate from plan delivery progress.')}</p>}</div>
        <CountLabel>{activeCompanies.length}</CountLabel>
      </div>
      <div className="divide-y divide-line/60">
        {behindShown.map(monthRow)}
        {moreBehind > 0 && <div className="px-5 py-2">
          <button type="button" className="min-h-11 text-sm font-semibold text-accent hover:underline" onClick={() => setShowAllBehind(true)}>{t('ui.showMore', { count: moreBehind })}</button>
        </div>}
        {activeCompanies.length > 0 && behind.length === 0 && <p className="px-5 py-4 text-sm text-muted">{t('No company is behind this month.')}</p>}
        {fewCompanies ? notBehind.map(monthRow) : notBehind.length > 0 && <Fold title={t('Other companies')} note={<>{notBehind.length}{withoutMonth > 0 && ` (${t('No month in progress')}: ${withoutMonth})`}</>} remember="other-companies" summaryClassName="px-5 py-2">
          <div className="divide-y divide-line/60 border-t border-line/60">{notBehind.map(monthRow)}</div>
        </Fold>}
        {activeCompanies.length === 0 && <p className="px-5 py-10 text-center text-sm text-muted">{t('No active companies yet.')}</p>}
      </div>
    </Surface>
  </section>;
};

export default ServiceRoleDashboard;
