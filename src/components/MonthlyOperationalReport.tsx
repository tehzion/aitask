import '../lib/pageCopy';
import React from 'react';
import { Download, FileBarChart2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { getVisibleProjects, getVisibleTasks, getDashboardPersona, isBossKoo } from '../lib/access';
import { getMonthlyOperationalReport } from '../lib/managementIntelligence';
import { createCsvBlob } from '../lib/csv';
import { formatLocalizedDate } from '../lib/i18n';
import { useI18n } from './I18nProvider';
import { useLocalToday } from '../hooks/useLocalToday';
import { cardBase, inputBase } from './uiTokens';
import { cn } from '../lib/utils';
import InfluencerProjectReport from './InfluencerProjectReport';

const metricTone: Record<string, string> = {
  neutral: 'text-ink',
  warning: 'text-amber-700 dark:text-amber-300',
  danger: 'text-red-700 dark:text-red-300',
};

const MonthlyOperationalReport: React.FC = () => {
  const { t, locale } = useI18n();
  const today = useLocalToday();
  const {
    currentUser,
    rolePermissions,
    tasks,
    projects,
    clients,
    deliverables,
    clientPlans,
    serviceCycles,
    users,
  } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    tasks: state.tasks,
    projects: state.projects,
    clients: state.clients,
    deliverables: state.deliverables,
    clientPlans: state.clientPlans,
    serviceCycles: state.serviceCycles,
    users: state.users,
  })));
  const persona = getDashboardPersona(currentUser);
  const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedMonth = searchParams.get('reportMonth') || '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : currentMonth;
  const requestedProjectId = searchParams.get('reportProject');
  const setReportFilter = (key: string, value: string) => setSearchParams(current => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  const visibleTasks = React.useMemo(
    () => getVisibleTasks(currentUser, tasks, rolePermissions, { clients, projects }),
    [clients, currentUser, projects, rolePermissions, tasks],
  );
  const visibleProjects = React.useMemo(
    () => getVisibleProjects(currentUser, projects, tasks, rolePermissions, { clients, projects }),
    [clients, currentUser, projects, rolePermissions, tasks],
  );
  const projectId = visibleProjects.some(project => project.id === requestedProjectId) ? requestedProjectId : null;
  const report = React.useMemo(() => {
    if (persona === 'client') return null;
    // A reader without the whole agency sees only their own companies' plans and deliveries.
    const ownClientIds = new Set([...visibleProjects.map(project => project.clientId), ...visibleTasks.map(task => task.clientId)].filter(Boolean));
    const inScope = (item: { clientId: string }) => persona === 'boss' || ownClientIds.has(item.clientId);
    const selectedProjects = !projectId ? visibleProjects : visibleProjects.filter(project => project.id === projectId);
    const selectedClientIds = new Set(selectedProjects.map(project => project.clientId).filter(Boolean));
    const selectedTasks = !projectId ? visibleTasks : visibleTasks.filter(task => task.projectId === projectId);
    const selectedDeliverables = !projectId ? deliverables.filter(inScope) : deliverables.filter(item => selectedClientIds.has(item.clientId));
    const selectedPlans = !projectId ? clientPlans.filter(inScope) : clientPlans.filter(plan => selectedClientIds.has(plan.clientId));
    const selectedCycles = !projectId ? serviceCycles.filter(inScope) : serviceCycles.filter(cycle => selectedClientIds.has(cycle.clientId));
    return getMonthlyOperationalReport({
      month: new Date(`${month}-01T12:00:00`),
      projects: selectedProjects,
      tasks: selectedTasks,
      deliverables: selectedDeliverables,
      clientPlans: selectedPlans,
      serviceCycles: selectedCycles,
      now: today,
    });
  }, [clientPlans, deliverables, month, persona, projectId, serviceCycles, today, visibleProjects, visibleTasks]);

  if (persona === 'client' || !report) return null;

  const exportReport = () => {
    const headers = [t('Project'), t('Completed tasks'), t('Delayed milestones'), ...(report.isPast ? [] : [t('Outstanding tasks'), t('Overdue')])];
    const rows = report.projectRows.map(row => [row.project.projectName, row.completedTasks, row.delayedMilestones, ...(report.isPast ? [] : [row.outstandingTasks, row.overdueItems])]);
    const url = URL.createObjectURL(createCsvBlob([
      [t('Monthly operational report'), month],
      headers,
      ...rows,
    ]));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `aitask-monthly-operational-report-${month}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const now = !report.isPast;
  const metrics: Array<{ label: string; value: React.ReactNode; tone: string }> = [
    { label: t('Completed tasks'), value: report.completedTasks, tone: 'neutral' },
    { label: t('Deliverables done'), value: `${report.completedDeliverables} / ${report.totalDeliverables}`, tone: 'neutral' },
    { label: t('Delayed milestones'), value: report.delayedMilestones, tone: report.delayedMilestones > 0 ? 'danger' : 'neutral' },
    // These describe today, so a month that is over does not show them.
    ...(now ? [
      { label: t('Outstanding tasks'), value: report.outstandingTasks, tone: 'neutral' },
      { label: t('With reviewers'), value: report.withReviewers, tone: report.withReviewers > 0 ? 'warning' : 'neutral' },
      { label: t('With the client'), value: report.withClient, tone: 'neutral' },
      { label: t('Contracts ending'), value: report.renewals, tone: 'neutral' },
      { label: t('Active projects'), value: report.activeProjects, tone: 'neutral' },
    ] : []),
  ];

  return <>
    <section className={cn(cardBase, 'overflow-hidden')} aria-labelledby="monthly-operational-report-title">
      <div className="flex flex-col gap-4 border-b border-line/70 px-5 py-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 rounded-control bg-accent-soft p-2 text-accent"><FileBarChart2 className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h2 id="monthly-operational-report-title" className="text-base font-semibold text-ink">{t('Monthly operational report')}</h2>
            <p className="mt-1 text-sm text-muted">{formatLocalizedDate(report.monthStart, locale)} – {formatLocalizedDate(report.monthEnd, locale)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-muted"><span className="mb-1 block">{t('Reporting month')}</span><input type="month" value={month} onChange={event => setReportFilter('reportMonth', event.target.value)} className={cn(inputBase, 'min-h-10 w-auto px-3')} /></label>
          <label className="text-xs font-medium text-muted"><span className="mb-1 block">{t('Project')}</span><select value={projectId || ''} onChange={event => setReportFilter('reportProject', event.target.value)} className={cn(inputBase, 'min-h-10 w-auto px-3')}><option value="">{t('All projects')}</option>{visibleProjects.map(project => <option key={project.id} value={project.id}>{project.projectName}</option>)}</select></label>
          <button type="button" onClick={exportReport} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold text-ink transition hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"><Download className="h-4 w-4" aria-hidden="true" />{t('Export monthly CSV')}</button>
        </div>
      </div>
      <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
        {metrics.map(metric => <div key={metric.label} className="rounded-control bg-inset/60 p-3"><p className={cn('calm-number text-2xl font-semibold', metricTone[metric.tone])}>{metric.value}</p><p className="mt-1 text-xs font-medium text-muted">{metric.label}</p></div>)}
      </div>
      {report.isPast && <p className="px-5 pb-4 text-sm text-muted">{t('This month is over, so only what happened in it is shown.')}</p>}
      <div className="border-t border-line/70 px-5 py-4">
        <h3 className="font-semibold text-ink">{t('Project-level monthly detail')}</h3>
        {report.projectRows.length === 0 ? <p className="mt-4 text-sm text-muted">{t('No monthly activity in this period.')}</p> : <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label={t('Monthly project activity')}><table className="w-full min-w-[680px] text-left text-sm"><thead className="text-xs text-muted"><tr><th scope="col" className="px-3 py-2 font-semibold">{t('Project')}</th><th scope="col" className="px-3 py-2 text-right font-semibold">{t('Completed tasks')}</th><th scope="col" className="px-3 py-2 text-right font-semibold">{t('Delayed milestones')}</th>{now && <><th scope="col" className="px-3 py-2 text-right font-semibold">{t('Outstanding tasks')}</th><th scope="col" className="px-3 py-2 text-right font-semibold">{t('Overdue')}</th></>}</tr></thead><tbody className="divide-y divide-line/60">{report.projectRows.map(row => <tr key={row.project.id}><th scope="row" className="px-3 py-3 font-medium text-ink">{row.project.projectName}</th><td className="px-3 py-3 text-right">{row.completedTasks}</td><td className={cn('px-3 py-3 text-right', row.delayedMilestones > 0 && 'font-semibold text-red-700 dark:text-red-300')}>{row.delayedMilestones}</td>{now && <><td className="px-3 py-3 text-right">{row.outstandingTasks}</td><td className={cn('px-3 py-3 text-right', row.overdueItems > 0 && 'font-semibold text-red-700 dark:text-red-300')}>{row.overdueItems}</td></>}</tr>)}</tbody></table></div>}
      </div>
    </section>
    {(currentUser?.role === 'Project Manager' || isBossKoo(currentUser)) && (
      <div className="mt-5"><InfluencerProjectReport month={month} projects={visibleProjects} projectId={projectId} tasks={visibleTasks} users={users} assigneeId={searchParams.get('influencerAssignee') || ''} onAssigneeChange={id => setReportFilter('influencerAssignee', id)} /></div>
    )}
  </>;
};

export default MonthlyOperationalReport;
