import '../lib/pageCopy';
import { getLocalizedDepartment } from '../lib/localeLabels';
import { reportAssigneeName, createCsvBlob } from '../lib/csv';
import React, { useMemo } from 'react';
import { AlertCircle, CheckCircle2, Clock, Download, Users } from 'lucide-react';
import { useStore } from '../store';
import { getReviewWaitDays, SLOW_REVIEW_DAYS } from '../lib/reviewAge';
import { Button, ChartEmptyState, MetricCard, PageHeader, SegmentedTabs } from '../components/ui';
import { useI18n } from '../components/I18nProvider';
import { cardBase, pageShell } from '../components/uiTokens';
import { getClientApprovalDate, getClientDeliveryStageLabel, getClientTaskStage } from '../lib/clientPortal';
import { isTaskCompleted } from '../lib/taskCompletion';
import { cn, parseOptionalDate } from '../lib/utils';
import { useSearchParams } from 'react-router-dom';
import { getVisibleTasks } from '../lib/access';
import { getDueWorkDepartmentPerformance, getDueWorkPerformance, type DueWorkOutcome } from '../lib/taskReporting';
import type { ReportChartColors } from '../components/ReportsCharts';
import { formatLocalizedDate } from '../lib/i18n';
import { themeTokenColor } from '../lib/utils';
import { useColorTheme } from '../hooks/useColorTheme';
import { useLocalToday } from '../hooks/useLocalToday';
import ContextualTutorialLink from '../components/ContextualTutorialLink';
import MonthlyOperationalReport from '../components/MonthlyOperationalReport';
import DeliveryQualityPanel from '../components/DeliveryQualityPanel';


/** A rate with nothing tracked yet reads as "—", not a failing 0% (role audit). */
const rateText = (rate: number, tracked: number) => (tracked > 0 ? `${rate}%` : '—');
/** Red only when at least half of the finished work was late. */
const rateBar = (rate: number, tracked: number) => (tracked > 0 && rate < 50 ? 'bg-red-500' : 'bg-accent');
import { ChartSkeleton } from '../components/PageSkeleton';

const ReportsTrendChart = React.lazy(() => import('../components/ReportsCharts').then(module => ({ default: module.ReportsTrendChart })));
const ReportsDepartmentChart = React.lazy(() => import('../components/ReportsCharts').then(module => ({ default: module.ReportsDepartmentChart })));

type ReportView = 'weeks' | 'monthly' | 'quality';

const Reports: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { tasks: allTasks, currentUser, rolePermissions, clients, projects, users } = useStore();
  const { locale, t } = useI18n();
  const today = useLocalToday();
  const tasks = useMemo(
    () => getVisibleTasks(currentUser, allTasks, rolePermissions, { clients, projects }),
    [allTasks, clients, currentUser, projects, rolePermissions]
  );
  const { resolvedTheme } = useColorTheme();
  const chartColors: ReportChartColors = useMemo(() => {
    void resolvedTheme;
    return {
      grid: themeTokenColor('--calm-line', '#e2e8f0'),
      tick: themeTokenColor('--calm-muted', '#64748b'),
      cursor: themeTokenColor('--calm-inset', '#f8fafc'),
      surface: themeTokenColor('--calm-surface', '#ffffff'),
      ink: themeTokenColor('--calm-ink', '#1a1a1a'),
      onTime: themeTokenColor('--calm-success', '#10b981'),
      late: themeTokenColor('--calm-danger', '#ef4444'),
      upcoming: themeTokenColor('--calm-accent', '#c11c15'),
      open: themeTokenColor('--calm-warning', '#f59e0b'),
      overdue: themeTokenColor('--calm-danger', '#ef4444'),
    };
  }, [resolvedTheme]);
  const isClientUser = currentUser?.role === 'Client';
  const requestedView = searchParams.get('view');
  const view: ReportView = !isClientUser && (requestedView === 'monthly' || requestedView === 'quality') ? requestedView : 'weeks';
  const changeView = (next: ReportView) => setSearchParams(next === 'weeks' ? {} : { view: next }, { replace: true });
  const performance = useMemo(() => getDueWorkPerformance(tasks, today, 4, locale), [locale, tasks, today]);
  const dueTasks = performance.flatMap(week => week.tasks);

  const formatWeekLabel = (week: { start: Date; end: Date; isCurrent: boolean }) => {
    const range = `${formatLocalizedDate(week.start, locale)} – ${formatLocalizedDate(week.end, locale)}`;
    return week.isCurrent ? locale === 'zh' ? `${range}（${t('In progress')}）` : `${range} (${t('In progress')})` : range;
  };

  const trendData = performance.map(week => ({
    name: formatWeekLabel(week),
    onTime: week.onTime,
    late: week.late,
    upcoming: week.upcoming,
    open: week.open,
    overdue: week.overdue,
  }));

  const overview = useMemo(() => {
    const onTime = performance.reduce((total, week) => total + week.onTime, 0);
    const late = performance.reduce((total, week) => total + week.late, 0);
    const upcoming = performance.reduce((total, week) => total + week.upcoming, 0);
    const open = performance.reduce((total, week) => total + week.open, 0);
    const overdue = performance.reduce((total, week) => total + week.overdue, 0);
    const untracked = performance.reduce((total, week) => total + week.untracked, 0);
    const tracked = onTime + late;
    return {
      due: dueTasks.length,
      onTime,
      late,
      upcoming,
      open,
      overdue,
      untracked,
      tracked,
      completionRate: tracked ? Math.round((onTime / tracked) * 100) : 0,
      assigneesInPeriod: new Set(dueTasks.map(task => task.assignedTo).filter(Boolean)).size,
    };
  }, [dueTasks, performance]);

  // Reviews waiting right now (not limited to the report period): how many, how long the oldest has waited, and how many are slow.
  const reviewWait = useMemo(() => {
    const days = tasks.map(task => getReviewWaitDays(task)).filter((value): value is number => value !== undefined);
    return { waiting: tasks.filter(task => task.status === 'Waiting Approval').length, longest: days.length ? Math.max(...days) : undefined, slow: days.filter(value => value >= SLOW_REVIEW_DAYS).length };
  }, [tasks]);

  // Department totals derive from the same cohort outcomes so they always reconcile.
  const departmentStats = useMemo(() => getDueWorkDepartmentPerformance(performance), [performance]);
  const firstWeek = performance[0];
  const lastWeek = performance[performance.length - 1];
  const reportRangeLabel = firstWeek && lastWeek
    ? `${formatLocalizedDate(firstWeek.start, locale)} – ${formatLocalizedDate(lastWeek.end, locale)}`
    : t('No report period');
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);

  const exportReport = () => {
    const outcomeLabels: Record<DueWorkOutcome, string> = {
      onTime: t('On time'),
      late: t('Late'),
      upcoming: t('Upcoming'),
      open: t('Open today'),
      overdue: t('Overdue'),
      untracked: t('Untracked'),
    };
    const headers = isClientUser
      ? [t('Week'), t('Task'), t('Outcome'), t('clientReport.agencyDate'), t('clientReport.approvalDate'), t('clientReport.stage')]
      : [t('Week'), t('Task'), t('Company'), t('Assignee'), t('Department'), t('Outcome')];
    const rows = performance.flatMap(week => week.outcomes.map(({ task, outcome }) => {
      const clientFields = [
        isTaskCompleted(task) ? parseOptionalDate(task.completedAt)?.toISOString() || '' : '',
        getClientApprovalDate(task)?.toISOString() || '',
        t(getClientDeliveryStageLabel(task)),
      ];
      return isClientUser
        ? [formatWeekLabel(week), task.title, outcomeLabels[outcome], ...clientFields]
        : [formatWeekLabel(week), task.title, task.clientName, reportAssigneeName(task.assignedTo, users, { unassigned: t('Unassigned'), unavailable: t('Unavailable member') }), task.department ? getLocalizedDepartment(task.department, locale) : t('Unassigned'), outcomeLabels[outcome]];
    }));
    const url = URL.createObjectURL(createCsvBlob([headers, ...rows]));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'aitask-due-work-report.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const tooltipStyle = {
    borderRadius: '8px',
    border: `1px solid ${chartColors.grid}`,
    backgroundColor: chartColors.surface,
    color: chartColors.ink,
    boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
  };

  return (
    <div className={pageShell}>
      <PageHeader
        title={t(isClientUser ? 'Four-Week Performance Report' : 'Reports')}
        description={t(isClientUser
          ? 'Review delivery timing across the latest four Monday-to-Saturday weeks.'
          : 'Due work, monthly totals and delivery quality for the work you can see.')}
        onboardingTarget="reports-overview"
        meta={(
          <>
            <span>{t('Scope')}: {t(isClientUser ? 'Client workspace' : currentUser?.role === 'Project Manager' && !currentUser?.isSuperAdmin ? 'Your companies' : 'Internal workspace')}</span>
            {view === 'weeks' && <><span aria-hidden="true">•</span><span>{reportRangeLabel}</span></>}
            <span aria-hidden="true">•</span>
            <span>{t('Local time')}: {t(timezone.replace(/_/g, ' '))}</span>
          </>
        )}
        action={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ContextualTutorialLink tutorialId="view-reports" label={t('How do reports work?')} />
            {view === 'weeks' && <Button variant="secondary" onClick={exportReport}>
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('Export CSV')}
            </Button>}
          </div>
        )}
      />

      {!isClientUser && (
        <SegmentedTabs variant="underline" idPrefix="reports" panelId={item => `reports-panel-${item}`} label={t('Report views')} value={view} onChange={changeView} items={[
          { id: 'weeks', label: t('Last 4 weeks') },
          { id: 'monthly', label: t('Monthly') },
          { id: 'quality', label: t('Quality') },
        ]} />
      )}
      {!isClientUser && <div id="reports-panel-monthly" role="tabpanel" aria-labelledby="reports-tab-monthly" hidden={view !== 'monthly'}><MonthlyOperationalReport /></div>}
      {!isClientUser && <div id="reports-panel-quality" role="tabpanel" aria-labelledby="reports-tab-quality" hidden={view !== 'quality'}><DeliveryQualityPanel /></div>}

      {isClientUser && <section className="rounded-panel bg-surface p-4 ring-1 ring-line/80 sm:p-5" aria-labelledby="client-report-timing-title">
        <h2 id="client-report-timing-title" className="font-semibold text-ink">{t('clientReport.timingTitle')}</h2>
        <p className="mt-2 text-sm leading-6 text-muted">{t('clientReport.timingDescription')}</p>
        {dueTasks.length > 0 && <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label={t('clientReport.timingTitle')}>
          <table className="w-full min-w-[600px] text-left text-sm">
            <thead><tr>{[t('Task'), t('clientReport.agencyDate'), t('clientReport.approvalDate'), t('clientReport.stage')].map(label => <th key={label} scope="col" className="px-3 py-2 font-semibold">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-line/70">{dueTasks.map(task => {
              const completed = isTaskCompleted(task) ? parseOptionalDate(task.completedAt) : null;
              const approved = getClientApprovalDate(task);
              return <tr key={task.id}>
                <th scope="row" data-i18n-skip className="px-3 py-3 font-medium">{task.title}</th>
                <td className="px-3 py-3">{completed ? formatLocalizedDate(completed, locale) : t('clientReport.noDate')}</td>
                <td className="px-3 py-3">{approved ? formatLocalizedDate(approved, locale) : t(getClientTaskStage(task) === 'approved' ? 'clientReport.noDate' : 'clientReport.notApproved')}</td>
                <td className="px-3 py-3">{t(getClientDeliveryStageLabel(task))}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      </section>}

      {view === 'weeks' && <div className="space-y-6" {...(isClientUser ? {} : { id: 'reports-panel-weeks', role: 'tabpanel', 'aria-labelledby': 'reports-tab-weeks' })}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-8">
        <MetricCard title={t('Due tasks')} value={overview.due} icon={Clock} tone="slate" />
        <MetricCard title={t('On time')} value={overview.onTime} icon={CheckCircle2} tone="slate" />
        <MetricCard title={t('Late')} value={overview.late} icon={AlertCircle} tone="slate" />
        <MetricCard title={t('Overdue')} value={overview.overdue} icon={AlertCircle} tone={overview.overdue > 0 ? 'red' : 'slate'} />
        <MetricCard title={t('Upcoming')} value={overview.upcoming} icon={Clock} tone="slate" />
        <MetricCard title={t('Open today')} value={overview.open} icon={Clock} tone="slate" />
        <MetricCard title={t('On-time completion rate')} value={rateText(overview.completionRate, overview.tracked)} icon={CheckCircle2} tone="slate" footer={`${overview.tracked} ${t('Tracked').toLowerCase()}`} />
        {!isClientUser && <MetricCard title={t('Assignees in period')} value={overview.assigneesInPeriod} icon={Users} tone="slate" />}
        {!isClientUser && <MetricCard title={t('Waiting for review')} value={reviewWait.waiting} icon={Clock} tone={reviewWait.slow ? 'amber' : 'slate'} footer={reviewWait.longest === undefined ? (reviewWait.waiting ? undefined : t('Nothing waiting')) : `${t('Oldest')}: ${reviewWait.longest} ${t('days')} · ${reviewWait.slow} ${t('slow')}`} />}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <React.Suspense fallback={<><p className="sr-only" role="status">{t('Loading charts...')}</p><div className="wait-appear"><div className="motion-safe:animate-pulse"><ChartSkeleton /></div></div></>}>
            <ReportsTrendChart chartColors={chartColors} tooltipStyle={tooltipStyle} data={trendData} hasTasks={dueTasks.length > 0} />
          </React.Suspense>

          {dueTasks.length > 0 && (
            <details className="rounded-control border border-line bg-surface px-4 py-3">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
                {t('View weekly data table')}
              </summary>
              <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label={t('Weekly due-work data')}>
                <table className="min-w-[680px] w-full text-left text-sm">
                  <caption className="sr-only">{t('Weekly due-work data')}</caption>
                  <thead className="text-xs tracking-wide text-muted">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">{t('Week')}</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">{t('On time')}</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Late')}</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Upcoming')}</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Open today')}</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Overdue')}</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Untracked')}</th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">{t('On-time completion rate')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {performance.map(week => (
                      <tr key={week.label}>
                        <th scope="row" className="whitespace-nowrap px-3 py-3 font-medium text-ink">{formatWeekLabel(week)}</th>
                        <td className="px-3 py-3 text-right text-ink">{week.onTime}</td>
                        <td className="px-3 py-3 text-right text-ink">{week.late}</td>
                        <td className="px-3 py-3 text-right text-ink">{week.upcoming}</td>
                        <td className="px-3 py-3 text-right text-ink">{week.open}</td>
                        <td className={cn('px-3 py-3 text-right', week.overdue > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{week.overdue}</td>
                        <td className="px-3 py-3 text-right text-muted">{week.untracked}</td>
                        <td className="px-3 py-3 text-right font-semibold text-ink">{rateText(week.completionRate, week.onTime + week.late)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>

        {!isClientUser && (
          <div className="min-w-0 space-y-3">
            <React.Suspense fallback={<><p className="sr-only" role="status">{t('Loading charts...')}</p><div className="wait-appear"><div className="motion-safe:animate-pulse"><ChartSkeleton /></div></div></>}>
              <ReportsDepartmentChart chartColors={chartColors} tooltipStyle={tooltipStyle} data={departmentStats} />
            </React.Suspense>

            {departmentStats.length > 0 && (
              <details className="rounded-control border border-line bg-surface px-4 py-3">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
                  {t('View department data table')}
                </summary>
                <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label={t('Department performance data')}>
                  <table className="min-w-[680px] w-full text-left text-sm">
                    <caption className="sr-only">{t('Department performance data')}</caption>
                  <thead className="text-xs tracking-wide text-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-semibold">{t('Department')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Total Tasks')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">{t('On time')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Late')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Upcoming')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Open today')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Overdue')}</th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">{t('On-time completion rate')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/70">
                      {departmentStats.map(dept => (
                        <tr key={dept.name}>
                          <th scope="row" className="whitespace-nowrap px-3 py-3 font-medium text-ink">{dept.name}</th>
                          <td className="px-3 py-3 text-right text-ink">{dept.total}</td>
                          <td className="px-3 py-3 text-right text-ink">{dept.onTime}</td>
                          <td className="px-3 py-3 text-right text-ink">{dept.late}</td>
                          <td className="px-3 py-3 text-right text-ink">{dept.upcoming}</td>
                          <td className="px-3 py-3 text-right text-ink">{dept.open}</td>
                          <td className={cn('px-3 py-3 text-right', dept.overdue > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{dept.overdue}</td>
                          <td className="px-3 py-3 text-right font-semibold text-ink">{rateText(dept.completionRate, dept.onTime + dept.late)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </div>
        )}
      </div>

      {!isClientUser && (
        <div className={`${cardBase} overflow-hidden`}>
          <div className="flex items-center justify-between border-b border-line/70 bg-inset/50 px-6 py-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">{t('Department Performance Details')}</h2>
              <p className="mt-1 text-sm text-muted">{t('Detailed breakdown for the selected report scope.')}</p>
            </div>
          </div>
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-inset text-xs tracking-wide text-muted">
                  <th scope="col" className="border-b border-line px-6 py-4 font-semibold">{t('Department')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-center font-semibold">{t('Total Tasks')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-center font-semibold">{t('On time')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-center font-semibold">{t('Late')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-center font-semibold">{t('Upcoming')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-center font-semibold">{t('Open today')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-center font-semibold">{t('Overdue')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-center font-semibold">{t('Untracked')}</th>
                  <th scope="col" className="border-b border-line px-6 py-4 text-right font-semibold">{t('On-time completion rate')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {departmentStats.map(dept => (
                  <tr key={dept.name} className="transition-colors hover:bg-inset">
                    <th scope="row" className="px-6 py-4 text-left">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-accent" aria-hidden="true" />
                        <span className="text-sm font-semibold text-ink">{dept.name}</span>
                      </div>
                    </th>
                    <td className="px-6 py-4 text-center font-medium text-ink">{dept.total}</td>
                    <td className="px-6 py-4 text-center font-medium text-ink">{dept.onTime}</td>
                    <td className="px-6 py-4 text-center font-medium text-ink">{dept.late}</td>
                    <td className="px-6 py-4 text-center font-medium text-ink">{dept.upcoming}</td>
                    <td className="px-6 py-4 text-center font-medium text-ink">{dept.open}</td>
                    <td className={cn('px-6 py-4 text-center font-medium', dept.overdue > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{dept.overdue}</td>
                    <td className="px-6 py-4 text-center font-medium text-muted">{dept.untracked}</td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-end gap-3">
                        <div className="h-2 w-full max-w-[100px] rounded-full bg-line/60">
                          <div
                            className={`h-2 rounded-full ${rateBar(dept.completionRate, dept.onTime + dept.late)}`}
                            style={{ width: `${dept.completionRate}%` }}
                          />
                        </div>
                        <span className="w-10 text-right text-sm font-bold text-ink">{rateText(dept.completionRate, dept.onTime + dept.late)}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 p-3 xl:hidden">
            {departmentStats.length === 0 ? (
              <ChartEmptyState>{t('No department data yet')}</ChartEmptyState>
            ) : departmentStats.map(dept => (
              <article key={dept.name} className="rounded-control bg-inset/60 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <Users className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                    <h3 className="min-w-0 break-words text-sm font-semibold text-ink">{dept.name}</h3>
                  </div>
                  <span className="shrink-0 text-sm font-bold text-ink">{rateText(dept.completionRate, dept.onTime + dept.late)}</span>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-line/60" aria-label={t('On-time completion rate')} role="img">
                  <div
                    className={`h-full rounded-full ${rateBar(dept.completionRate, dept.onTime + dept.late)}`}
                    style={{ width: `${dept.completionRate}%` }}
                  />
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
                  <div><dt className="text-xs text-muted">{t('Total Tasks')}</dt><dd className="mt-0.5 font-semibold text-ink">{dept.total}</dd></div>
                  <div><dt className="text-xs text-muted">{t('On time')}</dt><dd className="mt-0.5 font-semibold text-ink">{dept.onTime}</dd></div>
                  <div><dt className="text-xs text-muted">{t('Late')}</dt><dd className="mt-0.5 font-semibold text-ink">{dept.late}</dd></div>
                  <div><dt className="text-xs text-muted">{t('Upcoming')}</dt><dd className="mt-0.5 font-semibold text-ink">{dept.upcoming}</dd></div>
                  <div><dt className="text-xs text-muted">{t('Open today')}</dt><dd className="mt-0.5 font-semibold text-ink">{dept.open}</dd></div>
                  <div><dt className="text-xs text-muted">{t('Overdue')}</dt><dd className={cn('mt-0.5 font-semibold', dept.overdue > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{dept.overdue}</dd></div>
                  <div><dt className="text-xs text-muted">{t('Untracked')}</dt><dd className="mt-0.5 font-semibold text-muted">{dept.untracked}</dd></div>
                </dl>
              </article>
            ))}
          </div>
        </div>
      )}
      </div>}
    </div>
  );
};

export default Reports;
