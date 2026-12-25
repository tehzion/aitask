import '../lib/pageCopy';
import { useLocalToday } from '../hooks/useLocalToday';
import React from 'react';
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Search,
  X,
  Plus,
  UsersRound,
} from 'lucide-react';
import { isValid } from 'date-fns/isValid';
import { parseISO } from 'date-fns/parseISO';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { useI18n } from '../components/I18nProvider';
import { getClientKey, getVisibleClientNames, getVisibleProjects, getVisibleTasks, canCreateTasksFromAnywhere, isBossKoo } from '../lib/access';
import ClientDeliveries from '../components/ClientDeliveries';
import TaskDetailsModal from '../components/TaskDetailsModal';
import {
  buildClientDeliverySummaries,
  getDeliveryPeriodRange,
  moveDeliveryPeriod,
  type DeliveryTrackerPeriod,
  type DeliveryTrackerStatusFilter,
} from '../lib/deliveryTracker';
import { Badge, Button, EmptyState, PageHeader, ProgressBar, SegmentedTabs, StatusChip } from '../components/ui';
import { pageShell, tableShell } from '../components/uiTokens';
import { cn } from '../lib/utils';
import { resolveTaskReturnTo } from '../lib/taskReturn';
import { formatLocalizedDateRange, formatLocalizedDate } from '../lib/i18n';
import { useImeSafeInput } from '../hooks/useImeSafeInput';
import ContextualTutorialLink from '../components/ContextualTutorialLink';
import ShortcutKey from '../components/ShortcutKey';

const PERIOD_TABS = [
  { id: 'week' as const, label: 'Week' },
  { id: 'month' as const, label: 'calendar.monthView' },
  { id: 'all' as const, label: 'All work' },
];

const STATUS_FILTERS: { id: DeliveryTrackerStatusFilter; label: string }[] = [
  { id: 'all', label: 'All companies' },
  { id: 'open', label: 'Open work' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'completed', label: 'Completed' },
];

const deliverySummaryKey = (summary: { clientId?: string; clientName: string }) => summary.clientId || summary.clientName;

const readableDate = (value: string | undefined, locale: Parameters<typeof formatLocalizedDate>[1], t: (key: string) => string) => {
  if (!value) return t('No deadline');
  const date = parseISO(value);
  return isValid(date) ? formatLocalizedDate(date, locale) : t('No deadline');
};

const DeliveryTracker: React.FC = () => {
  const { locale, t } = useI18n();
  const today = useLocalToday();
  const {
    currentUser,
    rolePermissions,
    clients,
    projects,
    tasks: allTasks,
    deliverables,
    serviceCycles,
    users,
    setCreateTaskModalOpen,
  } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    clients: state.clients,
    projects: state.projects,
    tasks: state.tasks,
    deliverables: state.deliverables,
    serviceCycles: state.serviceCycles,
    users: state.users,
    setCreateTaskModalOpen: state.setCreateTaskModalOpen,
  })));
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const routeSearch = searchParams.get('search') || '';
  const routeClient = searchParams.get('client') || '';
  const routeTaskId = searchParams.get('taskId') || '';
  const requestedPeriod = searchParams.get('period');
  const [period, setPeriod] = React.useState<DeliveryTrackerPeriod>(
    requestedPeriod === 'month' || requestedPeriod === 'all' ? requestedPeriod : 'week',
  );
  const [anchor, setAnchor] = React.useState(() => new Date());
  const [statusFilter, setStatusFilter] = React.useState<DeliveryTrackerStatusFilter>('all');
  const [expandedClients, setExpandedClients] = React.useState<Set<string>>(() => new Set());
  const [selectedTaskId, setSelectedTaskId] = React.useState<string | null>(null);
  const updateQuery = React.useCallback((updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
  const closeTask = () => {
    setSelectedTaskId(null);
    if (!routeTaskId) return;
    // Opened from a company's page: go back there, not to the list of companies.
    const returnTo = resolveTaskReturnTo(location.state, routeTaskId);
    if (returnTo) navigate(returnTo, { replace: true });
    else updateQuery({ taskId: null });
  };
  const searchInput = useImeSafeInput(routeSearch, value => updateQuery({ search: value || null }), { commitDelayMs: 180 });
  const search = searchInput.value;
  const deferredSearch = React.useDeferredValue(search);

  React.useEffect(() => {
    if (requestedPeriod === 'week' || requestedPeriod === 'month' || requestedPeriod === 'all') setPeriod(requestedPeriod);
  }, [requestedPeriod]);

  const visibleTasks = React.useMemo(
    () => getVisibleTasks(currentUser, allTasks, rolePermissions, { clients, projects }),
    [allTasks, clients, currentUser, projects, rolePermissions],
  );
  const visibleClientNames = React.useMemo(() => {
    const names = getVisibleClientNames(currentUser, allTasks, projects, rolePermissions, { clients, projects });
    return Array.from(new Map(names.filter(Boolean).map(name => [name.trim().toLowerCase(), name.trim()])).values())
      .sort((left, right) => left.localeCompare(right));
  }, [allTasks, clients, currentUser, projects, rolePermissions]);
  const visibleClientKeys = React.useMemo(
    () => new Set(visibleClientNames.map(name => name.toLowerCase())),
    [visibleClientNames],
  );
  // Group by canonical client id when available so two companies that share a
  // display name never merge into one tracker row.
  const deliveryClientRefs = React.useMemo(() => {
    const refs = new Map<string, { id?: string; clientName: string }>();
    const add = (id: string | undefined, name: string | undefined) => {
      const clientName = name?.trim();
      if (!clientName) return;
      const key = id ? `id:${id}` : `name:${getClientKey(clientName)}`;
      if (!refs.has(key)) refs.set(key, { id, clientName });
    };
    visibleTasks.forEach(task => add(task.clientId, task.clientName));
    if (isBossKoo(currentUser) || currentUser?.role === 'Project Manager') {
      getVisibleProjects(currentUser, projects, allTasks, rolePermissions, { clients, projects })
        .forEach(project => add(project.clientId, project.clientName));
    }
    if (isBossKoo(currentUser)) clients.forEach(client => add(client.id, client.clientName));
    else clients.filter(client => client.createdBy === currentUser?.id).forEach(client => add(client.id, client.clientName));
    const visibleIds = new Set([...refs.values()].map(ref => ref.id).filter((id): id is string => Boolean(id)));
    serviceCycles.forEach(cycle => {
      if ((cycle.clientId && visibleIds.has(cycle.clientId)) || (!cycle.clientId && visibleClientKeys.has(getClientKey(cycle.clientName)))) {
        add(cycle.clientId, cycle.clientName);
      }
    });
    deliverables.forEach(item => {
      if ((item.clientId && visibleIds.has(item.clientId)) || (!item.clientId && visibleClientKeys.has(getClientKey(item.clientName)))) {
        add(item.clientId, item.clientName);
      }
    });
    return [...refs.values()].sort((left, right) => (
      left.clientName.localeCompare(right.clientName) || (left.id || '').localeCompare(right.id || '')
    ));
  }, [allTasks, clients, currentUser, deliverables, projects, rolePermissions, serviceCycles, visibleClientKeys, visibleTasks]);
  const range = React.useMemo(() => getDeliveryPeriodRange(period, anchor, locale), [anchor, locale, period]);
  const summaries = React.useMemo(() => buildClientDeliverySummaries({
    clientNames: visibleClientNames,
    clientRefs: deliveryClientRefs,
    tasks: visibleTasks,
    deliverables: deliverables.filter(item => visibleClientKeys.has(getClientKey(item.clientName))),
    cycles: serviceCycles.filter(item => visibleClientKeys.has(getClientKey(item.clientName))),
    users,
    period,
    range,
    today,
    searchQuery: deferredSearch,
  }), [deferredSearch, deliverables, deliveryClientRefs, period, range, serviceCycles, today, users, visibleClientKeys, visibleClientNames, visibleTasks]);

  const filteredSummaries = React.useMemo(() => {
    const query = deferredSearch.trim().toLowerCase();
    const focusedClient = routeClient.trim().toLowerCase();
    return summaries.filter(summary => {
      const matchesClient = !focusedClient || summary.clientName.trim().toLowerCase() === focusedClient;
      const matchesSearch = !query || [
        summary.clientName,
        ...summary.tasks.map(task => `${task.title} ${task.serviceType}`),
        ...summary.deliverables.map(item => item.title),
      ].join(' ').toLowerCase().includes(query);
      const matchesStatus = statusFilter === 'all'
        || (statusFilter === 'open' && (summary.open > 0 || summary.notStarted > 0))
        || (statusFilter === 'overdue' && summary.overdue > 0)
        || (statusFilter === 'completed' && (summary.completed > 0 || summary.delivered > 0));
      return matchesClient && matchesSearch && matchesStatus;
    });
  }, [deferredSearch, routeClient, statusFilter, summaries]);

  const selectedTask = React.useMemo(() => (
    selectedTaskId ? visibleTasks.find(task => task.id === selectedTaskId) || null : null
  ), [selectedTaskId, visibleTasks]);

  React.useEffect(() => {
    const focusedTask = routeTaskId ? visibleTasks.find(task => task.id === routeTaskId) : undefined;
    const routeSummary = routeClient
      ? summaries.find(summary => summary.clientName.trim().toLowerCase() === routeClient.trim().toLowerCase())
      : undefined;
    const clientToExpand = focusedTask
      ? (focusedTask.clientId || focusedTask.clientName)
      : routeSummary ? deliverySummaryKey(routeSummary) : routeClient;
    if (!clientToExpand) return;
    if (focusedTask && period !== 'all') {
      setPeriod('all');
      updateQuery({ period: 'all' });
    }
    setExpandedClients(current => current.has(clientToExpand) ? current : new Set(current).add(clientToExpand));
    if (focusedTask) setSelectedTaskId(focusedTask.id);
  }, [period, routeClient, routeTaskId, summaries, updateQuery, visibleTasks]);

  const totals = React.useMemo(() => filteredSummaries.reduce((result, summary) => ({
    open: result.open + summary.open,
    overdue: result.overdue + summary.overdue,
    completed: result.completed + summary.completed,
    delivered: result.delivered + summary.delivered,
  }), { open: 0, overdue: 0, completed: 0, delivered: 0 }), [filteredSummaries]);

  const toggleExpanded = (key: string) => {
    setExpandedClients(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const assigneeNames = (ids: string[]) => ids
    .map(id => users.find(user => user.id === id)?.name)
    .filter((name): name is string => Boolean(name));

  return (
    <div className={pageShell}>
      <PageHeader
        title={t('Delivery tracker')}
        onboardingTarget="clients-overview"
        meta={<><span>{range.label}</span><span aria-hidden="true">·</span><span>{filteredSummaries.length} {t(filteredSummaries.length === 1 ? 'company shown' : 'companies shown')}</span></>}
        action={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ContextualTutorialLink tutorialId="track-delivery-progress" label={t('How do I track delivery progress?')} />
            {canCreateTasksFromAnywhere(currentUser, rolePermissions) && <Button aria-keyshortcuts="N" onClick={() => setCreateTaskModalOpen(true)}><Plus className="h-4 w-4" />{t('New task')}<ShortcutKey className="ml-1">N</ShortcutKey></Button>}
          </div>
        )}
      />

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-line/70 py-3 text-sm" aria-label={t('Delivery tracker summary')}>
        {[['Open work', totals.open], ['Overdue', totals.overdue], ['Completed', totals.completed], ['Deliverables done', totals.delivered]].map(([label, value]) => <span key={String(label)} className="inline-flex items-baseline gap-1.5"><strong className="calm-number text-base text-ink">{value}</strong><span className="text-muted">{t(String(label))}</span></span>)}
      </div>

      <section className={tableShell} aria-label={t('Delivery tracker')}>
        <div className="border-b border-line bg-inset/70 p-4 sm:p-5">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <h2 id="delivery-tracker-heading" className="font-semibold text-ink">{t('Client work')}</h2>
              <p className="mt-1 text-sm text-muted">{t('Open overdue work carries forward until it is completed.')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedTabs items={PERIOD_TABS.map(tab => ({ ...tab, label: t(tab.label) }))} value={period} onChange={value => { setPeriod(value); setAnchor(new Date()); updateQuery({ period: value === 'week' ? null : value }); }} label={t('Tracker period')} idPrefix="delivery-period" />
              {period !== 'all' && <div className="flex items-center rounded-control bg-surface ring-1 ring-line">
                <button type="button" onClick={() => setAnchor(current => moveDeliveryPeriod(period, current, -1))} className="flex h-11 w-11 items-center justify-center rounded-l-control text-muted hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35" aria-label={t('Previous period')}><ChevronLeft className="h-4 w-4" /></button>
                <button type="button" onClick={() => setAnchor(new Date())} className="min-h-11 border-x border-line px-3 text-sm font-semibold text-ink hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">{t('Today')}</button>
                <button type="button" onClick={() => setAnchor(current => moveDeliveryPeriod(period, current, 1))} className="flex h-11 w-11 items-center justify-center rounded-r-control text-muted hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35" aria-label={t('Next period')}><ChevronRight className="h-4 w-4" /></button>
              </div>}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-end">
            <div className="relative min-w-0 flex-1 lg:max-w-sm">
              <label htmlFor="delivery-tracker-search" className="sr-only">{t('Search delivery tracker')}</label>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                id="delivery-tracker-search"
                data-onboarding-target="delivery-search"
                type="search"
                {...searchInput.inputProps}
                placeholder={t('Search delivery tracker')}
                aria-label={t('Search delivery tracker')}
                className="min-h-11 w-full rounded-control border border-line bg-surface px-10 pr-10 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25"
              />
              {searchInput.value && (
                <button type="button" onClick={() => searchInput.commit('')} aria-label={t('Clear delivery tracker search')} className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink">
                  <X aria-hidden="true" className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2" aria-label={t('Filter tracker status')}>
              {STATUS_FILTERS.map(filter => <button key={filter.id} type="button" aria-pressed={statusFilter === filter.id} onClick={() => setStatusFilter(filter.id)} className={cn('min-h-10 rounded-full border px-3 text-sm font-semibold transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40', statusFilter === filter.id ? 'border-ink bg-ink text-canvas' : 'border-line bg-surface text-muted hover:text-ink')}>{t(filter.label)}</button>)}
            </div>
          </div>
        </div>

        <div className="divide-y divide-line/70">
          {filteredSummaries.map(summary => {
            const expanded = expandedClients.has(deliverySummaryKey(summary));
            const team = assigneeNames(summary.assigneeIds);
            return (
              <article key={deliverySummaryKey(summary)} className="bg-surface">
                <div className="grid gap-4 px-4 py-5 sm:px-5 xl:grid-cols-[minmax(13rem,1.2fr)_minmax(11rem,.9fr)_minmax(11rem,.9fr)_minmax(10rem,.8fr)_auto] xl:items-center">
                  <div className="min-w-0">
                    <div className="flex items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-xs font-semibold text-accent">{summary.clientName.slice(0, 2).toUpperCase()}</span><div className="min-w-0"><h3 data-i18n-skip className="truncate font-semibold text-ink">{summary.clientName}</h3><p className="mt-0.5 text-xs text-muted">{summary.cycle ? formatLocalizedDateRange(summary.cycle.periodStart, summary.cycle.periodEnd, locale) : t('No month in this period')}</p></div></div>
                  </div>
                  <div>
                    <div className="flex flex-wrap gap-1.5"><StatusChip tone={summary.overdue ? 'red' : 'blue'}>{summary.open} {t('open')}</StatusChip>{summary.overdue > 0 && <StatusChip tone="red">{summary.overdue} {t('overdue')}</StatusChip>}{summary.notStarted > 0 && <StatusChip tone="amber">{summary.notStarted} {t(summary.notStarted === 1 ? 'deliverable not started' : 'deliverables not started')}</StatusChip>}<StatusChip tone="emerald">{summary.completed} {t('completed')}</StatusChip></div>
                    <p className="mt-2 text-sm text-muted">{summary.inProgress} {t('in progress')} · {summary.review} {t('in review')}</p>
                  </div>
                  <div>
                    <ProgressBar value={summary.progress} label={t('Work progress')} />
                    <p className="mt-2 text-sm text-muted">{summary.included > 0
                      ? <>{summary.delivered}/{summary.included} {t('deliverables completed')}{summary.completed > 0 && <> · {summary.completed} {t('tasks done')}</>}</>
                      : <>{summary.completed}/{summary.open + summary.completed} {t('tasks completed')}</>}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="inline-flex items-center gap-1.5 text-sm font-medium text-ink"><CalendarDays className="h-4 w-4 text-accent" />{readableDate(summary.nextDeadline, locale, t)}</p>
                    <p className="mt-2 truncate text-sm text-muted"><UsersRound className="mr-1 inline h-3.5 w-3.5" />{team.length ? team.join(', ') : t('No team in this period')}</p>
                  </div>
                  <Button variant="secondary" aria-expanded={expanded} onClick={() => toggleExpanded(deliverySummaryKey(summary))} className="w-full xl:w-auto">{expanded ? t('Hide work') : t('View work')}{expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>
                </div>

                {expanded && (
                  <div className="border-t border-line bg-inset/45 px-4 py-5 sm:px-5">
                    <div className="grid gap-5 xl:grid-cols-2">
                      <section aria-labelledby={`${deliverySummaryKey(summary)}-tasks`}>
                        <h4 id={`${deliverySummaryKey(summary)}-tasks`} className="text-sm font-semibold text-ink">{t('Tasks')}</h4>
                        <div className="mt-3 space-y-2">
                          {summary.tasks.map(task => <button key={task.id} type="button" onClick={() => setSelectedTaskId(task.id)} className="grid w-full gap-2 rounded-control bg-surface px-3 py-3 text-left ring-1 ring-line/70 transition-colors hover:bg-accent-soft/45 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><p data-i18n-skip className="truncate text-sm font-semibold text-ink">{task.title}</p><p className="mt-1 text-xs text-muted">{t(task.serviceType)} · {t('due')} {readableDate(task.dueDate, locale, t)}</p></div><Badge tone={task.isCompleted || task.status === 'Completed' ? 'emerald' : task.status === 'Waiting Approval' ? 'amber' : 'slate'}>{t(task.status)}</Badge></button>)}
                          {summary.tasks.length === 0 && <p className="rounded-control bg-surface px-3 py-4 text-sm text-muted ring-1 ring-line/70">{t('No tasks in this period.')}</p>}
                        </div>
                      </section>
                      <section aria-labelledby={`${deliverySummaryKey(summary)}-deliverables`}>
                        <h4 id={`${deliverySummaryKey(summary)}-deliverables`} className="text-sm font-semibold text-ink">{t('Deliverables')}</h4>
                        <div className="mt-3 space-y-2">
                          {summary.deliverables.map(item => <div key={item.id} className="grid gap-2 rounded-control bg-surface px-3 py-3 ring-1 ring-line/70 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><p data-i18n-skip className="truncate text-sm font-semibold text-ink">{item.title}</p><p className="mt-1 text-xs text-muted">{t('Deliverable')} {item.sequence}{item.deliveredAt ? ` · ${t('completed')} ${readableDate(item.deliveredAt, locale, t)}` : ''}</p></div><StatusChip tone={item.status === 'Delivered' ? 'emerald' : item.status === 'Ready' ? 'amber' : 'slate'}>{t(item.status)}</StatusChip></div>)}
                          {summary.deliverables.length === 0 && <p className="rounded-control bg-surface px-3 py-4 text-sm text-muted ring-1 ring-line/70">{t('No deliverables in this period.')}</p>}
                        </div>
                      </section>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
          {filteredSummaries.length === 0 && <EmptyState title={t('No tracked client work')} description={t(summaries.length === 0 ? 'Companies you work on will appear here.' : 'Try another period or clear the current search and status filters.')} className="m-5" />}
        </div>
      </section>
      <TaskDetailsModal isOpen={Boolean(selectedTask)} task={selectedTask} onClose={closeTask} />
    </div>
  );
};

/** Clients get their own deliveries page; the tracker compares companies and is for the team. */
const DeliveryTrackerPage: React.FC = () => {
  const isClient = useStore(state => state.currentUser?.role === 'Client');
  return isClient ? <ClientDeliveries /> : <DeliveryTracker />;
};

export default DeliveryTrackerPage;
