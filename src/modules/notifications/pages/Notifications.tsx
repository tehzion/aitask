import { FinanceBriefing } from '../../../components/FinanceBriefing';
import { isMemberInDepartment } from '../../../lib/departments';
import PmBriefing from '../../../components/PmBriefing';
import '../../../lib/pageCopy';
import { notificationCategoryLabel, presentNotification } from '../services/notificationPresentation';
import SystemMessage from '../../../components/SystemMessage';
import '../../../lib/staffWorkflowCopy';
import React from 'react';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock3,
  ExternalLink,
  FileCheck2,
  Info,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  UserRoundPlus,
} from 'lucide-react';
import { Badge, Button, PageHeader } from '../../../components/ui';
import type { LayoutOutletContext } from '../../../components/Layout';
import { cardBase, inputBase, pageShell } from '../../../components/uiTokens';
import { canAccessPath, canViewServicePrices, getVisibleTasks, isNotificationReadByUser } from '../../../lib/access';
import { Link } from 'react-router-dom';
import { isAwaitingMyInternalReview } from '../../../lib/taskWorkflowAccess';
import { isTaskAssignee } from '../../../lib/taskAssignees';
import { useLocalToday } from '../../../hooks/useLocalToday';
import { isTaskOverdue, isTaskOpen } from '../../../lib/taskReporting';
import { getClientDeliveryStage, isAwaitingClientReview } from '../../../lib/clientPortal';
import { findClientDelivery } from '../../../lib/clientDeliveries';
import { useClientDeliveries } from '../../../hooks/useClientDeliveries';
import { useClientNotificationText } from '../../../hooks/useClientNotificationText';
import {
  groupNotifications,
  isActionNotification,
  mergeNotificationPages,
  NOTIFICATION_CATEGORIES,
  sectionNotificationGroups,
  type NotificationGroup,
} from '../services/notificationCenter';
import { loadNotificationFeedPage } from '../services/notificationFeed';
import { notificationRouteToPath } from '../../../lib/security';
import { cn } from '../../../lib/utils';
import { formatLocalizedDistanceToNow } from '../../../lib/relativeTime';
import { useI18n } from '../../../components/I18nProvider';
import { useStore } from '../../../store';
import type { AppNotification, NotificationCategory, NotificationCursor, Task } from '../../../types';
import { ListSkeleton } from '../../../components/PageSkeleton';

type NotificationTab = 'all' | 'unread' | 'action';

const categoryIcon = (category: NotificationCategory) => {
  switch (category) {
    case 'assignment': return UserRoundPlus;
    case 'deadline': return Clock3;
    case 'review': return FileCheck2;
    case 'feedback': return MessageSquareText;
    case 'account': return ShieldCheck;
    case 'status': return Info;
    default: return Bell;
  }
};

const categoryTone: Record<NotificationCategory, string> = {
  assignment: 'bg-blue-50 text-blue-700',
  deadline: 'bg-amber-50 text-amber-700',
  review: 'bg-accent-soft text-accent',
  feedback: 'bg-cyan-50 text-cyan-700',
  account: 'bg-slate-100 text-slate-700',
  status: 'bg-emerald-50 text-emerald-700',
  system: 'bg-slate-100 text-slate-600',
};

const updateReadState = (
  notifications: AppNotification[],
  ids: string[],
  userId: string,
  isRead: boolean,
) => {
  const selected = new Set(ids);
  return notifications.map(notification => {
    if (!selected.has(notification.id)) return notification;
    const current = notification.readByUserIds || [];
    // isNotificationReadByUser checks unreadByUserIds first, so the mirror must
    // clear it too or the row keeps rendering as unread after a successful read.
    const unread = notification.unreadByUserIds || [];
    return {
      ...notification,
      isRead: isRead ? notification.isRead : false,
      readByUserIds: isRead
        ? Array.from(new Set([...current, userId]))
        : current.filter(id => id !== userId),
      unreadByUserIds: isRead
        ? unread.filter(id => id !== userId)
        : Array.from(new Set([...unread, userId])),
    };
  });
};

const Notifications: React.FC = () => {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const { notificationReadActions } = useOutletContext<LayoutOutletContext>();
  const currentUser = useStore(state => state.currentUser);
  const previewNotifications = useStore(state => state.notifications);
  const notificationUnreadCount = useStore(state => state.notificationUnreadCount);
  const workspaceVersion = useStore(state => state.backend.workspaceVersion);
  const tasks = useStore(state => state.tasks);
  const clients = useStore(state => state.clients);
  const projects = useStore(state => state.projects);
  const clientDeliveries = useClientDeliveries();
  const forClient = useClientNotificationText();
  const permissions = useStore(state => state.rolePermissions);
  const [openWorkOnly, setOpenWorkOnly] = React.useState(false);
  const users=useStore(state=>state.users);
  const today=useLocalToday();
  const visibleTasks = React.useMemo(() => getVisibleTasks(currentUser, tasks, permissions, { clients, projects }), [currentUser, tasks, permissions, clients, projects]);
  const taskMap = React.useMemo(() => new Map(visibleTasks.map(task => [task.id, task])), [visibleTasks]);
  const [tab, setTab] = React.useState<NotificationTab>('all');
  const [category, setCategory] = React.useState<NotificationCategory | ''>('');
  const [searchParams] = useSearchParams();
  const routeSearch = searchParams.get('search') || '';
  const search = React.useDeferredValue(routeSearch.trim());
  const [items, setItems] = React.useState<AppNotification[]>([]);
  const [nextCursor, setNextCursor] = React.useState<NotificationCursor>();
  const [isLoading, setIsLoading] = React.useState(true);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [error, setError] = React.useState('');
  const [expandedGroups, setExpandedGroups] = React.useState<Set<string>>(new Set());
  const [refreshToken, setRefreshToken] = React.useState(0);
  const queryKeyRef = React.useRef('');
  const generationRef = React.useRef(0);

  const queryKey = `${currentUser?.id || ''}:${tab}:${category}:${search}`;

  React.useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    const generation = ++generationRef.current;
    setIsLoadingMore(false);
    const queryChanged = queryKeyRef.current !== queryKey;
    queryKeyRef.current = queryKey;
    if (queryChanged) {
      setItems([]);
      setNextCursor(undefined);
      setExpandedGroups(new Set());
    }
    setIsLoading(queryChanged || items.length === 0);
    setError('');

    void loadNotificationFeedPage(currentUser, previewNotifications, {
      limit: 50,
      unreadOnly: tab !== 'all',
      category: category || undefined,
      search,
    }).then(page => {
      if (cancelled || generation !== generationRef.current) return;
      const resetList = queryChanged || tab !== 'all';
      setItems(current => resetList
        ? page.items
        : mergeNotificationPages(current, page.items));
      setNextCursor(current => resetList || !current ? page.nextCursor : current);
      useStore.setState({ notificationUnreadCount: page.unreadCount });
    }).catch(loadError => {
      if (!cancelled) setError(loadError instanceof Error ? t(loadError.message) : t('Unable to load notifications.'));
    }).finally(() => {
      if (!cancelled) setIsLoading(false);
    });

    return () => { cancelled = true; generationRef.current += 1; };
  // Keep loaded history while polling refreshes the first page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, queryKey, workspaceVersion, previewNotifications.length, refreshToken]);

  if (!currentUser) return null;
  // For a client, a delivery waiting on their decision is still open work.
  const reviewTasks=visibleTasks.filter(task=>isAwaitingMyInternalReview(currentUser,task,users,permissions,{clients,projects}));
  const lateTasks=visibleTasks.filter(task=>isTaskAssignee(task,currentUser.id) && isTaskOverdue(task,today));
  const awaitsViewer = (task: Task) => currentUser.role === 'Client' && isAwaitingClientReview(task);
  const isOpenForViewer = (task: Task) => {
    const item = currentUser.role === 'Client' ? findClientDelivery(clientDeliveries, task.id) : undefined;
    return item ? !['delivered', 'cancelled'].includes(getClientDeliveryStage(item)) : isTaskOpen(task) || awaitsViewer(task);
  };

  const viewItems = tab === 'action' ? items.filter(isActionNotification) : items;
  const groups = groupNotifications(openWorkOnly ? viewItems.filter(item => item.route.page === 'tasks' && item.route.entityId && taskMap.has(item.route.entityId) && isOpenForViewer(taskMap.get(item.route.entityId)!)) : viewItems, currentUser);
  const sections = sectionNotificationGroups(groups);
  const displayedUnreadCount = notificationUnreadCount;

  const loadMore = async () => {
    if (!nextCursor || isLoadingMore) return;
    const generation = generationRef.current;
    setIsLoadingMore(true);
    setError('');
    try {
      const page = await loadNotificationFeedPage(currentUser, previewNotifications, {
        limit: 50,
        cursor: nextCursor,
        unreadOnly: tab !== 'all',
        category: category || undefined,
        search,
      });
      if (generation !== generationRef.current) return;
      setItems(current => mergeNotificationPages(current, page.items));
      setNextCursor(page.nextCursor);
      useStore.setState({ notificationUnreadCount: page.unreadCount });
    } catch (loadError) {
      if (generation === generationRef.current) setError(loadError instanceof Error ? t(loadError.message) : t('Unable to load more notifications.'));
    } finally {
      if (generation === generationRef.current) setIsLoadingMore(false);
    }
  };

  const applyRead = async (ids: string[], isRead: boolean) => {
    const generation = generationRef.current;
    const saved = isRead
      ? await notificationReadActions.markRead(ids)
      : await notificationReadActions.markUnread(ids);
    if (saved && generation === generationRef.current) {
      setItems(current => {
        const updated = updateReadState(current, ids, currentUser.id, isRead);
        return tab !== 'all' && isRead
          ? updated.filter(notification => !ids.includes(notification.id))
          : updated;
      });
    }
    return saved;
  };

  const markAllRead = async () => {
    const generation = generationRef.current;
    const saved = await notificationReadActions.markAllRead();
    if (!saved || generation !== generationRef.current) return;
    setItems(current => tab !== 'all'
      ? []
      : updateReadState(current, current.map(item => item.id), currentUser.id, true));
  };

  const viewGroup = (group: NotificationGroup) => {
    const unreadIds = group.notifications
      .filter(notification => !isNotificationReadByUser(currentUser, notification))
      .map(notification => notification.id);
    if (unreadIds.length > 0) void applyRead(unreadIds, true);
    navigate(notificationRouteToPath(group.latest.route));
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroups(current => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  return (
    <div className={pageShell}>
      <PageHeader
        title={t('notifications.title')}
        onboardingTarget="notifications-overview"
        action={displayedUnreadCount > 0 ? (
          <Button aria-busy={notificationReadActions.isUpdating}
            variant="secondary"
            onClick={() => void markAllRead()}
            disabled={notificationReadActions.isUpdating}
          >
            <CheckCheck className="h-4 w-4" />
            {notificationReadActions.isUpdating ? t('Saving...') : t('Mark all read')}
          </Button>
        ) : undefined}
      />

      {currentUser.role!=='Client' && <section aria-label={t('Action centre')} className="mb-4 space-y-3">
        <h2 className="font-semibold">{t('Action centre')}</h2>
        {canAccessPath(currentUser,'/tasks',permissions) && <div className="grid items-start gap-3 sm:grid-cols-2">
          {([[t('Needs your review'),reviewTasks],[t('My overdue assignments'),lateTasks]] as [string,Task[]][]).map(([label,list])=>
            <details className={cn(cardBase,'p-4')} key={label}>
              <summary className="cursor-pointer font-semibold">{label} · {list.length}</summary>
              <div className="max-h-72 overflow-auto">
                {list.length?list.map(task=><Link key={task.id} className="block break-words border-t border-line py-3 text-sm hover:underline" data-i18n-skip to={'/tasks?taskId='+encodeURIComponent(task.id)}>{task.title} · {task.clientName} · {task.dueDate || '—'}</Link>):<p>{t('No matching records.')}</p>}
              </div>
            </details>)}
        </div>}
      {currentUser.role === 'Project Manager' && !currentUser.isSuperAdmin && <PmBriefing inbox />}
      {(currentUser.isSuperAdmin || (currentUser.role==='Staff' && isMemberInDepartment(currentUser,'Account & Finance'))) &&
        canAccessPath(currentUser,'/reports',permissions) && canViewServicePrices(currentUser,permissions) && <FinanceBriefing inbox />}
      </section>}
      <section className={cn(cardBase, 'overflow-hidden')} aria-label={t('Notification center')}>
        <div className="border-b border-slate-200 p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="inline-flex w-full rounded-lg bg-slate-100 p-1 sm:w-auto" aria-label={t('Notification view')}>
              {(['all', 'unread', 'action'] as NotificationTab[]).map(value => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTab(value)}
                  className={cn(
                    'min-h-9 flex-1 rounded-md px-4 text-sm font-semibold capitalize transition-colors sm:flex-none',
                    tab === value ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-500 hover:text-slate-800',
                  )}
                  aria-pressed={tab === value}
                >
                  {t(value === 'unread' ? 'Unread' : value === 'action' ? 'Needs action' : 'All')}{value === 'unread' && displayedUnreadCount > 0 ? ` (${displayedUnreadCount})` : ''}
                </button>
              ))}
            </div>

            <label className="inline-flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={openWorkOnly} onChange={event => setOpenWorkOnly(event.target.checked)} />{t('Open work only')}</label>
            <select
              value={category}
              onChange={event => setCategory(event.target.value as NotificationCategory | '')}
              className={cn(inputBase, 'min-h-10 py-2.5 lg:w-48')}
              aria-label={t('Filter notification category')}
            >
              <option value="">{t('All categories')}</option>
              {NOTIFICATION_CATEGORIES.map(value => (
                <option key={value} value={value}>{notificationCategoryLabel(value, locale)}</option>
              ))}
            </select>
          </div>
        </div>

        <p className="border-b border-line px-4 py-3 text-sm text-muted">{t('Read marks an update as seen. It does not complete the linked task.')}{openWorkOnly && <> {t('Showing open tasks from loaded updates. Load more to check older work.')}</>}</p>

        <div aria-live="polite" className="sr-only">
          {isLoading ? t('Loading notifications.') : t(groups.length === 1 ? 'ui.notificationGroupLoaded' : 'ui.notificationGroupsLoaded', { count: groups.length })}
        </div>

        {notificationReadActions.error && <p className="m-4 rounded-control bg-red-50 p-4 text-sm text-red-800" role="alert"><SystemMessage message={notificationReadActions.error} /></p>}
        {error && (
          <div className="m-4 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-800" role="alert">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{t('Notifications could not be refreshed')}</p>
              <p className="mt-0.5 text-sm"><SystemMessage message={error} /></p>
            </div>
            <button type="button" onClick={() => setRefreshToken(value => value + 1)} className="rounded-md p-1.5 hover:bg-red-100" aria-label={t('Retry loading notifications')}>
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        )}

        {isLoading && items.length === 0 ? (
          <ListSkeleton />
        ) : groups.length === 0 ? (
          <div className="flex min-h-64 flex-col items-center justify-center px-6 text-center">
            <h2 className="text-base font-semibold text-ink">{tab === 'action' ? t('Nothing needs your action') : tab === 'unread' ? t('No unread notifications') : t('No notifications found')}</h2>
            <p className="mt-1 max-w-sm text-sm leading-6 text-muted">
              {tab === 'action'
                ? t('Reviews, deadlines and requests that need a decision from you will appear here.')
                : tab === 'unread'
                ? t('You are all caught up. New assignments, deadlines, and reviews will appear here.')
                : t('Try another category or search, or switch back to All.')}
            </p>
          </div>
        ) : (
          <div>
            {(['Today', 'Yesterday', 'Earlier'] as const).map(section => (
              sections[section].length > 0 && (
                <section key={section} aria-labelledby={`notification-section-${section.toLowerCase()}`}>
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 sm:px-5">
                    <h2 id={`notification-section-${section.toLowerCase()}`} className="text-xs font-semibold text-slate-500">{t(section)}</h2>
                  </div>
                  {sections[section].map(group => {
                    const Icon = categoryIcon(group.category);
                    const expanded = expandedGroups.has(group.id);
                    const groupIds = group.notifications.map(notification => notification.id);
                    const allRead = group.unreadCount === 0;
                    return (
                      <article key={`${group.id}:${group.latest.id}`} className={cn('relative border-b border-slate-100 last:border-b-0', !allRead && 'bg-blue-50/30')}>
                        {/* Unread is a small dot, not a side stripe. */}
                        {!allRead && <span aria-hidden="true" className="absolute left-1.5 top-6 h-2 w-2 rounded-full bg-brand" />}
                        <div className="flex flex-col gap-3 px-4 py-4 sm:px-5 lg:flex-row lg:items-start">
                          <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-control', categoryTone[group.category])}>
                            <Icon className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className={cn('text-sm text-slate-950', allRead ? 'font-medium' : 'font-semibold')}>{presentNotification(forClient(group.latest), locale).title}</h3>
                              <Badge tone="slate">{notificationCategoryLabel(group.category, locale)}</Badge>
                              {group.latest.route.page === 'tasks' && <Badge tone="slate">{t(group.latest.route.entityId && taskMap.has(group.latest.route.entityId) ? awaitsViewer(taskMap.get(group.latest.route.entityId)!) ? 'Needs your review' : isOpenForViewer(taskMap.get(group.latest.route.entityId)!) ? 'Open work' : 'Closed work' : 'Work unavailable')}</Badge>}
                              {group.notifications.length > 1 && <Badge tone="blue">{t('ui.updatesCount', { count: group.notifications.length })}</Badge>}
                              {group.unreadCount > 0 && <span className="text-xs font-semibold text-blue-700">{t('ui.unreadCount', { count: group.unreadCount })}</span>}
                            </div>
                            <p className="mt-1 text-sm leading-6 text-slate-600">{presentNotification(forClient(group.latest), locale).message}</p>
                            <p className="mt-1.5 text-xs text-slate-400">{formatLocalizedDistanceToNow(new Date(group.latest.createdAt), locale)}</p>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2 lg:justify-end">
                            {group.notifications.length > 1 && (
                              <button type="button" onClick={() => toggleGroup(group.id)} className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100" aria-expanded={expanded}>
                                {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                {expanded ? t('Hide updates') : t('Show updates')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void applyRead(groupIds, allRead ? false : true)}
                              disabled={notificationReadActions.isUpdating}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:cursor-wait disabled:opacity-60"
                            >
                              <Check className="h-4 w-4" />
                              {allRead ? t('Mark unread') : t('Mark read')}
                            </button>
                            <Button type="button" onClick={() => viewGroup(group)} variant="secondary">
                              <ExternalLink className="h-4 w-4" />
                              {t('View')}
                            </Button>
                          </div>
                        </div>

                        {expanded && group.notifications.length > 1 && (
                          <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-2 sm:pl-[4.75rem] sm:pr-5">
                            {group.notifications.map(notification => {
                              const isRead = isNotificationReadByUser(currentUser, notification);
                              return (
                                <div key={notification.id} className="flex flex-col gap-2 border-b border-slate-200/70 py-3 last:border-b-0 sm:flex-row sm:items-center">
                                  <div className="min-w-0 flex-1">
                                    <p data-i18n-skip className={cn('text-sm text-slate-700', !isRead && 'font-semibold text-slate-950')}>{presentNotification(forClient(notification), locale).message}</p>
                                    <p className="mt-1 text-xs text-slate-400">{formatLocalizedDistanceToNow(new Date(notification.createdAt), locale)}</p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => void applyRead([notification.id], !isRead)}
                                    disabled={notificationReadActions.isUpdating}
                                    className="self-start rounded-md px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-wait disabled:opacity-60 sm:self-auto"
                                  >
                                    {isRead ? t('Mark unread') : t('Mark read')}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </section>
              )
            ))}
          </div>
        )}

        {nextCursor && (
          <div className="flex justify-center border-t border-slate-200 p-4">
            <Button aria-busy={isLoadingMore} variant="secondary" onClick={() => void loadMore()} disabled={isLoadingMore}>
              <ChevronDown className="h-4 w-4" />
              {isLoadingMore ? t('Loading...') : t('Load more')}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
};

export default Notifications;
