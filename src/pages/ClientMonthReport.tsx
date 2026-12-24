import '../lib/pageCopy';
import React from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { canOpenServiceClient, getVisibleTasks, isBossKoo } from '../lib/access';
import { buildClientMonthReport, parseReportMonth } from '../lib/clientMonthReport';
import { formatLocalizedDate, formatLocalizedMonth } from '../lib/i18n';
import { useI18n } from '../components/I18nProvider';
import { Button, MetricStrip, Surface } from '../components/ui';
import { pageShell, inputBase } from '../components/uiTokens';

/**
 * A one-page monthly report for a client, ready to print or save as PDF and
 * send. It shows only client-visible work and never names staff.
 */
const ClientMonthReport: React.FC = () => {
  const { clientId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { locale, t } = useI18n();
  const { currentUser, clients, tasks, deliverables, serviceCycles, rolePermissions, projects } = useStore(useShallow(state => ({
    currentUser: state.currentUser, clients: state.clients, tasks: state.tasks, deliverables: state.deliverables,
    serviceCycles: state.serviceCycles, rolePermissions: state.rolePermissions, projects: state.projects,
  })));
  const client = clients.find(item => item.id === clientId);
  const month = parseReportMonth(searchParams.get('month'));
  const visibleTasks = React.useMemo(
    () => getVisibleTasks(currentUser, tasks, rolePermissions, { clients, projects }),
    [clients, currentUser, projects, rolePermissions, tasks],
  );
  const report = React.useMemo(
    () => (client ? buildClientMonthReport(client, month, visibleTasks, deliverables, serviceCycles) : null),
    [client, deliverables, month, serviceCycles, visibleTasks],
  );

  const allowed = Boolean(currentUser && client && (isBossKoo(currentUser) || currentUser.role === 'Project Manager')
    && canOpenServiceClient(currentUser, client.clientName, tasks, rolePermissions, clients, projects, client.id));
  if (!allowed || !client || !report) return <Navigate to={client ? `/clients/${encodeURIComponent(clientId)}` : '/clients'} replace />;

  const onTimePercent = report.onTime.measured ? Math.round((report.onTime.onTime / report.onTime.measured) * 100) : null;
  return (
    <div className={`${pageShell} max-w-4xl print:max-w-none print:p-0`}>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to={`/clients/${encodeURIComponent(client.id)}`} className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-muted hover:text-ink">
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />{t('Back to company')}
        </Link>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-muted">
            <span>{t('Month')}</span>
            <input
              type="month"
              value={month}
              onChange={event => setSearchParams(current => { const next = new URLSearchParams(current); if (event.target.value) next.set('month', event.target.value); return next; }, { replace: true })}
              className={`${inputBase} px-2.5 py-2`}
            />
          </label>
          <Button onClick={() => window.print()}><Printer aria-hidden="true" className="h-4 w-4" />{t('Print or save as PDF')}</Button>
        </div>
      </div>

      <header className="space-y-1">
        <p className="text-sm font-medium text-muted">{t('Monthly report')}</p>
        <h1 className="text-2xl font-semibold text-ink"><span data-i18n-skip>{client.clientName}</span> · {formatLocalizedMonth(report.monthStart, locale)}</h1>
        <p className="text-sm text-muted">{formatLocalizedDate(report.monthStart, locale)} – {formatLocalizedDate(report.monthEnd, locale)}</p>
      </header>

      <MetricStrip label={t('Monthly report')} items={[
        { label: t('Delivered'), value: report.deliverables.planned ? `${report.deliverables.delivered.length} / ${report.deliverables.planned}` : report.deliverables.delivered.length },
        { label: t('Work completed'), value: report.completed.length },
        { label: t('On time'), value: onTimePercent === null ? '–' : `${onTimePercent}%` },
        { label: t('Approved by you'), value: report.approvals },
        { label: t('Changes requested'), value: report.changesRequested },
        { label: t('Average rating'), value: report.rating ? `${report.rating.average.toFixed(1)} ★` : '–' },
      ]} />

      <Surface className="p-5">
        <h2 className="text-base font-semibold text-ink">{t('Delivered this month')}</h2>
        {report.deliverables.delivered.length === 0 && report.completed.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{t('Nothing was delivered in this month.')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-line/60">
            {report.deliverables.delivered.map(item => (
              <li key={item.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span data-i18n-skip className="font-medium text-ink">{item.title}</span>
                <span className="shrink-0 text-xs text-muted">{item.deliveredAt ? formatLocalizedDate(new Date(item.deliveredAt), locale) : ''}</span>
              </li>
            ))}
            {report.completed.filter(task => !task.deliverableId || !report.deliverables.delivered.some(item => item.id === task.deliverableId)).map(task => (
              <li key={task.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span data-i18n-skip className="text-ink">{task.title}</span>
                <span className="shrink-0 text-xs text-muted">{task.completedAt ? formatLocalizedDate(new Date(task.completedAt), locale) : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </Surface>

      <Surface className="p-5">
        <h2 className="text-base font-semibold text-ink">{t('Coming up')}</h2>
        {report.comingUp.length === 0 ? <p className="mt-2 text-sm text-muted">{t('No scheduled work yet.')}</p> : (
          <ul className="mt-3 divide-y divide-line/60">
            {report.comingUp.map(task => (
              <li key={task.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span data-i18n-skip className="text-ink">{task.title}</span>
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
