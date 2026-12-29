import React from 'react';
import { Link } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useBillingToday } from '../hooks/useBillingToday';
import { canOpenServiceClient } from '../lib/access';
import { billingStatusLabels, getBillingGroups, getBillingReminders, getBillingRows, getBillingTotals, type BillingRow } from '../lib/billingReports';
import { formatLocalizedDate } from '../lib/i18n';
import { formatMoney } from '../lib/serviceManagement';
import { getTodayInputDate, parseOptionalDate } from '../lib/utils';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';
import { Button, SegmentedTabs, StatusChip } from './ui';
import { cardBase, fieldLabel, inputBase } from './uiTokens';

const statusTones = { unpaid: 'amber', partial: 'amber', paid: 'emerald', 'no-charge': 'slate' } as const;
type BillingView = 'invoices' | 'reminders';

const BillingRows = ({ rows, empty, reminder = false }: { rows: BillingRow[]; empty: string; reminder?: boolean }) => {
  const { t, locale } = useI18n();
  const money = (amount: number) => formatMoney(amount, 'MYR', locale);
  if (!rows.length) return <p className="py-5 text-sm text-muted">{empty}</p>;
  return <ul className="divide-y divide-line/70" aria-label={t(reminder ? 'Payment reminders' : 'Monthly invoice list')}>
    {rows.map(row => {
      const companyUrl = `/clients/${encodeURIComponent(row.clientId)}`;
      const cycleId = encodeURIComponent(row.cycleId);
      const billingDate = parseOptionalDate(row.billingDate);
      const periodEnd = parseOptionalDate(row.periodEnd);
      return <li key={row.cycleId} className="grid gap-3 py-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_auto] lg:items-start">
        <div className="min-w-0">
          <Link className="inline-block min-h-8 break-words font-semibold text-accent hover:underline focus-visible:outline-accent" to={`${companyUrl}?cycleId=${cycleId}`} data-i18n-skip>{row.clientName}</Link>
          <p className="break-words text-sm text-muted">{row.packageName ? <span data-i18n-skip>{row.packageName}</span> : t('Package unavailable')}</p>
          <p className="mt-1 text-sm text-muted">{t('Billing date')} <span>{billingDate && formatLocalizedDate(billingDate, locale)}</span></p>
        </div>
        <dl className="grid grid-cols-3 gap-2 text-sm tabular-nums">
          <div><dt className="text-xs text-muted">{t('Billed')}</dt><dd className="mt-1 break-words">{money(row.total)}</dd></div>
          <div><dt className="text-xs text-muted">{t('Received')}</dt><dd className="mt-1 break-words">{money(row.received)}</dd></div>
          <div><dt className="text-xs text-muted">{t('Outstanding')}</dt><dd className="mt-1 break-words font-semibold">{money(row.outstanding)}</dd></div>
        </dl>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 lg:flex-col lg:items-end">
          <StatusChip tone={statusTones[row.status]}>{t(billingStatusLabels[row.status])}</StatusChip>
          {reminder && periodEnd && <span className="text-xs text-muted">{t('Period ends')} {formatLocalizedDate(periodEnd, locale)}</span>}
          {reminder && <Link to={`${companyUrl}?cycleId=${cycleId}#payment-${cycleId}`} className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline focus-visible:outline-accent">{t('Open billing record')}</Link>}
          <Link to={`${companyUrl}?tab=payments&cycleId=${cycleId}`} className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline focus-visible:outline-accent">{t('Payment records')}</Link>
        </div>
      </li>;
    })}
  </ul>;
};

export default function MonthlyBillingReport() {
  const { t, locale } = useI18n();
  const billingToday = getTodayInputDate(useBillingToday());
  const [monthFilter, setMonthFilter] = React.useState(billingToday.slice(0, 7));
  const month = monthFilter || billingToday.slice(0, 7);
  const [companyId, setCompanyId] = React.useState('');
  const [packageName, setPackageName] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState('');
  const [view, setView] = React.useState<BillingView>('invoices');
  const invoiceList = React.useRef<HTMLElement | null>(null);
  const { currentUser, rolePermissions, clients, tasks, projects, serviceCycles, clientPlans, servicePricingSnapshots, serviceCyclePayments } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    clients: state.clients,
    tasks: state.tasks,
    projects: state.projects,
    serviceCycles: state.serviceCycles,
    clientPlans: state.clientPlans,
    servicePricingSnapshots: state.servicePricingSnapshots,
    serviceCyclePayments: state.serviceCyclePayments,
  })));
  const allowedClients = React.useMemo(() => clients.filter(client => (
    canOpenServiceClient(currentUser, client.clientName, tasks, rolePermissions, clients, projects, client.id)
  )).sort((a, b) => a.clientName.localeCompare(b.clientName, locale)), [clients, currentUser, locale, projects, rolePermissions, tasks]);
  const rows = React.useMemo(() => getBillingRows(allowedClients, serviceCycles, clientPlans, servicePricingSnapshots, serviceCyclePayments),
    [allowedClients, clientPlans, serviceCyclePayments, serviceCycles, servicePricingSnapshots]);
  const companyRows = rows.filter(row => !companyId || row.clientId === companyId);
  const monthRows = companyRows.filter(row => row.billingDate.startsWith(`${month}-`));
  const invoiceRows = monthRows.filter(row => (
    (packageName === null || row.packageName === packageName)
    && (!status || (status === 'outstanding' ? row.outstanding > 0 : row.status === status))
  ));
  const summary = getBillingTotals(monthRows);
  const groups = getBillingGroups(monthRows);
  const reminders = getBillingReminders(companyRows, month, billingToday);
  const money = (amount: number) => formatMoney(amount, 'MYR', locale);
  const focusInvoices = () => requestAnimationFrame(() => invoiceList.current?.focus());

  return <section className={`${cardBase} min-w-0 space-y-5 p-4 sm:p-5`} aria-labelledby="billing-report-title">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1">
        <h2 id="billing-report-title" className="font-semibold text-ink">{t('Billing & payments')}</h2>
        <p className="text-sm text-muted">{t('Billing dates and amounts come from published or completed monthly records.')}</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <label className={fieldLabel}>{t('Billing month')}
          <input type="month" className={`${inputBase} mt-1 block`} value={monthFilter} onChange={event => {
            setMonthFilter(event.target.value);
            setPackageName(null);
          }} />
        </label>
        <label className={`${fieldLabel} min-w-0 max-w-full`}>{t('Company')}
          <select className={`${inputBase} mt-1 block max-w-full`} value={companyId} onChange={event => {
            setCompanyId(event.target.value);
            setPackageName(null);
          }}>
            <option value="">{t('All companies')}</option>
            {allowedClients.map(client => <option key={client.id} value={client.id} data-i18n-skip>{client.clientName}</option>)}
          </select>
        </label>
      </div>
    </div>

    <SegmentedTabs<BillingView> variant="underline" idPrefix="billing-views" label={t('Billing report views')} panelId={item => `billing-views-panel-${item}`} value={view} onChange={setView} items={[
      { id: 'invoices', label: t('Monthly invoices') },
      { id: 'reminders', label: t('Payment reminders') },
    ]} />

    {view === 'invoices' && <div id="billing-views-panel-invoices" role="tabpanel" aria-labelledby="billing-views-tab-invoices" className="space-y-5">
      <section aria-labelledby="invoice-summary-title" className="space-y-3">
        <h3 id="invoice-summary-title" className="font-semibold text-ink">{t('Monthly invoice summary')}</h3>
        <div className="grid gap-2 sm:grid-cols-3">
          <Button variant="secondary" className="justify-between gap-2 py-3" onClick={() => { setStatus(''); setPackageName(null); focusInvoices(); }}>
            <span>{t('Billed')}</span><strong className="tabular-nums">{money(summary.total)}</strong>
          </Button>
          <div className="flex items-center justify-between gap-2 rounded-control bg-inset px-3 py-3 text-sm text-ink">
            <span>{t('Received')}</span><strong className="tabular-nums">{money(summary.received)}</strong>
          </div>
          <Button variant="secondary" className="justify-between gap-2 py-3" onClick={() => { setStatus('outstanding'); setPackageName(null); focusInvoices(); }}>
            <span>{t('Outstanding')}</span><strong className="tabular-nums">{money(summary.outstanding)}</strong>
          </Button>
        </div>
        {groups.length > 0 && <details className="rounded-control border border-line px-3 py-2">
          <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium text-ink">{t('By company and package')}</summary>
          <ul className="divide-y divide-line/70">
            {groups.map(group => <li key={group.key} className="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <button type="button" className="min-h-10 break-words text-left text-sm font-medium text-accent hover:underline" onClick={() => {
                setCompanyId(group.first.clientId);
                setPackageName(group.first.packageName);
                setStatus('');
                focusInvoices();
              }}>
                <span data-i18n-skip>{group.first.clientName}</span> · {group.first.packageName ? <span data-i18n-skip>{group.first.packageName}</span> : t('Package unavailable')}
              </button>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                <span>{t('Billed')} {money(group.total)}</span>
                <span>{t('Received')} {money(group.received)}</span>
                <span>{t('Outstanding')} {money(group.outstanding)}</span>
              </div>
            </li>)}
          </ul>
        </details>}
      </section>

      <section ref={invoiceList} tabIndex={-1} aria-labelledby="invoice-list-title" className="scroll-mt-24 rounded-control border-t border-line pt-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h3 id="invoice-list-title" className="font-semibold text-ink">{t('Monthly invoice list')}</h3>
          <label className={fieldLabel}>{t('Payment status')}
            <select value={status} onChange={event => setStatus(event.target.value)} className={`${inputBase} mt-1 block`}>
              <option value="">{t('All statuses')}</option>
              <option value="outstanding">{t('Outstanding')}</option>
              {Object.entries(billingStatusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
            </select>
          </label>
        </div>
        {packageName !== null && <Button variant="secondary" className="mt-2" onClick={() => setPackageName(null)}>{t('Clear package filter')}</Button>}
        <BillingRows rows={invoiceRows} empty={t('No invoices match this month and filters.')} />
      </section>
    </div>}

    {view === 'reminders' && <div id="billing-views-panel-reminders" role="tabpanel" aria-labelledby="billing-views-tab-reminders" className="space-y-5">
      <section aria-labelledby="monthly-reminders-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="monthly-reminders-title" className="font-semibold text-ink">{t('Outstanding in selected month')}</h3>
          <strong className="tabular-nums">{money(getBillingTotals(reminders.selected).outstanding)}</strong>
        </div>
        <BillingRows rows={reminders.selected} reminder empty={t('No outstanding balance in this month.')} />
      </section>
      <section aria-labelledby="older-reminders-title" className="border-t border-line pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="older-reminders-title" className="font-semibold text-ink">{t('Outstanding from earlier months')}</h3>
          <strong className="tabular-nums">{money(getBillingTotals(reminders.older).outstanding)}</strong>
        </div>
        <BillingRows rows={reminders.older} reminder empty={t('No outstanding balance from earlier months.')} />
      </section>
    </div>}
  </section>;
}
