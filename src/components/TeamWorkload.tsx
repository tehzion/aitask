import { getTaskAssigneeIds } from '../lib/taskAssignees';
import { usePageMemory } from '../hooks/usePageMemory';
import '../lib/pageCopy';
import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Department, Task, User } from '../types';
import { getMemberDepartments, normalizeDepartment } from '../lib/departments';
import { getRoleDisplayName } from '../lib/access';
import {
  getTeamMemberTaskGroups,
  getDepartmentWorkloadSummaries,
  getTeamWorkloadSummaries,
  type TeamTaskGroups,
  type TeamWorkloadPeriod,
  type TeamWorkloadSignal,
  type TeamWorkloadSummary,
} from '../lib/taskReporting';
import { cn, parseOptionalDate } from '../lib/utils';
import ModalShell from './ModalShell';
import { Button } from './ui';
import { cardBase, inputBase, modalFooter } from './uiTokens';
import { useI18n } from './I18nProvider';
import { formatLocalizedDate } from '../lib/i18n';
import { getLocalizedDepartment, getLocalizedPriority, getLocalizedRole, getLocalizedStatus } from '../lib/localeLabels';
import { useImeSafeInput } from '../hooks/useImeSafeInput';
import { useLocalToday } from '../hooks/useLocalToday';
import UserAvatar from './UserAvatar';

interface TeamWorkloadProps {
  tasks: Task[];
  users: User[];
  onCreateTaskFor: (member: User) => void;
}

type TeamSort = 'attention' | 'name' | 'open';

const signalLabels: Record<TeamWorkloadSignal, string> = {
  available: 'Available',
  balanced: 'Balanced',
  busy: 'Busy',
  overdue: 'Overdue',
  attention: 'Attention',
};

const signalClasses: Record<TeamWorkloadSignal, string> = {
  available: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  balanced: 'border-blue-200 bg-blue-50 text-blue-700',
  busy: 'border-amber-200 bg-amber-50 text-amber-700',
  overdue: 'border-amber-200 bg-amber-50 text-amber-700',
  attention: 'border-red-200 bg-red-50 text-red-700',
};

const priorityClasses: Record<Task['priority'], string> = {
  Low: 'bg-slate-100 text-slate-600',
  Medium: 'bg-blue-50 text-blue-700',
  High: 'bg-amber-50 text-amber-700',
  Urgent: 'bg-red-50 text-red-700',
};

const MemberIdentity = ({ member, locale }: { member: User; locale: Parameters<typeof formatLocalizedDate>[1] }) => (
  <div className="flex min-w-0 items-center gap-3">
    {member.avatar ? (
      <UserAvatar src={member.avatar} name={member.name} className="h-10 w-10 rounded-full" />
    ) : (
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700">
        {member.name.charAt(0).toUpperCase()}
      </span>
    )}
    <div className="min-w-0">
      <p data-i18n-skip className="truncate text-sm font-semibold text-slate-900">{member.name}</p>
      <p className="truncate text-xs text-slate-500">{getMemberDepartments(member).map(value => getLocalizedDepartment(value, locale)).join(' · ') || getLocalizedRole(getRoleDisplayName(member.role), locale)}</p>
    </div>
  </div>
);

const WorkloadSignal = ({ summary }: { summary: TeamWorkloadSummary }) => {
  const { t } = useI18n();
  return (
  <span
    className={cn('inline-flex rounded-md border px-2 py-1 text-xs font-semibold', signalClasses[summary.signal])}
    title={t('Based on assigned due work for the selected period; this is not a performance score.')}
  >
    {summary.signal === 'overdue' ? t('ui.overdueCount', { count: summary.overdue }) : t(signalLabels[summary.signal])}
  </span>
  );
};

const Metric = ({ label, value, danger = false }: { label: string; value: number; danger?: boolean }) => (
  <div className="min-w-0">
    <p className="text-xs font-medium text-slate-500">{label}</p>
    <p className={cn('mt-0.5 text-lg font-bold text-slate-900', danger && value > 0 && 'text-red-700')}>{value}</p>
  </div>
);

const formatTaskDate = (value: string | undefined, locale: Parameters<typeof formatLocalizedDate>[1], noDateLabel: string) => {
  const date = parseOptionalDate(value);
  return date ? formatLocalizedDate(date, locale) : noDateLabel;
};

const TaskGroup = ({
  title,
  tasks,
  tone = 'default',
  locale,
  noDateLabel,
}: {
  title: string;
  tasks: Task[];
  tone?: 'default' | 'danger' | 'success';
  locale: Parameters<typeof formatLocalizedDate>[1];
  noDateLabel: string;
}) => {
  if (tasks.length === 0) return null;

  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between border-y border-slate-100 bg-slate-50 px-4 py-2.5 sm:px-5">
        <h4 className={cn(
          'text-xs font-semibold text-slate-600',
          tone === 'danger' && 'text-red-700',
          tone === 'success' && 'text-emerald-700',
        )}>{title}</h4>
        <span className="text-xs font-semibold text-slate-500">{tasks.length}</span>
      </div>
      <div className="divide-y divide-slate-100">
        {tasks.map(task => (
          <Link
            key={task.id}
            to={`/tasks?taskId=${encodeURIComponent(task.id)}`}
            className="group grid gap-2 px-4 py-3 transition-colors hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-blue-200 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5"
          >
            <div className="min-w-0">
              <p data-i18n-skip className="truncate text-sm font-semibold text-slate-900">{task.title}</p>
              <p className="mt-1 truncate text-xs text-slate-500"><span data-i18n-skip>{task.clientName}</span> · {getLocalizedStatus(task.status, locale)}</p>
            </div>
            <div className="flex items-center justify-between gap-3 sm:justify-end">
              <span className={cn('rounded-md px-2 py-1 text-xs font-semibold', priorityClasses[task.priority])}>{getLocalizedPriority(task.priority, locale)}</span>
              <span className="text-xs font-medium text-slate-500">
                {formatTaskDate(task.startDate, locale, noDateLabel)} - {formatTaskDate(task.dueDate, locale, noDateLabel)}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:text-blue-600" aria-hidden="true" />
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
};

const TeamWorkload: React.FC<TeamWorkloadProps> = ({ tasks, users, onCreateTaskFor }) => {
  const { locale, t } = useI18n();
  const today = useLocalToday();
  // On Sunday the done count is the work week just finished.
  const doneLastWeek = today.getDay() === 0;
  const [period] = useState<TeamWorkloadPeriod>('week');
  const [query, setQuery] = usePageMemory('team-search', '');
  const queryInput = useImeSafeInput(query, setQuery);
  const [department, setDepartment] = usePageMemory<Department | 'All'>('team-department', 'All');
  const [sort, setSort] = usePageMemory<TeamSort>('team-sort', 'attention');
  const [view, setView] = usePageMemory<'person' | 'department'>('team-view', 'person');
  const [selectedMemberId, setSelectedMemberId] = usePageMemory<string | null>('team-member', null);
  const titleId = React.useId();
  const descriptionId = React.useId();

  const departmentOptions = useMemo(() => {
    const members = users.filter(member => member.role !== 'Client' && !member.directoryOnly);
    const ids = new Set(members.map(member => member.id));
    return Array.from(new Set([
      ...members.flatMap(getMemberDepartments),
      ...tasks.filter(task => getTaskAssigneeIds(task).some(id => ids.has(id))).map(task => normalizeDepartment(task.department)).filter((value): value is Department => Boolean(value)),
    ])).sort((left, right) => left.localeCompare(right));
  }, [tasks, users]);

  const rawSummaries = useMemo(
    () => getTeamWorkloadSummaries(tasks, users, period, today),
    [period, tasks, users, today],
  );
  const summaries = useMemo(() => {
    const normalizedQuery = queryInput.value.trim().toLowerCase();
    const filtered = rawSummaries.filter(summary => (
      (!normalizedQuery || summary.member.name.toLowerCase().includes(normalizedQuery))
      && (department === 'All' || getMemberDepartments(summary.member).includes(department))
    ));

    return [...filtered].sort((left, right) => {
      if (sort === 'name') return left.member.name.localeCompare(right.member.name);
      if (sort === 'open') return right.open - left.open || left.member.name.localeCompare(right.member.name);
      return right.overdue - left.overdue
        || right.waitingApproval - left.waitingApproval
        || right.periodOpen - left.periodOpen
        || left.member.name.localeCompare(right.member.name);
    });
  }, [department, queryInput.value, rawSummaries, sort]);

  const departmentSummaries = useMemo(() => {
    if (view !== 'department') return [];
    const query = queryInput.value.trim().toLowerCase();
    const members = users.filter(member => !query || member.name.toLowerCase().includes(query));
    return getDepartmentWorkloadSummaries(tasks, members, period, today)
      .filter(entry => department === 'All' || entry.department === department)
      .sort((left, right) => {
        if (sort === 'name') return left.member.name.localeCompare(right.member.name);
        if (sort === 'open') return right.open - left.open || left.member.name.localeCompare(right.member.name);
        return right.overdue - left.overdue || right.waitingApproval - left.waitingApproval
          || right.periodOpen - left.periodOpen || left.member.name.localeCompare(right.member.name);
      });
  }, [department, period, queryInput.value, sort, tasks, today, users, view]);

  const selectedSummary = useMemo(
    () => rawSummaries.find(summary => summary.member.id === selectedMemberId),
    [rawSummaries, selectedMemberId],
  );
  const selectedGroups: TeamTaskGroups | null = useMemo(
    () => selectedMemberId ? getTeamMemberTaskGroups(tasks, selectedMemberId, today) : null,
    [selectedMemberId, tasks, today],
  );
  const selectedTaskCount = selectedGroups
    ? Object.values(selectedGroups).reduce((total, group) => total + group.length, 0)
    : 0;

  const openMember = (memberId: string) => setSelectedMemberId(memberId);

  const visibleSummaries = view === 'department' ? departmentSummaries : summaries;

  return (
    <section className="space-y-4" aria-labelledby="team-workload-title">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 id="team-workload-title" className="text-lg font-semibold text-slate-950">{t('Team workload')}</h2>
          <p className="mt-1 text-sm text-slate-500">{t(view === 'department' ? 'Assigned tasks are counted in their task department, once per task.' : 'Member filters include every department. Workload shows each person’s total assigned work.')}</p>
        </div>
        <div className="inline-flex w-fit rounded-lg border border-slate-200 bg-slate-50 p-1" aria-label={t('Workload view')}>
          {([['person', 'By person'], ['department', 'By department']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className={cn(
                'min-h-8 rounded-md px-3 text-xs font-semibold text-slate-600 transition focus:outline-none focus:ring-2 focus:ring-blue-200',
                view === value && 'bg-white text-blue-700 shadow-sm',
              )}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>

      <div className={cn(cardBase, 'overflow-hidden')}>
        <div className="grid gap-3 border-b border-slate-200 bg-slate-50/70 p-4 md:grid-cols-[minmax(0,1fr)_12rem_11rem]">
          <label className="relative block">
            <span className="sr-only">{t('Search team members')}</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              {...queryInput.inputProps}
              className={cn(inputBase, 'py-2 pl-9 pr-3')}
              placeholder={t('Search team members')}
            />
          </label>
          <select
            value={department}
            onChange={event => setDepartment(event.target.value as Department | 'All')}
            className={cn(inputBase, 'px-3 py-2')}
            aria-label={t('Filter team by department')}
          >
            <option value="All">{t('All departments')}</option>
            {departmentOptions.map(option => <option key={option} value={option}>{getLocalizedDepartment(option, locale)}</option>)}
          </select>
          <select
            value={sort}
            onChange={event => setSort(event.target.value as TeamSort)}
            className={cn(inputBase, 'px-3 py-2')}
            aria-label={t('Sort team workload')}
          >
            <option value="attention">{t('Needs attention')}</option>
            <option value="name">{t('Name')}</option>
            <option value="open">{t('Most open tasks')}</option>
          </select>
        </div>

        <div className="hidden overflow-x-auto xl:block">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">{t('Team member')}</th>
                <th className="px-3 py-3 text-center font-semibold">{t('Today')}</th>
                <th className="px-3 py-3 text-center font-semibold">{t('This week')}</th>
                <th className="px-3 py-3 text-center font-semibold">{t('Open')}</th>
                <th className="px-3 py-3 text-center font-semibold">{t('Overdue')}</th>
                <th className="px-3 py-3 text-center font-semibold">{t('Waiting review')}</th>
                <th className="px-3 py-3 text-center font-semibold">{t(doneLastWeek ? 'Done last week' : 'Done this week')}</th>
                <th className="px-4 py-3 text-right font-semibold">{t('Workload')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleSummaries.map(summary => (
                <tr key={summary.member.id} className="transition-colors hover:bg-slate-50">
                  <td className="px-4 py-3">
                    {view === 'person' ? (
                      <button
                        type="button"
                        onClick={() => openMember(summary.member.id)}
                        className="w-full rounded-md text-left focus:outline-none focus:ring-2 focus:ring-blue-200"
                        aria-label={t('dashboard.viewMemberWorkload', { name: summary.member.name })}
                      >
                        <MemberIdentity member={summary.member} locale={locale} />
                      </button>
                    ) : (
                      <span className="flex items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-blue-700">
                          {summary.member.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span data-i18n-skip className="text-sm font-semibold text-slate-900">{summary.member.name}</span>
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-center font-semibold text-slate-700">{summary.dueToday}</td>
                  <td className="px-3 py-3 text-center font-semibold text-slate-700">{summary.dueThisWeek}</td>
                  <td className="px-3 py-3 text-center font-semibold text-slate-700">
                    {summary.open}
                    {Boolean(summary.effortHours) && <span className="block text-xs font-medium text-muted">{t('record.hours', { hours: summary.effortHours })}</span>}
                  </td>
                  <td className={cn('px-3 py-3 text-center font-semibold text-slate-700', summary.overdue > 0 && 'text-red-700')}>{summary.overdue}</td>
                  <td className={cn('px-3 py-3 text-center font-semibold text-slate-700', summary.waitingApproval > 0 && 'text-amber-700')}>{summary.waitingApproval}</td>
                  <td className="px-3 py-3 text-center font-semibold text-emerald-700">{summary.completedThisWeek}</td>
                  <td className="px-4 py-3 text-right">
                    <WorkloadSignal summary={summary} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-3 p-3 sm:grid-cols-2 xl:hidden">
          {visibleSummaries.map(summary => (
            view === 'person' ? (
            <button
              key={summary.member.id}
              type="button"
              onClick={() => openMember(summary.member.id)}
              className="min-w-0 rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-200"
              aria-label={t('dashboard.viewMemberWorkload', { name: summary.member.name })}
            >
              <div className="flex items-start justify-between gap-3">
                <MemberIdentity member={summary.member} locale={locale} />
                <WorkloadSignal summary={summary} />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-3">
                <Metric label={t('Today')} value={summary.dueToday} />
                <Metric label={t('This week')} value={summary.dueThisWeek} />
                <Metric label={t('Open')} value={summary.open} />
                <Metric label={t('Overdue')} value={summary.overdue} danger />
                <Metric label={t('Waiting review')} value={summary.waitingApproval} />
                <Metric label={t('Done week')} value={summary.completedThisWeek} />
              </div>
            </button>
            ) : (
            <div key={summary.member.id} className="min-w-0 rounded-lg border border-slate-200 bg-white p-4 text-left">
              <div className="flex items-start justify-between gap-3">
                <span data-i18n-skip className="text-sm font-semibold text-slate-900">{summary.member.name}</span>
                <WorkloadSignal summary={summary} />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-3">
                <Metric label={t('Today')} value={summary.dueToday} />
                <Metric label={t('This week')} value={summary.dueThisWeek} />
                <Metric label={t('Open')} value={summary.open} />
                <Metric label={t('Overdue')} value={summary.overdue} danger />
                <Metric label={t('Waiting review')} value={summary.waitingApproval} />
                <Metric label={t('Done week')} value={summary.completedThisWeek} />
              </div>
            </div>
            )
          ))}
        </div>

        {visibleSummaries.length === 0 && (
          <div className="px-5 py-12 text-center">
            <Users className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-sm font-semibold text-slate-700">{t('No matching team members')}</p>
            <p className="mt-1 text-xs text-slate-500">{t('Try another name or department.')}</p>
          </div>
        )}
      </div>

      {selectedSummary && selectedGroups && (
        <ModalShell
          labelledBy={titleId}
          describedBy={descriptionId}
          onClose={() => setSelectedMemberId(null)}
          overlayClassName="items-stretch justify-end p-0 sm:p-0"
          panelClassName="h-full max-h-none max-w-xl rounded-none sm:max-h-full sm:rounded-l-lg"
        >
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-blue-700">{t('Team workload')}</p>
              <h3 id={titleId} tabIndex={-1} className="mt-1 truncate text-xl font-semibold text-slate-950 outline-none">{selectedSummary.member.name}</h3>
              <p id={descriptionId} className="mt-1 text-sm text-slate-500">
                {getMemberDepartments(selectedSummary.member).map(value => getLocalizedDepartment(value, locale)).join(' · ') || getLocalizedRole(getRoleDisplayName(selectedSummary.member.role), locale)}
              </p>
            </div>
            <button
              type="button"
              data-autofocus
              onClick={() => setSelectedMemberId(null)}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200"
              aria-label={t('Close team member details')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="grid grid-cols-2 border-b border-slate-200 sm:grid-cols-4">
            <div className="border-b border-r border-slate-100 px-4 py-3 sm:border-b-0"><Metric label={t('Open')} value={selectedSummary.open} /></div>
            <div className="border-b border-slate-100 px-4 py-3 sm:border-b-0 sm:border-r"><Metric label={t('Overdue')} value={selectedSummary.overdue} danger /></div>
            <div className="border-r border-slate-100 px-4 py-3"><Metric label={t('Waiting review')} value={selectedSummary.waitingApproval} /></div>
            <div className="px-4 py-3"><Metric label={t(doneLastWeek ? 'Done last week' : 'Done this week')} value={selectedSummary.completedThisWeek} /></div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {selectedTaskCount === 0 ? (
              <div className="px-6 py-16 text-center">
                <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600" aria-hidden="true" />
                <p className="mt-3 text-sm font-semibold text-slate-800">{t('No current or recently completed tasks')}</p>
              </div>
            ) : (
              <>
                <TaskGroup title={t('Overdue')} tasks={selectedGroups.overdue} tone="danger" locale={locale} noDateLabel={t('No date')} />
                <TaskGroup title={t('Due today')} tasks={selectedGroups.today} locale={locale} noDateLabel={t('No date')} />
                <TaskGroup title={t('Due this week')} tasks={selectedGroups.thisWeek} locale={locale} noDateLabel={t('No date')} />
                <TaskGroup title={t('Later')} tasks={selectedGroups.later} locale={locale} noDateLabel={t('No date')} />
                <TaskGroup title={t('No due date')} tasks={selectedGroups.noDueDate} locale={locale} noDateLabel={t('No date')} />
                <TaskGroup title={t(doneLastWeek ? 'Completed last week' : 'Completed this week')} tasks={selectedGroups.completedThisWeek} tone="success" locale={locale} noDateLabel={t('No date')} />
              </>
            )}
          </div>

          <div className={modalFooter}>
            <Link
              to={`/tasks?assignee=${encodeURIComponent(selectedSummary.member.id)}&period=${period}`}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-200"
            >
              {t('View assigned tasks')} <ArrowRight className="h-4 w-4" />
            </Link>
            <Button
              type="button"
              onClick={() => {
                const member = selectedSummary.member;
                setSelectedMemberId(null);
                onCreateTaskFor(member);
              }}
            >
              <Plus className="h-4 w-4" /> {t('Create task for')} <span data-i18n-skip>{selectedSummary.member.name.split(' ')[0]}</span>
            </Button>
          </div>
        </ModalShell>
      )}
    </section>
  );
};

export default TeamWorkload;
