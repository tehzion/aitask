import '../lib/pageCopy';
import { getLocalizedDepartment } from '../lib/localeLabels';
import { reportAssigneeName, createCsvBlob } from '../lib/csv';
import React, { useMemo } from 'react';
import { Download } from 'lucide-react';
import { useStore } from '../store';
import { getReviewWaitDays, SLOW_REVIEW_DAYS } from '../lib/reviewAge';
import { Button, MetricStrip, PageHeader, SegmentedTabs } from '../components/ui';
import { useI18n } from '../components/I18nProvider';
import { pageShell } from '../components/uiTokens';
import { getClientApprovalDate, getClientDeliveryStageLabel, getClientTaskStage } from '../lib/clientPortal';
import { isTaskCompleted } from '../lib/taskCompletion';
import { parseOptionalDate } from '../lib/utils';
import { useSearchParams } from 'react-router-dom';
import { getVisibleTasks } from '../lib/access';
import { getDueWorkPerformance, OUTCOME_LABELS } from '../lib/taskReporting';
import { formatLocalizedDate } from '../lib/i18n';
import { useLocalToday } from '../hooks/useLocalToday';
import ContextualTutorialLink from '../components/ContextualTutorialLink';
import MonthlyOperationalReport from '../components/MonthlyOperationalReport';
import DueWorkTable, { type DueWorkRow } from '../components/DueWorkTable';
import DeliveryQualityPanel from '../components/DeliveryQualityPanel';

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
  const isClientUser = currentUser?.role === 'Client';
  const requestedView = searchParams.get('view');
  const view: ReportView = !isClientUser && (requestedView === 'monthly' || requestedView === 'quality') ? requestedView : 'weeks';
  const changeView = (next: ReportView) => setSearchParams(next === 'weeks' ? {} : { view: next }, { replace: true });
  const performance = useMemo(() => getDueWorkPerformance(tasks, today, 4, locale), [locale, tasks, today]);
  const dueTasks = performance.flatMap(week => week.tasks);

  const formatWeekLabel = (week: { start: Date; end: Date; isCurrent: boolean }) => {
    // The years are in the range under the page title.
    const day = (value: Date) => formatLocalizedDate(value, locale).replace(locale === 'zh' ? /^\d+年/ : / \d+$/, '');
    const range = `${day(week.start)} – ${day(week.end)}`;
    return week.isCurrent ? locale === 'zh' ? `${range}（${t('In progress')}）` : `${range} (${t('In progress')})` : range;
  };

  const overview = useMemo(() => {
    const total = (key: 'onTime' | 'late' | 'overdue') => performance.reduce((sum, week) => sum + week[key], 0);
    return { due: dueTasks.length, onTime: total('onTime'), late: total('late'), overdue: total('overdue') };
  }, [dueTasks, performance]);

  // Reviews waiting right now (not limited to the report period): how many, how long the oldest has waited, and how many are slow.
  const reviewWait = useMemo(() => {
    const days = tasks.map(task => getReviewWaitDays(task)).filter((value): value is number => value !== undefined);
    return { waiting: tasks.filter(task => task.status === 'Waiting Approval').length, longest: days.length ? Math.max(...days) : undefined, slow: days.filter(value => value >= SLOW_REVIEW_DAYS).length };
  }, [tasks]);

  const weekRows: DueWorkRow[] = performance.map(week => ({ id: week.label, name: formatWeekLabel(week), items: week.outcomes }));
  const departmentRows: DueWorkRow[] = useMemo(() => {
    const rows = new Map<string, DueWorkRow>();
    performance.forEach(week => week.outcomes.forEach(item => {
      const id = item.task.department || 'Unassigned';
      const row = rows.get(id) || { id, name: item.task.department ? getLocalizedDepartment(item.task.department, locale) : t('Unassigned'), items: [] };
      row.items.push(item);
      rows.set(id, row);
    }));
    return [...rows.values()].sort((left, right) => right.items.filter(item => item.outcome === 'overdue').length - left.items.filter(item => item.outcome === 'overdue').length || right.items.length - left.items.length);
  }, [locale, performance, t]);
  const firstWeek = performance[0];
  const lastWeek = performance[performance.length - 1];
  const reportRangeLabel = firstWeek && lastWeek
    ? `${formatLocalizedDate(firstWeek.start, locale)} – ${formatLocalizedDate(lastWeek.end, locale)}`
    : t('No report period');
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);

  const exportReport = () => {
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
        ? [formatWeekLabel(week), task.title, t(OUTCOME_LABELS[outcome]), ...clientFields]
        : [formatWeekLabel(week), task.title, task.clientName, reportAssigneeName(task.assignedTo, users, { unassigned: t('Unassigned'), unavailable: t('Unavailable member') }), task.department ? getLocalizedDepartment(task.department, locale) : t('Unassigned'), t(OUTCOME_LABELS[outcome])];
    }));
    const url = URL.createObjectURL(createCsvBlob([headers, ...rows]));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'aitask-due-work-report.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={pageShell}>
      <PageHeader
        title={t(isClientUser ? 'Four-Week Performance Report' : 'Reports')}
        description={t(isClientUser
          ? 'Review delivery timing across the latest four weeks.'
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
      {dueTasks.length === 0 && reviewWait.waiting === 0 ? <p className="rounded-panel bg-surface px-5 py-10 text-center text-sm text-muted ring-1 ring-line/70">{t('No work was due in these four weeks.')}</p> : <>
        <div className="space-y-2">
          <MetricStrip label={t('Last 4 weeks')} items={[
            { label: t('Due'), value: overview.due },
            { label: t('Finished on time'), value: overview.onTime },
            { label: t('Still late'), value: overview.overdue, tone: 'danger' },
            isClientUser
              ? { label: t('Finished late'), value: overview.late }
              : { label: t('With reviewers'), value: reviewWait.waiting, tone: reviewWait.slow ? 'warning' : undefined },
          ]} />
          {!isClientUser && <p className="text-sm text-muted">{overview.late > 0 ? t('report.finishedLate', { count: overview.late }) : overview.onTime > 0 ? t('Nothing was finished late.') : null}{reviewWait.longest !== undefined && <> {t('report.oldestReview', { days: reviewWait.longest })}</>}</p>}
        </div>
        <DueWorkTable title={t('Week by week')} firstColumn={t('Week')} rows={weekRows} skipTranslateNames />
        {!isClientUser && departmentRows.length > 1 && <DueWorkTable title={t('By department')} firstColumn={t('Department')} rows={departmentRows} skipTranslateNames />}
      </>}
      </div>}
    </div>
  );
};

export default Reports;
