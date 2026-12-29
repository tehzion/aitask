import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { endOfMonth } from 'date-fns/endOfMonth';
import { parseISO } from 'date-fns/parseISO';
import type { Project, Task, User } from '../types';
import { getCalendarTasksInPeriod } from '../lib/calendarRanges';
import { reportAssigneeName } from '../lib/csv';
import { formatLocalizedDate } from '../lib/i18n';
import { getLocalizedTaskStatus } from '../lib/localeLabels';
import { getBillingToday } from '../lib/monthlyRecords';
import { getTaskAssigneeIds, isTaskAssignee } from '../lib/taskAssignees';
import { isTaskCompleted } from '../lib/taskCompletion';
import { taskReturnState } from '../lib/taskReturn';
import { parseOptionalDate } from '../lib/utils';
import { useI18n } from './I18nProvider';
import { cardBase, fieldLabel, inputBase } from './uiTokens';

export default function InfluencerProjectReport({ month, projects, tasks, users }: {
  month: string;
  projects: Project[];
  tasks: Task[];
  users: User[];
}) {
  const titleId = useId();
  const { t, locale } = useI18n();
  const location = useLocation();
  const [projectId, setProjectId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const influencerProjects = projects.filter(project => project.isInfluencerProject === true);
  const projectsById = new Map(influencerProjects.map(project => [project.id, project]));
  const candidates = tasks.filter(task => task.projectId && projectsById.has(task.projectId));
  const start = parseISO(`${month}-01`);
  const scheduled = new Set(getCalendarTasksInPeriod(candidates, { start, end: endOfMonth(start) }).map(task => task.id));
  const completionDate = (task: Task) => {
    const completedAt = isTaskCompleted(task) && parseOptionalDate(task.completedAt);
    return completedAt ? getBillingToday(completedAt) : undefined;
  };
  const monthTasks = candidates.filter(task => scheduled.has(task.id) || completionDate(task)?.startsWith(`${month}-`));
  const assignedIds = new Set(monthTasks.flatMap(getTaskAssigneeIds));
  const assignees = users.filter(user => assignedIds.has(user.id) || user.id === assigneeId);
  const selectedProjectId = projectsById.has(projectId) ? projectId : '';
  const rows = monthTasks.filter(task => (
    (!selectedProjectId || task.projectId === selectedProjectId)
    && (!assigneeId || isTaskAssignee(task, assigneeId))
  )).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title, locale));
  const dateLabel = (value?: string) => {
    const date = parseOptionalDate(value);
    return date ? formatLocalizedDate(date, locale) : '—';
  };
  const assigneeName = (id: string) => reportAssigneeName(id, users, { unassigned: t('Unassigned'), unavailable: t('Unavailable member') });

  return <section className={`${cardBase} space-y-4 p-4 sm:p-5`} aria-labelledby={titleId}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        <h2 id={titleId} className="font-semibold text-ink">{t('Influencer project task record')}</h2>
        <p className="text-sm text-muted">{t('Tasks scheduled or completed in the reporting month.')}</p>
      </div>
      {influencerProjects.length > 0 && <div className="flex min-w-0 flex-wrap gap-3">
        <label className={`${fieldLabel} min-w-0 max-w-full`}>{t('Influencer project')}
          <select className={`${inputBase} mt-1 block max-w-full`} value={selectedProjectId} onChange={event => setProjectId(event.target.value)}>
            <option value="">{t('All influencer projects')}</option>
            {influencerProjects.map(project => <option key={project.id} value={project.id} data-i18n-skip>{project.projectName} · {project.clientName}</option>)}
          </select>
        </label>
        <label className={`${fieldLabel} min-w-0 max-w-full`}>{t('Assignee')}
          <select className={`${inputBase} mt-1 block max-w-full`} value={assigneeId} onChange={event => setAssigneeId(event.target.value)}>
            <option value="">{t('All assignees')}</option>
            {assignees.map(user => <option key={user.id} value={user.id} data-i18n-skip>{user.name}</option>)}
          </select>
        </label>
      </div>}
    </div>
    {rows.length === 0 ? <p className="text-sm text-muted">{t(influencerProjects.length
      ? 'No influencer tasks match this month and filters.'
      : 'Mark an existing or new project as an Influencer project to see its tasks here.')}</p> : <ul className="divide-y divide-line/70">
      {rows.map(task => {
        const project = projectsById.get(task.projectId!);
        const names = [...new Set(getTaskAssigneeIds(task))].map(assigneeName);
        return <li key={task.id} className="grid gap-3 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start">
          <div className="min-w-0">
            <Link className="inline-block min-h-8 break-words font-medium text-accent hover:underline" to={`/tasks?taskId=${encodeURIComponent(task.id)}`} state={taskReturnState(location.pathname, location.search)} data-i18n-skip>{task.title}</Link>
            <p className="break-words text-sm text-muted" data-i18n-skip>{project?.projectName} · {project?.clientName}</p>
            <p className="break-words text-sm text-muted">{names.length ? <span data-i18n-skip>{names.join(', ')}</span> : t('Unassigned')}</p>
          </div>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <div><dt className="text-xs text-muted">{t('Start date')}</dt><dd className="mt-1">{dateLabel(task.startDate)}</dd></div>
            <div><dt className="text-xs text-muted">{t('Due date')}</dt><dd className="mt-1">{dateLabel(task.dueDate)}</dd></div>
            <div><dt className="text-xs text-muted">{t('Completion date')}</dt><dd className="mt-1">{dateLabel(completionDate(task))}</dd></div>
          </dl>
          <span className="text-sm font-medium text-ink">{getLocalizedTaskStatus(task.status, locale)}</span>
        </li>;
      })}
    </ul>}
  </section>;
}
