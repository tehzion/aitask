import { usePageMemory } from '../hooks/usePageMemory';
import { confirmDiscard } from '../lib/askConfirm';
import { getTaskDueText } from '../lib/taskDueText';
import '../lib/pageCopy';
import { getTaskAssigneeIds, isTaskAssignee } from '../lib/taskAssignees';
import { acknowledgeActionFeedback, queueActionFeedback } from '../lib/actionFeedback';
import { msg, type MessageDescriptor } from '../lib/messages';
import SystemMessage from '../components/SystemMessage';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDays } from 'date-fns/addDays';
import { addMonths } from 'date-fns/addMonths';
import { addWeeks } from 'date-fns/addWeeks';
import { endOfMonth } from 'date-fns/endOfMonth';
import { format } from 'date-fns/format';
import { isAfter } from 'date-fns/isAfter';
import { isBefore } from 'date-fns/isBefore';
import { isSameDay } from 'date-fns/isSameDay';
import { isSameMonth } from 'date-fns/isSameMonth';
import { isToday } from 'date-fns/isToday';
import { parseISO } from 'date-fns/parseISO';
import { startOfMonth } from 'date-fns/startOfMonth';
import { subMonths } from 'date-fns/subMonths';
import { subWeeks } from 'date-fns/subWeeks';
import {
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Flag,
  GripVertical,
  Loader2,
  Plus,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { taskReturnState } from '../lib/taskReturn';
import ModalShell from '../components/ModalShell';
import BackendFreshness from '../components/BackendFreshness';
import { Badge, Button } from '../components/ui';
import { cardBase, fieldLabel, inputBase, modalFooter, pageShell, panelHeader } from '../components/uiTokens';
import {
  buildCalendarWeekLayout,
  getCalendarTasksInPeriod,
  normalizeCalendarTaskRange,
  resizeCalendarTaskRange,
  shiftCalendarTaskRange,
  type CalendarRangeSegment,
} from '../lib/calendarRanges';
import { canEditTask as canEditTaskByRole, canChangeTaskDates, getVisibleTasks, canCreateTasksFromAnywhere } from '../lib/access';
import { useClientDeliveries } from '../hooks/useClientDeliveries';
import { isTaskOverdue } from '../lib/taskReporting';
import { getHolidaysForDate, HOLIDAY_COLORS, type MalaysiaHoliday } from '../lib/malaysiaHolidays';
import { parseOptionalDate } from '../lib/utils';
import { getWorkWeekRange } from '../lib/workWeek';
import { formatLocalizedDate, formatLocalizedMonth, formatLocalizedWeekdayDate } from '../lib/i18n';
import {
  filterCalendarTasks,
  getCalendarCompanies,
  getCalendarOverview,
  getCalendarTaskSummary,
  getCalendarTasks,
  type CalendarFilter,
} from '../lib/calendarMetrics';
import { clearCalendarView, readCalendarView, saveCalendarView } from '../lib/calendarView';
import { isPendingMutationResolution, useStore } from '../store';
import { useShallow } from 'zustand/react/shallow';
import type { Task } from '../types';
import { getLocalizedPriority, getLocalizedDepartment, getLocalizedTaskStatus } from '../lib/localeLabels';
import { useI18n } from '../components/I18nProvider';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { useLocalToday } from '../hooks/useLocalToday';
import { captureWorkspaceSession, isWorkspaceSessionCurrent, onWorkspaceSessionInvalidated } from '../lib/workspaceSession';
import {
  canSeePmTeamCalendar,
  getPmTeamCalendarRange,
  mergePmTeamCalendarTasks,
  selectPmTeamCalendarRows,
  type PmTeamCalendarRow,
} from '../lib/pmTeamCalendar';
import { loadPmTeamCalendar } from '../lib/secureWorkspace';
import { shouldUseSecureSupabase } from '../lib/supabaseClient';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** The day's list shows this many tasks until asked for the rest. */
const DAY_LIST_LIMIT = 5;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type DragMode = 'move' | 'start' | 'due';

interface TaskDragState {
  taskId: string;
  mode: DragMode;
  anchorDate: string;
}

interface DateEditorDraft {
  startDate: string;
  dueDate: string;
}

interface PendingDateAttempt {
  taskId: string;
  original: DateEditorDraft & { updatedAt?: string };
  attempted: DateEditorDraft;
  source: 'editor' | 'drag';
  lastPulledAt?: string;
  permissionDenied?: boolean;
}

const taskDateLabel = (
  task: Task,
  formatDate: (value: Date) => string = value => format(value, 'd MMM yyyy'),
  translate: (value: string) => string = value => value,
) => {
  const range = normalizeCalendarTaskRange(task);
  if (!range) return translate('Task dates unavailable');
  if (!range.hasDueDate) return `${translate('Starts')} ${formatDate(range.start)} · ${translate('No due date')}`;
  if (range.durationDays === 1) return `${formatDate(range.start)} · ${translate('One day')}`;
  return `${formatDate(range.start)} ${translate('to')} ${formatDate(range.end)} · ${range.durationDays} ${translate('days')}`;
};

const taskScheduleLabel = (
  task: Task,
  formatDate: (value: Date) => string = value => format(value, 'd MMM yyyy'),
  translate: (value: string) => string = value => value,
) => {
  const range = normalizeCalendarTaskRange(task);
  if (!range) return translate('Task dates unavailable');
  if (!range.hasDueDate) return `${translate('Starts')} ${formatDate(range.start)} · ${translate('No due date')}`;
  return `${translate('Starts')} ${formatDate(range.start)} · ${translate('Due')} ${formatDate(range.end)}`;
};

interface CalendarMetricButtonProps {
  filter: CalendarFilter;
  label: string;
  value: number;
  active: boolean;
  onSelect: (filter: CalendarFilter) => void;
}

const CalendarMetricButton: React.FC<CalendarMetricButtonProps> = ({ filter, label, value, active, onSelect }) => {
  const { t } = useI18n();
  return (
  <button
    type="button"
    data-calendar-filter={filter}
    aria-pressed={active}
    aria-label={t('calendar.metricCount', { label, count: value })}
    onClick={() => onSelect(filter)}
    className={clsx(
      'inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition-colors duration-160 md:min-h-10',
      'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/45',
      active
        ? 'border-accent bg-accent-soft text-ink'
        : 'border-line bg-surface text-muted hover:border-accent/35 hover:bg-inset hover:text-ink',
    )}
  >
    {label}
    <span className={clsx('calm-number', filter === 'overdue' && value > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{value}</span>
  </button>
  );
};

const Calendar: React.FC = () => {
  const { locale, t } = useI18n();
  const today = useLocalToday();
  const {
    tasks: allTasks,
    users,
    currentUser,
    rolePermissions,
    backend,
    updateTask,
    setCreateTaskModalOpen,
    commitPendingMutation,
    retryPendingSave,
    discardMutation,
    clientProfiles,
    projects,
  } = useStore(useShallow(state => ({
    tasks: state.tasks,
    users: state.users,
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    backend: state.backend,
    updateTask: state.updateTask,
    setCreateTaskModalOpen: state.setCreateTaskModalOpen,
    commitPendingMutation: state.commitPendingMutation,
    retryPendingSave: state.retryPendingSave,
    discardMutation: state.discardMutation,
    clientProfiles: state.clients,
    projects: state.projects,
  })));
  const navigate = useNavigate();
  const location = useLocation();
  const taskLinkState = taskReturnState(location.pathname, location.search);
  // Opening a task or another page and coming back keeps the person, company and month.
  const [savedView] = useState(() => readCalendarView(currentUser?.id, format(today, 'yyyy-MM-dd')));
  const [currentDate, setCurrentDate] = useState(() => savedView?.date ? parseISO(savedView.date) : new Date());
  const [selectedDate, setSelectedDate] = useState(() => {
    const day = savedView?.selectedDate ? parseISO(savedView.selectedDate) : currentDate;
    return savedView?.mode === 'week' || isSameMonth(day, currentDate) ? day : currentDate;
  });
  const [viewMode, setViewMode] = useState<'month' | 'week'>(savedView?.mode || 'month');
  const [showHolidays, setShowHolidays] = useState(savedView?.showHolidays ?? true);
  const [calendarFilter, setCalendarFilter] = useState<CalendarFilter>(savedView?.filter || 'all');
  const [companyFilter, setCompanyFilter] = useState(savedView?.companyKey || '');
  const [companyFilterName, setCompanyFilterName] = useState(savedView?.companyName || '');
  const [assigneeFilter, setAssigneeFilter] = useState(savedView?.assigneeId || '');
  const [showTeamTasks, setShowTeamTasks] = useState(savedView?.showTeamTasks ?? true);
  const [filtersOpen, setFiltersOpen] = usePageMemory('filters-open', false);
  const [serverTeamRows, setServerTeamRows] = useState<PmTeamCalendarRow[]>([]);
  const [dragState, setDragState] = useState<TaskDragState | null>(null);
  const [dropTargetDate, setDropTargetDate] = useState<string | null>(null);
  const [dropSuccess, setDropSuccess] = useState<MessageDescriptor | null>(null);
  const [syncError, setSyncError] = useState('');
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [dateDraft, setDateDraft] = useState<DateEditorDraft | null>(null);
  const [dateDraftError, setDateDraftError] = useState('');
  const [pendingDateAttempt, setPendingDateAttempt] = useState<PendingDateAttempt | null>(null);
  const successTimer = useRef<number | null>(null);
  const operationGeneration = useRef(0);
  const savingTaskIdRef = useRef<string | null>(null);
  const editorTaskIdRef = useRef(editingTaskId);
  editorTaskIdRef.current = editingTaskId;
  const dateBaseline = useRef<DateEditorDraft | null>(null);
  const dateDirty = Boolean(dateDraft && dateBaseline.current && (dateDraft.startDate !== dateBaseline.current.startDate || dateDraft.dueDate !== dateBaseline.current.dueDate));
  const markDatesPristine = useUnsavedChanges(dateDirty || Boolean(savingTaskId || pendingDateAttempt));

  useEffect(() => {
    const reset = () => {
      operationGeneration.current++;
      savingTaskIdRef.current = null;
      setSavingTaskId(null); setEditingTaskId(null); setDateDraft(null);
      setPendingDateAttempt(null); setDateDraftError(''); setSyncError(''); setDropSuccess(null);
      setCompanyFilter(''); setAssigneeFilter(''); setCalendarFilter('all');
      clearCalendarView();
      dateBaseline.current = null;
      markDatesPristine();
    };
    const unsubscribe = onWorkspaceSessionInvalidated(reset);
    const generation = operationGeneration;
    return () => { unsubscribe(); generation.current++; };
  }, [markDatesPristine]);

  const viewerId = currentUser?.id;
  useEffect(() => {
    if (!viewerId) return;
    saveCalendarView(viewerId, format(today, 'yyyy-MM-dd'), {
      assigneeId: assigneeFilter, companyKey: companyFilter, companyName: companyFilterName, filter: calendarFilter, mode: viewMode,
      showTeamTasks, showHolidays, date: format(currentDate, 'yyyy-MM-dd'), selectedDate: format(selectedDate, 'yyyy-MM-dd'),
    });
  }, [assigneeFilter, calendarFilter, companyFilter, companyFilterName, currentDate, selectedDate, showHolidays, showTeamTasks, today, viewMode, viewerId]);

  useEffect(() => () => {
    if (successTimer.current) window.clearTimeout(successTimer.current);
  }, []);

  // Project Managers also see the other PMs' tasks, read-only (no projects).
  const teamCalendarViewer = canSeePmTeamCalendar(currentUser);
  const teamCalendarLive = teamCalendarViewer && showTeamTasks;
  const teamRange = getPmTeamCalendarRange(currentDate);
  const secureTeamCalendar = shouldUseSecureSupabase();
  const teamCalendarVersion = Math.max(backend.remoteVersion || 0, backend.workspaceVersion || 0);
  useEffect(() => {
    if (!teamCalendarLive || !secureTeamCalendar) { setServerTeamRows([]); return; }
    let cancelled = false;
    void loadPmTeamCalendar(teamRange.from, teamRange.to).then(rows => { if (!cancelled) setServerTeamRows(rows); });
    return () => { cancelled = true; };
  // Refetch only when the workspace changed (any PM's save bumps its version),
  // not on every 15-second check that found nothing new.
  }, [teamCalendarLive, secureTeamCalendar, teamRange.from, teamRange.to, currentUser?.id, teamCalendarVersion]);
  const teamRows = useMemo(
    () => {
      if (!teamCalendarLive) return [];
      if (secureTeamCalendar) return serverTeamRows;
      return selectPmTeamCalendarRows(currentUser, users, allTasks, teamRange.from, teamRange.to);
    },
    [allTasks, currentUser, secureTeamCalendar, serverTeamRows, teamCalendarLive, teamRange.from, teamRange.to, users],
  );
  // A client's schedule has one entry per finished item, not one per step.
  const clientDeliveries = useClientDeliveries();
  const { tasks: permittedTasks, teamOwnerByTaskId } = useMemo(
    () => {
      if (currentUser?.role === 'Client') {
        return { tasks: getCalendarTasks(clientDeliveries.filter(item => item.steps.length > 0)), teamOwnerByTaskId: new Map<string, string>() };
      }
      const own = getVisibleTasks(currentUser, allTasks, rolePermissions, { clients: clientProfiles, projects });
      const merged = mergePmTeamCalendarTasks(own, teamRows);
      return { tasks: getCalendarTasks(merged.tasks), teamOwnerByTaskId: merged.teamOwnerByTaskId };
    },
    [allTasks, clientDeliveries, clientProfiles, currentUser, projects, rolePermissions, teamRows],
  );
  const isTeamTask = useCallback((task: Task) => teamOwnerByTaskId.has(task.id), [teamOwnerByTaskId]);
  const visibleTasks = permittedTasks;
  // Everyone on the team (PMs, HODs, staff) can narrow the calendar; clients only see their own work.
  const canUseAssignmentFilters = Boolean(currentUser) && currentUser?.role !== 'Client';
  const { names: companyNames, keyByTaskId: companyKeyByTaskId } = useMemo(
    () => canUseAssignmentFilters ? getCalendarCompanies(visibleTasks, clientProfiles) : { names: new Map<string, string>(), keyByTaskId: new Map<string, string>() },
    [canUseAssignmentFilters, visibleTasks, clientProfiles],
  );
  const assignees = useMemo(() => {
    if (!canUseAssignmentFilters) return [];
    const assignedIds = new Set(visibleTasks.flatMap(getTaskAssigneeIds));
    // Other PMs' tasks are loaded a month at a time, so the chosen person can
    // have none in the next month. They stay chosen; it must not jump to everyone.
    return users.filter(user => assignedIds.has(user.id) || user.id === assigneeFilter);
  }, [assigneeFilter, canUseAssignmentFilters, visibleTasks, users]);
  const activeCompany = canUseAssignmentFilters && (companyNames.has(companyFilter) || companyFilterName) ? companyFilter : '';
  const activeAssignee = assignees.some(user => user.id === assigneeFilter) ? assigneeFilter : '';
  const companyOptions = useMemo(() => (
    activeCompany && !companyNames.has(activeCompany) ? new Map(companyNames).set(activeCompany, companyFilterName) : companyNames
  ), [activeCompany, companyFilterName, companyNames]);
  const hasScopeFilter = Boolean(activeCompany || activeAssignee);
  const scopedTasks = useMemo(
    () => hasScopeFilter ? visibleTasks.filter(task =>
      (!activeCompany || companyKeyByTaskId.get(task.id) === activeCompany)
      && (!activeAssignee || isTaskAssignee(task, activeAssignee))) : visibleTasks,
    [hasScopeFilter, activeCompany, activeAssignee, companyKeyByTaskId, visibleTasks],
  );
  const { monthStart, firstWeekStart, lastWeekEnd, period } = useMemo(() => {
    const monthStart = startOfMonth(currentDate);
    const monthEnd = endOfMonth(monthStart);
    const isMonthView = viewMode === 'month';
    const firstWeekStart = getWorkWeekRange(isMonthView ? monthStart : currentDate).start;
    const lastWeekEnd = addDays(getWorkWeekRange(isMonthView ? monthEnd : currentDate).start, 6);
    const period = isMonthView ? { start: monthStart, end: monthEnd } : { start: firstWeekStart, end: lastWeekEnd };
    return { monthStart, firstWeekStart, lastWeekEnd, period };
  }, [currentDate, viewMode]);
  const periodTasks = useMemo(() => getCalendarTasksInPeriod(scopedTasks, period), [scopedTasks, period]);
  const overview = getCalendarOverview(periodTasks, today);
  const tasks = useMemo(
    () => filterCalendarTasks(periodTasks, calendarFilter, today),
    [calendarFilter, periodTasks, today],
  );
  const taskById = useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const rangeByTaskId = useMemo(
    () => new Map(tasks.map(task => [task.id, normalizeCalendarTaskRange(task)])),
    [tasks],
  );
  const editingTask = editingTaskId ? scopedTasks.find(task => task.id === editingTaskId) : undefined;
  const editingPendingAttempt = pendingDateAttempt?.taskId === editingTaskId
    ? pendingDateAttempt
    : null;
  const hasBlockedMutation = isPendingMutationResolution(backend);

  const nextPeriod = () => {
    const nextDate = viewMode === 'month' ? addMonths(currentDate, 1) : addWeeks(currentDate, 1);
    setCurrentDate(nextDate);
    setSelectedDate(viewMode === 'month' ? nextDate : getWorkWeekRange(nextDate).start);
  };
  const prevPeriod = () => {
    const previousDate = viewMode === 'month' ? subMonths(currentDate, 1) : subWeeks(currentDate, 1);
    setCurrentDate(previousDate);
    setSelectedDate(viewMode === 'month' ? previousDate : getWorkWeekRange(previousDate).start);
  };
  const goToday = () => {
    setCurrentDate(new Date());
    setSelectedDate(new Date());
  };

  const handleAddTaskForDate = (day: Date) => {
    const dateStr = format(day, 'yyyy-MM-dd');
    setSelectedDate(day);
    setCurrentDate(day);
    useStore.setState({ createTaskInitialDate: dateStr });
    setCreateTaskModalOpen(true);
  };

  const maxVisibleLanes = viewMode === 'month' ? 3 : 6;
  const weeks = [];
  for (let weekStart = firstWeekStart; !isAfter(weekStart, lastWeekEnd); weekStart = addDays(weekStart, 7)) {
    const weekDays = Array.from({ length: WEEKDAYS.length }, (_, index) => addDays(weekStart, index));
    weeks.push({
      days: weekDays,
      layout: buildCalendarWeekLayout(tasks, weekStart, maxVisibleLanes, viewMode === 'month' ? period : undefined),
    });
  }

  const dateButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const visibleCalendarDays = weeks.flatMap(week => week.days);
  const focusDateKey = visibleCalendarDays.some(day => isSameDay(day, selectedDate))
    ? format(selectedDate, 'yyyy-MM-dd')
    : format(visibleCalendarDays[0], 'yyyy-MM-dd');
  const getPeriodLabel = () => viewMode === 'month'
    ? formatLocalizedMonth(currentDate, locale)
    : `${formatLocalizedDate(firstWeekStart, locale)} – ${formatLocalizedDate(lastWeekEnd, locale)}`;
  const focusDateButton = (day: Date) => {
    const nextDateKey = format(day, 'yyyy-MM-dd');
    window.requestAnimationFrame(() => dateButtonRefs.current[nextDateKey]?.focus());
  };
  const selectCalendarDay = (day: Date) => {
    setSelectedDate(day);
    if (day < period.start || day > period.end) setCurrentDate(day);
  };
  const handleDateKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, day: Date) => {
    let nextDate: Date | null = null;
    if (event.key === 'ArrowLeft') nextDate = addDays(day, -1);
    if (event.key === 'ArrowRight') nextDate = addDays(day, 1);
    if (event.key === 'ArrowUp') nextDate = addDays(day, -7);
    if (event.key === 'ArrowDown') nextDate = addDays(day, 7);
    if (event.key === 'Home') nextDate = getWorkWeekRange(day).start;
    if (event.key === 'End') nextDate = addDays(getWorkWeekRange(day).start, 6);
    if (!nextDate) return;
    event.preventDefault();
    selectCalendarDay(nextDate);
    focusDateButton(nextDate);
  };

  const getUserName = (id: string, fallback = 'Unassigned') => users.find(user => user.id === id)?.name || fallback;
  const getTasksForDay = (day: Date) => {
    const calendarDay = parseISO(format(day, 'yyyy-MM-dd'));
    if (calendarDay < period.start || calendarDay > period.end) return [];
    return tasks.filter(task => {
      const range = rangeByTaskId.get(task.id);
      return Boolean(range && !isBefore(calendarDay, range.start) && !isAfter(calendarDay, range.end));
    });
  };
  const getHolidaysForDay = (day: Date): MalaysiaHoliday[] => (
    showHolidays ? getHolidaysForDate(format(day, 'yyyy-MM-dd')) : []
  );
  const canEditTaskDates = useCallback(
    (task: Task) => (
      !isTeamTask(task)
      && canEditTaskByRole(currentUser, task, rolePermissions, { clients: clientProfiles, projects })
      && canChangeTaskDates(currentUser, rolePermissions)
      && !savingTaskIdRef.current
      && !backend.isSaving
      && !hasBlockedMutation
    ),
    [backend.isSaving, clientProfiles, currentUser, hasBlockedMutation, isTeamTask, projects, rolePermissions],
  );

  const showSavedMessage = (title: string) => {
    if (!title) return;
    if (successTimer.current) window.clearTimeout(successTimer.current);
    acknowledgeActionFeedback(useStore.getState());
    setDropSuccess(msg('feedback.datesSaved'));
    successTimer.current = window.setTimeout(() => setDropSuccess(null), 2500);
  };

  const saveTaskDateRange = async (
    taskId: string,
    nextDates: DateEditorDraft,
    successMessage = 'dates updated',
    source: PendingDateAttempt['source'] = 'editor',
  ): Promise<{ ok: boolean; error?: string; stale?: boolean }> => {
    const task = useStore.getState().tasks.find(item => item.id === taskId);
    if (!task) return { ok: false, error: 'This task is no longer available.' };
    if (savingTaskIdRef.current) return { ok: false, error: 'This task is already being saved.' };
    if (task.startDate === nextDates.startDate && task.dueDate === nextDates.dueDate) {
      setSyncError('');
      return { ok: true };
    }
    const session = captureWorkspaceSession();
    const actorId = currentUser?.id;
    const generation = ++operationGeneration.current;
    const isCurrent = () => isWorkspaceSessionCurrent(session) && generation === operationGeneration.current
      && useStore.getState().currentUser?.id === actorId;
    const previous = { startDate: task.startDate, dueDate: task.dueDate, updatedAt: task.updatedAt };
    let optimisticVersion: string | undefined;
    savingTaskIdRef.current = taskId;
    setSavingTaskId(taskId);
    setSyncError('');
    try {
      const updateResult = updateTask(taskId, nextDates);
      if (!updateResult.ok) {
        const error = updateResult.error || 'Unable to update the task dates.';
        setSyncError(error);
        if (source === 'drag') {
          dateBaseline.current = previous;
          setEditingTaskId(taskId); setDateDraft(nextDates); setDateDraftError(error);
        }
        return { ok: false, error };
      }
      queueActionFeedback(actorId!, `task:${taskId}:details`, msg('feedback.datesSaved'), saved => saved.tasks.some(item => item.id === taskId && item.startDate === nextDates.startDate && item.dueDate === nextDates.dueDate), false);
      optimisticVersion = useStore.getState().tasks.find(item => item.id === taskId)?.updatedAt;
      let result: { ok: boolean; error?: string; code?: string };
      try { result = await commitPendingMutation('task.update'); }
      catch (failure) { result = { ok: false, error: failure instanceof Error ? failure.message : 'Unable to update the task dates.' }; }
      if (!isCurrent()) return { ok: false, stale: true };
      if (!result.ok) {
        const error = result.error || 'The date change was rolled back. Review the attempted dates before retrying.';
        // Restore only this optimistic revision. A pull or another session owns newer records.
        useStore.setState(state => ({ tasks: state.tasks.map(item => item.id === taskId
          && item.updatedAt === optimisticVersion && item.startDate === nextDates.startDate && item.dueDate === nextDates.dueDate
          ? { ...item, ...previous } : item) }));
        const permissionDenied = result.code === 'FORBIDDEN' || /do not have permission|permission denied/i.test(error);
        setPendingDateAttempt({ taskId, original: previous, attempted: nextDates, source, permissionDenied, lastPulledAt: useStore.getState().backend.lastPulledAt });
        dateBaseline.current = previous;
        setEditingTaskId(taskId); setDateDraft(nextDates); setDateDraftError(error); setSyncError(error);
        return { ok: false, error };
      }
      setPendingDateAttempt(null);
      setSyncError('');
      showSavedMessage(`${task.title} · ${successMessage}`);
      return { ok: true };
    } finally {
      if (isCurrent()) { savingTaskIdRef.current = null; setSavingTaskId(null); }
    }
  };

  const openDateEditor = async (task: Task, segmentDate?: string) => {
    if (savingTaskIdRef.current) return;
    if (isTeamTask(task)) {
      // Another PM's task: show its day, nothing to open or edit.
      const start = segmentDate ? parseISO(segmentDate) : normalizeCalendarTaskRange(task)?.start;
      if (start) setSelectedDate(isBefore(start, period.start) ? period.start : start);
      return;
    }
    if (dateDirty && !await confirmDiscard(t)) return;
    if (!canEditTaskByRole(currentUser, task, rolePermissions, { clients: clientProfiles, projects }) || !canChangeTaskDates(currentUser, rolePermissions)) {
      navigate(`/tasks?taskId=${encodeURIComponent(task.id)}`, { state: taskLinkState });
      return;
    }
    dateBaseline.current = { startDate: task.startDate, dueDate: task.dueDate };
    setEditingTaskId(task.id);
    const pending = pendingDateAttempt?.taskId === task.id ? pendingDateAttempt : null;
    setDateDraft(pending?.attempted || { startDate: task.startDate, dueDate: task.dueDate });
    setDateDraftError(pending ? 'Review the attempted dates, then retry or use the latest saved range.' : '');
  };

  const resetDateEditor = () => {
    dateBaseline.current = null;
    markDatesPristine();
    setEditingTaskId(null); setDateDraft(null); setDateDraftError('');
  };
  const closeDateEditor = async () => {
    if (savingTaskIdRef.current) return false;
    if (dateDirty && !pendingDateAttempt && !await confirmDiscard(t)) return false;
    dateBaseline.current = null;
    setEditingTaskId(null);
    setDateDraft(null);
    setDateDraftError('');
    if (!pendingDateAttempt) markDatesPristine();
    return true;
  };

  const handleDateEditorSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingTask || !dateDraft || savingTaskIdRef.current || hasBlockedMutation) return;
    if (!DATE_PATTERN.test(dateDraft.startDate)) {
      setDateDraftError('Choose a valid start date.');
      return;
    }
    if (dateDraft.dueDate && !DATE_PATTERN.test(dateDraft.dueDate)) {
      setDateDraftError('Choose a valid due date or leave it blank.');
      return;
    }
    if (dateDraft.dueDate && isBefore(parseISO(dateDraft.dueDate), parseISO(dateDraft.startDate))) {
      setDateDraftError('Due date cannot be earlier than the start date.');
      return;
    }

    setDateDraftError('');
    const taskId = editingTask.id;
    const result = await saveTaskDateRange(taskId, dateDraft);
    if (result.stale || editorTaskIdRef.current !== taskId) return;
    if (result.ok) {
      resetDateEditor();
    } else {
      setDateDraftError(result.error || 'Unable to save these dates.');
    }
  };

  const resolveDateAttempt = async (action: 'retry' | 'latest') => {
    const attempt = editingPendingAttempt;
    if (!attempt || savingTaskIdRef.current) return;
    const session = captureWorkspaceSession();
    const actorId = currentUser?.id;
    const generation = ++operationGeneration.current;
    const isCurrent = () => isWorkspaceSessionCurrent(session) && generation === operationGeneration.current
      && useStore.getState().currentUser?.id === actorId;
    savingTaskIdRef.current = attempt.taskId;
    setSavingTaskId(attempt.taskId); setDateDraftError('');
    try {
      if (action === 'retry') {
        const result = await retryPendingSave('task.update');
        if (!isCurrent()) return;
        if (!result.ok) { setDateDraftError(result.error || 'The date change still needs attention.'); return; }
      } else {
        await discardMutation({ reload: true, confirm: false });
        if (!isCurrent()) return;
        const latestBackend = useStore.getState().backend;
        if (latestBackend.mode === 'supabase' && latestBackend.status !== 'live') {
          setDateDraftError(latestBackend.error || 'The date change still needs attention.'); return;
        }
      }
      const latest = useStore.getState().tasks.find(item => item.id === attempt.taskId);
      if (!latest) { setDateDraftError('The task was saved but could not be reloaded. Check the latest workspace state.'); return; }
      const applied = latest.startDate === attempt.attempted.startDate && latest.dueDate === attempt.attempted.dueDate;
      setPendingDateAttempt(null); setSyncError('');
      if (action === 'retry' && applied) showSavedMessage(`${latest.title} · dates updated`);
      if (editorTaskIdRef.current === attempt.taskId) {
        if (action === 'retry' && applied) resetDateEditor();
        else {
          dateBaseline.current = { startDate: latest.startDate, dueDate: latest.dueDate };
          setDateDraft(dateBaseline.current);
          setDateDraftError(action === 'retry' ? 'The pending date change was not applied. Review the latest saved dates.' : '');
          markDatesPristine();
        }
      }
    } catch (failure) {
      if (isCurrent()) setDateDraftError(failure instanceof Error ? failure.message : 'The date change still needs attention.');
    } finally {
      if (isCurrent()) { savingTaskIdRef.current = null; setSavingTaskId(null); }
    }
  };
  const handleRetryDates = () => resolveDateAttempt('retry');
  const handleUseLatestDates = () => resolveDateAttempt('latest');

  useEffect(() => {
    if (!pendingDateAttempt || savingTaskIdRef.current) return;
    if (
      backend.pendingMutations > 0
      || backend.status !== 'live'
      || backend.isSaving
      || backend.isPulling
      || backend.lastPulledAt === pendingDateAttempt.lastPulledAt
    ) {
      return;
    }

    const latestTask = useStore.getState().tasks.find(item => item.id === pendingDateAttempt.taskId);
    const retryApplied = latestTask?.startDate === pendingDateAttempt.attempted.startDate
      && latestTask?.dueDate === pendingDateAttempt.attempted.dueDate;
    if (retryApplied && latestTask) {
      showSavedMessage(`${latestTask.title} · dates updated`);
    }

    setPendingDateAttempt(null);
    if (editorTaskIdRef.current === pendingDateAttempt.taskId) {
      dateBaseline.current = null;
      setEditingTaskId(null); setDateDraft(null); setDateDraftError('');
      markDatesPristine();
    }
    setSyncError('');
  }, [
    backend.isPulling,
    backend.isSaving,
    backend.lastPulledAt,
    backend.pendingMutations,
    backend.status,
    pendingDateAttempt,
    markDatesPristine,
  ]);

  const startTaskDrag = (
    event: React.DragEvent<HTMLElement>,
    task: Task,
    mode: DragMode,
    anchorDate: string,
  ) => {
    if (!canEditTaskDates(task)) {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    event.dataTransfer.setData('application/x-aitask-task-id', task.id);
    event.dataTransfer.setData('application/x-aitask-drag-mode', mode);
    event.dataTransfer.setData('application/x-aitask-anchor-date', anchorDate);
    event.dataTransfer.effectAllowed = 'move';
    setDragState({ taskId: task.id, mode, anchorDate });
    setSyncError('');
  };

  const startTaskBodyDrag = (
    event: React.DragEvent<HTMLButtonElement>,
    task: Task,
    segment: CalendarRangeSegment,
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const relativeX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
    const dayOffset = Math.min(
      segment.spanDays - 1,
      Math.max(0, Math.floor(relativeX * segment.spanDays)),
    );
    const anchorDate = format(addDays(parseISO(segment.startDate), dayOffset), 'yyyy-MM-dd');
    startTaskDrag(event, task, 'move', anchorDate);
  };

  const handleDragEnd = () => {
    setDragState(null);
    setDropTargetDate(null);
  };

  const getDayFromWeekPointer = (event: React.DragEvent<HTMLDivElement>, weekDays: Date[]) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const column = Math.min(weekDays.length - 1, Math.max(0, Math.floor((event.clientX - rect.left) / (rect.width / weekDays.length))));
    return weekDays[column] || null;
  };

  const handleWeekDragOver = (event: React.DragEvent<HTMLDivElement>, weekDays: Date[]) => {
    if (!dragState) return;
    const day = getDayFromWeekPointer(event, weekDays);
    if (!day) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTargetDate(format(day, 'yyyy-MM-dd'));
  };

  const applyDrop = async (event: React.DragEvent, targetDay: Date) => {
    event.preventDefault();
    const taskId = dragState?.taskId || event.dataTransfer.getData('application/x-aitask-task-id');
    const mode = (dragState?.mode || event.dataTransfer.getData('application/x-aitask-drag-mode')) as DragMode;
    const anchorDate = dragState?.anchorDate || event.dataTransfer.getData('application/x-aitask-anchor-date');
    const task = taskById.get(taskId);
    const targetDate = format(targetDay, 'yyyy-MM-dd');

    setDragState(null);
    setDropTargetDate(null);
    if (!task || !canEditTaskDates(task)) return;

    const nextDates = mode === 'move'
      ? shiftCalendarTaskRange(task, anchorDate, targetDate)
      : resizeCalendarTaskRange(task, mode, targetDate);
    if (nextDates.ok === false) {
      setSyncError(nextDates.error);
      return;
    }

    const result = await saveTaskDateRange(
      task.id,
      { startDate: nextDates.startDate, dueDate: nextDates.dueDate },
      mode === 'move' ? 'date range moved' : `${mode === 'start' ? 'start' : 'due'} date adjusted`,
      'drag',
    );
    if (result.ok && !result.stale) selectCalendarDay(targetDay);
  };

  const handleWeekDrop = (event: React.DragEvent<HTMLDivElement>, weekDays: Date[]) => {
    const day = getDayFromWeekPointer(event, weekDays);
    if (day) void applyDrop(event, day);
  };

  const handleWeekDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setDropTargetDate(null);
  };

  const getDeptDot = (department: string) => {
    switch (department) {
      case 'Designer': return 'bg-pink-400';
      case 'Editor':
      case 'Video Editor': return 'bg-blue-400';
      case 'Videoshooting':
      case 'Video Shooting': return 'bg-accent';
      case 'Ads Management': return 'bg-amber-400';
      case 'Account & Finance': return 'bg-emerald-400';
      case 'Management': return 'bg-accent';
      case 'Operation': return 'bg-slate-400';
      default: return 'bg-slate-400';
    }
  };

  const getDeptBadge = (department: string) => {
    switch (department) {
      case 'Designer': return 'bg-pink-50 text-pink-700';
      case 'Editor':
      case 'Video Editor': return 'bg-blue-50 text-blue-700';
      case 'Videoshooting':
      case 'Video Shooting': return 'bg-accent-soft text-accent';
      case 'Ads Management': return 'bg-amber-50 text-amber-700';
      case 'Account & Finance': return 'bg-emerald-50 text-emerald-700';
      case 'Management': return 'bg-accent-soft text-accent';
      case 'Operation': return 'bg-slate-100 text-slate-700';
      default: return 'bg-slate-100 text-slate-700';
    }
  };

  const getTaskBarTone = (task: Task) => {
    if (task.isCompleted || task.status === 'Completed') {
      return 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100';
    }
    if (task.status === 'Cancelled') {
      return 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200';
    }
    if (isTaskOverdue(task, today)) {
      return 'border-red-200 bg-red-50 text-red-900 hover:bg-red-100';
    }
    return 'border-blue-200 bg-blue-50 text-blue-950 hover:bg-blue-100';
  };

  const selectedDayTasks = getTasksForDay(selectedDate);
  const [wholeDay, setWholeDay] = usePageMemory<string | null>('whole-day', null);
  const showWholeDay = wholeDay === format(selectedDate, 'yyyy-MM-dd');
  const selectedDayHolidays = getHolidaysForDay(selectedDate);
  const selectedDateStr = format(selectedDate, 'yyyy-MM-dd');
  const selectedDaySummary = getCalendarTaskSummary(selectedDayTasks, today);
  const isClientUser = currentUser?.role === 'Client';
  const canAssignTask = canCreateTasksFromAnywhere(currentUser, rolePermissions);
  const hasTaskFilter = hasScopeFilter || calendarFilter !== 'all';
  const scopeFilterCount = Number(Boolean(activeCompany)) + Number(Boolean(activeAssignee));
  const hasNoVisibleTasks = !visibleTasks.length && (backend.status === 'live' || backend.status === 'local');
  const localizedTaskDateLabel = (task: Task) => taskDateLabel(
    task,
    value => formatLocalizedDate(value, locale),
    t,
  );
  const localizedTaskScheduleLabel = (task: Task) => taskScheduleLabel(
    task,
    value => formatLocalizedDate(value, locale),
    t,
  );
  const filterLabels: Record<CalendarFilter, string> = {
    all: t('Overall'),
    open: t('Open tasks'),
    'due-today': t('Due today'),
    overdue: t('Overdue'),
    completed: t('Completed'),
    'no-due-date': t('No due date'),
  };
  const activeFilterLabel = filterLabels[calendarFilter];
  const scopeNames = [activeAssignee && getUserName(activeAssignee), activeCompany && companyOptions.get(activeCompany)].filter(Boolean) as string[];
  const nothingInPeriod = hasTaskFilter && tasks.length === 0;

  return (
    <div className={pageShell}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-ink">{t(isClientUser ? 'Delivery Schedule' : 'Team Calendar')}</h1>
          {!isClientUser && <p className="mt-1 hidden max-w-3xl text-sm leading-6 text-muted lg:block">{t('Drag a task to move it, or drag either end to change its dates.')}</p>}
        </div>
        {canAssignTask && (
          <Button onClick={() => handleAddTaskForDate(selectedDate)} className="shrink-0 px-3 sm:px-4">
            <Plus className="h-4 w-4" aria-hidden="true" /> {t('Assign Task')}
          </Button>
        )}
      </div>

      {/* One row of controls, one row of counts, then the calendar. Everything used less often sits under Filters. */}
      <div className="space-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2" role="toolbar" aria-label={t('Calendar controls')}>
          <div className="flex min-h-11 w-full min-w-0 items-center justify-between rounded-control border border-line bg-surface sm:w-auto">
            <button
              type="button"
              onClick={prevPeriod}
              aria-label={t(viewMode === 'month' ? 'Previous month' : 'Previous week')}
              title={t(viewMode === 'month' ? 'Previous month' : 'Previous week')}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-tag text-muted transition-colors hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="whitespace-nowrap px-1 sm:min-w-[8.5rem] text-center text-sm font-semibold text-ink" aria-live="polite">
              {getPeriodLabel()}
            </div>
            <button
              type="button"
              onClick={nextPeriod}
              aria-label={t(viewMode === 'month' ? 'Next month' : 'Next week')}
              title={t(viewMode === 'month' ? 'Next month' : 'Next week')}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-tag text-muted transition-colors hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <Button variant="secondary" onClick={goToday} className="shrink-0 px-2.5 sm:px-4">{t('Today')}</Button>

          <div className="flex min-w-0 items-center min-h-11 rounded-control border border-line bg-surface p-1" role="group" aria-label={t('Calendar view')}>
            <button
              type="button"
              aria-pressed={viewMode === 'month'}
              onClick={() => { setViewMode('month'); setCurrentDate(selectedDate); }}
              className={clsx(
                'min-h-9 rounded-tag px-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
                viewMode === 'month' ? 'bg-accent text-white' : 'text-muted hover:bg-inset hover:text-ink',
              )}
            >
              {t('calendar.monthView')}
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'week'}
              onClick={() => { setViewMode('week'); setCurrentDate(selectedDate); }}
              className={clsx(
                'min-h-9 rounded-tag px-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
                viewMode === 'week' ? 'bg-accent text-white' : 'text-muted hover:bg-inset hover:text-ink',
              )}
            >
              {t('Week')}
            </button>
          </div>

          {canUseAssignmentFilters ? (
            <Button
              variant="secondary"
              data-calendar-filters-toggle
              aria-expanded={filtersOpen}
              aria-controls="calendar-filters-panel"
              onClick={() => setFiltersOpen(value => !value)}
              className="shrink-0 px-2.5 sm:px-4"
            >
              <SlidersHorizontal className="hidden h-4 w-4 min-[360px]:block" aria-hidden="true" />
              {t('Filters')}{scopeFilterCount > 0 ? ` · ${scopeFilterCount}` : ''}
            </Button>
          ) : (
          <button
            type="button"
            onClick={() => setShowHolidays(value => !value)}
            aria-pressed={showHolidays}
            className={clsx(
              'inline-flex min-h-11 items-center gap-2 rounded-control border px-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
              showHolidays
                ? 'border-accent/30 bg-accent-soft text-ink hover:border-accent/50'
                : 'border-line bg-surface text-muted hover:bg-inset hover:text-ink',
            )}
          >
            <Flag className="hidden h-4 w-4 sm:block" aria-hidden="true" /> {t('MY Holidays')}
          </button>
          )}
          {canUseAssignmentFilters && hasTaskFilter && (
            <Button variant="secondary" onClick={() => {
              setCompanyFilter('');
              setAssigneeFilter('');
              setCalendarFilter('all');
            }}>
              {t('Clear filters')}
            </Button>
          )}
        </div>

        {canUseAssignmentFilters && filtersOpen && (
          <div id="calendar-filters-panel" role="group" aria-label={t('Task filters')} className="flex flex-wrap items-end gap-3 rounded-panel border border-line bg-surface p-4">
            {(companyOptions.size > 0 || assignees.length > 0) && (
              <>
          <label className="w-full min-w-0 sm:w-60">
            <span className={fieldLabel}>{t('Company')}</span>
            <select
              className={clsx(inputBase, 'h-11 w-full px-3')}
              value={activeCompany}
              onChange={event => {
                setCompanyFilter(event.target.value);
                setCompanyFilterName(companyOptions.get(event.target.value) || '');
              }}
            >
              <option value="">{t('All companies')}</option>
              {Array.from(companyOptions).sort(([, a], [, b]) => a.localeCompare(b, locale)).map(([key, name]) => (
                <option key={key} value={key} data-i18n-skip>{name}</option>
              ))}
            </select>
          </label>
          <label className="w-full min-w-0 sm:w-60">
            <span className={fieldLabel}>{t('Assignee')}</span>
            <select
              className={clsx(inputBase, 'h-11 w-full px-3')}
              value={activeAssignee}
              onChange={event => setAssigneeFilter(event.target.value)}
            >
              <option value="">{t('All assignees')}</option>
              {[...assignees].sort((a, b) => a.name.localeCompare(b.name, locale)).map(user => (
                <option key={user.id} value={user.id} data-i18n-skip>{user.name}</option>
              ))}
            </select>
          </label>
              </>
            )}
          <button
            type="button"
            onClick={() => setShowHolidays(value => !value)}
            aria-pressed={showHolidays}
            className={clsx(
              'inline-flex min-h-11 items-center gap-2 rounded-control border px-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
              showHolidays
                ? 'border-accent/30 bg-accent-soft text-ink hover:border-accent/50'
                : 'border-line bg-surface text-muted hover:bg-inset hover:text-ink',
            )}
          >
            <Flag className="hidden h-4 w-4 sm:block" aria-hidden="true" /> {t('MY Holidays')}
          </button>
          {teamCalendarViewer && (
            <button
              type="button"
              data-calendar-team-toggle
              onClick={() => setShowTeamTasks(value => !value)}
              aria-pressed={showTeamTasks}
              title={t('Show the other project managers’ tasks. View only.')}
              className={clsx(
                'inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-control border px-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
                showTeamTasks
                  ? 'border-accent/30 bg-accent-soft text-ink hover:border-accent/50'
                  : 'border-line bg-surface text-muted hover:bg-inset hover:text-ink',
              )}
            >
              <User className="h-4 w-4" aria-hidden="true" /> {t('Other PMs’ tasks')}
            </button>
          )}
          </div>
        )}

        <section aria-labelledby="calendar-overview-title">
          <h2 id="calendar-overview-title" className="sr-only">{t('Overview')}</h2>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] lg:flex-wrap lg:overflow-visible">
          <CalendarMetricButton filter="all" label={t('Overall')} value={overview.total} active={calendarFilter === 'all'} onSelect={setCalendarFilter} />
          <CalendarMetricButton filter="open" label={t('Open tasks')} value={overview.open} active={calendarFilter === 'open'} onSelect={setCalendarFilter} />
          <CalendarMetricButton filter="due-today" label={t('Due today')} value={overview.dueToday} active={calendarFilter === 'due-today'} onSelect={setCalendarFilter} />
          <CalendarMetricButton filter="overdue" label={t('Overdue')} value={overview.overdue} active={calendarFilter === 'overdue'} onSelect={setCalendarFilter} />
          <CalendarMetricButton filter="completed" label={t('Completed')} value={overview.completed} active={calendarFilter === 'completed'} onSelect={setCalendarFilter} />
          <CalendarMetricButton filter="no-due-date" label={t('No due date')} value={overview.noDueDate} active={calendarFilter === 'no-due-date'} onSelect={setCalendarFilter} />
          </div>
        </section>
      </div>

      {dropSuccess && (
        <div
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-control bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg md:bottom-6"
          role="status"
          aria-live="polite"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{t(dropSuccess)}</span>
        </div>
      )}
      {syncError && (
        <div className="rounded-control border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800" role="alert" aria-live="assertive">
          <SystemMessage message={syncError} />
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-4 xl:flex-row">
        <div className={clsx(cardBase, 'min-w-0 flex-1 overflow-hidden')} aria-describedby="calendar-drag-hint">
          <h2 id="calendar-grid-title" className="sr-only">{t('Calendar')}</h2>
            {hasTaskFilter && (
              <div data-calendar-showing className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 text-sm text-muted">
                <span>{t('Showing')}: <span className="font-semibold text-ink">
                  {scopeNames.length > 0 && <span data-i18n-skip>{scopeNames.join(' · ')}</span>}
                  {scopeNames.length > 0 && calendarFilter !== 'all' && ' · '}
                  {calendarFilter !== 'all' && activeFilterLabel}
                </span>{nothingInPeriod && <span role="status"> · {t(viewMode === 'month' ? 'No tasks this month' : 'No tasks this week')}</span>}</span>
                {calendarFilter !== 'all' && <button
                  type="button"
                  onClick={() => setCalendarFilter('all')}
                  className="inline-flex min-h-11 items-center rounded-control px-2 font-semibold text-accent transition-colors hover:bg-accent-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                >
                  {t('Clear filter')}
                </button>}
              </div>
            )}
          <div className="grid grid-cols-7 border-b border-line bg-inset">
            {WEEKDAYS.map(day => (
              <div key={day} className="py-2.5 text-center text-xs font-semibold text-muted">
                <span className="sm:hidden">{locale === 'zh' ? t(day).slice(-1) : t(day).slice(0, 1)}</span>
                <span className="hidden sm:inline">{t(day)}</span>
              </div>
            ))}
          </div>

          <div className="divide-y divide-line">
            {weeks.map(week => (
              <div
                key={week.layout.weekStart}
                onDragOver={event => handleWeekDragOver(event, week.days)}
                onDragLeave={handleWeekDragLeave}
                onDrop={event => handleWeekDrop(event, week.days)}
                className={clsx(
                  'relative',
                  viewMode === 'month' ? 'h-16 md:h-[154px]' : 'h-20 md:h-[230px]',
                )}
              >
                <div className="absolute inset-0 grid grid-cols-7 divide-x divide-line">
                  {week.days.map(day => {
                    const dayTasks = getTasksForDay(day);
                    const dayHolidays = getHolidaysForDay(day);
                    const inMonth = viewMode === 'week' || isSameMonth(day, monthStart);
                    const todayDay = isToday(day);
                    const selected = isSameDay(day, selectedDate);
                    const dateStr = format(day, 'yyyy-MM-dd');
                    const isDropTarget = dropTargetDate === dateStr;
                    const primaryHoliday = dayHolidays[0];
                    const hiddenCount = week.layout.overflowByDate[dateStr] || 0;

                    return (
                      <div
                        key={dateStr}
                        data-calendar-date={dateStr}
                        onClick={() => selectCalendarDay(day)}
                        className={clsx(
                          'group relative min-w-0 cursor-pointer select-none transition-colors',
                          !inMonth && 'bg-inset',
                          inMonth && !primaryHoliday && !isDropTarget && 'bg-surface hover:bg-inset',
                          inMonth && primaryHoliday && !isDropTarget && HOLIDAY_COLORS[primaryHoliday.category].bg,
                          isDropTarget && 'bg-accent-soft ring-2 ring-inset ring-accent',
                          selected && !isDropTarget && 'ring-2 ring-inset ring-accent/60',
                        )}
                      >
                        <div className="flex items-center justify-between p-1.5">
                          <button
                            type="button"
                            ref={element => {
                              dateButtonRefs.current[dateStr] = element;
                            }}
                            tabIndex={dateStr === focusDateKey ? 0 : -1}
                            aria-label={t('calendar.selectDate', { date: formatLocalizedWeekdayDate(day, locale, true) })}
                            aria-current={selected ? 'date' : undefined}
                            onClick={event => {
                              event.stopPropagation();
                              selectCalendarDay(day);
                            }}
                            onKeyDown={event => handleDateKeyDown(event, day)}
                            className={clsx(
                              'flex h-8 min-w-8 items-center justify-center rounded-full text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
                              todayDay ? 'bg-accent text-white' : inMonth ? 'text-ink hover:bg-inset' : 'text-muted hover:bg-inset',
                            )}
                          >
                            {format(day, 'd')}
                          </button>
                          <div className="flex items-center gap-1">
                            {dayHolidays.length > 0 && inMonth && (
                              <span
                                role="img"
                                title={dayHolidays.map(holiday => t(holiday.name)).join(', ')}
                                aria-label={t('calendar.holiday', { names: dayHolidays.map(holiday => t(holiday.name)).join(', ') })}
                              >
                                <Flag className={clsx('h-3 w-3', HOLIDAY_COLORS[primaryHoliday.category].text)} aria-hidden="true" />
                              </span>
                            )}
                            {canCreateTasksFromAnywhere(currentUser, rolePermissions) && inMonth && (
                              <button
                                type="button"
                                onClick={event => {
                                  event.stopPropagation();
                                  handleAddTaskForDate(day);
                                }}
                                title={t('calendar.assignTask', { date: formatLocalizedDate(day, locale) })}
                                aria-label={t('calendar.assignTask', { date: formatLocalizedDate(day, locale) })}
                                className={clsx(
                                  'hidden min-h-11 min-w-11 items-center justify-center rounded-control border border-line bg-surface/90 text-muted shadow-sm transition-opacity hover:border-accent/30 hover:bg-accent-soft hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:flex',
                                  selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                                )}
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>

                        {dayHolidays.length > 0 && inMonth && !isDropTarget && (
                          <div
                            className={clsx(
                              'mx-1 hidden truncate rounded px-1 py-0.5 text-xs font-semibold leading-tight md:block',
                              HOLIDAY_COLORS[primaryHoliday.category].badge,
                            )}
                            title={dayHolidays.map(holiday => t(holiday.name)).join(' · ')}
                          >
                            {t(primaryHoliday.name)}
                          </div>
                        )}

                        {isDropTarget && (
                          <span className="absolute left-1/2 top-10 -translate-x-1/2 rounded border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-xs font-bold text-blue-700">
                            {t('Drop')}
                          </span>
                        )}

                        {dayTasks.length > 0 && (
                          <div className="absolute bottom-1 right-1 md:hidden">
                            <span
                              className="flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1 text-xs font-bold text-white"
                              aria-label={t('calendar.dayTasks', { count: dayTasks.length, tasksLabel: t(dayTasks.length === 1 ? 'task' : 'tasks'), date: formatLocalizedDate(day, locale) })}
                            >
                              {dayTasks.length}
                            </span>
                          </div>
                        )}

                        {hiddenCount > 0 && (
                          <button
                            type="button"
                            onClick={event => {
                              event.stopPropagation();
                              selectCalendarDay(day);
                            }}
                            className="absolute bottom-1 left-1 hidden min-h-11 rounded-control px-1.5 py-0.5 text-xs font-semibold text-muted transition-colors hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 md:block"
                            aria-label={t('calendar.showMoreTasks', { count: hiddenCount, tasksLabel: t(hiddenCount === 1 ? 'more task' : 'more tasks'), date: formatLocalizedDate(day, locale) })}
                          >
                            +{hiddenCount} {t('more')}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div
                  className="pointer-events-none absolute inset-x-0 top-14 hidden grid-cols-7 md:grid"
                  style={{ gridAutoRows: '24px', rowGap: '3px' }}
                >
                  {week.layout.segments.filter(segment => !segment.hidden).map(segment => {
                    const task = taskById.get(segment.taskId);
                    if (!task) return null;
                    const editable = canEditTaskDates(task);
                    const range = normalizeCalendarTaskRange(task);
                    const title = localizedTaskDateLabel(task);

                    return (
                      <div
                        key={`${task.id}-${week.layout.weekStart}`}
                        role="group"
                        aria-label={`${task.title}. ${t(title)}`} data-i18n-skip
                        title={`${task.clientName} · ${task.title} · ${t(title)}`}
                        className={clsx(
                          'pointer-events-auto mx-0.5 flex min-w-0 items-stretch overflow-hidden border text-xs font-semibold shadow-sm transition-colors',
                          segment.continuesBefore ? 'rounded-l-none border-l-0' : 'rounded-l-md',
                          segment.continuesAfter ? 'rounded-r-none border-r-0' : 'rounded-r-md',
                          getTaskBarTone(task),
                          dragState?.taskId === task.id && 'opacity-40',
                          savingTaskId === task.id && 'animate-pulse',
                        )}
                        style={{
                          gridColumn: `${segment.startColumn} / span ${segment.spanDays}`,
                          gridRow: String(segment.lane + 1),
                        }}
                      >
                        {segment.isActualStart && editable && (
                          <button
                            type="button"
                            draggable
                            onClick={event => event.stopPropagation()}
                            onDragStart={event => startTaskDrag(event, task, 'start', range?.startDate || task.startDate)}
                            onDragEnd={handleDragEnd}
                            aria-label={`${t('Adjust start date for')} ${task.title}`} data-i18n-skip
                            title={t('Drag to adjust start date')}
                            className="flex h-full min-h-6 w-2.5 shrink-0 cursor-ew-resize items-center justify-center border-r border-current/10 bg-white/35 outline-none transition-colors hover:bg-white/70 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
                          >
                            <span className="h-3 w-0.5 rounded-full bg-current/50" />
                          </button>
                        )}

                        <button
                          type="button"
                          draggable={editable}
                          onDragStart={editable ? event => startTaskBodyDrag(event, task, segment) : undefined}
                          onDragEnd={handleDragEnd}
                          onClick={() => openDateEditor(task, segment.startDate)}
                          className={clsx(
                            'flex h-full min-h-6 min-w-0 flex-1 items-center gap-1 px-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset',
                            editable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
                          )}
                          aria-label={`${t(editable ? 'Edit dates for' : isTeamTask(task) ? 'Show day of' : 'Open')} ${task.title}. ${t(title)}`} data-i18n-skip
                          data-team-task={isTeamTask(task) ? '' : undefined}
                        >
                          {savingTaskId === task.id ? (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                          ) : (
                            <span className={clsx('h-2 w-2 shrink-0 rounded-full', isClientUser ? 'bg-accent' : getDeptDot(task.department))} />
                          )}
                          <span data-i18n-skip className="min-w-0 flex-1 truncate">
                            {!isClientUser && task.clientName && segment.spanDays > 1 ? `${task.clientName} · ` : ''}
                            {task.title}
                          </span>
                        </button>

                        {segment.isActualEnd && editable && (
                          <button
                            type="button"
                            draggable
                            onClick={event => event.stopPropagation()}
                            onDragStart={event => startTaskDrag(event, task, 'due', range?.endDate || task.startDate)}
                            onDragEnd={handleDragEnd}
                            aria-label={`${t('Adjust due date for')} ${task.title}`} data-i18n-skip
                            title={t(range?.hasDueDate ? 'Drag to adjust due date' : 'Drag to add a due date')}
                            className="flex h-full min-h-6 w-2.5 shrink-0 cursor-ew-resize items-center justify-center border-l border-current/10 bg-white/35 outline-none transition-colors hover:bg-white/70 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
                          >
                            <span className="h-3 w-0.5 rounded-full bg-current/50" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <aside
          className={clsx(cardBase, 'flex w-full max-h-[min(70dvh,42rem)] shrink-0 flex-col overflow-hidden xl:w-80 xl:max-h-[calc(100dvh-10rem)]')}
          aria-labelledby="calendar-selected-day-title"
        >
          <div className="flex items-center justify-between border-b border-line bg-inset px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-muted">{t('Selected day')}</p>
              <h2 id="calendar-selected-day-title" className="mt-0.5 text-base font-semibold text-ink">
                {formatLocalizedWeekdayDate(selectedDate, locale, true)}
              </h2>
            </div>
            {canCreateTasksFromAnywhere(currentUser, rolePermissions) && (
              <button
                type="button"
                onClick={() => handleAddTaskForDate(selectedDate)}
                title={t('Assign task for this day')}
                aria-label={t('Assign task for this day')}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control text-accent transition-colors hover:bg-accent-soft hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                <Plus className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="custom-scrollbar flex-1 space-y-4 overflow-y-auto p-4">
            {selectedDayHolidays.length > 0 && (
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-sm font-medium text-muted">
                  <Flag className="h-3 w-3" aria-hidden="true" /> {t('Public Holiday')}
                </p>
                {selectedDayHolidays.map(holiday => (
                  <div
                    key={`${holiday.date}-${holiday.name}`}
                    className={clsx(
                      'flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium',
                      HOLIDAY_COLORS[holiday.category].badge,
                    )}
                  >
                    <span className={clsx('h-2 w-2 shrink-0 rounded-full', HOLIDAY_COLORS[holiday.category].dot)} />
                    {t(holiday.name)}
                  </div>
                ))}
              </div>
            )}

            <div
              className={clsx(
                '-m-2 space-y-2 rounded-lg p-2 ring-2 ring-inset ring-transparent transition-colors',
                dropTargetDate === selectedDateStr && 'bg-accent-soft ring-accent',
              )}
              onDragOver={event => {
                if (!dragState) return;
                event.preventDefault();
                setDropTargetDate(selectedDateStr);
              }}
              onDragLeave={event => {
                const nextTarget = event.relatedTarget;
                if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
                setDropTargetDate(null);
              }}
              onDrop={event => void applyDrop(event, selectedDate)}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-medium text-muted">
                    <CalendarRange className="h-3 w-3" aria-hidden="true" />
                    {t('Tasks on this day')}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {t(selectedDaySummary.open === 1 ? '{count} open task' : '{count} open tasks', { count: selectedDaySummary.open })} · {selectedDaySummary.completed} {t('completed')}
                    {selectedDaySummary.overdue > 0 && ` · ${selectedDaySummary.overdue} ${t('overdue')}`}
                  </p>
                </div>
                <span className="calm-number text-xl font-semibold text-ink" aria-label={t('calendar.taskCount', { count: selectedDaySummary.total })}>
                  {selectedDaySummary.total}
                </span>
              </div>

              {selectedDayTasks.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1 py-8 text-center">
                  <p className="text-sm text-muted">
                    {hasNoVisibleTasks ? t('No tasks are available to your account.') : hasTaskFilter ? t('No tasks match the filters on this day.') : t('No tasks scheduled for this day.')}
                  </p>
                  {!hasNoVisibleTasks && (
                    <p className="mb-1 text-sm text-muted">
                      {hasTaskFilter ? t('Clear filters or choose another day.') : t(canAssignTask ? 'Choose another day or assign a task' : 'Choose another day.')}
                    </p>
                  )}
                  {canAssignTask && (
                    <Button
                      onClick={() => handleAddTaskForDate(selectedDate)}
                      variant="secondary"
                      className="min-h-11 px-2.5 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t('Assign Task')}
                    </Button>
                  )}
                </div>
              ) : (
                (showWholeDay ? selectedDayTasks : selectedDayTasks.slice(0, DAY_LIST_LIMIT)).map(task => {
                  const teamOwnerId = teamOwnerByTaskId.get(task.id);
                  const canEdit = !teamOwnerId && canEditTaskByRole(currentUser, task, rolePermissions, { clients: clientProfiles, projects }) && canChangeTaskDates(currentUser, rolePermissions);
                  const dueDate = parseOptionalDate(task.dueDate);
                  const isOverdue = isTaskOverdue(task, today);

                  return (
                    <article
                      key={task.id}
                      className={clsx(
                        'rounded-control p-3 transition-colors',
                        isOverdue ? 'bg-red-50' : 'bg-inset/60',
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <span className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', isClientUser ? 'bg-accent' : getDeptDot(task.department))} />
                        <div className="min-w-0 flex-1">
                          {teamOwnerId ? (
                            <p
                              data-i18n-skip
                              data-team-task
                              className={clsx(
                                'text-sm font-semibold leading-snug text-ink',
                                task.isCompleted && 'text-muted line-through',
                                isOverdue && 'text-red-900',
                              )}
                            >
                              {task.title}
                            </p>
                          ) : (
                          <Link
                            data-i18n-skip
                            to={`/tasks?taskId=${encodeURIComponent(task.id)}`}
                            state={taskLinkState}
                      className={clsx(
                        'flex min-h-11 items-center rounded-sm text-sm font-semibold leading-snug text-ink transition-colors hover:text-accent sm:min-h-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
                        task.isCompleted && 'text-muted line-through',
                        isOverdue && 'text-red-900',
                      )}
                          >
                            {task.title}
                          </Link>
                          )}
                          <p data-i18n-skip className="mt-0.5 truncate text-xs text-slate-400">
                            {isClientUser
                              ? task.serviceType
                              : [task.clientName, task.projectName].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        {!isClientUser && !teamOwnerId && (
                        <Badge tone={task.isCompleted ? 'emerald' : task.priority === 'Urgent' ? 'red' : task.priority === 'High' ? 'amber' : 'slate'}>
                          {getLocalizedPriority(task.priority, locale)}
                        </Badge>
                        )}
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {!isClientUser && (
                        <span className={clsx('rounded px-1.5 py-0.5 text-xs font-semibold', getDeptBadge(task.department))}>
                          {getLocalizedDepartment(task.department, locale)}
                        </span>
                        )}
                        {!isClientUser && (
                          <span className="flex items-center gap-1 text-xs text-muted">
                            <User className="h-2.5 w-2.5" aria-hidden="true" /> {getTaskAssigneeIds(task).map(id => getUserName(id)).join(', ') || t('Unassigned')}
                        </span>
                        )}
                        {teamOwnerId && (
                          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-ink">
                            {t('Owner PM')}: <span data-i18n-skip>{getUserName(teamOwnerId, 'Unknown')}</span> · {t('View only')}
                          </span>
                        )}
                        {!isClientUser && !teamOwnerId && task.createdBy && task.createdBy !== task.assignedTo && (
                          <span className="text-xs text-muted">
                            {t('Created by')} {getUserName(task.createdBy, 'Unknown')}
                        </span>
                        )}
                        <Badge tone={task.status === 'Completed' ? 'emerald' : task.status === 'Cancelled' ? 'slate' : 'blue'} className="px-1.5 py-0.5 text-xs">
                          {getLocalizedTaskStatus(task.status, locale)}
                        </Badge>
                      </div>

                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() => openDateEditor(task)}
                          disabled={savingTaskId === task.id || hasBlockedMutation}
                          aria-label={`${t('Edit dates for')} ${task.title}`} data-i18n-skip
                          className="mt-3 flex min-h-11 w-full items-center gap-2 rounded-control border border-line bg-inset px-2.5 py-2 text-left transition-colors hover:border-accent/30 hover:bg-accent-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {savingTaskId === task.id ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
                          ) : (
                            <CalendarRange className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-medium text-muted">{t('Schedule')}</span>
                            <span className="block text-sm font-semibold text-ink">{localizedTaskScheduleLabel(task)}</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                        </button>
                      ) : (
                        <div className="mt-3 flex min-h-11 items-center gap-2 rounded-control border border-line bg-inset px-2.5 py-2">
                          <CalendarRange className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                          <span className="min-w-0">
                            <span className="block text-xs font-medium text-muted">{t('Schedule')}</span>
                          <span className="block text-sm font-semibold text-ink">{localizedTaskScheduleLabel(task)}</span>
                          </span>
                        </div>
                      )}

                      {dueDate && (
                        <p
                          className={clsx(
                            'mt-2 flex items-center gap-1 text-xs font-medium',
                            isOverdue ? 'font-bold text-red-700' : 'text-slate-500',
                          )}
                        >
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {getTaskDueText(task, locale)}
                        </p>
                      )}
                    </article>
                  );
                })
              )}
              {!showWholeDay && selectedDayTasks.length > DAY_LIST_LIMIT && (
                <Button variant="secondary" className="min-h-11 w-full" onClick={() => setWholeDay(selectedDateStr)}>
                  {t('ui.showAllCount', { count: selectedDayTasks.length })}
                </Button>
              )}
            </div>
          </div>
        </aside>
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
          {showHolidays && (
            <>
              <span className="font-semibold text-ink">{t('Malaysia holidays')}</span>
              {(['national', 'religious', 'cultural', 'federal'] as const).map(category => (
                <span key={category} className="flex items-center gap-1.5 capitalize">
                  <span className={clsx('h-2.5 w-2.5 rounded-sm', HOLIDAY_COLORS[category].dot)} aria-hidden="true" />
                  {t(category)}
                </span>
              ))}
            </>
          )}
        </div>
        {!isClientUser && (
        <p id="calendar-drag-hint" className="hidden shrink-0 items-center gap-1.5 text-sm text-muted 2xl:flex">
          <GripVertical className="h-3 w-3" aria-hidden="true" />
          {t('Drag the bar to move · drag either edge to resize')}
        </p>
        )}
      </div>

      {editingTask && dateDraft && (
        <ModalShell
          labelledBy="calendar-date-editor-title"
          describedBy="calendar-date-editor-description"
          onClose={closeDateEditor}
          panelClassName="max-w-md"
        >
          <div className={panelHeader}>
            <div className="flex h-6 w-6 shrink-0 items-center justify-center text-muted">
              <CalendarRange className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 id="calendar-date-editor-title" className="truncate text-lg font-semibold text-ink">
                {t('Edit task dates')}
              </h2>
              <p id="calendar-date-editor-description" className="truncate text-sm text-muted">
                {editingTask.title}
              </p>
            </div>
            <button
              type="button"
              onClick={closeDateEditor}
              disabled={savingTaskId === editingTask.id}
              aria-label={t('Close date editor')}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleDateEditorSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
              <div className="rounded-control border border-line bg-inset px-4 py-3">
                <p className="text-sm font-medium text-muted">{t('Current range')}</p>
                <p className="mt-1 text-sm font-semibold text-ink">{localizedTaskDateLabel(editingTask)}</p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label>
                  <span className={fieldLabel}>{t('Start Date')}</span>
                  <input
                    type="date"
                    required
                    value={dateDraft.startDate}
                    max={dateDraft.dueDate || undefined}
                    disabled={Boolean(editingPendingAttempt) || Boolean(savingTaskId)}
                    onChange={event => {
                      setDateDraft(current => current ? { ...current, startDate: event.target.value } : current);
                      setDateDraftError('');
                    }}
                    className={clsx(inputBase, 'h-11 px-3')}
                    data-autofocus
                  />
                </label>
                <label>
                  <span className={fieldLabel}>{t('Due Date')} <span className="font-normal text-muted">({t('optional')})</span></span>
                  <input
                    type="date"
                    value={dateDraft.dueDate}
                    min={dateDraft.startDate || undefined}
                    disabled={Boolean(editingPendingAttempt) || Boolean(savingTaskId)}
                    onChange={event => {
                      setDateDraft(current => current ? { ...current, dueDate: event.target.value } : current);
                      setDateDraftError('');
                    }}
                    className={clsx(inputBase, 'h-11 px-3')}
                  />
                </label>
              </div>

              <div className="flex items-center justify-between gap-3">
                <p className="text-sm leading-5 text-muted">
                  {t('Leave Due Date blank to show this task only on its Start Date.')}
                </p>
                {dateDraft.dueDate && (
                  <button
                    type="button"
                    disabled={Boolean(editingPendingAttempt) || Boolean(savingTaskId)}
                    onClick={() => {
                      setDateDraft(current => current ? { ...current, dueDate: '' } : current);
                      setDateDraftError('');
                    }}
                    className="inline-flex min-h-11 shrink-0 items-center rounded-control px-2 text-sm font-semibold text-accent hover:bg-accent-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                  >
                    {t('Clear due date')}
                  </button>
                )}
              </div>

              {dateDraftError && (
                <div className="rounded-control border border-red-200 bg-red-50 px-3 py-2.5 text-sm font-medium text-red-700" role="alert">
                  <SystemMessage message={dateDraftError} />
                </div>
              )}
              {editingPendingAttempt ? (
                <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="alert">
                  <p className="font-semibold">{t('Attempted range retained')}</p>
                  <p className="mt-1 leading-5">
                    {t('Retry will attempt to save')} {editingPendingAttempt.attempted.startDate}
                    {editingPendingAttempt.attempted.dueDate
                      ? ` ${t('to')} ${editingPendingAttempt.attempted.dueDate}`
                      : ` ${t('with no due date')}`}
                    . {t('Restoring saved dates will discard this attempt.')}
                  </p>
                  {editingPendingAttempt.permissionDenied && <p className="mt-2 leading-5">{t('Your account cannot save this change. Ask the task owner to check your access before retrying, or restore the saved dates.')}</p>}
                </div>
              ) : hasBlockedMutation && (
                <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-800" role="alert">
                  <p>{t('Choose Retry or Discard for the unsaved change before changing these dates.')}</p>
                  <BackendFreshness compact className="mt-3" />
                </div>
              )}
            </div>

            <div className={clsx(modalFooter, 'sm:justify-between')}>
              <Link
                to={`/tasks?taskId=${encodeURIComponent(editingTask.id)}`}
                state={taskLinkState}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                  event.preventDefault();
                  if (editingPendingAttempt || savingTaskIdRef.current) return;
                  const path = `/tasks?taskId=${encodeURIComponent(editingTask.id)}`;
                  void closeDateEditor().then(closed => { if (closed) navigate(path, { state: taskLinkState }); });
                }}
                aria-disabled={Boolean(editingPendingAttempt) || Boolean(savingTaskId)}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-3 text-sm font-semibold text-muted transition-colors hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                {t('Open task')} <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </Link>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                {editingPendingAttempt ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={event => { event.preventDefault(); void handleUseLatestDates(); }}
                      disabled={savingTaskId === editingTask.id || backend.status === 'offline'}
                    >
                      {t('Restore saved dates')}
                    </Button>
                    <Button aria-busy={savingTaskId === editingTask.id}
                      type="button"
                      onClick={event => { event.preventDefault(); void handleRetryDates(); }}
                      disabled={savingTaskId === editingTask.id || backend.status === 'offline'}
                    >
                      {savingTaskId === editingTask.id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      {savingTaskId === editingTask.id ? t('Retrying') : t('Retry dates')}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={closeDateEditor}
                      disabled={savingTaskId === editingTask.id}
                    >
                      {t('Cancel')}
                    </Button>
                    <Button aria-busy={savingTaskId === editingTask.id}
                      type="submit"
                      disabled={savingTaskId === editingTask.id || hasBlockedMutation}
                    >
                      {savingTaskId === editingTask.id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      {savingTaskId === editingTask.id ? t('Saving') : t('Save dates')}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
};

export default Calendar;
