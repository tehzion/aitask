import '../lib/pageCopy';
import React from 'react';
import { ArrowRight, CalendarDays, CheckCircle2, Filter, Search, TimerReset, X } from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { resolveTaskReturnTo } from '../lib/taskReturn';
import type { ClientDeliveryStage } from '../lib/clientPortal';
import {
  CLIENT_DELIVERY_STAGE_LABELS,
  CLIENT_DELIVERY_STAGE_ORDER,
  getClientDeliveryStage,
  getClientDeliveryStageLabel,
  getClientTaskTitle,
  getClientVisibleComments,
  groupClientDeliveries,
} from '../lib/clientPortal';
import { findClientDelivery, getClientDeliveryPath, type ClientDelivery } from '../lib/clientDeliveries';
import { getLocalizedDeliveryStage } from '../lib/localeLabels';
import { formatLocalizedDate, formatLocalizedDateRange } from '../lib/i18n';
import { cn, parseOptionalDate } from '../lib/utils';
import { useStore } from '../store';
import { useClientDeliveries } from '../hooks/useClientDeliveries';
import { useClientMonthProgress } from '../hooks/useClientMonthProgress';
import { Button, EmptyState, FilterToken, PageHeader, ProgressBar, StatusChip } from './ui';
import { inputBase, pageShell } from './uiTokens';
import SideSheet from './SideSheet';
import ClientDeliveryFocus from './ClientDeliveryFocus';
import { useI18n } from './I18nProvider';
import { useLocalToday } from '../hooks/useLocalToday';
import { useImeSafeInput } from '../hooks/useImeSafeInput';

type DateFilter = 'any' | 'next_7' | 'this_month' | 'no_date';

const stageTone: Record<ClientDeliveryStage, 'amber' | 'blue' | 'slate' | 'emerald' | 'red'> = {
  needs_review: 'amber',
  running_late: 'amber',
  timing_changed: 'amber',
  in_delivery: 'blue',
  scheduled: 'slate',
  delivered: 'emerald',
  cancelled: 'red',
};

const dateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const ClientDeliveries = () => {
  const { locale, t } = useI18n();
  const currentUser = useStore(state => state.currentUser);
  const [searchParams, setSearchParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const now = useLocalToday();
  const month = useClientMonthProgress(now);
  const serviceFilter = searchParams.get('service') || 'All';
  const requestedDate = searchParams.get('date');
  const dateFilter: DateFilter = ['next_7', 'this_month', 'no_date'].includes(requestedDate || '') ? requestedDate as DateFilter : 'any';
  const tasks = useClientDeliveries();
  const searchTerm = searchParams.get('search') || '';
  const requestedStage = searchParams.get('stage');
  const stageFilter: ClientDeliveryStage | 'all' = CLIENT_DELIVERY_STAGE_ORDER.includes(requestedStage as ClientDeliveryStage)
    ? requestedStage as ClientDeliveryStage
    : 'all';
  const taskId = searchParams.get('taskId');
  const location = useLocation();
  const navigate = useNavigate();
  // A link may name any step of an item: it opens the item.
  const selectedTask = findClientDelivery(tasks, taskId) || null;
  const services = React.useMemo(() => [...new Set(tasks.map(task => task.serviceType).filter(Boolean))].sort(), [tasks]);

  const setParam = (key: string, value?: string) => {
    setSearchParams(previous => { const next = new URLSearchParams(previous); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  };
  const setServiceFilter = (value: string) => setParam('service', value === 'All' ? undefined : value);
  const setDateFilter = (value: DateFilter) => setParam('date', value === 'any' ? undefined : value);
  const searchInput = useImeSafeInput(searchTerm, value => setParam('search', value), { commitDelayMs: 180 });
  const searchValue = searchInput.value;

  const filteredTasks = React.useMemo(() => {
    const normalizedSearch = searchValue.trim().toLowerCase();
    const today = dateKey(now);
    const nextWeek = new Date(now);
    nextWeek.setDate(now.getDate() + 7);
    const monthKey = today.slice(0, 7);
    return tasks.filter(task => {
      const stage = getClientDeliveryStage(task, now);
      const parsedDueDate = parseOptionalDate(task.dueDate);
      const dueKey = parsedDueDate ? dateKey(parsedDueDate) : null;
      const searchable = [task.title, task.description, task.serviceType, task.projectName].filter(Boolean).join(' ').toLowerCase();
      const matchesSearch = !normalizedSearch || searchable.includes(normalizedSearch);
      const matchesService = serviceFilter === 'All' || task.serviceType === serviceFilter;
      const matchesStage = stageFilter === 'all' || stage === stageFilter;
      const matchesDate = dateFilter === 'any'
        || (dateFilter === 'no_date' && !dueKey)
        || (dateFilter === 'next_7' && Boolean(dueKey && dueKey >= today && dueKey <= dateKey(nextWeek)))
        || (dateFilter === 'this_month' && dueKey?.startsWith(monthKey));
      return matchesSearch && matchesService && matchesStage && matchesDate;
    });
  }, [dateFilter, now, searchValue, serviceFilter, stageFilter, tasks]);

  const groups = React.useMemo(() => groupClientDeliveries(filteredTasks, now), [filteredTasks, now]);
  const visibleStages = CLIENT_DELIVERY_STAGE_ORDER.filter(stage => groups[stage].length > 0);
  const activeFilterCount = Number(stageFilter !== 'all') + Number(serviceFilter !== 'All') + Number(dateFilter !== 'any');
  // Clients never see internal team identities; the hosted projection omits the
  // assignee, so local data must not reveal it either.
  const contactName = () => t('Agency team');
  const closeTask = () => {
    const returnTo = resolveTaskReturnTo(location.state, taskId);
    if (returnTo) navigate(returnTo, { replace: true });
    else setParam('taskId');
  };
  const taskUrl = (delivery: ClientDelivery) => {
    if (delivery.steps.length === 0) return getClientDeliveryPath(delivery);
    const next = new URLSearchParams(searchParams);
    next.set('taskId', delivery.id);
    return `${location.pathname}?${next.toString()}`;
  };
  const clearFilters = () => {
    setSearchParams(previous => { const next = new URLSearchParams(previous); ['stage', 'service', 'date'].forEach(key => next.delete(key)); return next; }, { replace: true });
  };

  const stageLabel = (stage: ClientDeliveryStage | 'all') => stage === 'all'
    ? t('delivery.allStages')
    : t(CLIENT_DELIVERY_STAGE_LABELS[stage]);

  return (
    <div className={pageShell}>
      <PageHeader onboardingTarget="clients-overview" title={t('Deliveries')} />

      {taskId && !selectedTask && (
        <div role="status" className="flex items-center justify-between gap-3 rounded-control border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-100">
          <span>{t('delivery.unavailable')}</span>
          <button type="button" onClick={closeTask} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control hover:bg-amber-100" aria-label={t('delivery.dismissUnavailable')}><X className="h-4 w-4" /></button>
        </div>
      )}

      {month.currentCycle && month.total > 0 && (
        <section className="rounded-panel bg-surface p-4 ring-1 ring-line/80 sm:p-5" aria-labelledby="client-deliveries-month">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="client-deliveries-month" className="text-sm font-semibold text-ink">{t('This month')}</h2>
            <p className="text-sm text-muted">{formatLocalizedDateRange(month.currentCycle.periodStart, month.currentCycle.periodEnd, locale)}</p>
          </div>
          <ProgressBar className="mt-3" value={month.done} max={month.total} label={`${t('Done')} ${month.done}/${month.total}`} />
          {month.client && month.activePlan && <Link to={`/clients/${encodeURIComponent(month.client.id)}`} className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-accent hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">{t('See your services')}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}
        </section>
      )}

      <section className="rounded-panel bg-surface p-4 ring-1 ring-line/80" aria-label={t('delivery.find')}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">{t('delivery.search')}</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input {...searchInput.inputProps} className={cn(inputBase, 'min-h-11 pl-10 pr-3')} placeholder={t('delivery.search')} />
          </label>
          <Button variant="secondary" onClick={() => setFiltersOpen(true)} aria-label={activeFilterCount ? t('delivery.openFiltersCount', { count: activeFilterCount }) : t('delivery.openFilters')}>
            <Filter className="h-4 w-4" />{t('delivery.filters')}{activeFilterCount > 0 && <span className="calm-number rounded-tag bg-accent-soft px-1.5 py-0.5 text-xs text-accent">{activeFilterCount}</span>}
          </Button>
        </div>
        {activeFilterCount > 0 && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs"><span className="text-muted">{t('delivery.showing')}</span>{stageFilter !== 'all' && <FilterToken>{stageLabel(stageFilter)}</FilterToken>}{serviceFilter !== 'All' && <FilterToken>{serviceFilter}</FilterToken>}{dateFilter !== 'any' && <FilterToken>{dateFilter === 'next_7' ? t('delivery.nextSevenDays') : dateFilter === 'this_month' ? t('delivery.thisMonth') : t('delivery.noDate')}</FilterToken>}<button type="button" onClick={clearFilters} className="min-h-11 px-2 font-semibold text-accent">{t('delivery.clearFilters')}</button></div>}
      </section>

      {visibleStages.length > 0 ? (
        <div className="space-y-6">
          {visibleStages.map(stage => (
            <section key={stage} className="overflow-hidden rounded-panel bg-surface ring-1 ring-line/80" aria-labelledby={`client-deliveries-${stage}`}>
              <header className="flex items-center justify-between gap-3 border-b border-line/70 px-4 py-4 sm:px-5">
                <div className="flex items-center gap-2">{stage === 'timing_changed' || stage === 'running_late' ? <TimerReset className="h-4 w-4 text-amber-600" /> : stage === 'delivered' ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <CalendarDays className="h-4 w-4 text-accent" />}<h2 id={`client-deliveries-${stage}`} className="font-semibold text-ink">{stageLabel(stage)}</h2></div>
                <span className="calm-number text-sm text-muted">{groups[stage].length}</span>
              </header>
              <div className="divide-y divide-line/70">
                {groups[stage].map(task => {
                  const dueDate = parseOptionalDate(task.dueDate);
                  const latestTeamComment = getClientVisibleComments(task.comments, currentUser?.id).filter(comment => comment.userId !== currentUser?.id).sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
                  return (
                    <article key={task.id} className="group grid gap-4 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2"><Link data-i18n-skip to={taskUrl(task)} className="min-h-6 truncate text-sm font-semibold leading-6 text-ink transition-colors duration-160 hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">{getClientTaskTitle(task)}</Link><StatusChip tone={stageTone[stage]}>{getLocalizedDeliveryStage(getClientDeliveryStageLabel(task, now), locale)}</StatusChip></div>
                        <p className="mt-1 text-xs leading-5 text-muted">{task.serviceType && <><span data-i18n-skip>{t(task.serviceType)}</span> · </>}{contactName()}{(dueDate || stage !== 'delivered') && <span> · {dueDate ? (stage === 'running_late' ? t('clientPortal.wasDue', { date: formatLocalizedDate(dueDate, locale) }) : formatLocalizedDate(dueDate, locale)) : t('Date to be confirmed')}</span>}</p>
                        {stage === 'timing_changed' && <p className="mt-2 line-clamp-2 max-w-3xl text-sm leading-6 text-amber-800 dark:text-amber-200">{latestTeamComment?.text ? <span data-i18n-skip>{latestTeamComment.text}</span> : <>{t('The expected date has changed.')} {contactName()} {t('is your contact for timing.')}</>}</p>}
                        {stage === 'running_late' && <p className="mt-2 text-sm leading-6 text-amber-800 dark:text-amber-200">{t('clientPortal.runningLateText')}</p>}
                      </div>
                      <Link to={taskUrl(task)} className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-control text-sm font-semibold transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 active:translate-y-px', stage === 'needs_review' ? 'justify-center px-3 bg-brand text-white hover:brightness-95 dark:text-[rgb(var(--calm-accent-ink))]' : 'justify-self-start text-accent hover:bg-accent-soft sm:justify-center sm:px-3')}>{stage === 'needs_review' ? t('delivery.review') : t('delivery.view')}<ArrowRight className="h-4 w-4" /></Link>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState title={tasks.length ? t('delivery.noMatch') : t('delivery.noneShared')} description={tasks.length ? t('delivery.tryAnother') : t('delivery.teamWillShare')} />
      )}

      <SideSheet isOpen={filtersOpen} onClose={() => setFiltersOpen(false)} title={t('delivery.filterTitle')} footer={<div className="flex justify-between gap-2"><Button variant="secondary" onClick={clearFilters}>{t('delivery.clear')}</Button><Button onClick={() => setFiltersOpen(false)}>{t('delivery.showCount', { count: filteredTasks.length })}</Button></div>}>
        <div className="space-y-6">
          <fieldset><legend className="text-sm font-semibold text-ink">{t('delivery.stage')}</legend><div className="mt-3 grid gap-2">{(['all', ...CLIENT_DELIVERY_STAGE_ORDER] as const).map(stage => <label key={stage} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-line px-3 text-sm text-ink hover:bg-inset"><input type="radio" name="client-delivery-stage" checked={stageFilter === stage} onChange={() => setParam('stage', stage === 'all' ? undefined : stage)} className="h-4 w-4 accent-[rgb(var(--calm-accent))]" />{stageLabel(stage)}</label>)}</div></fieldset>
          <label className="block text-sm font-semibold text-ink">{t('delivery.service')}<select value={serviceFilter} onChange={event => setServiceFilter(event.target.value)} className={cn(inputBase, 'mt-2 min-h-11 px-3')}><option value="All">{t('delivery.allServices')}</option>{services.map(service => <option key={service} data-i18n-skip>{service}</option>)}</select></label>
          <label className="block text-sm font-semibold text-ink">{t('delivery.expectedDate')}<select value={dateFilter} onChange={event => setDateFilter(event.target.value as DateFilter)} className={cn(inputBase, 'mt-2 min-h-11 px-3')}><option value="any">{t('delivery.anyDate')}</option><option value="next_7">{t('delivery.nextSevenDays')}</option><option value="this_month">{t('delivery.thisMonth')}</option><option value="no_date">{t('delivery.noDate')}</option></select></label>
        </div>
      </SideSheet>

      <ClientDeliveryFocus delivery={selectedTask} onClose={closeTask} />
    </div>
  );
};

export default ClientDeliveries;
