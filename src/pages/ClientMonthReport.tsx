import '../lib/pageCopy';
import React from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { canOpenServiceClient, getVisibleTasks, isBossKoo } from '../lib/access';
import { parseOptionalDate } from '../lib/utils';
import { useLocalToday } from '../hooks/useLocalToday';
import { buildClientMonthReport, getClosedReportMonths, parseReportMonth } from '../lib/clientMonthReport';
import { getClientTaskTitle } from '../lib/clientPortal';
import { formatLocalizedDate, formatLocalizedMonth, type AppLocale } from '../lib/i18n';
import { useI18n } from '../components/I18nProvider';
import { Button, MetricStrip, PageHeader, Surface } from '../components/ui';
import { pageShell, inputBase } from '../components/uiTokens';

const ReportRow: React.FC<{ title: string; note?: string; date?: string; locale: AppLocale }> = ({ title, note, date, locale }) => (
  <li className="flex items-baseline justify-between gap-3 py-2 text-sm">
    <span className="min-w-0"><span data-i18n-skip className="font-medium text-ink">{title}</span>{note && <span className="block text-xs text-muted">{note}</span>}</span>
    <span className="shrink-0 text-xs text-muted">{date ? formatLocalizedDate(new Date(date), locale) : ''}</span>
  </li>
);

/**
 * A one-page monthly report for a client, ready to print or save as PDF and
 * send. It shows only client-visible work and never names staff. A client opens
 * the same page from Reports, for the months the team has closed.
 */
const ClientMonthReport: React.FC = () => {
  const { clientId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { locale, t } = useI18n();
  const { currentUser, clients, tasks, deliverables, serviceCycles, rolePermissions, projects } = useStore(useShallow(state => ({
    currentUser: state.currentUser, clients: state.clients, tasks: state.tasks, deliverables: state.deliverables,
    serviceCycles: state.serviceCycles, rolePermissions: state.rolePermissions, projects: state.projects,
  })));
  const today = useLocalToday();
  const isClient = currentUser?.role === 'Client';
  const ownName = currentUser?.companyName?.trim().toLowerCase();
  const client = clients.find(item => (isClient ? Boolean(ownName) && item.clientName.trim().toLowerCase() === ownName : item.id === clientId));
  const closedMonths = React.useMemo(() => (client ? getClosedReportMonths(client, serviceCycles, today) : []), [client, serviceCycles, today]);
  const requestedMonth = parseReportMonth(searchParams.get('month'), today);
  const month = isClient && !closedMonths.includes(requestedMonth) ? closedMonths[0] || requestedMonth : requestedMonth;
  const visibleTasks = React.useMemo(
    () => getVisibleTasks(currentUser, tasks, rolePermissions, { clients, projects }),
    [clients, currentUser, projects, rolePermissions, tasks],
  );
  const report = React.useMemo(
    () => (client ? buildClientMonthReport(client, month, visibleTasks, deliverables, serviceCycles) : null),
    [client, deliverables, month, serviceCycles, visibleTasks],
  );

  if (isClient && (!client || !report || closedMonths.length === 0)) return (
    <div className={`${pageShell} max-w-4xl`}>
      <PageHeader title={t('Monthly report')} onboardingTarget="reports-overview" />
      <p className="rounded-panel bg-surface px-5 py-10 text-center text-sm text-muted ring-1 ring-line/70">{t('Your first report appears here after your first month is finished and closed.')}</p>
    </div>
  );
  const allowed = isClient || Boolean(currentUser && client && (isBossKoo(currentUser) || currentUser.role === 'Project Manager')
    && canOpenServiceClient(currentUser, client.clientName, tasks, rolePermissions, clients, projects, client.id));
  if (!allowed || !client || !report) return <Navigate to={client ? `/clients/${encodeURIComponent(clientId)}` : '/clients'} replace />;

  // A finished task is not a delivery: it can still be waiting for the client's answer.
  const deliveredIds = new Set([...report.deliverables.delivered, ...report.deliverables.earlier, ...report.deliverables.otherDates].map(item => item.id));
  const finished = report.completed.filter(task => !task.deliverableId || !deliveredIds.has(task.deliverableId));
  const changeMonth = (next: string) => next && setSearchParams(current => { const params = new URLSearchParams(current); params.set('month', next); return params; }, { replace: true });
  return (
    <div className={`${pageShell} max-w-4xl print:max-w-none print:p-0`}>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        {isClient ? <span /> : <Link to={`/clients/${encodeURIComponent(client.id)}`} className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-muted hover:text-ink">
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />{t('Back to company')}
        </Link>}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-muted">
            <span className="shrink-0 whitespace-nowrap">{t('Month')}</span>
            {isClient
              ? <select value={month} onChange={event => changeMonth(event.target.value)} className={`${inputBase} min-h-11 px-2.5 py-2`}>
                {closedMonths.map(item => <option key={item} value={item}>{formatLocalizedMonth(parseOptionalDate(`${item}-01`)!, locale)}</option>)}
              </select>
              : <input type="month" value={month} onChange={event => changeMonth(event.target.value)} className={`${inputBase} px-2.5 py-2`} />}
          </label>
          <Button onClick={() => window.print()}><Printer aria-hidden="true" className="h-4 w-4" />{t('Print or save as PDF')}</Button>
        </div>
      </div>

      {/* On time is for the team: the printed copy goes to the client. */}
      {!isClient && <div className="space-y-1 text-sm text-muted print:hidden">
        <p>{t(closedMonths.includes(month) ? 'The client can open this report too.' : 'The client can open this report after the month is over and closed.')}</p>
        {report.onTime.measured > 0 && <p>{t('report.teamOnTime', { onTime: report.onTime.onTime, total: report.onTime.measured })}</p>}
      </div>}

      <header className="space-y-1" data-onboarding-target="reports-overview">
        <p className="text-sm font-medium text-muted">{t('Monthly report')}</p>
        <h1 className="text-2xl font-semibold text-ink"><span data-i18n-skip>{client.clientName}</span> · {formatLocalizedMonth(report.monthStart, locale)}</h1>
        <p className="text-sm text-muted">{formatLocalizedDate(report.monthStart, locale)} – {formatLocalizedDate(report.monthEnd, locale)}</p>
      </header>

      <MetricStrip label={t('Monthly report')} items={[
        { label: t('Delivered'), value: report.deliverables.planned ? `${report.deliverables.deliveredFromPlan} / ${report.deliverables.planned}` : report.deliverables.delivered.length },
        { label: t('Work completed'), value: report.completed.length },
        { label: t('Approved by you'), value: report.approvals },
        { label: t('Changes requested'), value: report.changesRequested },
        { label: t('Average rating'), value: report.rating ? `${report.rating.average.toFixed(1)} ★` : '–' },
      ]} />

      <Surface className="p-5">
        <h2 className="text-base font-semibold text-ink">{t('Delivered this month')}</h2>
        {report.deliverables.delivered.length + report.deliverables.earlier.length + report.deliverables.otherDates.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{t('Nothing was delivered in this month.')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-line/60">
            {report.deliverables.delivered.map(item => <ReportRow key={item.id} title={getClientTaskTitle(item)} date={item.deliveredAt} locale={locale} />)}
            {report.deliverables.earlier.map(item => <ReportRow key={item.id} title={getClientTaskTitle(item)} note={t('Planned for an earlier month')} date={item.deliveredAt} locale={locale} />)}
            {/* Counted in the figure above, so it is listed too. */}
            {report.deliverables.otherDates.map(item => <ReportRow key={item.id} title={getClientTaskTitle(item)} note={t(item.deliveredAt ? 'Planned for this month, delivered on another date' : 'Planned for this month')} date={item.deliveredAt} locale={locale} />)}
          </ul>
        )}
      </Surface>

      {finished.length > 0 && <Surface className="p-5">
        <h2 className="text-base font-semibold text-ink">{t('Work finished')}</h2>
        <ul className="mt-3 divide-y divide-line/60">
          {finished.map(task => <ReportRow key={task.id} title={getClientTaskTitle(task)} date={task.completedAt} locale={locale} />)}
        </ul>
      </Surface>}

      <Surface className="p-5">
        <h2 className="text-base font-semibold text-ink">{t('Coming up')}</h2>
        {report.comingUp.length === 0 ? <p className="mt-2 text-sm text-muted">{t('No scheduled work yet.')}</p> : (
          <ul className="mt-3 divide-y divide-line/60">
            {report.comingUp.map(task => (
              <li key={task.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span data-i18n-skip className="text-ink">{getClientTaskTitle(task)}</span>
                <span className="shrink-0 text-xs text-muted">{t('Due')} {formatLocalizedDate(new Date(`${task.dueDate}T12:00:00`), locale)}</span>
              </li>
            ))}
          </ul>
        )}
      </Surface>
      <p className="text-xs text-muted">{t('Prepared on')}{locale === 'zh' ? '：' : ' '}{formatLocalizedDate(new Date(), locale)}{locale === 'zh' ? '。' : '.'}</p>
    </div>
  );
};

export default ClientMonthReport;
