import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import { billingQueues, queueLabels } from '../lib/paymentAttention';
import { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { getTodayInputDate } from '../lib/utils';
import { Link } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useBillingToday } from '../hooks/useBillingToday';
import { canOpenServiceClient } from '../lib/access';
import { getBillingRows, getBillingReminders, getBillingTotals } from '../lib/billingReports';
import { formatMoney } from '../lib/serviceManagement';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';
import { Surface } from './ui';

export function FinanceBriefing() {
  const { t, locale } = useI18n();
  const today = getTodayInputDate(useBillingToday());
  const month = today.slice(0, 7);
  const s = useStore(useShallow(state => ({
    user: state.currentUser, tasks: state.tasks, roles: state.rolePermissions, clients: state.clients,
    projects: state.projects, cycles: state.serviceCycles, plans: state.clientPlans,
    prices: state.servicePricingSnapshots, payments: state.serviceCyclePayments,
  })));
  const clients = s.clients.filter(c => canOpenServiceClient(s.user, c.clientName, s.tasks, s.roles, s.clients, s.projects, c.id));
  const invoices = useInvoiceReviews(true);
  const rows = getBillingRows(clients, s.cycles, s.plans, s.prices, s.payments, invoices.rows);
  const notes = usePaymentFollowups(true);
  const queues = billingQueues(rows,today,notes.rows);
  if (!invoices.ready) return <p role="status">{t(invoices.failed?'Invoice reviews unavailable':'Loading...')}</p>;
  const current = getBillingTotals(rows.filter(row => row.billingDate.startsWith(month + '-')));
  const older = getBillingTotals(getBillingReminders(rows, month, today).older);
  const report = '/reports?view=billing&billingMonth=' + month;
  return <Surface className="p-5" aria-label={t('Billing & payments')}>
    <h2 className="font-semibold text-ink">{t('Billing & payments')} · {month}</h2>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      {[
        { label: t('Billed this month'), amount: current.total, href: report },
        { label: t('Outstanding this month'), amount: current.outstanding, href: report + '&billingView=reminders' },
        { label: t('Earlier outstanding'), amount: older.outstanding, href: report + '&billingView=reminders#older-reminders-title' },
      ].map(item => <Link key={item.label} className="min-w-0 rounded-control bg-inset p-3 text-sm hover:underline" to={item.href}>
        {item.label}<strong className="block break-words tabular-nums">{formatMoney(item.amount, 'MYR', locale)}</strong>
      </Link>)}
    </div>
    <div className="mt-3 grid gap-2 sm:grid-cols-3">
      {(['pending','disputed','today','overdue','promisedToday','missed','activity'] as const).map(key=>
        <Link className="rounded-control border border-line p-3 text-sm hover:underline" key={key} to={report+'&billingView=reconciliation&billingQueue='+key}>
          {t(queueLabels[key])} · {(key==='promisedToday' || key==='missed') && !notes.ready ? '—' : queues[key].length}
        </Link>)}
    </div>
    {notes.failed && <p role="alert">{t('Follow-up history unavailable')}</p>}
  </Surface>;
}
