import { pipeline } from '../lib/operations';
import { useRenewals } from '../hooks/useRenewals';
import { CollectionReview } from './CollectionReview';
import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import { billingQueues, queuesNeedingFollowups, queueLabels, alertDate, collectionAlert, reminderLink } from '../lib/paymentAttention';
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

export function ActionQueues({queues}:{queues:ReturnType<typeof billingQueues>}){
  const {t}=useI18n();
  return <div className="flex flex-wrap gap-2">
    {(['unmatched','pending','disputed','missed'] as const).filter(k=>queues[k].length).map(k=>
      <Link key={k} className="rounded-control border border-line p-2 text-sm hover:underline" to={'/reports?view=billing&billingView=reconciliation&billingQueue='+k}>{t(queueLabels[k])} · {queues[k].length}</Link>)}
  </div>;
}

export function FinanceBriefing({inbox = false}: {inbox?:boolean}) {
  const { t, locale } = useI18n();
  const today = getTodayInputDate(useBillingToday());
  const month = today.slice(0, 7);
  const s = useStore(useShallow(state => ({
    user: state.currentUser, tasks: state.tasks, roles: state.rolePermissions, clients: state.clients,
    projects: state.projects, cycles: state.serviceCycles, plans: state.clientPlans,
    prices: state.servicePricingSnapshots, payments: state.serviceCyclePayments,
  })));
  const clients = s.clients.filter(c => canOpenServiceClient(s.user, c.clientName, s.tasks, s.roles, s.clients, s.projects, c.id));
  const renewals=useRenewals(inbox && !!s.user?.isSuperAdmin);
  const invoices = useInvoiceReviews(true);
  const rows = getBillingRows(clients, s.cycles, s.plans, s.prices, s.payments, invoices.rows);
  const notes = usePaymentFollowups(true);
  const queues = billingQueues(rows,today,notes.rows,s.user?.id);
  if (!invoices.ready) return <p role="status">{t(invoices.failed?'Invoice reviews unavailable':'Loading...')}</p>;
  const money = (amount:number) => formatMoney(amount,'MYR',locale);
  const audience = s.user?.isSuperAdmin ? 'boss' : 'finance';
  const reminders = rows.flatMap(row=>{
    const last = notes.rows.find(n=>n.cycle_id===row.cycleId && n.client_id===row.clientId);
    const label = collectionAlert(row,today,last,audience,s.user?.id || '');
    return label ? [{row,label,date:alertDate(row,label,last)}] : [];
  }).sort((a,b)=>a.date.localeCompare(b.date));
  if (inbox) {
    if (!notes.ready) return <p role="status">{t(notes.failed?'Follow-up history unavailable':'Loading...')}</p>;
    const allowed=new Set(clients.map(c=>c.id));
    const followups=s.plans.filter(p=>{
      if(!allowed.has(p.clientId) || p.status!=='Active') return false;
      const next=renewals.rows.find(r=>r.plan_id===p.id && r.client_id===p.clientId && r.term_end===p.contractEndDate)?.next_date;
      return next && next<=today;
    });
    const due=pipeline(s.plans.filter(p=>allowed.has(p.clientId)),renewals.rows,today).upcoming.filter(p=>p.pending && p.days<=30);
    return <>
      <ActionQueues queues={queues}/>
      <CollectionReview exceptionsOnly rows={rows} notes={notes.rows} today={today}/>
      {s.user?.isSuperAdmin && (renewals.ready?<><Link className="block py-2 underline" to="/reports?view=operations&renewalQueue=ending">{t('Ending within 30 days')} · {due.length}</Link><Link className="block py-2 underline" to="/reports?view=operations&renewalQueue=due">{t('Follow-up due')} · {followups.length}</Link></>:<p>{t(renewals.failed?'Report data unavailable. Reload to retry.':'Loading...')}</p>)}
      {!!reminders.length && <details className="mb-4 rounded-control border border-line p-4">
      <summary className="cursor-pointer font-semibold">{t('Payment reminders')} · {reminders.length}</summary>
      {reminders.map(({row,label,date})=><Link className="flex flex-wrap justify-between gap-2 border-t border-line py-3 text-sm hover:underline" to={reminderLink(row)} key={row.cycleId}>
        <span>{t(label)} · <span data-i18n-skip>{row.clientName} · {row.review?.invoice_no}</span></span>
        <span>{date} · {money(row.outstanding)}</span>
      </Link>)}
    </details>}</>;
  }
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
    {notes.ready && <CollectionReview rows={rows} notes={notes.rows} today={today}/>}
    <div className="mt-3 grid gap-2 sm:grid-cols-3">
      {(['mine','unassigned','missing','actions','forecast','today','promisedToday','missed','longOverdue','unissued','unmatched','pending','disputed','overdue','activity'] as const).map(key=>
        <Link className="rounded-control border border-line p-3 text-sm hover:underline" key={key} to={report+'&billingView=reconciliation&billingQueue='+key}>
          {t(queueLabels[key])} · {queuesNeedingFollowups.has(key) && !notes.ready ? '—' : queues[key].length}
          {['forecast','mine','unassigned'].includes(key) && notes.ready && <strong className="block">{money(getBillingTotals(queues[key]).outstanding)}</strong>}
        </Link>)}
    </div>
    <p className="mt-2 text-xs text-muted">{t('Forecast uses the latest promise or invoice due date, including today.')}</p>
    {notes.failed && <p role="alert">{t('Follow-up history unavailable')}</p>}
  </Surface>;
}
