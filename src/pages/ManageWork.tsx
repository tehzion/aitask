import PmBriefing from '../components/PmBriefing';
import '../lib/pageCopy';
import '../lib/staffWorkflowCopy';
import '../lib/taskStageCopy';
import React from 'react';
import { Navigate, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { canCreateTasksFromAnywhere, canEditTask, canManageServiceCycles, getClientKey, getOwnedPortfolioClientKeys, getVisibleTasks, isBossKoo, isDepartmentScopedUser } from '../lib/access';
import { buildManageWork, defaultManageTab, filterManageTasks, MANAGE_TAB_ORDER, summarizeManageClients, summarizeManageTeam, type ManageTabId } from '../lib/manageWork';
import { isTaskAtRisk } from '../lib/taskRisk';
import { isOpenWithoutDueDate, isTaskOverdue } from '../lib/taskReporting';
import { buildAttentionDigest } from '../lib/attentionDigest';
import NextMonthPlansPanel from '../components/NextMonthPlansPanel';
import { Button, PageHeader, SegmentedTabs, Surface } from '../components/ui';
import { pageShell, inputBase } from '../components/uiTokens';
import { useI18n } from '../components/I18nProvider';
import { useLocalToday } from '../hooks/useLocalToday';
import StaffWorkItem from '../components/StaffWorkItem';
import StaffTaskFocus from '../components/StaffTaskFocus';
import TaskDetailsModal from '../components/TaskDetailsModal';
import UnavailableWork from '../components/UnavailableWork';
import BulkManageBar from '../components/BulkManageBar';
import AttentionDigest from '../components/AttentionDigest';
import BulkApprovePanel from '../components/BulkApprovePanel';
import BackendFreshness from '../components/BackendFreshness';
import ReadyToDeliverPanel from '../components/ReadyToDeliverPanel';
import { getReadyDeliveries } from '../lib/readyToDeliver';
import RecordClientApproval from '../components/RecordClientApproval';
import { hasClientAccount } from '../lib/clientMessages';
import PastProjects from '../components/PastProjects';
import { buildPastProjects } from '../lib/pastWork';
import { CLIENT_REMINDER_COOLDOWN_MS, CLIENT_REVIEW_FOLLOW_UP_DAYS, daysWaitingForClient, lastClientReminderAt } from '../lib/clientReviewFollowUp';
import { isServiceClientInScope } from '../store';
import type { Task } from '../types';

/** Past work groups finished projects; it is a page view, not a task stage, so it stays out of buildManageWork. */
type PageTabId = ManageTabId | 'past';

const TAB_LABEL: Record<PageTabId, string> = {
  active: 'Active',
  review: 'Needs my review',
  waiting: 'With reviewer',
  revision: 'In revision',
  client: 'With client',
  completed: 'Completed',
  cancelled: 'Cancelled',
  past: 'Past work',
};

const TAB_EMPTY: Record<ManageTabId, string> = {
  active: 'No active work right now.',
  review: 'Nothing is waiting for your decision.',
  waiting: 'Nothing is waiting on another reviewer.',
  revision: 'No work is in revision.',
  client: 'No delivery is waiting on a client.',
  completed: 'No finished work yet.',
  cancelled: 'No cancelled work.',
};

/**
 * Manage work: a Fiverr-style "manage orders" hub for Project Managers and
 * department leads. One list split by what each task needs next, order-style
 * cards with their quick actions, and the clients and people behind the work.
 */
const ManageWork: React.FC = () => {
  const { t } = useI18n();
  const today = useLocalToday();
  const [searchParams, setSearchParams] = useSearchParams();
  const { tasks, currentUser, users, rolePermissions, clients, projects, deliverables, setCreateTaskModalOpen, remindClientReview, notifications, commitPendingMutation } = useStore(useShallow(state => ({
    tasks: state.tasks, currentUser: state.currentUser, users: state.users, rolePermissions: state.rolePermissions,
    clients: state.clients, projects: state.projects, deliverables: state.deliverables, setCreateTaskModalOpen: state.setCreateTaskModalOpen,
    remindClientReview: state.remindClientReview, notifications: state.notifications, commitPendingMutation: state.commitPendingMutation,
  })));
  const [reminderNotice, setReminderNotice] = React.useState<{ taskId: string; text: string } | null>(null);
  const location = useLocation();
  const navigationType = useNavigationType();
  const [query, setQuery] = React.useState(() => searchParams.get('q') || '');
  const [selecting, setSelecting] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [fullEditorOpen, setFullEditorOpen] = React.useState(false);

  const scope = React.useMemo(() => ({ clients, projects, users }), [clients, projects, users]);
  // Boss Koo can open one Project Manager's portfolio from the dashboard (?owner=).
  const ownerId = isBossKoo(currentUser) ? searchParams.get('owner') : null;
  const owner = ownerId ? users.find(member => member.id === ownerId) : undefined;
  const visible = React.useMemo(() => {
    const all = getVisibleTasks(currentUser, tasks, rolePermissions, scope);
    if (!owner) return all;
    const keys = getOwnedPortfolioClientKeys(owner, scope);
    return all.filter(task => task.createdBy === owner.id || keys.has(getClientKey(task.clientName)));
  }, [currentUser, owner, rolePermissions, scope, tasks]);
  const work = React.useMemo(
    () => buildManageWork(visible, { user: currentUser, users, roles: rolePermissions, scope, now: new Date(Math.max(Date.now(), today.getTime())) }),
    [currentUser, rolePermissions, scope, today, users, visible],
  );

  // Looking back over finished projects is the PM's (and Boss Koo's) job; HODs keep the stage tabs.
  const canSeePast = Boolean(currentUser && (isBossKoo(currentUser) || currentUser.role === 'Project Manager'));
  const tabOrder: PageTabId[] = canSeePast ? [...MANAGE_TAB_ORDER, 'past'] : MANAGE_TAB_ORDER;
  const pastCount = React.useMemo(() => (canSeePast ? buildPastProjects(visible, projects).length : 0), [canSeePast, projects, visible]);
  const requestedTab = searchParams.get('tab') as PageTabId | null;
  const tab: PageTabId = requestedTab && tabOrder.includes(requestedTab) ? requestedTab : defaultManageTab(work.counts);
  const isPast = tab === 'past';
  // The stage lists, filters and bulk actions only apply to the task stage tabs.
  const stageTasks = React.useMemo(() => (tab === 'past' ? [] : work.byTab[tab]), [tab, work.byTab]);
  const now = React.useMemo(() => new Date(Math.max(Date.now(), today.getTime())), [today]);
  const filter = searchParams.get('filter');
  const riskOnly = filter === 'risk';
  const overdueOnly = filter === 'overdue';
  const noDueOnly = filter === 'nodue';
  const atRiskCount = React.useMemo(() => stageTasks.filter(task => isTaskAtRisk(task, now)).length, [now, stageTasks]);
  const overdueCount = React.useMemo(() => stageTasks.filter(task => isTaskOverdue(task, now)).length, [now, stageTasks]);
  // On the review tab the same few reviews are the list itself, so they are not named twice.
  const digest = React.useMemo(() => buildAttentionDigest(work, now, 3, tab === 'review' ? work.byTab.review : []), [now, tab, work]);
  const shown = React.useMemo(() => {
    const matching = filterManageTasks(stageTasks, query, users);
    if (riskOnly) return matching.filter(task => isTaskAtRisk(task, now));
    if (overdueOnly) return matching.filter(task => isTaskOverdue(task, now));
    if (noDueOnly) return matching.filter(isOpenWithoutDueDate);
    return matching;
  }, [noDueOnly, now, overdueOnly, query, riskOnly, stageTasks, users]);
  const noDueCount = React.useMemo(() => stageTasks.filter(isOpenWithoutDueDate).length, [stageTasks]);
  // Delivering to the client is the PM's step, so HODs do not get this list.
  const readyToDeliver = React.useMemo(() => {
    if (!currentUser || !(isBossKoo(currentUser) || currentUser.role === 'Project Manager')) return [];
    const ownerKeys = owner ? getOwnedPortfolioClientKeys(owner, scope) : null;
    const state = useStore.getState();
    return getReadyDeliveries(deliverables, item => (
      ownerKeys ? ownerKeys.has(getClientKey(item.clientName)) : isServiceClientInScope(state, item.clientId)
    ), now);
  }, [currentUser, deliverables, now, owner, scope]);
  // A link that names a list lands on that list: the summaries above it can fill two phone screens.
  // (Changing the tab or closing a task replaces the address, so neither moves the page.)
  const jumpTo = location.hash === '#ready-to-deliver' ? 'ready-to-deliver'
    : navigationType === 'PUSH' && searchParams.has('tab') && !searchParams.has('taskId') ? 'manage-work-stages' : null;
  const hasTarget = jumpTo !== 'ready-to-deliver' || readyToDeliver.length > 0;
  React.useEffect(() => {
    if (!jumpTo || !hasTarget) return;
    // The shell puts a newly opened page back to the top one frame after it opens, so wait until that is done.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => document.getElementById(jumpTo)?.scrollIntoView({ block: 'start' }));
    });
    return () => cancelAnimationFrame(frame);
  }, [hasTarget, jumpTo, location.key]);
  const remind = async (task: Task) => {
    const result = remindClientReview(task.id);
    if (!result.ok) { setReminderNotice({ taskId: task.id, text: t(result.error || 'Unable to remind the client.') }); return; }
    setReminderNotice({ taskId: task.id, text: t('Sending…') });
    // Say it was sent only once the server has saved it.
    const saved = await commitPendingMutation();
    setReminderNotice({ taskId: task.id, text: saved.ok ? t('Reminder sent to the client.') : t(saved.error || 'The reminder was not sent. Try again.') });
  };
  const clientRows = React.useMemo(() => summarizeManageClients(visible), [visible]);
  const teamRows = React.useMemo(() => summarizeManageTeam(visible, users, new Date(Math.max(Date.now(), today.getTime()))), [today, users, visible]);

  // Finished and cancelled work has nothing left to reschedule or reassign.
  const canBulk = tab === 'active' || tab === 'review' || tab === 'waiting' || tab === 'revision';

  const taskId = searchParams.get('taskId');
  const selectedTask = taskId ? visible.find(task => task.id === taskId) || null : null;
  const setParam = (key: string, value?: string) => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });

  // The hub is for people who manage work; everyone else keeps their own home.
  if (!currentUser || !(isBossKoo(currentUser) || currentUser.role === 'Project Manager' || isDepartmentScopedUser(currentUser, rolePermissions))) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className={`${pageShell} max-w-6xl`}>
      <PageHeader
        compact
        onboardingTarget="dashboard-overview"
        title={t('Manage work')}
        action={(
          <div className="flex flex-wrap items-center gap-2.5">
            <BackendFreshness />
            {canCreateTasksFromAnywhere(currentUser, rolePermissions) && (
              <Button onClick={() => setCreateTaskModalOpen(true)}><Plus aria-hidden="true" className="mr-1.5 h-4 w-4" />{t('New task')}</Button>
            )}
          </div>
        )}
      />

      {currentUser.role === 'Project Manager' && !currentUser.isSuperAdmin && <PmBriefing />}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section aria-labelledby="manage-work-list" className="min-w-0 space-y-4">
          <h2 id="manage-work-list" className="sr-only">{t('Work list')}</h2>
          <AttentionDigest digest={digest} readyToDeliver={readyToDeliver.length} userId={currentUser.id} now={now} onOpen={id => setParam('taskId', id)} />
          <ReadyToDeliverPanel key={jumpTo === 'ready-to-deliver' ? location.key : 'ready'} open={jumpTo === 'ready-to-deliver'} items={readyToDeliver} canDeliver={canManageServiceCycles(currentUser, rolePermissions)} />
          <NextMonthPlansPanel />
          <div id="manage-work-stages" className="scroll-mt-4"><SegmentedTabs<PageTabId>
            items={tabOrder.map(id => ({ id, label: t(TAB_LABEL[id]), count: id === 'past' ? pastCount : work.counts[id] }))}
            value={tab}
            onChange={id => setParam('tab', id)}
            label={t('Work by stage')}
            idPrefix="manage-work"
            panelId="manage-work-panel"
            variant="underline"
          /></div>
          {owner && (
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted" data-testid="manage-owner-filter">
              <span>{t('Showing the work of')} <strong className="font-semibold text-ink" data-i18n-skip>{owner.name}</strong></span>
              <button type="button" onClick={() => setParam('owner')} className="min-h-9 rounded-full border border-line px-3 text-sm font-medium text-ink transition-colors hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">{t('Show everyone')}</button>
            </p>
          )}
          <label className="relative block">
            <span className="sr-only">{t('Search task, company or person')}</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t('Search task, company or person')}
              className={`${inputBase} w-full pl-9`}
            />
          </label>

          {canBulk && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={selecting}
                onClick={() => { setSelecting(value => !value); setSelected(new Set()); }}
                className={`min-h-9 rounded-full border px-3 text-sm font-medium transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 ${selecting ? 'border-accent bg-accent/10 text-ink' : 'border-line text-muted hover:bg-inset'}`}
              >
                {t('Select tasks')}
              </button>
            </div>
          )}
          {canBulk && selecting && <BulkManageBar tasks={shown.slice(0, 50)} selected={selected} onSelectedChange={setSelected} onDone={() => { setSelecting(false); setSelected(new Set()); }} />}
          {(atRiskCount > 0 || riskOnly || overdueCount > 0 || overdueOnly || noDueCount > 0 || noDueOnly) && (
            <div className="flex flex-wrap gap-2">
              {(noDueCount > 0 || noDueOnly) && (
                <button
                  type="button"
                  aria-pressed={noDueOnly}
                  onClick={() => setParam('filter', noDueOnly ? undefined : 'nodue')}
                  className={`min-h-9 rounded-full border px-3 text-sm font-medium transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 ${noDueOnly ? 'border-accent bg-accent/10 text-ink' : 'border-line text-muted hover:bg-inset'}`}
                >
                  {t('Show only work without a due date')} ({noDueCount})
                </button>
              )}
              {(overdueCount > 0 || overdueOnly) && (
                <button
                  type="button"
                  aria-pressed={overdueOnly}
                  onClick={() => setParam('filter', overdueOnly ? undefined : 'overdue')}
                  className={`min-h-9 rounded-full border px-3 text-sm font-medium transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 ${overdueOnly ? 'border-red-500 bg-red-50 text-red-900' : 'border-line text-muted hover:bg-inset'}`}
                >
                  {t('Show only overdue work')} ({overdueCount})
                </button>
              )}
              {(atRiskCount > 0 || riskOnly) && (
                <button
                  type="button"
                  aria-pressed={riskOnly}
                  onClick={() => setParam('filter', riskOnly ? undefined : 'risk')}
                  className={`min-h-9 rounded-full border px-3 text-sm font-medium transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 ${riskOnly ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-line text-muted hover:bg-inset'}`}
                >
                  {t('Show only at-risk work')} ({atRiskCount})
                </button>
              )}
            </div>
          )}

          {tab === 'review' && !query.trim() && !overdueOnly && !riskOnly && !owner && <><BulkApprovePanel tasks={work.byTab.review} /><BulkApprovePanel tasks={work.byTab.review} target="Completed" /></>}
          {taskId && !selectedTask && <UnavailableWork onDismiss={() => setParam('taskId')} />}
          {isPast ? (
            <PastProjects tasks={visible} projects={projects} users={users} query={query} now={now} onOpenTask={id => setParam('taskId', id)} />
          ) : <>
          <Surface as="div" id="manage-work-panel" role="tabpanel" aria-labelledby={`manage-work-tab-${tab}`} tabIndex={0} className="overflow-hidden divide-y divide-line/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
            {shown.slice(0, 50).map(task => {
              const item = <StaffWorkItem key={task.id} task={task} allTasks={visible} users={users} onOpen={entry => setParam('taskId', entry.id)} />;
              const canRemind = tab === 'client' && task.visibility === 'client-visible' && (isBossKoo(currentUser) || currentUser.role === 'Project Manager') && hasClientAccount(users, task);
              const card = tab === 'client' ? (
                <div key={task.id}>
                  {item}
                  <div className="flex flex-wrap items-center gap-3 px-5 pb-3 text-xs">
                    <span className={daysWaitingForClient(task, now) >= CLIENT_REVIEW_FOLLOW_UP_DAYS ? 'font-medium text-amber-700' : 'text-muted'}>
                      {t('ui.waitingOnClientDays', { count: daysWaitingForClient(task, now) })}
                    </span>
                    {canRemind && (() => {
                      const last = lastClientReminderAt(task.id, notifications);
                      const remindedToday = last !== undefined && now.getTime() - last < CLIENT_REMINDER_COOLDOWN_MS;
                      return (
                        <button
                          type="button"
                          disabled={remindedToday}
                          onClick={() => { void remind(task); }}
                          className="min-h-9 rounded-full border border-line px-3 font-medium text-ink transition-colors hover:bg-inset disabled:cursor-not-allowed disabled:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                        >
                          {remindedToday ? t('Reminded today') : t('Remind client')}
                        </button>
                      );
                    })()}
                    {reminderNotice?.taskId === task.id && <span role="status" className="text-muted">{reminderNotice.text}</span>}
                    <RecordClientApproval task={task} className="basis-full" />
                  </div>
                </div>
              ) : item;
              if (!selecting) return card;
              return (
                <div key={task.id} className="flex items-stretch">
                  <label className="flex min-w-11 shrink-0 items-center justify-center pl-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={selected.has(task.id)}
                      aria-label={`${t('Select')}: ${task.title}`}
                      onChange={() => setSelected(current => { const next = new Set(current); if (next.has(task.id)) next.delete(task.id); else next.add(task.id); return next; })}
                    />
                  </label>
                  <div className="min-w-0 flex-1">{card}</div>
                </div>
              );
            })}
            {shown.length === 0 && (
              <p className="px-5 py-14 text-center text-sm text-muted">{query.trim() ? t('No work matches your search.') : t(TAB_EMPTY[tab as ManageTabId])}</p>
            )}
          </Surface>
          {shown.length > 50 && <p className="text-center text-xs text-muted">{t('Showing the first 50. Search to narrow the list.')}</p>}
          </>}
        </section>

        <aside aria-label={t('Companies and team')} className="space-y-4">
          <Surface className="p-4">
            <h2 className="text-sm font-semibold text-ink">{t('Companies')}</h2>
            {clientRows.length === 0 ? <p className="mt-2 text-sm text-muted">{t('No client work yet.')}</p> : (
              <ul className="mt-2 divide-y divide-line/60">
                {clientRows.map(row => (
                  <li key={row.clientName} className="flex items-start justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span data-i18n-skip className="block truncate font-medium text-ink">{row.clientName}</span>
                      <span className="text-xs text-muted">{t('ui.openCount', { count: row.open })}{row.waitingOnClient > 0 ? ` · ${t('ui.waitingOnClientCount', { count: row.waitingOnClient })}` : ''}</span>
                    </span>
                    {row.ratingAverage !== undefined && <span className="shrink-0 text-xs font-medium text-amber-700"><span aria-hidden="true">★</span> {row.ratingAverage.toFixed(1)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Surface>
          <Surface className="p-4">
            <h2 className="text-sm font-semibold text-ink">{t('Team')}</h2>
            {teamRows.length === 0 ? <p className="mt-2 text-sm text-muted">{t('No team work yet.')}</p> : (
              <ul className="mt-2 divide-y divide-line/60">
                {teamRows.map(row => (
                  <li key={row.userId} className="py-2 text-sm">
                    <button
                      type="button"
                      onClick={() => { setQuery(row.name); setParam('tab', 'active'); }}
                      aria-label={`${t('Show work for')} ${row.name}`}
                      className="flex w-full items-start justify-between gap-3 rounded-control text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                    >
                      <span className="min-w-0">
                        <span data-i18n-skip className="block truncate font-medium text-ink">{row.name}</span>
                        <span className="block text-xs text-muted">
                          {t('ui.openCount', { count: row.open })}
                          {row.effortHours > 0 && <> ({t('record.hours', { hours: row.effortHours })})</>}
                          {row.overdue > 0 && <> · <span className="font-medium text-red-700">{t('ui.overdueCount', { count: row.overdue })}</span></>}
                          {row.atRisk > 0 && <> · <span className="font-medium text-amber-700">{t('ui.atRiskCount', { count: row.atRisk })}</span></>}
                        </span>
                        <span className="block text-xs text-muted">
                          {row.finished === 0 ? t('Nothing finished yet') : <>{row.onTimePercent === undefined ? t('No due dates') : t('ui.onTimePercent', { percent: row.onTimePercent })} · {t('ui.finishedCount', { count: row.finished })}</>}
                          {row.acceptanceHours !== undefined && <> · {row.acceptanceHours >= 48 ? t('ui.acceptsInDays', { days: Math.round(row.acceptanceHours / 24) }) : t('ui.acceptsInHours', { hours: row.acceptanceHours })}</>}
                        </span>
                      </span>
                      {row.ratingAverage !== undefined && <span className="shrink-0 text-xs font-medium text-amber-700"><span aria-hidden="true">★</span> {row.ratingAverage.toFixed(1)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Surface>
        </aside>
      </div>

      <StaffTaskFocus
        isOpen={Boolean(selectedTask) && !fullEditorOpen}
        task={selectedTask}
        onClose={() => setParam('taskId')}
        onOpenFullEditor={() => setFullEditorOpen(true)}
      />
      <TaskDetailsModal
        isOpen={Boolean(selectedTask) && fullEditorOpen && canEditTask(currentUser, selectedTask, rolePermissions, { clients, projects })}
        task={selectedTask}
        onClose={() => { setFullEditorOpen(false); setParam('taskId'); }}
      />
    </div>
  );
};

export default ManageWork;
