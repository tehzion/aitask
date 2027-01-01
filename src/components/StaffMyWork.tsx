import { usePageMemory } from '../hooks/usePageMemory';
import '../lib/pageCopy';
import { isTaskAssignee } from '../lib/taskAssignees';
import { getTaskDueText } from '../lib/taskDueText';
import { canApproveTaskInternally, isAwaitingHodAssignment } from '../lib/taskWorkflowAccess';
import { getLocalizedTaskStatus } from '../lib/localeLabels';
import '../lib/staffWorkflowCopy';
import { getTaskProgress } from '../lib/taskProgress';
import React from 'react';
import { AlertTriangle, ArrowRight, CalendarDays, CheckCircle2, ChevronDown, Clock3, ListChecks, Plus, RotateCcw } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import type { Task } from '../types';
import { FinanceBriefing } from './FinanceBriefing';
import { canViewAllTasks, canAccessPath, canViewServicePrices, getDashboardPersona, getVisibleTasks, isDepartmentScopedUser, isHodUser, canCreateTasksFromAnywhere } from '../lib/access';
import { buildStaffWorkQueue, getHodScopeTasks, getLatestRevisionNote, getUnavailableTaskDependencyCount, type HodWorkScope, getStaffBucketLabel, getStaffFocusTask, isStaffGuidedActionEnabled, isTaskWaitingOnEarlierSteps, type StaffWorkBucketKey } from '../lib/staffWorkspace';
import { getMemberDepartments, isMemberInDepartment } from '../lib/departments';
import { getTeamWorkloadSummaries, isTaskOpen } from '../lib/taskReporting';
import { isTaskAwaitingAcceptance } from '../lib/taskCompletion';
import { getTodayInputDate } from '../lib/utils';
import { pageShell } from './uiTokens';
import { Button, MetaLine, SegmentedTabs, StatusChip, Surface } from './ui';
import ShortcutKey from './ShortcutKey';
import BackendFreshness from './BackendFreshness';
import StaffWorkItem from './StaffWorkItem';
import { useRevisionAllowance } from '../hooks/useRevisionAllowance';
import { formatLocalizedWeekdayDate } from '../lib/i18n';
import { useI18n } from './I18nProvider';
import { useLocalToday } from '../hooks/useLocalToday';
import { getStaffDashboardMetrics } from '../lib/staffDashboard';
import { useQuickAssign } from '../hooks/useQuickAssign';
import { useAssigneeWorkload, type AssigneeWorkload } from '../hooks/useAssigneeWorkload';
import QuickAssignSelect from './QuickAssignSelect';
import { useQuickTaskAction } from '../hooks/useQuickTaskAction';
import WorkloadLine from './WorkloadLine';
import HodStaffWorkload from './HodStaffWorkload';
import DepartmentDeliveryGlance from './DepartmentDeliveryGlance';
import MyDeliveryRecord from './MyDeliveryRecord';

/**
 * The focus card's main button is the next step when it takes one click, such
 * as Start work or Send for review; opening the task stays beside it (role audit).
 */
const FocusTaskActions: React.FC<{ task: Task; openLabel: string; openFirst?: boolean; onOpen: () => void }> = ({ task, openLabel, openFirst, onOpen }) => {
  const { t } = useI18n();
  const quickAction = useQuickTaskAction(task);
  // Work is looked at before it is approved, so a review opens the task.
  if (!quickAction || openFirst) {
    return <Button data-opens-task={task.id} onClick={onOpen} className="w-full lg:w-auto">{openLabel} <ArrowRight className="h-4 w-4" /></Button>;
  }
  return (
    <div className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto lg:flex-col">
      <Button onClick={() => { void quickAction.run(); }} disabled={quickAction.busy} aria-busy={quickAction.busy} aria-describedby="staff-focus-title" className="w-full lg:w-auto">{t(quickAction.label)} <ArrowRight className="h-4 w-4" /></Button>
      <Button data-opens-task={task.id} variant="secondary" onClick={onOpen} className="w-full lg:w-auto">{openLabel}</Button>
    </div>
  );
};

/** Handing the task to Staff happens on the row; the title still opens it. */
const AwaitingAssignmentRow: React.FC<{ task: Task; workload?: AssigneeWorkload; onOpen: () => void }> = ({ task, workload, onOpen }) => {
  const { t } = useI18n();
  const quickAssign = useQuickAssign(task);
  return <div className="flex flex-col sm:flex-row sm:items-center">
    <button type="button" data-opens-task={task.id} onClick={onOpen} className="flex min-w-0 flex-1 items-center justify-between gap-3 px-5 py-4 text-left hover:bg-inset/65 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40">
      <span className="min-w-0"><span data-i18n-skip className="line-clamp-2 font-semibold text-ink">{task.title}</span><span className="mt-1 block text-xs text-muted"><span data-i18n-skip>{task.projectName || task.clientName}</span> · {t('Priority')}: {t(task.priority)}</span></span>
      <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
    </button>
    {quickAssign && <div className="flex px-5 pb-4 sm:w-56 sm:pb-0 sm:pl-0"><QuickAssignSelect task={task} quickAssign={quickAssign} workload={workload} className="min-h-11 sm:min-h-10" /></div>}
  </div>;
};

const bucketOrder: StaffWorkBucketKey[] = ['needs_action', 'up_next', 'waiting', 'done'];

const StaffMyWork: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const scope: HodWorkScope = searchParams.get('scope') === 'mine' ? 'mine' : searchParams.get('scope') === 'delegated' ? 'delegated' : 'department';
  const { locale, t } = useI18n();
  const { currentUser, tasks: allTasks, clients, projects, users, rolePermissions, clientPlans, taskStatuses, serviceCycles, deliverables, backend, setCreateTaskModalOpen } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    tasks: state.tasks,
    clients: state.clients,
    projects: state.projects,
    users: state.users,
    rolePermissions: state.rolePermissions,
    clientPlans: state.clientPlans,
    taskStatuses: state.taskStatuses,
    serviceCycles: state.serviceCycles,
    deliverables: state.deliverables,
    backend: state.backend,
    setCreateTaskModalOpen: state.setCreateTaskModalOpen,
  })));
  const canCreateTask = canCreateTasksFromAnywhere(currentUser, rolePermissions);
  const todayDate = useLocalToday();
  const today = getTodayInputDate(todayDate);
  const isHod = isHodUser(currentUser, rolePermissions);
  // A department-scoped custom-role lead oversees their department just like an
  // HOD, so they must see department work on the My work dashboard too.
  const isDepartmentLead = isHod || isDepartmentScopedUser(currentUser, rolePermissions);
  const accessibleTasks = React.useMemo(
    () => getVisibleTasks(currentUser, allTasks, rolePermissions, { clients, projects }),
    [allTasks, clients, currentUser, projects, rolePermissions],
  );
  const visibleTasks = React.useMemo(
    () => accessibleTasks.filter(task => isDepartmentLead || isTaskAssignee(task, currentUser?.id)),
    [accessibleTasks, currentUser?.id, isDepartmentLead],
  );
  const tasks = React.useMemo(() => isHod ? getHodScopeTasks(visibleTasks, currentUser?.id, scope) : visibleTasks, [currentUser?.id, isHod, scope, visibleTasks]);
  const awaitingStaffAssignment = React.useMemo(
    () => isHod && currentUser
      ? visibleTasks.filter(task => isAwaitingHodAssignment(task)
        && (task.responsibleHodId === currentUser.id || task.assignedTo === currentUser.id))
      : [],
    [currentUser, isHod, visibleTasks],
  );
  const assigneeWorkload = useAssigneeWorkload(awaitingStaffAssignment.length > 0);
  const departmentTasks = React.useMemo(() => visibleTasks.filter(task => isMemberInDepartment(currentUser, task.department)), [currentUser, visibleTasks]);
  const workload = React.useMemo(() => {
    if (!isDepartmentLead || !currentUser) return [];
    const members = users.filter(member => getMemberDepartments(currentUser).some(department => isMemberInDepartment(member, department)));
    return getTeamWorkloadSummaries(departmentTasks, members, 'overall', todayDate)
      .sort((left, right) => right.overdue - left.overdue || right.open - left.open || left.member.name.localeCompare(right.member.name));
  }, [currentUser, departmentTasks, isDepartmentLead, todayDate, users]);
  const [showOtherStaff, setShowOtherStaff] = usePageMemory('other-staff', false);
  // Work waiting on earlier steps sorts last and never becomes the focus card.
  const isBlocked = React.useCallback((task: Task) => isTaskWaitingOnEarlierSteps(task, accessibleTasks), [accessibleTasks]);
  const queue = React.useMemo(
    () => buildStaffWorkQueue(tasks, today, {
      isActionable: task => isStaffGuidedActionEnabled(task, taskStatuses, currentUser, rolePermissions, { users, clients, projects }, { tasks: allTasks, cycles: serviceCycles, deliverables }),
      isBlocked,
      actorId: currentUser?.id,
      // An HOD's own hand-out decisions are action items, not "up next".
      needsAction: task => isHod && Boolean(currentUser) && task.assignedTo === currentUser?.id && isAwaitingHodAssignment(task),
    }),
    [allTasks, clients, currentUser, deliverables, isBlocked, isHod, projects, rolePermissions, serviceCycles, taskStatuses, tasks, today, users],
  );
  const canReviewTask = (task: Task) => canApproveTaskInternally(currentUser, task, rolePermissions, { users, clients, projects });
  // For an HOD: work to review, work to hand out and help to answer, before a Staff member's own task.
  const focusTask = getStaffFocusTask(queue, isBlocked, task => isHod && (canReviewTask(task) || Boolean(task.workState?.blocker)
    || (task.assignedTo === currentUser?.id && isAwaitingHodAssignment(task))));
  const focusIsReview = Boolean(focusTask) && isHod && canReviewTask(focusTask!);
  const focusRevisionNote = focusTask && !['Waiting Approval', 'Approved'].includes(focusTask.status) ? getLatestRevisionNote(focusTask) : undefined;
  const focusRevisionLabel = useRevisionAllowance(focusTask ?? { revisionCount: 0, projectId: undefined }).label;
  // Nothing is left to do while every waiting task waits for a colleague's help.
  const onlyWaitingForHelp = queue.waiting.length > 0 && queue.waiting.every(task => task.workState?.blocker?.openedBy === currentUser?.id);
  const waitingOnEarlierSteps = [...queue.needs_action, ...queue.up_next].filter(isBlocked).length;
  // Finished work never opens by default; Done stays one tab away as history.
  const defaultBucket = queue.needs_action.length > 0 ? 'needs_action' : queue.up_next.length > 0 ? 'up_next' : queue.waiting.length > 0 ? 'waiting' : 'needs_action';
  // A choice belongs to the scope it was made in; another scope starts on its default.
  const [chosenBucket, setChosenBucket] = usePageMemory<{ scope: string; bucket: StaffWorkBucketKey } | null>('work-bucket', null);
  const activeBucket = chosenBucket?.scope === scope ? chosenBucket.bucket : defaultBucket;

  const { overdueTasks, todayTasks, blockedCount, unavailableDependencyTaskCount, assignedClientCount, activePlanCount, renewals, renewalPlans, linkedOutputs, dueToday, waitingReview, revisions } = React.useMemo(
    () => getStaffDashboardMetrics(tasks, accessibleTasks, clientPlans, todayDate, clients),
    [accessibleTasks, clientPlans, clients, tasks, todayDate],
  );
  const contextUnavailableDependencyTaskCount = isDepartmentLead
    ? departmentTasks.filter(task => getUnavailableTaskDependencyCount(task, accessibleTasks) > 0).length
    : unavailableDependencyTaskCount;
  const [deadlinesOpen, setDeadlinesOpen] = React.useState(false);
  const finance = currentUser?.role === 'Staff' && isMemberInDepartment(currentUser, 'Account & Finance');
  const persona = getDashboardPersona(currentUser);
  // Department leads get these counts from the queues and the people list.
  const [showReviews, setShowReviews] = usePageMemory('staff-pending-reviews', false);
  const pendingReviews = tasks.filter(task => isTaskOpen(task) && task.status === 'Waiting Approval');
  const roleInsight = isDepartmentLead
    ? undefined
    : persona === 'operation'
    ? { title: t('At a glance'), values: [[t('Due today'), dueToday], [t('Waiting review'), waitingReview], [t('Blocked tasks'), blockedCount]] as const }
    : persona === 'account'
      ? { title: t('My companies at a glance'), values: [[t('Assigned companies'), assignedClientCount], [t('Running plans'), activePlanCount], [t('Renewals'), renewals]] as const }
    : { title: t('At a glance'), values: [[t('Client deliveries'), linkedOutputs], [t('Blocked tasks'), blockedCount], [t('Revisions'), revisions]] as const };

  const openTask = (taskId: string) => {
    const params = new URLSearchParams({ taskId });
    if (isHod) params.set('scope', scope);
    navigate(`/tasks?${params}`);
  };

  return (
    <div data-onboarding-target="dashboard-overview" className={`${pageShell} max-w-6xl space-y-6`}>
      <header className="flex flex-col gap-4 border-b border-line/70 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="calm-eyebrow">{formatLocalizedWeekdayDate(todayDate, locale)}</p>
          <h1 className="mt-1 text-2xl font-semibold leading-9 tracking-tight text-ink sm:text-4xl">{isDepartmentLead ? t('Department work') : t('My work')}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:flex-col sm:items-end">
          {canCreateTask && <Button data-onboarding-target="create-task" aria-keyshortcuts="N" onClick={() => setCreateTaskModalOpen(true)}><Plus className="h-4 w-4" />{t('New task')}<ShortcutKey className="ml-1">N</ShortcutKey></Button>}
          <BackendFreshness />
        </div>
      </header>

      <nav className="grid grid-cols-2 gap-px overflow-hidden rounded-panel bg-line/70 ring-1 ring-line/70 sm:grid-cols-4" aria-label={t('Assignment overview')}>
        {([
          [t('Active tasks'), tasks.filter(isTaskOpen).length, `/tasks${isHod ? `?scope=${scope}` : ''}`],
          [t('Needs action'), queue.needs_action.length, `/tasks?queue=needs_action${isHod ? `&scope=${scope}` : ''}`],
          [t('Help requested'), tasks.filter(task => isTaskOpen(task) && task.workState?.blocker).length, `/tasks?help=1${isHod ? `&scope=${scope}` : ''}`],
          [t('Not accepted yet'), tasks.filter(isTaskAwaitingAcceptance).length, `/tasks?unaccepted=1${isHod ? `&scope=${scope}` : ''}`],
        ] as const).map(([label, value, to]) => (
          <Link key={to} to={to} className="min-h-11 bg-surface px-4 py-3 transition-colors hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40">
            <strong className="calm-number block text-xl font-semibold text-ink">{value}</strong>
            <span className="mt-1 block text-xs text-muted">{label}</span>
          </Link>
        ))}
      </nav>

      {isHod && <SegmentedTabs<HodWorkScope>
        items={[
          { id: 'mine', label: t('My assignments'), count: getHodScopeTasks(visibleTasks, currentUser?.id, 'mine').filter(isTaskOpen).length },
          { id: 'delegated', label: t('Delegated by me'), count: getHodScopeTasks(visibleTasks, currentUser?.id, 'delegated').filter(isTaskOpen).length },
          { id: 'department', label: t('Department work'), count: visibleTasks.filter(isTaskOpen).length },
        ]}
        value={scope}
        onChange={value => {
          setChosenBucket(null);
          setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('scope', value); return next; }, { replace: true });
        }}
        label={t('HOD work scope')}
        idPrefix="hod-dashboard-scope"
        panelId="hod-dashboard-work"
        variant="underline"
      />}
      <div id="hod-dashboard-work" role={isHod ? 'tabpanel' : undefined} aria-labelledby={isHod ? `hod-dashboard-scope-tab-${scope}` : undefined} tabIndex={isHod ? 0 : undefined} className="space-y-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
      {isHod && awaitingStaffAssignment.length > 0 && <section aria-labelledby="hod-awaiting-staff-title">
        <div className="flex items-end justify-between gap-3">
          <div><h2 id="hod-awaiting-staff-title" className="text-xl font-semibold tracking-tight text-ink">{t('Tasks Awaiting Staff Assignment')}</h2></div>
          <StatusChip tone="amber">{awaitingStaffAssignment.length}</StatusChip>
        </div>
        <Surface className="mt-4 divide-y divide-line/70 overflow-hidden">
          {awaitingStaffAssignment.slice(0, 8).map(task => <AwaitingAssignmentRow key={task.id} task={task} workload={assigneeWorkload} onOpen={() => openTask(task.id)} />)}
        </Surface>
      </section>}
      {focusTask ? (
        <section aria-labelledby="staff-focus-title" className="calm-raised p-5 sm:p-6">
          <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-end">
            <div className="min-w-0">
              <p className="calm-eyebrow">{t(focusTask.workState?.blocker ? 'Help requested' : 'Do this next')}</p>
              <h2 data-i18n-skip id="staff-focus-title" className="mt-2 line-clamp-3 text-balance text-xl font-semibold tracking-tight text-ink sm:line-clamp-none sm:text-3xl">{focusTask.title}</h2>
              <MetaLine className="mt-2"><span data-i18n-skip>{focusTask.clientName}{focusTask.projectName ? ` · ${focusTask.projectName}` : ''}</span>{focusTask.assignedTo !== currentUser?.id && <> · {t('Assigned')}: <span data-i18n-skip>{users.find(member => member.id === focusTask.assignedTo)?.name || t('Unassigned')}</span></>}</MetaLine>
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                <StatusChip tone={focusTask.revisionCount > 0 ? 'amber' : focusTask.status === 'In Progress' ? 'blue' : 'slate'}>{focusTask.revisionCount > 0 ? focusRevisionLabel : getLocalizedTaskStatus(focusTask.status, locale)}</StatusChip>
                <span className="calm-meta">{getTaskDueText(focusTask, locale)}</span>
                <span className="calm-meta">{t('Priority')}: {t(focusTask.priority)}</span>
                {isBlocked(focusTask) && <StatusChip tone="slate">{t('Waits on an earlier step')}</StatusChip>}
              </div>
              {focusRevisionNote && <p className="mt-3 max-w-[60ch] text-sm leading-6 text-ink"><span className="font-semibold">{t('What to fix')}:</span> <span data-i18n-skip className="whitespace-pre-wrap">{focusRevisionNote}</span></p>}
              {focusTask.workState?.blocker?.reason && <p data-i18n-skip className="mt-3 max-w-[60ch] whitespace-pre-wrap text-sm leading-6 text-ink">{focusTask.workState.blocker.reason}</p>}
              {focusTask.status === 'In Progress' && (
                <div className="mt-5 max-w-md">
                  <div className="flex items-center justify-between text-xs font-medium text-muted"><span>{t('Task progress')}</span><span className="calm-number text-ink">{getTaskProgress(focusTask, users)}%</span></div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-inset ring-1 ring-line/60"><div className="h-full rounded-full bg-accent" style={{ width: `${getTaskProgress(focusTask, users)}%` }} /></div>
                </div>
              )}
            </div>
            <FocusTaskActions task={focusTask} openFirst={focusIsReview} openLabel={focusIsReview ? t('Review work') : isHod && focusTask.assignedTo === currentUser?.id && isAwaitingHodAssignment(focusTask) ? t('Assign to…') : t('Open task')} onOpen={() => openTask(focusTask.id)} />
          </div>
        </section>
      ) : (
        <Surface variant="raised" className="p-6 sm:p-8">
          {queue.waiting.length > 0 || waitingOnEarlierSteps > 0 ? <Clock3 aria-hidden="true" className="h-9 w-9 text-accent" /> : <CheckCircle2 aria-hidden="true" className="h-9 w-9 text-accent" />}
          <h2 className="mt-4 text-xl font-semibold text-ink">{waitingOnEarlierSteps > 0 ? t('Nothing can start yet') : onlyWaitingForHelp ? t('Waiting for help') : queue.waiting.length > 0 ? t('Waiting for review') : isHod && scope === 'department' ? t('Your department queue is clear') : t('Your assigned queue is clear')}</h2>
          <p className="mt-1 max-w-[52ch] text-sm leading-6 text-muted">{waitingOnEarlierSteps > 0
            ? t(waitingOnEarlierSteps === 1 ? '{count} task is waiting on an earlier step. It moves here when that step is done.' : '{count} tasks are waiting on earlier steps. They move here when those steps are done.', { count: waitingOnEarlierSteps })
            : onlyWaitingForHelp ? t('Your help request was sent. The task returns to Needs action when the blocker is cleared.') : queue.waiting.length > 0 ? <>{queue.waiting.length} {t('Waiting review')}</> : isHod ? t('New department work will appear here. Finished tasks stay under Done.') : t('New assignments will appear here. Finished tasks stay under Done.')}</p>
        </Surface>
      )}

      {!(isHod && bucketOrder.every(bucket => queue[bucket].length === 0)) && <section aria-labelledby="staff-queue-title">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div><h2 id="staff-queue-title" className="text-xl font-semibold tracking-tight text-ink">{isHod && scope === 'department' ? t('Department queue') : isHod && scope === 'delegated' ? t('Delegated by me') : t('Assigned queue')}</h2></div>
          <Link to={isHod ? `/tasks?scope=${scope}` : "/tasks?period=all"} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-ink hover:text-accent hover:underline">{t(isDepartmentLead ? 'Department tasks' : 'All work')} <ArrowRight className="h-4 w-4" /></Link>
        </div>
        <div className="mt-4">
          <SegmentedTabs<StaffWorkBucketKey>
            items={bucketOrder.map(bucket => ({ id: bucket, label: t(getStaffBucketLabel(bucket)), count: queue[bucket].length }))}
            value={activeBucket}
            onChange={bucket => {
              setChosenBucket({ scope, bucket });
            }}
            label={t('Staff work queue')}
            idPrefix="staff-queue"
            panelId="staff-queue-panel"
            variant="underline"
          />
        </div>
        <Surface id="staff-queue-panel" role="tabpanel" aria-labelledby={`staff-queue-tab-${activeBucket}`} tabIndex={0} className="mt-3 overflow-hidden divide-y divide-line/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
          {queue[activeBucket].slice(0, 8).map(task => <StaffWorkItem key={task.id} task={task} allTasks={accessibleTasks} users={users} onOpen={item => openTask(item.id)} />)}
          {queue[activeBucket].length === 0 && <div className="px-5 py-12 text-center"><ListChecks className="mx-auto h-7 w-7 text-muted/60" aria-hidden="true" /><p className="mt-3 text-sm font-semibold text-ink">{t(activeBucket === 'needs_action' ? 'feedback.noNeedsAction' : activeBucket === 'up_next' ? 'feedback.noUpNext' : activeBucket === 'waiting' ? 'feedback.noWaiting' : 'feedback.noDone')}</p><p className="mt-1 text-sm text-muted">{t('Choose another queue to review your work.')}</p></div>}
        </Surface>
      </section>}

      </div>

      {finance && canAccessPath(currentUser, '/reports', rolePermissions) && canViewServicePrices(currentUser, rolePermissions) && <FinanceBriefing />}
      {(overdueTasks.length + todayTasks.length > 0) && <details onToggle={event => setDeadlinesOpen(event.currentTarget.open)} className="rounded-control border border-line p-4 text-sm">
        <summary className="cursor-pointer font-semibold">{t('Deadline reminders')} · {t('Overdue')} ({overdueTasks.length}) · {t('Due today')} ({todayTasks.length})</summary>
        {deadlinesOpen && [...overdueTasks, ...todayTasks].sort((a,b) => a.dueDate.localeCompare(b.dueDate)).map(task =>
          <button key={task.id} type="button" data-opens-task={task.id} onClick={() => openTask(task.id)} className="mt-1 flex w-full flex-wrap gap-2 border-t border-line py-3 text-left hover:underline">
            <span className="tabular-nums">{task.dueDate.slice(0,10)}</span>
            <span data-i18n-skip className="min-w-0 break-words">{task.clientName} · {task.title}</span>
          </button>)}
      </details>}
      {!isDepartmentLead && pendingReviews.length > 0 && <details open={showReviews}
        onToggle={event => setShowReviews(event.currentTarget.open)} className="rounded-panel border border-line bg-surface px-5">
        <summary className="cursor-pointer py-4 font-semibold">{t('Submitted for review')} · {pendingReviews.length}</summary>
        {pendingReviews.map(task => <button key={task.id} type="button" data-opens-task={task.id} onClick={() => openTask(task.id)}
          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 border-t border-line py-3 text-left hover:underline">
          <span data-i18n-skip className="min-w-0 break-words">{task.clientName} · {task.title}</span>
          <span className="text-sm text-muted">{task.dueDate?.slice(0,10) || t('Missing due date')}</span>
        </button>)}
      </details>}
      {roleInsight && <Surface variant="inset" className="overflow-hidden" aria-labelledby="staff-role-context">
        <div className="px-5 py-4"><h2 id="staff-role-context" className="font-semibold text-ink">{roleInsight.title}</h2></div>
        <div className="grid grid-cols-3 divide-x divide-line border-t border-line bg-surface/60">
          {roleInsight.values.map(([label, value]) => <div key={label} className="px-3 py-4 sm:px-5"><p className="calm-number text-xl font-semibold text-ink">{value}</p><p className="mt-1 text-xs leading-4 text-muted">{label}</p></div>)}
        </div>
      </Surface>}
      {contextUnavailableDependencyTaskCount > 0 && <p className="flex items-start gap-2 text-sm text-muted"><AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /><span>{t(contextUnavailableDependencyTaskCount === 1 ? '{count} task waits on an earlier step you cannot see. Ask your PM if it is urgent.' : '{count} tasks wait on earlier steps you cannot see. Ask your PM if one is urgent.', { count: contextUnavailableDependencyTaskCount })}</span></p>}

      {isHod && isDepartmentLead && <DepartmentDeliveryGlance tasks={departmentTasks} />}
      {!isDepartmentLead && currentUser && <MyDeliveryRecord personId={currentUser.id} tasks={visibleTasks} />}

      {persona === 'account' && !isDepartmentLead && renewalPlans.length > 0 && <section aria-labelledby="account-renewals-title">
        <h2 id="account-renewals-title" className="text-xl font-semibold tracking-tight text-ink">{t('Upcoming renewals')}</h2>
        <p className="mt-1 text-sm text-muted">{t('Plans for your clients that end in the next 30 days.')}</p>
        <Surface className="mt-4 divide-y divide-line/70 overflow-hidden">
          {renewalPlans.map(({ plan, daysLeft }) => <Link key={plan.id} to={`/clients/${encodeURIComponent(plan.clientId)}`} className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-inset/65 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
            <span className="min-w-0"><span data-i18n-skip className="block truncate font-semibold text-ink">{plan.clientName}</span><span data-i18n-skip className="block truncate text-sm text-muted">{plan.name}</span></span>
            <span className="shrink-0 text-sm font-medium text-ink">{daysLeft === 0 ? t('Ends today') : daysLeft === 1 ? t('Ends tomorrow') : t('ui.endsInDays', { count: daysLeft })}</span>
          </Link>)}
        </Surface>
      </section>}

      {isHod && <section aria-labelledby="hod-workload-title">
        <h2 id="hod-workload-title" className="text-xl font-semibold tracking-tight text-ink">{t('Department workload')}</h2>
        <p className="mt-1 text-sm text-muted">{t('Visible department work only.')}</p>
        <Surface className="mt-4 divide-y divide-line/70 overflow-hidden">
          {workload.map(({ member, open, overdue, dueThisWeek }) => <WorkloadLine key={member.id} name={member.name} open={open} overdue={overdue} dueThisWeek={dueThisWeek} to={`/tasks?scope=department&assignee=${encodeURIComponent(member.id)}`} />)}
          {workload.length === 0 && <p className="px-5 py-8 text-sm text-muted">{t('No department members available.')}</p>}
        </Surface>
        {currentUser && <details open={showOtherStaff} className="group mt-2" onToggle={event => setShowOtherStaff(event.currentTarget.open)}>
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-control text-sm font-semibold text-accent hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-details-marker]:hidden">{t('Staff workload across departments')}<ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-180" /></summary>
          {showOtherStaff && <HodStaffWorkload userId={currentUser.id} mode={backend.mode} tasks={allTasks} visibleTasks={visibleTasks} users={users} roles={rolePermissions} today={todayDate} />}
        </details>}
      </section>}

      <div className="flex flex-wrap items-center gap-4 text-sm">
        {canAccessPath(currentUser, '/calendar', rolePermissions) && <Link to="/calendar" className="inline-flex min-h-11 items-center gap-2 font-semibold text-ink hover:text-accent hover:underline"><CalendarDays className="h-4 w-4" aria-hidden="true" />{finance && canViewAllTasks(currentUser, rolePermissions) ? t('Team schedule') : t('Open schedule')}</Link>}
        {revisions > 0 && <span className="inline-flex items-center gap-2 text-amber-700"><RotateCcw className="h-4 w-4" />{t(`${revisions} active revision${revisions === 1 ? '' : 's'}`)}</span>}
      </div>
    </div>
  );
};

export default StaffMyWork;
