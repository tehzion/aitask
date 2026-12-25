import '../lib/pageCopy';
import { isTaskAssignee } from '../lib/taskAssignees';
import { getLocalizedDepartment, getLocalizedTaskStatus } from '../lib/localeLabels';
import UnavailableWork from './UnavailableWork';
import '../lib/staffWorkflowCopy';
import '../lib/taskStageCopy';
import React from 'react';
import { Filter, ListFilter, Plus, Search, X } from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { resolveTaskReturnTo } from '../lib/taskReturn';
import { useShallow } from 'zustand/react/shallow';
import type { Priority, TaskStatus } from '../types';
import { useStore } from '../store';
import { getVisibleTasks, isDepartmentScopedUser, isHodUser, canCreateTasksFromAnywhere } from '../lib/access';
import { buildStaffWorkQueue, getHodScopeTasks, isStaffGuidedActionEnabled } from '../lib/staffWorkspace';
import { normalizeDepartment } from '../lib/departments';
import { isAwaitingHodAssignment } from '../lib/taskWorkflowAccess';
import { getTodayInputDate } from '../lib/utils';
import { Button, PageHeader, SegmentedTabs, Surface } from './ui';
import ShortcutKey from './ShortcutKey';
import { inputBase, pageShell } from './uiTokens';
import SideSheet from './SideSheet';
import StaffTaskFocus from './StaffTaskFocus';
import StaffWorkItem from './StaffWorkItem';
import TaskDetailsModal from './TaskDetailsModal';
import { canEditTask } from '../lib/access';
import { useI18n } from './I18nProvider';
import { useImeSafeInput } from '../hooks/useImeSafeInput';
import { useLocalToday } from '../hooks/useLocalToday';
import { isTaskOpen } from '../lib/taskReporting';
import { isTaskAwaitingAcceptance } from '../lib/taskCompletion';
import { shouldApplyTaskListScope, TASK_LIST_SCOPE_PARAM } from '../lib/taskListScope';
import { countTasksByStageFilter, isTaskInStageFilter, parseTaskStageFilter, type TaskStageFilter } from '../lib/taskStage';
import { isTaskOverdue } from '../lib/taskReporting';
import TaskStageFilterBar from './TaskStageFilterBar';

// Portfolio replaced the PM dashboard (team feedback, 9 Nov 2026). Its overview
// (summary, review lanes, stuck work, plans at risk, renewals, project health)
// sits above the full task list. Lazy so Staff and HOD never load it.
const LIST_STEP = 50;
const ServiceRoleDashboard = React.lazy(() => import('./ServiceRoleDashboard'));

// Older links used queue tabs; map them onto the shared stage tabs.
const legacyQueueStage: Record<string, TaskStageFilter> = { done: 'completed', waiting: 'review', up_next: 'todo' };
const priorities: Priority[] = ['Urgent', 'High', 'Medium', 'Low'];

const StaffAllWork: React.FC<{ viewsSlot?: React.ReactNode }> = ({ viewsSlot }) => {
  const { locale, t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { currentUser, tasks: allTasks, rolePermissions, taskStatuses, clients: clientProfiles, projects, users, serviceCycles, deliverables, setCreateTaskModalOpen } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    tasks: state.tasks,
    rolePermissions: state.rolePermissions,
    taskStatuses: state.taskStatuses,
    clients: state.clients,
    projects: state.projects,
    users: state.users,
    serviceCycles: state.serviceCycles,
    deliverables: state.deliverables,
    setCreateTaskModalOpen: state.setCreateTaskModalOpen,
  })));
  const canCreateTask = canCreateTasksFromAnywhere(currentUser, rolePermissions);
  const legacyQueue = searchParams.get('queue') || '';
  const stage: TaskStageFilter = searchParams.has(TASK_LIST_SCOPE_PARAM) ? parseTaskStageFilter(searchParams.get(TASK_LIST_SCOPE_PARAM)) : legacyQueueStage[legacyQueue] || 'active';
  const needsActionOnly = legacyQueue === 'needs_action';
  const overdueOnly = searchParams.get('focus') === 'overdue';
  const unassignedOnly = searchParams.get('focus') === 'unassigned';
  const setParam = (key: string, value: string, defaultValue = 'All') => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      if (value && value !== defaultValue) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };
  const setStage = (value: TaskStageFilter) => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    if (legacyQueueStage[next.get('queue') || '']) next.delete('queue');
    next.delete('status');
    if (value === 'active') next.delete(TASK_LIST_SCOPE_PARAM); else next.set(TASK_LIST_SCOPE_PARAM, value);
    return next;
  }, { replace: true });
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const helpOnly = searchParams.get('help') === '1';
  const unacceptedOnly = searchParams.get('unaccepted') === '1';
  const client = (searchParams.get('client') || 'All');
  const setClient = (value: string) => setParam('client', value);
  const project = (searchParams.get('project') || 'All');
  const setProject = (value: string) => setParam('project', value);
  const assignee = (searchParams.get('assignee') || 'All');
  const setAssignee = (value: string) => setParam('assignee', value);
  const requestedDepartment = searchParams.get('department') || 'All';
  const department = normalizeDepartment(requestedDepartment) || requestedDepartment;
  const setDepartment = (value: string) => setParam('department', value);
  const creator = (searchParams.get('creator') || 'All');
  const setCreator = (value: string) => setParam('creator', value);
  const status = (searchParams.get('status') || 'All') as TaskStatus;
  const setStatus = (value: TaskStatus) => setParam('status', value);
  const priority = (searchParams.get('priority') || 'All') as Priority | 'All';
  const setPriority = (value: Priority | 'All') => setParam('priority', value);
  const dueFrom = (searchParams.get('dueFrom') || '');
  const setDueFrom = (value: string) => setParam('dueFrom', value);
  const dueTo = (searchParams.get('dueTo') || '');
  const setDueTo = (value: string) => setParam('dueTo', value);
  const [fullEditorOpen, setFullEditorOpen] = React.useState(false);
  const search = searchParams.get('search') || '';
  const updateSearch = (value: string) => setParam('search', value, '');
  const searchInput = useImeSafeInput(search, updateSearch, { commitDelayMs: 180 });

  const visibleTasks = React.useMemo(
    () => getVisibleTasks(currentUser, allTasks, rolePermissions, { clients: clientProfiles, projects }),
    [allTasks, clientProfiles, currentUser, projects, rolePermissions],
  );
  const isHod = isHodUser(currentUser, rolePermissions);
  // A department-scoped custom-role lead oversees a department just like an HOD,
  // so the page is titled for oversight even though the HOD-only scope tabs and
  // getHodScopeTasks below stay limited to real HODs (matching StaffMyWork).
  const isDepartmentLead = isHod || isDepartmentScopedUser(currentUser, rolePermissions);
  const isProjectManager = currentUser?.role === 'Project Manager';
  const scopeView = searchParams.get('scope') === 'mine' ? 'mine' : searchParams.get('scope') === 'delegated' ? 'delegated' : 'department';
  const setScopeView = (value: 'mine' | 'delegated' | 'department') => setParam('scope', value, 'department');
  const tasks = React.useMemo(() => {
    if (isHod) return getHodScopeTasks(visibleTasks, currentUser?.id, scopeView);
    if (currentUser?.role === 'Staff' && !isDepartmentLead) {
      return visibleTasks.filter(task => isTaskAssignee(task, currentUser.id) || task.createdBy === currentUser.id);
    }
    return visibleTasks;
  }, [currentUser, isDepartmentLead, isHod, scopeView, visibleTasks]);
  const todayDate = useLocalToday();
  const today = getTodayInputDate(todayDate);
  const queue = React.useMemo(
    () => buildStaffWorkQueue(tasks, today, {
      actorId: currentUser?.id,
      isActionable: task => isStaffGuidedActionEnabled(task, taskStatuses, currentUser, rolePermissions, { users, clients: clientProfiles, projects }, { tasks: allTasks, cycles: serviceCycles, deliverables }),
      // Same rule as My work, so the home "Needs action" count and this list agree.
      needsAction: task => isHod && Boolean(currentUser) && task.assignedTo === currentUser?.id && isAwaitingHodAssignment(task),
    }),
    [allTasks, clientProfiles, currentUser, deliverables, isHod, projects, rolePermissions, serviceCycles, taskStatuses, tasks, today, users],
  );
  // Most urgent first inside every stage; finished work newest first. An
  // explicit status filter (for example Completed) overrides the stage tabs.
  const applyStage = shouldApplyTaskListScope({ statusFilter: status });
  const orderedTasks = React.useMemo(() => [...queue.needs_action, ...queue.up_next, ...queue.waiting, ...queue.done], [queue]);
  const needsActionIds = React.useMemo(() => new Set(queue.needs_action.map(task => task.id)), [queue]);
  const clients = React.useMemo(() => Array.from(new Set(tasks.map(task => task.clientName).filter(Boolean))).sort(), [tasks]);
  const projectsForFilter = React.useMemo(() => Array.from(new Set(tasks.map(task => task.projectName).filter(Boolean))).sort(), [tasks]);
  const departments = React.useMemo(() => Array.from(new Set(tasks.map(task => normalizeDepartment(task.department) || task.department).filter(Boolean))).sort(), [tasks]);
  const assignees = React.useMemo(() => users.filter(user => tasks.some(task => isTaskAssignee(task, user.id))), [tasks, users]);
  const creators = React.useMemo(() => users.filter(user => tasks.some(task => task.createdBy === user.id)), [tasks, users]);
  const deferredSearch = React.useDeferredValue(searchInput.value);
  const normalizedSearch = deferredSearch.trim().toLowerCase();
  const unscopedTasks = React.useMemo(() => orderedTasks.filter(task => {
    const searchable = [task.title, task.description, task.clientName, task.projectName, task.serviceType, task.department, getLocalizedDepartment(task.department, locale)].filter(Boolean).join(' ').toLowerCase();
    return (!normalizedSearch || searchable.includes(normalizedSearch))
      && (!helpOnly || Boolean(isTaskOpen(task) && task.workState?.blocker))
      && (!unacceptedOnly || isTaskAwaitingAcceptance(task))
      && (client === 'All' || task.clientName === client)
      && (project === 'All' || task.projectName === project)
      && (assignee === 'All' || isTaskAssignee(task, assignee))
      && (department === 'All' || (normalizeDepartment(task.department) || task.department) === department)
      && (creator === 'All' || task.createdBy === creator)
      && (status === 'All' || task.status === status)
      && (priority === 'All' || task.priority === priority)
      && (!dueFrom || Boolean(task.dueDate && task.dueDate >= dueFrom))
      && (!dueTo || Boolean(task.dueDate && task.dueDate <= dueTo))
      && (!needsActionOnly || needsActionIds.has(task.id))
      && (!overdueOnly || isTaskOverdue(task, todayDate))
      && (!unassignedOnly || (isTaskOpen(task) && !task.assignedTo));
  }), [assignee, client, creator, department, dueFrom, dueTo, helpOnly, unacceptedOnly, normalizedSearch, orderedTasks, priority, project, status, locale, needsActionOnly, needsActionIds, overdueOnly, unassignedOnly, todayDate]);
  const stageCounts = React.useMemo(() => countTasksByStageFilter(unscopedTasks), [unscopedTasks]);
  const filteredTasks = React.useMemo(() => (applyStage ? unscopedTasks.filter(task => isTaskInStageFilter(task, stage)) : unscopedTasks), [applyStage, stage, unscopedTasks]);
  // Long lists open 50 at a time; a new filter or stage starts from the top again.
  const listKey = [stage, applyStage, normalizedSearch, client, project, assignee, department, creator, status, priority, dueFrom, dueTo, helpOnly, unacceptedOnly, needsActionOnly, overdueOnly, unassignedOnly, scopeView].join('|');
  const [listLimit, setListLimit] = React.useState({ key: listKey, count: LIST_STEP });
  const shownCount = listLimit.key === listKey ? listLimit.count : LIST_STEP;
  const hasMoreTasks = shownCount < filteredTasks.length;
  const dueTodayOnly = dueFrom === today && dueTo === today;
  const toggleQuickFilter = (key: 'needs_action' | 'today' | 'overdue' | 'unassigned') => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    if (key === 'needs_action') { if (needsActionOnly) next.delete('queue'); else next.set('queue', 'needs_action'); }
    if (key !== 'needs_action') { ['focus', 'dueFrom', 'dueTo'].forEach(item => next.delete(item)); }
    if (key === 'today' && !dueTodayOnly) { next.set('dueFrom', today); next.set('dueTo', today); }
    if (key === 'overdue' && !overdueOnly) next.set('focus', 'overdue');
    if (key === 'unassigned' && !unassignedOnly) next.set('focus', 'unassigned');
    return next;
  }, { replace: true });
  const taskId = searchParams.get('taskId');
  // List filters and scope must not dismiss authorized details after delegation.
  const selectedTask = taskId ? visibleTasks.find(task => task.id === taskId) || null : null;
  const activeFilterCount = [helpOnly, unacceptedOnly, Boolean(searchInput.value.trim()), client !== 'All', project !== 'All', assignee !== 'All', department !== 'All', creator !== 'All', status !== 'All', priority !== 'All', Boolean(dueFrom), Boolean(dueTo)].filter(Boolean).length;

  // Opening a task adds a step to the browser's history, so Back (or the phone's
  // back swipe) closes the task and shows this list again.
  const openTask = (id: string) => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    next.set('taskId', id);
    return next;
  }, { state: { openedFromList: true } });
  const isLeavingTask = React.useRef(false);
  React.useEffect(() => { isLeavingTask.current = false; }, [taskId]);
  const closeTask = () => {
    const returnTo = resolveTaskReturnTo(location.state, taskId);
    if (returnTo) {
      navigate(returnTo, { replace: true });
      return;
    }
    if ((location.state as { openedFromList?: boolean } | null)?.openedFromList) {
      // Take the step back out again, once, however many times Close is pressed.
      if (!isLeavingTask.current) navigate(-1);
      isLeavingTask.current = true;
      return;
    }
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('taskId');
      return next;
    }, { replace: true });
  };

  const clearFilters = () => {
    searchInput.commit('');
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      ['search', 'client', 'project', 'assignee', 'department', 'creator', 'status', 'priority', 'dueFrom', 'dueTo', 'help', 'unaccepted', 'focus'].forEach(key => next.delete(key));
      if (next.get('queue') === 'needs_action') next.delete('queue');
      return next;
    }, { replace: true });
  };

  return (
    <div className={`${pageShell} max-w-6xl`}>
      <PageHeader
        compact
        title={t(isDepartmentLead ? 'Department tasks' : 'All work')}
        meta={<><span className="calm-number">{filteredTasks.length} {t(filteredTasks.length === 1 ? 'task' : 'tasks')}</span>{viewsSlot}</>}
        action={<div className="flex flex-wrap items-center gap-2">
          {canCreateTask && <Button aria-keyshortcuts="N" onClick={() => setCreateTaskModalOpen(true)}><Plus className="h-4 w-4" />{t('New task')}<ShortcutKey className="ml-1">N</ShortcutKey></Button>}
          <Button variant="secondary" onClick={() => setFiltersOpen(true)}><Filter className="h-4 w-4" />{t('Filters')}{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}</Button>
        </div>}
      />

      {isProjectManager && <div className="mt-5"><React.Suspense fallback={null}><ServiceRoleDashboard /></React.Suspense></div>}

      <div className="mt-5 flex items-center gap-2">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">{t('Search visible work')}</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            aria-label={t('Search visible work')}
            placeholder={t('Search visible work')}
            {...searchInput.inputProps}
            className={`${inputBase} min-h-11 w-full pl-10 ${searchInput.value ? 'pr-10' : 'pr-3'}`}
          />
          {searchInput.value && (
            <button
              type="button"
              aria-label={t('Clear search')}
              onClick={() => searchInput.commit('')}
              className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          )}
        </label>
      </div>

      <section aria-labelledby="staff-all-work-list" className="space-y-4">
        <h2 id="staff-all-work-list" className="sr-only">{t('Visible task list')}</h2>

        <div
          id="hod-scope-panel"
          {...(isHod ? { role: 'tabpanel' as const, 'aria-labelledby': `hod-scope-tab-${scopeView}`, tabIndex: 0 } : {})}
          className="space-y-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
        >
          {isHod && (
            <SegmentedTabs<'mine' | 'delegated' | 'department'>
              items={[{ id: 'mine', label: t('My assignments'), count: getHodScopeTasks(visibleTasks, currentUser?.id, 'mine').filter(isTaskOpen).length }, { id: 'delegated', label: t('Delegated by me'), count: getHodScopeTasks(visibleTasks, currentUser?.id, 'delegated').filter(isTaskOpen).length }, { id: 'department', label: t('Department work'), count: visibleTasks.filter(isTaskOpen).length }]}
              value={scopeView}
              onChange={setScopeView}
              label={t('HOD work scope')}
              idPrefix="hod-scope"
              panelId="hod-scope-panel"
              variant="underline"
            />
          )}

          <TaskStageFilterBar
            value={applyStage ? stage : null}
            counts={stageCounts}
            onChange={setStage}
            quickFilters={[
              { id: 'needs_action', label: t('Needs action'), active: needsActionOnly, count: queue.needs_action.length, onToggle: () => toggleQuickFilter('needs_action') },
              { id: 'today', label: t('Due today'), active: dueTodayOnly, onToggle: () => toggleQuickFilter('today') },
              { id: 'overdue', label: t('Overdue'), active: overdueOnly, onToggle: () => toggleQuickFilter('overdue') },
              ...(isProjectManager || unassignedOnly ? [{ id: 'unassigned', label: t('Not assigned yet'), active: unassignedOnly, onToggle: () => toggleQuickFilter('unassigned') }] : []),
            ]}
          />

          {activeFilterCount > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
              <ListFilter className="h-4 w-4" />{activeFilterCount} {t(activeFilterCount === 1 ? 'active filter' : 'active filters')}
              <button type="button" onClick={clearFilters} className="min-h-11 px-2 text-accent hover:underline">{t('Clear filters')}</button>
            </div>
          )}

          {taskId && !selectedTask && <UnavailableWork onDismiss={closeTask} />}
          <Surface as="div" id="all-work-panel" className="overflow-hidden divide-y divide-line/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
            {filteredTasks.slice(0, shownCount).map(task => <StaffWorkItem key={task.id} task={task} allTasks={visibleTasks} users={users} onOpen={item => openTask(item.id)} />)}
            {filteredTasks.length === 0 && <div className="px-5 py-16 text-center"><ListFilter aria-hidden="true" className="mx-auto h-6 w-6 text-muted" /><p className="mt-3 font-semibold text-ink">{t(activeFilterCount > 0 || needsActionOnly || overdueOnly || unassignedOnly ? 'feedback.noMatches' : tasks.length === 0 ? 'feedback.noAssignments' : stage === 'active' ? 'No active tasks. Completed work stays under Completed.' : 'No tasks in this stage.')}</p>{activeFilterCount > 0 ? <button type="button" onClick={clearFilters} className="mt-2 min-h-11 px-2 text-sm font-semibold text-accent hover:underline">{t('Clear filters')}</button> : tasks.length > 0 && stage !== 'active' && <p className="mt-1 text-sm text-muted">{t('Try another stage or clear your filters.')}</p>}</div>}
          </Surface>
          {hasMoreTasks && <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted">
            <span>{t('ui.firstOf', { shown: shownCount, total: filteredTasks.length })}</span>
            <Button variant="secondary" onClick={() => setListLimit({ key: listKey, count: shownCount + LIST_STEP })}>{t('Show more')}</Button>
          </div>}
        </div>
      </section>

      <SideSheet
        isOpen={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={t('Filter visible work')}
        footer={<div className="flex gap-2"><Button variant="secondary" className="flex-1" onClick={clearFilters}>{t('Clear')}</Button><Button className="flex-1" onClick={() => setFiltersOpen(false)}>{t('Show')} {filteredTasks.length}</Button></div>}
      >
        <div className="space-y-5">
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-ink"><input type="checkbox" checked={helpOnly} onChange={event => setParam('help', event.target.checked ? '1' : '', '')} />{t('Help requested')}</label>
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-ink"><input type="checkbox" checked={unacceptedOnly} onChange={event => setParam('unaccepted', event.target.checked ? '1' : '', '')} />{t('Not accepted yet')}</label>
          <label className="block text-sm font-medium text-ink">{t('Company')}<select aria-label={t('Filter by company')} value={client} onChange={event => setClient(event.target.value)} className={`${inputBase} mt-1.5 min-h-11 px-3`}><option value="All">{t('All')}</option>{clients.map(name => <option data-i18n-skip key={name} value={name}>{name}</option>)}</select></label>
          <label className="block text-sm font-medium text-ink">{t('Project')}<select aria-label={t('Filter by project')} value={project} onChange={event => setProject(event.target.value)} className={`${inputBase} mt-1.5 min-h-11 px-3`}><option value="All">{t('All')}</option>{projectsForFilter.map(name => <option data-i18n-skip key={name} value={name}>{name}</option>)}</select></label>
          <label className="block text-sm font-medium text-ink">{t('Assignee')}<select aria-label={t('Filter by assignee')} value={assignee} onChange={event => setAssignee(event.target.value)} className={`${inputBase} mt-1.5 min-h-11 px-3`}><option value="All">{t('All')}</option>{assignees.map(user => <option data-i18n-skip key={user.id} value={user.id}>{user.name}</option>)}</select></label>
          <label className="block text-sm font-medium text-ink">{t('Department')}<select aria-label={t('Filter by department')} value={department} onChange={event => setDepartment(event.target.value)} className={`${inputBase} mt-1.5 min-h-11 px-3`}><option value="All">{t('All')}</option>{departments.map(name => <option data-i18n-skip key={name} value={name}>{getLocalizedDepartment(name, locale)}</option>)}</select></label>
          <label className="block text-sm font-medium text-ink">{t('Created by')}<select aria-label={t('Filter by creator')} value={creator} onChange={event => setCreator(event.target.value)} className={`${inputBase} mt-1.5 min-h-11 px-3`}><option value="All">{t('All')}</option>{creators.map(user => <option data-i18n-skip key={user.id} value={user.id}>{user.name}</option>)}</select></label>
          <label className="block text-sm font-medium text-ink">{t('Status')}<select aria-label={t('Filter by status')} value={status} onChange={event => setStatus(event.target.value as TaskStatus)} className={`${inputBase} mt-1.5 min-h-11 px-3`}><option value="All">{t('All')}</option>{taskStatuses.map(name => <option key={name} value={name}>{getLocalizedTaskStatus(name, locale)}</option>)}</select></label>
          <label className="block text-sm font-medium text-ink">{t('Priority')}<select aria-label={t('Filter by priority')} value={priority} onChange={event => setPriority(event.target.value as Priority | 'All')} className={`${inputBase} mt-1.5 min-h-11 px-3`}><option value="All">{t('All')}</option>{priorities.map(name => <option key={name} value={name}>{t(name)}</option>)}</select></label>
          <div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm font-medium text-ink">{t('Due from')}<input type="date" aria-label={t('Due from')} value={dueFrom} onChange={event => setDueFrom(event.target.value)} className={`${inputBase} mt-1.5 min-h-11 px-3`} /></label><label className="block text-sm font-medium text-ink">{t('Due to')}<input type="date" aria-label={t('Due to')} value={dueTo} onChange={event => setDueTo(event.target.value)} className={`${inputBase} mt-1.5 min-h-11 px-3`} /></label></div>
        </div>
      </SideSheet>

      <StaffTaskFocus
        isOpen={Boolean(selectedTask) && !fullEditorOpen}
        task={selectedTask}
        onClose={closeTask}
        onOpenFullEditor={() => setFullEditorOpen(true)}
      />
      <TaskDetailsModal
        isOpen={Boolean(selectedTask) && fullEditorOpen && canEditTask(currentUser, selectedTask, rolePermissions, { clients: clientProfiles, projects })}
        task={selectedTask}
        onClose={() => { setFullEditorOpen(false); closeTask(); }}
      />
    </div>
  );
};

export default StaffAllWork;
