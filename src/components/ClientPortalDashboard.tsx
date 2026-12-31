import React from 'react';
import { DeliveryProgress } from './DeliveryProgress';
import ClientDeliveryFocus from './ClientDeliveryFocus';
import { canReviewTaskAsClient } from '../lib/access';
import { useClientMonthProgress } from '../hooks/useClientMonthProgress';
import { useLocalToday } from '../hooks/useLocalToday';
import { ArrowRight, CalendarDays, CheckCircle2, FileCheck2, TimerReset } from 'lucide-react';
import { usePageMemory } from '../hooks/usePageMemory';
import { Link } from 'react-router-dom';
import type { Task } from '../types';
import { findClientDelivery, getClientDeliveryPath, type ClientDelivery } from '../lib/clientDeliveries';
import { useClientDeliveries } from '../hooks/useClientDeliveries';
import {
  getClientDeliveryStage,
  getClientDeliveryStageLabel,
  getClientFocusTask,
  getClientTaskTitle,
  getClientVisibleComments,
  getClientLatestUpdates,
  groupClientDeliveries,
} from '../lib/clientPortal';
import { formatLocalizedDate, type AppLocale } from '../lib/i18n';
import { getLocalizedDeliveryStage } from '../lib/localeLabels';
import { parseOptionalDate } from '../lib/utils';
import { useStore } from '../store';
import { ProgressBar, StatusChip, Surface } from './ui';
import { useI18n } from './I18nProvider';

const stageTone = (task: Task, today: Date): 'amber' | 'emerald' | 'blue' | 'slate' => {
  const stage = getClientDeliveryStage(task, today);
  if (stage === 'needs_review' || stage === 'running_late' || stage === 'timing_changed') return 'amber';
  if (stage === 'delivered') return 'emerald';
  if (stage === 'in_delivery') return 'blue';
  return 'slate';
};

const expectedDate = (task: Task, locale: AppLocale, fallback: string) => {
  const dueDate = parseOptionalDate(task.dueDate);
  return dueDate ? formatLocalizedDate(dueDate, locale) : fallback;
};

const ClientPortalDashboard = () => {
  const tasks = useClientDeliveries();
  const { locale, t } = useI18n();
  const today = useLocalToday();
  const currentUser = useStore(state => state.currentUser);
  const rolePermissions = useStore(state => state.rolePermissions);
  const [reviewTaskId, setReviewTaskId] = React.useState<string | null>(null);
  const month = useClientMonthProgress(today);
  const { client, activePlan } = month;
  const groups = groupClientDeliveries(tasks, today);
  const focusTask = getClientFocusTask(tasks, today);
  const focusStage = focusTask ? getClientDeliveryStage(focusTask, today) : null;
  const canReviewFocus = focusStage === 'needs_review' && focusTask && canReviewTaskAsClient(currentUser, focusTask, rolePermissions);
  // Each piece of work appears once: the task at the top is not listed again.
  const reviewQueue = groups.needs_review.filter(task => task.id !== focusTask?.id && canReviewTaskAsClient(currentUser, task, rolePermissions));
  const selectedReview = findClientDelivery(tasks, reviewTaskId) || null;
  const lateQueue = groups.running_late.filter(task => task.id !== focusTask?.id);
  const activeQueue = [...groups.timing_changed, ...groups.in_delivery, ...groups.scheduled]
    .filter(task => task.id !== focusTask?.id);
  const [showAll, setShowAll] = usePageMemory('client-upcoming', false);
  const delivered = getClientLatestUpdates(groups.delivered).slice(0, 3);
  const contactName = () => t('Agency team');
  const latestTeamComment = getClientVisibleComments(focusTask?.comments, currentUser?.id)
    .filter(comment => comment.userId !== currentUser?.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];

  const deliveryRow = (task: ClientDelivery, actionLabel = t('delivery.view')) => (
    <article key={task.id} className="group grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link data-i18n-skip to={getClientDeliveryPath(task)} className="block min-h-6 truncate text-sm font-semibold leading-6 text-ink transition-colors duration-160 hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
            {getClientTaskTitle(task)}
          </Link>
          <StatusChip tone={stageTone(task, today)}>{getLocalizedDeliveryStage(getClientDeliveryStageLabel(task, today), locale)}</StatusChip>
        </div>
        <p className="mt-1 text-xs leading-5 text-muted">
          {task.serviceType && <><span data-i18n-skip>{t(task.serviceType)}</span> · </>}{contactName()}
          <span> · {getClientDeliveryStage(task, today) === 'running_late' ? t('clientPortal.wasDue', { date: expectedDate(task, locale, t('Date to be confirmed')) }) : expectedDate(task, locale, t('Date to be confirmed'))}</span>
        </p>
      </div>
      <Link to={getClientDeliveryPath(task)} className="inline-flex min-h-11 items-center gap-1.5 justify-self-start rounded-control text-sm font-semibold text-accent transition-colors duration-160 hover:bg-accent-soft sm:justify-center sm:px-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 active:translate-y-px">
        {actionLabel}<ArrowRight className="h-4 w-4 transition-transform duration-160 group-hover:translate-x-0.5" />
      </Link>
    </article>
  );

  return (
    <div className="space-y-6">
      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,.7fr)]" aria-labelledby="client-focus-title">
        <Surface variant="inset" className="relative overflow-hidden p-6 sm:p-8">
          {focusTask ? (
            <div className="relative max-w-3xl">
              <div className="flex items-center gap-2 text-accent">
                {focusStage === 'needs_review' ? <FileCheck2 className="h-4 w-4" /> : focusStage === 'timing_changed' || focusStage === 'running_late' ? <TimerReset className="h-4 w-4" /> : <CalendarDays className="h-4 w-4" />}
                <p className="calm-eyebrow text-current">{canReviewFocus ? t('clientPortal.needsReview') : focusStage === 'needs_review' ? t('Waiting review') : focusStage === 'running_late' ? t('clientPortal.runningLate') : focusStage === 'timing_changed' ? t('clientPortal.timingChanged') : t('clientPortal.nextDelivery')}</p>
              </div>
              <h2 id="client-focus-title" data-i18n-skip className="mt-4 max-w-[22ch] text-pretty text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{getClientTaskTitle(focusTask)}</h2>
              <p className="mt-3 max-w-[62ch] text-pretty text-sm leading-6 text-muted">
                {focusTask.description ? <span data-i18n-skip>{focusTask.description}</span> : t(canReviewFocus ? 'clientPortal.deliveryReadyDescription' : focusStage === 'needs_review' ? 'Waiting review' : 'clientPortal.agencyPreparing')}
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
                <span data-i18n-skip className="font-medium text-ink">{t(focusTask.serviceType)}</span>
                <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" />{focusStage === 'running_late' ? t('clientPortal.wasDue', { date: expectedDate(focusTask, locale, t('Date to be confirmed')) }) : expectedDate(focusTask, locale, t('Date to be confirmed'))}</span>
                <span>{contactName()}</span>
              </div>
              {focusStage === 'running_late' && <p className="mt-4 text-sm font-medium text-amber-800 dark:text-amber-200">{t('clientPortal.runningLateText')}</p>}
              {focusStage === 'timing_changed' && (
                <div className="mt-5 max-w-2xl rounded-control border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm leading-6 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100">
                  <p className="font-semibold">{t('clientPortal.expectedTimingChanged')}</p>
                  <p className="mt-1">{latestTeamComment?.text ? <span data-i18n-skip>{latestTeamComment.text}</span> : <>{t('clientPortal.currentExpectedDate')} {expectedDate(focusTask, locale, t('clientPortal.dateToBeConfirmed'))}. {contactName()} {t('clientPortal.contactForTiming')}</>}</p>
                </div>
              )}
              <Link to={getClientDeliveryPath(focusTask)} className="mt-6 inline-flex min-h-12 items-center justify-center gap-2 rounded-control bg-brand px-5 text-sm font-semibold text-white transition duration-160 hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 active:translate-y-px dark:text-[rgb(var(--calm-accent-ink))]">
                {canReviewFocus ? t('delivery.review') : t('delivery.view')}<ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <div className="relative py-5">
              <CheckCircle2 className="h-8 w-8 text-emerald-600" />
              <h2 id="client-focus-title" className="mt-4 text-2xl font-semibold tracking-tight text-ink">{t('clientPortal.youAreCaughtUp')}</h2>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted">{t('clientPortal.newDeliveriesNotice')}</p>
            </div>
          )}
        </Surface>

        <Surface className="p-6">
          <p className="calm-eyebrow">{t('clientPortal.deliveryProgress')}</p>
          {month.currentCycle && month.total > 0
            ? <>
              <p className="mt-3 text-2xl font-semibold tracking-tight text-ink">{t('clientPortal.doneOf', { done: month.done, total: month.total })}</p>
              <ProgressBar className="mt-3" value={month.done} max={month.total} label={t('clientPortal.deliveryProgress')} hideLabel />
            </>
            : <DeliveryProgress published={Boolean(month.currentCycle)} total={month.total} delivered={month.done} draft={month.awaitingPublication} />}
          {month.currentCycle?.paymentStatus && <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            {month.currentCycle.periodStart} – {month.currentCycle.periodEnd}
            <StatusChip tone={month.currentCycle.paymentStatus === 'paid' ? 'emerald' : month.currentCycle.paymentStatus === 'partial' ? 'amber' : 'slate'}>
              {t(month.currentCycle.paymentStatus === 'settled' ? 'Settled' : month.currentCycle.paymentStatus === 'paid' ? 'Paid' : month.currentCycle.paymentStatus === 'partial' ? 'Partly paid' : 'Awaiting payment')}
            </StatusChip>
          </div>}
          {month.byService.length > 1 && <div className="mt-5 border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-muted">{t('This month by service')}</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              {month.byService.map(item => <li key={item.serviceItemId} className="flex items-center justify-between gap-3">
                <span data-i18n-skip className="min-w-0 truncate text-ink">{item.name}</span>
                <span className="calm-number shrink-0 font-semibold text-ink"><span aria-hidden="true">{item.completed}/{item.included}</span><span className="sr-only">{t('ui.completedOfIncluded', { completed: item.completed, included: item.included })}</span></span>
              </li>)}
            </ul>
          </div>}
          {client && activePlan && (
            <Link to={`/clients/${encodeURIComponent(client.id)}`} className="mt-6 inline-flex min-h-11 w-full items-center justify-between rounded-control border border-line px-3 text-sm font-semibold text-ink transition-colors duration-160 hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
              <span>{t('See your services')}</span><ArrowRight className="h-4 w-4 text-accent" />
            </Link>
          )}
        </Surface>
      </section>

      {reviewQueue.length > 0 && <section className="overflow-hidden rounded-panel bg-surface ring-1 ring-line/80" aria-labelledby="needs-review-title">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line/70 px-4 py-4 sm:px-5">
          <div><h2 id="needs-review-title" className="font-semibold text-ink">{t('Also waiting on you')}</h2><p className="mt-1 text-sm text-muted">{t('clientPortal.reviewCount', { count: reviewQueue.length })}</p></div>
          <Link to="/tasks?stage=needs_review" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-accent">{t('clientPortal.viewAllReviews', { count: groups.needs_review.length })}<ArrowRight className="h-4 w-4" /></Link>
        </header>
        <div className="divide-y divide-line/70">
          {reviewQueue.map(task => <article key={task.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div><p data-i18n-skip className="font-semibold text-ink">{getClientTaskTitle(task)}</p><p className="mt-1 text-xs text-muted"><span data-i18n-skip>{t(task.serviceType)}</span> · {expectedDate(task, locale, t('Date to be confirmed'))}</p></div>
            <button type="button" onClick={() => setReviewTaskId(task.id)} className="min-h-11 rounded-control px-3 text-sm font-semibold text-accent hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">{t('Review deliverable')} <ArrowRight className="ml-1 inline h-4 w-4" /></button>
          </article>)}
        </div>
      </section>}

      <div className={`grid items-start gap-6 ${lateQueue.length > 0 ? 'xl:grid-cols-2' : ''}`}>
        <section className="overflow-hidden rounded-panel bg-surface ring-1 ring-line/80" aria-labelledby="in-delivery-title">
          <header className="border-b border-line/70 px-4 py-4 sm:px-5"><h2 id="in-delivery-title" className="font-semibold text-ink">{t('Coming up')}</h2></header>
          <div className="divide-y divide-line/70">{(showAll ? activeQueue : activeQueue.slice(0, 6)).map(task => deliveryRow(task))}{activeQueue.length === 0 && <p className="px-5 py-8 text-sm text-muted">{t('clientPortal.noActiveDeliveries')}</p>}</div>
          {!showAll && activeQueue.length > 6 && <button type="button" onClick={() => setShowAll(true)} className="min-h-11 px-5 text-sm font-semibold text-accent">{t('ui.showAllCount', { count: activeQueue.length })}</button>}
        </section>

        {lateQueue.length > 0 && <section className="overflow-hidden rounded-panel bg-surface ring-1 ring-line/80" aria-labelledby="running-late-title">
          <header className="border-b border-line/70 px-4 py-4 sm:px-5"><h2 id="running-late-title" className="font-semibold text-ink">{t('clientPortal.runningLate')}</h2><p className="mt-1 text-sm text-muted">{t('clientPortal.runningLateText')}</p></header>
          <div className="divide-y divide-line/70">{lateQueue.slice(0, 6).map(task => deliveryRow(task))}</div>
          {lateQueue.length > 6 && <Link to="/tasks?stage=running_late" className="flex min-h-11 items-center px-4 text-sm font-semibold text-accent sm:px-5">{t('ui.showAllCount', { count: groups.running_late.length })}</Link>}
        </section>}
      </div>

      {delivered.length > 0 && (
        <section aria-labelledby="recently-delivered-title">
          <div className="mb-3 flex items-center justify-between"><h2 id="recently-delivered-title" className="font-semibold text-ink">{t('clientPortal.recentlyDelivered')}</h2><Link to="/tasks?stage=delivered" className="text-sm font-semibold text-accent">{t('clientPortal.viewHistory')}</Link></div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {delivered.map(task => <Link key={task.id} to={getClientDeliveryPath(task)} className="group min-w-0 rounded-panel bg-surface p-4 ring-1 ring-line/80 transition duration-160 hover:-translate-y-0.5 hover:ring-accent/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"><CheckCircle2 className="h-5 w-5 text-emerald-600" /><p data-i18n-skip className="mt-3 line-clamp-2 text-sm font-semibold text-ink">{getClientTaskTitle(task)}</p><p data-i18n-skip className="mt-1 text-xs text-muted">{t(task.serviceType)}</p></Link>)}
          </div>
        </section>
      )}
      <ClientDeliveryFocus delivery={selectedReview} onClose={() => setReviewTaskId(null)} />
    </div>
  );
};

export default ClientPortalDashboard;
