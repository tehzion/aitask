import { FinanceCentre } from './FinanceCentre';
import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import { InvoiceReviewPanel } from './InvoiceReviewPanel';
import { billingQueues, queuesNeedingFollowups, queueLabels } from '../lib/paymentAttention';
import { ageBands, bandFor } from '../lib/bossFinance';
import { dayGap } from '../lib/paymentAttention';
import { billingExport } from '../lib/billingExport';
import { createCsvBlob } from '../lib/csv';
import React from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useBillingToday } from '../hooks/useBillingToday';
import { PaymentFollowup } from './PaymentFollowup';
import { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { isMemberInDepartment } from '../lib/departments';
import { canViewServicePrices, canVerifyPayments, canRecordPayments, canOpenServiceClient } from '../lib/access';
import { billingStatusLabels, getBillingGroups, getBillingReminders, getBillingRows, getBillingTotals, type BillingRow } from '../lib/billingReports';
import { formatLocalizedDate } from '../lib/i18n';
import { formatMoney } from '../lib/serviceManagement';
import { taskReturnState } from '../lib/taskReturn';
import { getTodayInputDate, parseOptionalDate } from '../lib/utils';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';
import { Button, SegmentedTabs, StatusChip } from './ui';
import { cardBase, fieldLabel, inputBase } from './uiTokens';

const statusTones = { pending: 'slate', waived: 'slate', disputed: 'amber', unpaid: 'amber', partial: 'amber', paid: 'emerald', 'no-charge': 'slate' } as const;
type BillingView = 'invoices' | 'reminders' | 'reconciliation';

const BillingRows = ({ invoices, rows, empty, feed, today, editable, reminder = false }: { rows: BillingRow[]; empty: string; feed?: ReturnType<typeof usePaymentFollowups>; today: string; invoices: ReturnType<typeof useInvoiceReviews>; editable?: boolean; reminder?: boolean }) => {
  const { t, locale } = useI18n();
  const location = useLocation();
  const returnState = taskReturnState(location.pathname, location.search);
  const money = (amount: number) => formatMoney(amount, 'MYR', locale);
  if (!rows.length) return <p className="py-5 text-sm text-muted">{empty}</p>;
  return <ul className="divide-y divide-line/70" aria-label={t(reminder ? 'Payment reminders' : 'Monthly invoice list')}>
    {rows.map(row => {
      const companyUrl = `/clients/${encodeURIComponent(row.clientId)}`;
      const cycleId = encodeURIComponent(row.cycleId);
      const billingDate = parseOptionalDate(row.billingDate);
      const periodEnd = parseOptionalDate(row.periodEnd);
      return <li id={'invoice-'+cycleId} key={row.cycleId} className="grid gap-3 py-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_auto] lg:items-start">
        <div className="min-w-0">
          <Link className="inline-block min-h-8 break-words font-semibold text-accent hover:underline focus-visible:outline-accent" to={`${companyUrl}?cycleId=${cycleId}`} state={returnState} data-i18n-skip>{row.clientName}</Link>
          <p className="break-words text-sm text-muted">{row.packageName ? <span data-i18n-skip>{row.packageName}</span> : t('Package unavailable')}</p>
          <p className="mt-1 text-sm text-muted">{t(row.review ? 'Invoice date' : 'Service period')} <span>{billingDate && formatLocalizedDate(billingDate, locale)}</span></p>
          {row.dueDate && <p className="text-sm">{t('Payment due date')} {row.dueDate} {row.outstanding > 0 && row.dueDate < today && t('Overdue')}</p>}
        </div>
        <dl className="grid grid-cols-3 gap-2 text-sm tabular-nums">
          <div><dt className="text-xs text-muted">{t(row.review ? 'Billed' : 'Unissued')}</dt><dd className="mt-1 break-words">{money(row.total)}</dd></div>
          <div><dt className="text-xs text-muted">{t('Received')}</dt><dd className="mt-1 break-words">{money(row.received)}</dd></div>
          <div><dt className="text-xs text-muted">{t(row.status==='pending' || row.status==='disputed' ? billingStatusLabels[row.status] : 'Outstanding')}</dt><dd className="mt-1 break-words font-semibold">{money(row.outstanding + row.unverified + row.disputed)}</dd></div>
        </dl>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 lg:flex-col lg:items-end">
          <StatusChip tone={statusTones[row.status]}>{t(billingStatusLabels[row.status])}</StatusChip>
          {reminder && periodEnd && <span className="text-xs text-muted">{t('Period ends')} {formatLocalizedDate(periodEnd, locale)}</span>}
          {(reminder || !row.verified) && <Link to={`${companyUrl}?cycleId=${cycleId}#payment-${cycleId}`} state={returnState} className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline focus-visible:outline-accent">{t('Open billing record')}</Link>}
          <Link to={`${companyUrl}?tab=payments&cycleId=${cycleId}`} state={returnState} className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline focus-visible:outline-accent">{t('Payment records')}</Link>
        </div>
        {!reminder && <InvoiceReviewPanel row={row} feed={invoices} today={today}/>}
        {feed && row.outstanding>0 && <PaymentFollowup row={row} feed={feed} today={today} editable={!!editable} />}
      </li>;
    })}
  </ul>;
};

export default function MonthlyBillingReport() {
  const { t, locale } = useI18n();
  const asOfDate = useBillingToday();
  const billingToday = getTodayInputDate(asOfDate);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedMonth = searchParams.get('billingMonth') || '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : billingToday.slice(0, 7);
  const companyId = searchParams.get('billingCompany') || '';
  const packageName = searchParams.get('billingPackage');
  const requestedStatus = searchParams.get('billingStatus') || '';
  const status = requestedStatus === 'outstanding' || requestedStatus === 'received' || Object.keys(billingStatusLabels).includes(requestedStatus)
    ? requestedStatus : '';
  const view: BillingView = searchParams.get('billingView') === 'reconciliation' ? 'reconciliation' : searchParams.get('billingView') === 'reminders' ? 'reminders' : 'invoices';
  const changeFilters = (changes: Record<string, string | null>) => {
    setSearchParams(current => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace: true });
  };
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
  const invoices = useInvoiceReviews(true);
  const rows = React.useMemo(() => getBillingRows(allowedClients, serviceCycles, clientPlans, servicePricingSnapshots, serviceCyclePayments, invoices.rows),
    [invoices.rows, allowedClients, clientPlans, serviceCyclePayments, serviceCycles, servicePricingSnapshots]);
  const companyRows = rows.filter(row => !companyId || row.clientId === companyId);
  const monthRows = companyRows.filter(row => row.billingDate.startsWith(`${month}-`));
  const packages = [...new Set(monthRows.map(row => row.packageName))].sort((a, b) => a.localeCompare(b, locale));
  const invoiceRows = monthRows.filter(row => {
    if (packageName !== null && row.packageName !== packageName) return false;
    if (status === 'outstanding') return row.outstanding > 0;
    if (status === 'received') return !!row.review && row.received > 0;
    return !status || row.status === status;
  });
  const summary = getBillingTotals(monthRows);
  const groups = getBillingGroups(monthRows);
  const showHistory = currentUser && currentUser.role !== 'Client' && canViewServicePrices(currentUser, rolePermissions)
    && (canRecordPayments(currentUser,rolePermissions) || canVerifyPayments(currentUser,rolePermissions) || currentUser.role === 'Project Manager' || isMemberInDepartment(currentUser, 'Account & Finance'));
  const feed = usePaymentFollowups(view !== 'invoices' && !!showHistory);
  const { hash } = useLocation();
  React.useEffect(() => {
    if (view==='reconciliation' && invoices.ready && hash.startsWith('#invoice-')) {
      document.getElementById(hash.slice(1))?.scrollIntoView({block:'center'});
    }
    if (view === 'reminders' && hash === '#older-reminders-title') {
      document.getElementById('older-reminders-title')?.scrollIntoView({ block: 'center' });
    }
  }, [view, hash, feed.ready, invoices.ready]);
  const followupProps = showHistory ? { feed, editable: canRecordPayments(currentUser, rolePermissions) || canVerifyPayments(currentUser,rolePermissions) } : {};
  const users = useStore(state=>state.users);
  const fixedOwner = ['mine','unassigned'].includes(searchParams.get('billingQueue') || '');
  const owner = fixedOwner ? '' : searchParams.get('billingPic') || '';
  const visibleCycles = new Map(rows.map(row=>[row.cycleId,row.clientId]));
  const owners = new Map<string,string>();
  for (const item of feed.rows) {
    if (!owners.has(item.cycle_id) && visibleCycles.get(item.cycle_id)===item.client_id) {
      owners.set(item.cycle_id,item.pic_id || '');
    }
  }
  const ownerIds = new Set(owners.values());
  const assignedRows = companyRows.filter(r=>!owner || (owners.get(r.cycleId)||'-')===owner);
  const queues = billingQueues(assignedRows,billingToday,feed.rows,currentUser?.id);
  const requested = searchParams.get('billingQueue') || 'pending';
  const queue = Object.keys(queueLabels).includes(requested) ? requested as keyof typeof queueLabels : 'pending';
  const age = Number(searchParams.get('billingAge'));
  const band = queue === 'overdue' && Number.isInteger(age) && age > 0 && age < ageBands.length ? age : 0;
  const queueRows = band ? queues.overdue.filter(row => bandFor(dayGap(row.dueDate!, billingToday)) === band) : queues[queue];
  const waitingForNotes = (!!owner || queuesNeedingFollowups.has(queue)) && !feed.ready;
  const filtered = view === 'invoices' ? invoiceRows : queueRows;
  const download = () => {
    const href = URL.createObjectURL(createCsvBlob(billingExport(filtered, billingToday, t)));
    const link = document.createElement('a');
    link.href = href;
    link.download = view === 'invoices' ? 'invoices-' + month + '.csv' : 'collections-' + queue + '-' + billingToday + '.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 30000);
  };
  if (!invoices.ready) return <p role="status">{t(invoices.failed ? 'Invoice reviews unavailable' : 'Loading...')}</p>;
  const reminders = getBillingReminders(companyRows, month, billingToday);
  const money = (amount: number) => formatMoney(amount, 'MYR', locale);
  const focusInvoices = () => requestAnimationFrame(() => invoiceList.current?.focus());

  return <section className={`${cardBase} min-w-0 space-y-5 p-4 sm:p-5`} aria-labelledby="billing-report-title">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1">
        <h2 id="billing-report-title" className="font-semibold text-ink">{t('Billing & payments')}</h2>
        <p className="text-sm text-muted">{t('Invoices use the issue month. Unissued records use the service start date. Only verified balances enter collections.')}</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        {view === 'reconciliation' ? <label className={fieldLabel}>{t('All periods')}
          <select className={inputBase} value={queue} onChange={e=>changeFilters({billingQueue:e.target.value,billingAge:null,billingPic:['mine','unassigned'].includes(e.target.value) ? null : owner || null})}>
            {Object.entries(queueLabels).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
          </select>
        </label> : <label className={fieldLabel}>{t('Billing month')}
          <input type="month" className={`${inputBase} mt-1 block`} value={month} onChange={event => changeFilters({ billingMonth: event.target.value || null, billingPackage: null })} />
        </label>}
        {view === 'reconciliation' && showHistory && !fixedOwner && <label className={fieldLabel}>{t('Filter by collection PIC')}
          <select className={inputBase} value={owner} onChange={e=>changeFilters({billingPic:e.target.value || null})}>
            <option value="">{t('All collectors')}</option>
            <option value="-">{t('Unassigned')}</option>
            {users.filter(u=>ownerIds.has(u.id)).map(u=><option value={u.id} key={u.id} data-i18n-skip>{u.name}</option>)}
            {owner && owner!=='-' && !users.some(u=>u.id===owner && ownerIds.has(u.id)) && <option value={owner} disabled>{t('Unavailable member')}</option>}
          </select>
        </label>}
        {view === 'reconciliation' && queue === 'overdue' && <label className={fieldLabel}>{t('Days overdue')}
          <select className={inputBase} value={band} onChange={e => changeFilters({billingAge:e.target.value})}>
            <option value="0">{t('All overdue')}</option>
            {ageBands.slice(1).map((label,i)=><option key={label} value={i+1}>{t(label)}</option>)}
          </select>
        </label>}
        <label className={`${fieldLabel} min-w-0 max-w-full`}>{t('Company')}
          <select className={`${inputBase} mt-1 block max-w-full`} value={companyId} onChange={event => changeFilters({ billingCompany: event.target.value || null, billingPackage: null })}>
            <option value="">{t('All companies')}</option>
            {companyId && !allowedClients.some(client => client.id === companyId) && <option value={companyId} disabled>{t('Company unavailable')}</option>}
            {allowedClients.map(client => <option key={client.id} value={client.id} data-i18n-skip>{client.clientName}</option>)}
          </select>
        </label>
      </div>
    </div>

    <SegmentedTabs<BillingView> variant="underline" idPrefix="billing-views" label={t('Billing report views')} panelId={item => `billing-views-panel-${item}`} value={view} onChange={next => changeFilters({ billingView: next === 'invoices' ? null : next })} items={[
      { id: 'invoices', label: t('Monthly invoices') },
      { id: 'reconciliation', label: t('Reconciliation') },
      { id: 'reminders', label: t('Payment reminders') },
    ]} />

    {view !== 'reminders' && !(view === 'reconciliation' && waitingForNotes) &&
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{t('Matching records')} · {filtered.length} · {t('Matching balance')} {money(getBillingTotals(filtered).outstanding)}{view==='reconciliation' && queue==='advance' && <> · {t('Receipts before invoicing')} {money(getBillingTotals(filtered).unissuedReceived)}</>}</span>
        <Button variant="secondary" disabled={!filtered.length} onClick={download}>{t('Export filtered CSV')}</Button>
      </div>}
    {view === 'reconciliation' && <div role="tabpanel" id="billing-views-panel-reconciliation" aria-labelledby="billing-views-tab-reconciliation">
      {canVerifyPayments(currentUser,rolePermissions) && invoices.ready && !waitingForNotes && <FinanceCentre reviews={invoices.rows} key={currentUser?.id} rows={rows} coverage={assignedRows} selection={queueRows} today={billingToday} />}
      {feed.failed && <p role="alert">{t('Follow-up history unavailable')}</p>}
      {waitingForNotes ? <p role="status">{t(feed.failed || !showHistory ? 'Follow-up history unavailable' : 'Loading...')}</p> :
        <BillingRows invoices={invoices} today={billingToday} rows={queueRows} {...followupProps} empty={t('No matching records.')} />}
    </div>}
    {view === 'invoices' && <div id="billing-views-panel-invoices" role="tabpanel" aria-labelledby="billing-views-tab-invoices" className="space-y-5">
      <section aria-labelledby="invoice-summary-title" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="invoice-summary-title" className="font-semibold text-ink">{t('Monthly invoice summary')}</h3>
          <p className="text-sm text-muted">{t('Balances as of')} {formatLocalizedDate(asOfDate, locale)}</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Button variant="secondary" className="justify-between gap-2 py-3" onClick={() => { changeFilters({ billingStatus: null, billingPackage: null }); focusInvoices(); }}>
            <span>{t('Billed')}</span><strong className="tabular-nums">{money(summary.total)}</strong>
          </Button>
          <Button variant="secondary" className="justify-between gap-2 py-3" onClick={() => { changeFilters({ billingStatus: 'received', billingPackage: null }); focusInvoices(); }}>
            <span>{t('Received')}</span><strong className="tabular-nums">{money(summary.received)}</strong>
          </Button>
          <Button variant="secondary" className="justify-between gap-2 py-3" onClick={() => { changeFilters({ billingStatus: 'outstanding', billingPackage: null }); focusInvoices(); }}>
            <span>{t('Outstanding')}</span><strong className="tabular-nums">{money(summary.outstanding)}</strong>
          </Button>
        </div>
        <p className="text-sm text-muted">{t('Unissued')} {money(summary.unissued)} · {t('Receipts before invoicing')} {money(summary.unissuedReceived)} · {t('Unverified')} {money(summary.unverified)} · {t('Disputed')} {money(summary.disputed)} · {t('Credit')} {money(summary.credit)}</p>
        {groups.length > 0 && <details className="rounded-control border border-line px-3 py-2">
          <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium text-ink">{t('By company and package')}</summary>
          <ul className="divide-y divide-line/70">
            {groups.map(group => <li key={group.key} className="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <button type="button" className="min-h-10 break-words text-left text-sm font-medium text-accent hover:underline" onClick={() => {
                changeFilters({ billingCompany: group.first.clientId, billingPackage: group.first.packageName, billingStatus: null });
                focusInvoices();
              }}>
                <span data-i18n-skip>{group.first.clientName}</span> · {group.first.packageName ? <span data-i18n-skip>{group.first.packageName}</span> : t('Package unavailable')}
              </button>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                <span>{t('Billed')} {money(group.total)}</span>
                <span>{t('Received')} {money(group.received)}</span>
                <span>{t('Outstanding')} {money(group.outstanding)}</span>
                {group.unissued>0 && <span>{t('Unissued')} {money(group.unissued)}</span>}
                {group.unverified>0 && <span>{t('Unverified')} {money(group.unverified)}</span>}
                {group.disputed>0 && <span>{t('Disputed')} {money(group.disputed)}</span>}
                {group.statuses.map(item => <StatusChip key={item} tone={statusTones[item]}>{t(billingStatusLabels[item])}</StatusChip>)}
              </div>
            </li>)}
          </ul>
        </details>}
      </section>

      <section ref={invoiceList} tabIndex={-1} aria-labelledby="invoice-list-title" className="scroll-mt-24 rounded-control border-t border-line pt-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h3 id="invoice-list-title" className="font-semibold text-ink">{t('Monthly invoice list')}</h3>
          <div className="flex min-w-0 flex-wrap gap-3">
            <label className={`${fieldLabel} min-w-0 max-w-full`}>{t('Package')}
              <select value={packageName === null ? 'all' : `package:${packageName}`} onChange={event => {
                const value = event.target.value;
                changeFilters({ billingPackage: value === 'all' ? null : value.slice('package:'.length) });
              }} className={`${inputBase} mt-1 block max-w-full`}>
                <option value="all">{t('All packages')}</option>
                {packageName !== null && !packages.includes(packageName) && <option value={`package:${packageName}`} disabled>{t('Package unavailable')}</option>}
                {packages.map(name => <option key={name} value={`package:${name}`} data-i18n-skip={name ? true : undefined}>{name || t('Package unavailable')}</option>)}
              </select>
            </label>
            <label className={fieldLabel}>{t('Payment status')}
              <select value={status} onChange={event => changeFilters({ billingStatus: event.target.value || null })} className={`${inputBase} mt-1 block`}>
                <option value="">{t('All statuses')}</option>
                <option value="outstanding">{t('Outstanding')}</option>
                <option value="received">{t('Payment received')}</option>
                {Object.entries(billingStatusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
              </select>
            </label>
          </div>
        </div>
        <BillingRows invoices={invoices} today={billingToday} rows={invoiceRows} empty={t('No invoices match this month and filters.')} />
      </section>
    </div>}

    {view === 'reminders' && <div id="billing-views-panel-reminders" role="tabpanel" aria-labelledby="billing-views-tab-reminders" className="space-y-5">
      {feed.failed && <p role="alert">{t('Follow-up history unavailable')}</p>}
      <section aria-labelledby="monthly-reminders-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="monthly-reminders-title" className="font-semibold text-ink">{t('Outstanding in selected month')}</h3>
          <strong className="tabular-nums">{money(getBillingTotals(reminders.selected).outstanding)}</strong>
        </div>
        <BillingRows invoices={invoices} today={billingToday} rows={reminders.selected} {...followupProps} reminder empty={t('No outstanding balance in this month.')} />
      </section>
      <section aria-labelledby="older-reminders-title" className="border-t border-line pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="older-reminders-title" className="font-semibold text-ink">{t('Outstanding from earlier months')}</h3>
          <strong className="tabular-nums">{money(getBillingTotals(reminders.older).outstanding)}</strong>
        </div>
        <BillingRows invoices={invoices} today={billingToday} rows={reminders.older} {...followupProps} reminder empty={t('No outstanding balance from earlier months.')} />
      </section>
    </div>}
  </section>;
}
