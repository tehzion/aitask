import React from 'react';
import '../lib/pageCopy';
import { ChevronDown } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { Project, ProjectLifecycleStatus, Task, User } from '../types';
import { formatLocalizedDate } from '../lib/i18n';
import { canManageProjectLifecycle } from '../lib/projectManagement';
import { buildPastProjects, filterPastProjects, PAST_WORK_PERIODS, projectsReadyToComplete, searchPastProjects, wasDeliveredOnTime, type PastProject, type PastWorkPeriod } from '../lib/pastWork';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';
import { Surface } from './ui';

const PERIOD_LABEL: Record<PastWorkPeriod, string> = { all: 'All time', quarter: 'Last 3 months', year: 'This year' };
const STATUS_LABEL: Record<ProjectLifecycleStatus, string> = { Active: 'All work finished', Completed: 'Completed', Closed: 'Closed' };
/** The next lifecycle step a PM takes from Past work. */
const NEXT_STEP: Record<ProjectLifecycleStatus, { status: ProjectLifecycleStatus; label: string }> = {
  Active: { status: 'Completed', label: 'Mark project completed' },
  Completed: { status: 'Closed', label: 'Close project' },
  Closed: { status: 'Active', label: 'Reopen project' },
};
const CONFIRM_ERROR = 'Confirm closure with the outstanding checklist warnings.';
const SHOWN = 30;
const pill = 'min-h-9 rounded-full border px-3 text-sm font-medium transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 disabled:cursor-not-allowed disabled:opacity-60';

interface PastProjectsProps {
  tasks: readonly Task[];
  projects: readonly Project[];
  users: readonly User[];
  query: string;
  now: Date;
  onOpenTask: (taskId: string) => void;
}

/** Complete, close or reopen one project, saving before saying it is done. */
const ProjectStep: React.FC<{ row: PastProject }> = ({ row }) => {
  const { t } = useI18n();
  const { currentUser, setProjectStatus, commit } = useStore(useShallow(state => ({
    currentUser: state.currentUser, setProjectStatus: state.setProjectStatus, commit: state.commitPendingMutation,
  })));
  const [busy, setBusy] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [message, setMessage] = React.useState('');
  if (!row.project || !canManageProjectLifecycle(currentUser, row.project)) return null;
  const step = NEXT_STEP[row.status];
  const run = async (confirmed = false) => {
    setMessage('');
    const result = setProjectStatus(row.id, step.status, confirmed);
    if (!result.ok) {
      if (result.error === CONFIRM_ERROR) { setConfirming(true); return; }
      setMessage(String(t(result.error || 'Unable to save.')));
      return;
    }
    setBusy(true);
    const saved = await commit();
    setBusy(false);
    setConfirming(false);
    setMessage(saved.ok ? '' : String(t(saved.error || 'Unable to save.')));
  };
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 py-3 pl-12">
      {confirming ? (
        <>
          <span className="text-sm text-amber-800 dark:text-amber-200">{t('This project still has open milestones or checklist items. Close it anyway?')}</span>
          <button type="button" disabled={busy} onClick={() => void run(true)} className={`${pill} border-accent bg-accent/10 text-ink`}>{t('Confirm closure')}</button>
          <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={`${pill} border-line text-muted hover:bg-inset`}>{t('Cancel')}</button>
        </>
      ) : (
        <button aria-busy={busy} type="button" disabled={busy} onClick={() => void run()} className={`${pill} border-line text-ink hover:bg-inset`}>
          {busy ? t('Saving…') : t(step.label)}
        </button>
      )}
      {message && <span role="alert" className="text-sm text-red-700 dark:text-red-300">{message}</span>}
    </div>
  );
};

/**
 * Marks every listed project whose work is all finished as completed, in one
 * save, after the PM confirms. Only projects this person may manage count.
 */
const BulkComplete: React.FC<{ rows: readonly PastProject[] }> = ({ rows }) => {
  const { t } = useI18n();
  const { currentUser, setProjectStatus, commit } = useStore(useShallow(state => ({
    currentUser: state.currentUser, setProjectStatus: state.setProjectStatus, commit: state.commitPendingMutation,
  })));
  const ready = React.useMemo(() => projectsReadyToComplete(rows, currentUser), [currentUser, rows]);
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  if (ready.length === 0 && !result) return null;
  const count = ready.length;
  const run = async () => {
    setResult(null);
    let changed = 0;
    let firstError = '';
    for (const row of ready) {
      const outcome = setProjectStatus(row.id, 'Completed');
      if (outcome.ok) changed += 1;
      else firstError ||= outcome.error || 'Unable to save.';
    }
    if (changed === 0) {
      setConfirming(false);
      setResult({ ok: false, text: String(t(firstError || 'Unable to save.')) });
      return;
    }
    setBusy(true);
    const saved = await commit();
    setBusy(false);
    setConfirming(false);
    setResult(saved.ok
      ? { ok: true, text: String(t(changed === 1 ? 'past.doneOne' : 'past.doneMany', { count: changed })) }
      : { ok: false, text: String(t(saved.error || 'Unable to save.')) });
  };
  return (
    <div data-testid="past-bulk-complete" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-inset/40 px-4 py-3 text-sm">
      {count > 0 && (
        <span className="min-w-0 flex-1 text-ink">
          {confirming
            ? t(count === 1 ? 'past.confirmOne' : 'past.confirmMany', { count })
            : t(count === 1 ? 'past.readyOne' : 'past.readyMany', { count })}
        </span>
      )}
      {count > 0 && (confirming ? (
        <span className="flex flex-wrap gap-2">
          <button aria-busy={busy} type="button" disabled={busy} onClick={() => void run()} className={`${pill} border-accent bg-accent/10 text-ink`}>
            {busy ? t('Saving…') : t('Yes, mark completed')}
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={`${pill} border-line text-muted hover:bg-inset`}>{t('Cancel')}</button>
        </span>
      ) : (
        <button type="button" onClick={() => { setResult(null); setConfirming(true); }} className={`${pill} border-line text-ink hover:bg-inset`}>{t('Mark all completed')}</button>
      ))}
      {result && (
        <span role={result.ok ? 'status' : 'alert'} className={`basis-full ${result.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>{result.text}</span>
      )}
    </div>
  );
};

/**
 * Past work: finished projects with their tasks, newest first. A PM looks back
 * at what was delivered, when, how punctually and how the client rated it,
 * opens any task, and completes, closes or reopens the project in place.
 */
const PastProjects: React.FC<PastProjectsProps> = ({ tasks, projects, users, query, now, onOpenTask }) => {
  const { t, locale } = useI18n();
  const [period, setPeriod] = React.useState<PastWorkPeriod>('all');
  const nameOf = React.useCallback((id?: string) => users.find(user => user.id === id)?.name || '', [users]);
  const all = React.useMemo(() => buildPastProjects(tasks, projects), [projects, tasks]);
  const rows = React.useMemo(() => searchPastProjects(filterPastProjects(all, period, now), query, nameOf), [all, nameOf, now, period, query]);
  const date = (value?: string) => (value ? formatLocalizedDate(new Date(value), locale) : '');

  return (
    <div className="space-y-3">
      <div role="group" aria-label={t('Finished in')} className="flex flex-wrap gap-2">
        {PAST_WORK_PERIODS.map(id => (
          <button
            key={id}
            type="button"
            aria-pressed={period === id}
            onClick={() => setPeriod(id)}
            className={`${pill} ${period === id ? 'border-accent bg-accent/10 text-ink' : 'border-line text-muted hover:bg-inset'}`}
          >
            {t(PERIOD_LABEL[id])}
          </button>
        ))}
      </div>
      <BulkComplete rows={rows} />
      <Surface as="div" id="manage-work-panel" role="tabpanel" aria-labelledby="manage-work-tab-past" tabIndex={0} className="overflow-hidden divide-y divide-line/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
        {rows.slice(0, SHOWN).map(row => (
          <details key={row.id} className="group" data-testid="past-project">
            <summary className="flex cursor-pointer list-none items-start gap-3 px-5 py-4 hover:bg-inset/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/35 [&::-webkit-details-marker]:hidden">
              <ChevronDown aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 -rotate-90 text-muted transition-transform group-open:rotate-0" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="break-words font-semibold text-ink" data-i18n-skip>{row.name}</span>
                  <span className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">{t(STATUS_LABEL[row.status])}</span>
                </span>
                <span className="mt-0.5 block text-sm text-muted">
                  <span data-i18n-skip>{row.clientName}</span>
                  {' · '}{t('past.finishedCount', { count: row.finished })}
                  {row.cancelled > 0 && <>{' · '}{t('past.cancelledCount', { count: row.cancelled })}</>}
                  {row.lastFinishedAt && <>{' · '}{t('past.lastFinished', { date: date(row.lastFinishedAt) })}</>}
                </span>
              </span>
              <span className="shrink-0 text-right text-xs text-muted">
                {row.withDueDate > 0 && <span className="block">{t('past.onTime', { onTime: row.onTime, total: row.withDueDate })}</span>}
                {row.ratingAverage !== undefined && <span className="block font-medium text-ink">★ {row.ratingAverage.toFixed(1)}</span>}
              </span>
            </summary>
            <div className="border-t border-line/70 bg-inset/30">
              <ul aria-label={t('Tasks in this project')}>
                {row.tasks.map(task => {
                  const onTime = wasDeliveredOnTime(task);
                  return (
                    <li key={task.id}>
                      <button
                        type="button"
                        onClick={() => onOpenTask(task.id)}
                        className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 pl-12 text-left text-sm hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/35"
                      >
                        <span className="min-w-0 flex-1 break-words font-medium text-ink" data-i18n-skip>{task.title}</span>
                        <span className="text-muted" data-i18n-skip>{nameOf(task.assignedTo)}</span>
                        <span className="text-muted">
                          {task.status === 'Cancelled' ? t('Cancelled') : task.status === 'Completed' || task.isCompleted ? (task.completedAt ? date(task.completedAt) : t('Completed')) : t(task.status)}
                        </span>
                        {onTime !== undefined && (
                          <span className={onTime ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}>{onTime ? t('On time') : t('Late')}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <ProjectStep row={row} />
            </div>
          </details>
        ))}
        {rows.length === 0 && (
          <p className="px-5 py-14 text-center text-sm text-muted">{query.trim() ? t('No work matches your search.') : t('No finished projects yet.')}</p>
        )}
      </Surface>
      {rows.length > SHOWN && <p className="text-center text-xs text-muted">{t('Showing the latest 30 projects. Search to find older ones.')}</p>}
    </div>
  );
};

export default PastProjects;
