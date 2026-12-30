import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import '../lib/pageCopy';
import React from 'react';
import { useLocation } from 'react-router-dom';
import CyclePaymentControl from './CyclePaymentControl';
import { CalendarClock, Eye, History, Plus } from 'lucide-react';
import type { ClientServicePlan, Deliverable, ServiceCycle } from '../types';
import { getMonthHousekeeping } from '../lib/monthHousekeeping';
import { useI18n } from './I18nProvider';
import { formatLocalizedDate } from '../lib/i18n';
import { getCurrentPlanCycle } from '../lib/dashboardData';
import { getTodayInputDate, parseOptionalDate } from '../lib/utils';
import { cycleStatusLabel } from '../lib/serviceStatusLabels';
import { Button, StatusChip } from './ui';
import Fold from './Fold';
import { useStore } from '../store';
import { canViewServicePrices } from '../lib/access';
import { getUnpaidMonths } from '../lib/unpaidMonths';

const MonthlyPlanSchedule = ({ plan, cycles, deliverables = [], today, canManagePlans = false, canEditPlanDates = false, canManageCycles = false, busy = false, upcomingPlan, onEditDetails, onCreateNextPlan, onViewNextPlan, onViewCycle, onViewHistory, onSetCycleStatus, onEditMonth, isMonthLocked }: {
  plan: ClientServicePlan;
  cycles: ServiceCycle[];
  deliverables?: Deliverable[];
  today: Date;
  canManagePlans?: boolean;
  /** An HOD may correct an ended plan's dates without managing plans. */
  canEditPlanDates?: boolean;
  canManageCycles?: boolean;
  busy?: boolean;
  onSetCycleStatus?: (cycleId: string, status: ServiceCycle['status']) => void;
  upcomingPlan?: ClientServicePlan;
  onEditDetails?: () => void;
  onCreateNextPlan?: () => void;
  onViewNextPlan?: () => void;
  onViewCycle?: (cycleId: string) => void;
  onViewHistory?: () => void;
  /** Opens the editor for a month's dates or its removal. */
  onEditMonth?: (cycleId: string) => void;
  /** A month that ended more than 7 days ago is locked for anyone but a Project Manager or super admin. */
  isMonthLocked?: (cycle: ServiceCycle) => boolean;
}) => {
  const { t, locale } = useI18n();
  const { hash } = useLocation();
  let paymentTargetId = '';
  if (hash.startsWith('#payment-')) {
    try { paymentTargetId = decodeURIComponent(hash.slice(9)); } catch { paymentTargetId = hash.slice(9); }
  }
  const paymentTarget = cycles.find(item => item.id === paymentTargetId && item.status !== 'Cancelled');
  const paymentTargetAvailable = Boolean(paymentTarget);
  // "Record payment" links (Companies → Unpaid months) point at one month's
  // payment row; bring it into view once the history has rendered.
  React.useEffect(() => {
    if (!paymentTargetAvailable) return;
    const frame = requestAnimationFrame(() => document.getElementById(`payment-${paymentTargetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [paymentTargetAvailable, paymentTargetId]);
  const todayKey = getTodayInputDate(today);
  const cycle = getCurrentPlanCycle(plan, cycles, today, { includeDraft: true });
  const nextDate = plan.status === 'Active' ? plan.nextCycleStart || plan.startDate : plan.startDate;
  const previousCycle = cycles
    .filter(item => item.clientId === plan.clientId && item.periodEnd < todayKey && item.status !== 'Cancelled')
    .sort((left, right) => right.periodEnd.localeCompare(left.periodEnd))[0];
  // Cancelled months stay in the records but are left out of the history list.
  const otherMonths = cycles
    .filter(item => item.clientId === plan.clientId && item.id !== cycle?.id && item.status !== 'Cancelled')
    .sort((left, right) => right.periodStart.localeCompare(left.periodStart));
  const history = cycle ? [cycle, ...otherMonths.slice(0, 5)] : otherMonths.slice(0, 6);
  if (paymentTarget && !history.some(item => item.id === paymentTarget.id)) history.push(paymentTarget);
  history.sort((left, right) => right.periodStart.localeCompare(left.periodStart));
  const currentUser = useStore(state => state.currentUser);
  const rolePermissions = useStore(state => state.rolePermissions);
  const snapshots = useStore(state => state.servicePricingSnapshots);
  const payments = useStore(state => state.serviceCyclePayments);
  const seesPayments = currentUser?.role !== 'Client' && canViewServicePrices(currentUser, rolePermissions);
  const invoices = useInvoiceReviews(seesPayments);
  const unpaidCount = seesPayments ? getUnpaidMonths(history, snapshots, payments || [], todayKey, invoices.rows).length : undefined;
  // Closed until needed, but open for a payment link, a month that is waiting
  // for a decision, and a client, who has no other view of past months.
  const historyNeedsAttention = currentUser?.role === 'Client' || hash.startsWith('#payment-')
    || history.some(item => getMonthHousekeeping(item, deliverables, todayKey).kind !== 'none');
  const dateLabel = (value: string) => {
    const date = parseOptionalDate(value);
    return date ? formatLocalizedDate(date, locale) : t('Not scheduled');
  };
  const nextLabel = plan.status === 'Draft' ? 'First month starts' : upcomingPlan?.revisionScheduleStatus === 'scheduled' ? 'Next month starts' : 'Next month’s plan needed from';
  const cycleState = (item: ServiceCycle) => item.periodStart > todayKey
    ? 'Coming up'
    : item.periodStart <= todayKey && todayKey <= item.periodEnd
      ? 'This month'
      : 'Ended';

  // F3: ended months that still need a decision say so, with the PM's options.
  const monthStatus = (item: ServiceCycle) => {
    const housekeeping = getMonthHousekeeping(item, deliverables, todayKey);
    const act = (status: ServiceCycle['status'], label: string) => canManageCycles && onSetCycleStatus
      ? <Button variant="secondary" className="min-h-9 px-3 py-1.5" disabled={busy} aria-label={`${t(label)}: ${dateLabel(item.periodStart)}`} onClick={() => onSetCycleStatus(item.id, status)}>{t(label)}</Button>
      : null;
    if (housekeeping.kind === 'never-published') return <div className="flex flex-wrap items-center gap-2"><StatusChip tone="amber">{t('Never started')}</StatusChip>{act('Published', 'Start late')}{act('Cancelled', 'Cancel month')}</div>;
    if (housekeeping.kind === 'ready-to-close') return <div className="flex flex-wrap items-center gap-2"><StatusChip tone="emerald">{t('Ready to close')}</StatusChip>{act('Completed', 'Close month')}</div>;
    if (housekeeping.kind === 'overdue') return <StatusChip tone="red">{t('ui.overdueNotDone', { count: housekeeping.notDone })}</StatusChip>;
    if (item.status === 'Completed') return <div className="flex flex-wrap gap-2">{item.id === cycle?.id && <StatusChip tone="emerald">{t('This month')}</StatusChip>}<StatusChip tone="slate">{t(cycleStatusLabel(item.status))}</StatusChip></div>;
    if (item.status === 'Cancelled') return <StatusChip tone="slate">{t('Cancelled')}</StatusChip>;
    const state = cycleState(item);
    return <StatusChip tone={state === 'This month' ? 'emerald' : state === 'Coming up' ? 'amber' : 'slate'}>{t(state)}</StatusChip>;
  };

  return <section aria-label={t('Monthly update schedule')} className="rounded-panel border border-line bg-surface px-5 py-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="font-semibold text-ink">{t('Monthly Plan Overview')}</h2>
        <p className="mt-1 text-sm font-medium text-ink" data-i18n-skip>{plan.name}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {(canManagePlans || (plan.status === 'Ended' && canEditPlanDates)) && onEditDetails && <Button variant="secondary" onClick={onEditDetails}>{t(plan.status === 'Ended' ? 'Edit plan dates' : 'Edit details')}</Button>}
        {upcomingPlan ? <Button variant="secondary" onClick={onViewNextPlan}><Eye aria-hidden="true" className="h-4 w-4" />{t('View Next Month’s Plan')}</Button>
          : canManagePlans && (plan.status === 'Active' || plan.status === 'Ended') && <Button onClick={onCreateNextPlan}><Plus aria-hidden="true" className="h-4 w-4" />{t("Create Next Month's Plan")}</Button>}
        {history.length > 0 && <Button variant="secondary" onClick={onViewHistory}><History aria-hidden="true" className="h-4 w-4" />{t('View Plan History')}</Button>}
      </div>
    </div>
    <p className="mt-1 text-sm leading-6 text-muted">{t(plan.status === 'Draft'
      ? plan.supersedesPlanId ? 'This revision takes over automatically in its scheduled month.' : 'Start this plan to begin the months below.'
      : plan.status === 'Paused'
        ? 'Monthly updates are paused. Resume the plan to continue from the next billing day.'
        : plan.status === 'Ended'
          ? 'This plan has ended. Previous months remain in history.'
          : 'A new month starts only from next month’s plan that you write and schedule. Nothing renews by itself. Previous months keep their own progress and files.')}</p>
    <dl className="mt-4 grid gap-4 sm:grid-cols-3">
      <div><dt className="text-xs text-muted">{t('Monthly billing day')}</dt><dd className="mt-1 text-sm font-medium text-ink">{t('Day')} {plan.billingDay}</dd></div>
      <div><dt className="text-xs text-muted">{t('Current month')}</dt><dd className="mt-1 text-sm font-medium text-ink">{cycle
        ? `${dateLabel(cycle.periodStart)} – ${dateLabel(cycle.periodEnd)}` : t('No month in progress today')}{onEditMonth && cycle && !isMonthLocked?.(cycle) && <button type="button" className="touch-target ml-2 text-xs font-medium text-accent underline-offset-2 hover:underline" aria-label={`${t('Edit month')}: ${dateLabel(cycle.periodStart)}`} onClick={() => onEditMonth(cycle.id)}>{t('Edit')}</button>}</dd></div>
      <div><dt className="text-xs text-muted">{t(plan.status === 'Paused' || plan.status === 'Ended' ? 'Monthly update status' : nextLabel)}</dt><dd className="mt-1 text-sm font-medium text-ink">{plan.status === 'Paused' ? t('Paused') : plan.status === 'Ended' ? t('Ended') : dateLabel(nextDate)}</dd></div>
    </dl>
    {!cycle && plan.status === 'Active' && <p className="mt-3 flex items-start gap-2 rounded-control bg-inset px-3 py-2 text-sm leading-6 text-muted"><CalendarClock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />{t('This month has ended. Write and schedule next month’s plan to continue from')} {dateLabel(nextDate)}.</p>}
    {previousCycle && <p className="mt-3 text-sm text-muted">{t('Previous monthly plan')}: <span data-i18n-skip>{dateLabel(previousCycle.periodStart)} – {dateLabel(previousCycle.periodEnd)}</span> · {t('Ended')}{onEditMonth && previousCycle && !isMonthLocked?.(previousCycle) && <button type="button" className="touch-target ml-2 text-xs font-medium text-accent underline-offset-2 hover:underline" aria-label={`${t('Edit month')}: ${dateLabel(previousCycle.periodStart)}`} onClick={() => onEditMonth(previousCycle.id)}>{t('Edit')}</button>}</p>}
    {plan.billingDay > 28 && <p className="mt-3 text-xs leading-5 text-muted">{t('Shorter months use their last day, then return to your billing day the following month.')}</p>}
    {history.length > 0 && <Fold className="mt-4 border-t border-line pt-2" open={historyNeedsAttention} title={t(unpaidCount === undefined ? 'Plan History' : 'Plan history and payments')} note={unpaidCount ? t(unpaidCount === 1 ? 'company.unpaidOne' : 'company.unpaid', { count: unpaidCount }) : undefined}>
      <div className="overflow-x-auto"><table className="mt-3 w-full min-w-[520px] text-left text-sm">
        <thead className="text-xs text-muted"><tr><th className="pb-2 font-medium">{t('Month')}</th><th className="pb-2 font-medium">{t('Period')}</th><th className="pb-2 font-medium">{t('Status')}</th><th className="pb-2 font-medium">{t('Payment')}</th><th className="pb-2 text-right font-medium">{t('Action')}</th></tr></thead>
        <tbody className="divide-y divide-line/70">{history.map(item => <tr key={item.id} id={`payment-${item.id}`} className="scroll-mt-24"><td className="py-3 font-medium text-ink">{dateLabel(item.periodStart)}</td><td className="py-3 text-muted">{dateLabel(item.periodStart)} – {dateLabel(item.periodEnd)}</td><td className="py-3">{monthStatus(item)}</td><td className="py-3"><CyclePaymentControl cycle={item} invoices={invoices} /></td><td className="py-3 text-right"><div className="flex justify-end gap-2">{onEditMonth && (isMonthLocked?.(item)
            ? <span className="self-center text-xs text-muted" title={t('Ended more than 7 days ago. Only a Project Manager can change it.')}>{t('Locked')}</span>
            : <Button variant="secondary" className="min-h-9 px-3 py-1.5" aria-label={`${t('Edit month')}: ${dateLabel(item.periodStart)}`} onClick={() => onEditMonth(item.id)}>{t('Edit')}</Button>)}<Button variant="secondary" className="min-h-9 px-3 py-1.5" onClick={() => onViewCycle?.(item.id)}>{t('View')}</Button></div></td></tr>)}</tbody>
      </table></div>
    </Fold>}
  </section>;
};

export default MonthlyPlanSchedule;
