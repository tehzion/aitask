import { refusedSaveMessage } from '../lib/refusedSaveMessage';
import '../lib/pageCopy';
import { recordClientEvent, setClientTelemetryActor } from '../lib/clientTelemetry';
import { useSaveAction } from '../hooks/useSaveAction';
import { acknowledgeActionFeedback, canRetrySave, isRefusedSave } from '../lib/actionFeedback';
import SystemMessage from './SystemMessage';
import ErrorBoundary from './ErrorBoundary';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import NavItemLink from './NavItemLink';
import { useShallow } from 'zustand/react/shallow';
import Sidebar from './Sidebar';
import Navbar from './Navbar';
import { isClientLinkMember } from '../lib/clientLinkMember';
import { clearWorkspaceSession, isPendingMutationResolution, useStore } from '../store';
import { useNotificationReadActions } from '../modules/notifications/hooks/useNotificationReadActions';
import { canAccessPath, getUnreadNotifications, canCreateTasksFromAnywhere, isPortfolioHomeUser } from '../lib/access';
import { getBackendStatus } from '../lib/backend';
import { X, AlertCircle, RefreshCw, RotateCcw, Menu } from 'lucide-react';
import { cn } from '../lib/utils';
import { shouldUseSecureSupabase } from '../lib/supabaseClient';
import { useColorTheme } from '../hooks/useColorTheme';
import { getNavigationShortcut, isEditableShortcutTarget } from '../lib/keyboard';
import { useI18n } from './I18nProvider';
import { useToastStore } from '../store/useToastStore';
import { getMobileNavigation } from '../lib/navigation';
import { useHodWaitingCounts } from '../hooks/useHodWaitingCounts';
import OnboardingExperience from './OnboardingExperience';
import { recordPageScroll, takeTaskSpot } from '../lib/taskReturn';
import { restoreTaskSpot } from '../lib/restoreTaskSpot';
import PageSkeleton, { DialogSkeleton } from './PageSkeleton';
import SlowSaveNotice from './SlowSaveNotice';
import { getPageKind } from '../lib/pageKind';
import { keepBusyButtonWidth } from '../lib/busyButtonWidth';
import { useIdleSignOut } from '../hooks/useIdleSignOut';

const CreateTaskModal = React.lazy(() => import('./CreateTaskModal'));
const KeyboardShortcutsDialog = React.lazy(() => import('./KeyboardShortcutsDialog'));
const CommandPalette = React.lazy(() => import('./CommandPalette'));
const ReleaseNotice = React.lazy(() => import('./ReleaseNotice'));
const NotificationPopupHost = React.lazy(() => import('../modules/notifications/components/NotificationPopupHost').then(module => ({ default: module.NotificationPopupHost })));
const ToastContainer = React.lazy(() => import('./Toast').then(module => ({ default: module.ToastContainer })));

export interface LayoutOutletContext {
  notificationReadActions: ReturnType<typeof useNotificationReadActions>;
}

const Layout: React.FC = () => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try { return window.localStorage.getItem('aitask-sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const [isShortcutHelpOpen, setIsShortcutHelpOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [shortcutAnnouncement, setShortcutAnnouncement] = useState('');
  const shortcutPrefixRef = useRef('');
  const shortcutTimerRef = useRef<number | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const appContentRef = useRef<HTMLDivElement>(null);
  const mobileMenuTriggerRef = useRef<HTMLElement | null>(null);
  const routerNavigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();
  const { busy: resolvingSync, run: runSync } = useSaveAction();
  const [syncActionError, setSyncActionError] = useState('');
  const actorId = useStore(state => state.currentUser?.id);
  useEffect(() => { setSyncActionError(''); }, [actorId]);
  // A client link has its own end date and cannot be reopened with a password.
  useIdleSignOut(Boolean(actorId) && !isClientLinkMember({ id: actorId }));
  const resolveSync = async (retry: boolean) => {
    setSyncActionError('');
    const result = await runSync(async () => {
      if (retry) { const saved = await useStore.getState().retryPendingSave(); if (saved.ok) acknowledgeActionFeedback(useStore.getState()); return saved; }
      await useStore.getState().discardMutation();
      const latest = useStore.getState().backend;
      return latest.mode === 'supabase' && (latest.status !== 'live' || latest.error) ? { ok: false, error: latest.error || 'Unable to reload saved data. Try again.' } : { ok: true };
    });
    if (result && !result.ok) setSyncActionError(result.error || 'Unable to reload saved data. Try again.');
  };
  const navigate = routerNavigate;
  const { preference, resolvedTheme, setPreference, toggleTheme } = useColorTheme();

  const {
    isCreateTaskModalOpen,
    setCreateTaskModalOpen,
    notifications,
    notificationUnreadCount,
    currentUser,
    backend,
    pullBackendNow,
    rolePermissions,
  } = useStore(useShallow(state => ({
    isCreateTaskModalOpen: state.isCreateTaskModalOpen,
    setCreateTaskModalOpen: state.setCreateTaskModalOpen,
    notifications: state.notifications,
    notificationUnreadCount: state.notificationUnreadCount,
    currentUser: state.currentUser,
    backend: state.backend,
    pullBackendNow: state.pullBackendNow,
    rolePermissions: state.rolePermissions,
  })));
  const notificationReadActions = useNotificationReadActions();

  // A refused save leaves the screen showing a change the server will never
  // accept. Restore the saved data by itself and say so, instead of leaving the
  // workspace locked behind a banner. A session problem still needs a sign-in.
  const refusedSave = isRefusedSave(backend);
  const awaitingRestore = useRef(false);
  const refusalReason = useRef<{ error?: string; code?: string }>({});
  useEffect(() => {
    if (!refusedSave) return;
    awaitingRestore.current = true;
    // The restore clears the error, so keep the server's reason for the message.
    const refused = useStore.getState().backend;
    refusalReason.current = { error: refused.error, code: refused.errorCode };
    void useStore.getState().discardMutation().catch(() => undefined);
  }, [refusedSave]);
  // Say so once the screen matches the saved data again, whichever way the
  // restore finished: this watches the state instead of the restore promise, so
  // a late step after the restore cannot swallow the message.
  useEffect(() => {
    if (!awaitingRestore.current) return;
    if (backend.status === 'live' && !backend.hasLocalChanges && !backend.error) {
      awaitingRestore.current = false;
      useToastStore.getState().addToast(refusedSaveMessage(refusalReason.current), 'warning');
    }
  }, [backend.status, backend.hasLocalChanges, backend.error]);

  const toggleSidebar = () => {
    setIsSidebarCollapsed(current => {
      const next = !current;
      try { window.localStorage.setItem('aitask-sidebar-collapsed', String(next)); } catch { /* keep the in-memory preference */ }
      return next;
    });
  };

  const userCanCreateTasks = canCreateTasksFromAnywhere(currentUser, rolePermissions);

  const openMobileMenu = React.useCallback(() => {
    mobileMenuTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setIsMobileMenuOpen(true);
  }, []);

  const closeMobileMenu = React.useCallback(() => {
    if (!isMobileMenuOpen) return;
    setIsMobileMenuOpen(false);
    window.setTimeout(() => mobileMenuTriggerRef.current?.focus(), 0);
  }, [isMobileMenuOpen]);

  const toggleNotifications = React.useCallback(() => {
    setIsNotificationsOpen(value => !value);
  }, []);

  const closeNotifications = React.useCallback(() => {
    setIsNotificationsOpen(false);
  }, []);

  // Global keyboard shortcuts are intentionally disabled while typing.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || isEditableShortcutTarget(e.target) || isEditableShortcutTarget(document.activeElement)) return;
      if (!e.altKey && !e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[data-aitask-modal-portal]')) {
        e.preventDefault();
        setIsCommandPaletteOpen(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[data-aitask-modal-portal]')) return;

      if (e.key === 'Escape') {
        closeMobileMenu();
        shortcutPrefixRef.current = '';
        return;
      }

      if (e.key === '?' ) {
        e.preventDefault();
        setIsShortcutHelpOpen(true);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen(true);
        return;
      }

      if (shortcutPrefixRef.current === 'g') {
        shortcutPrefixRef.current = '';
        if (shortcutTimerRef.current) window.clearTimeout(shortcutTimerRef.current);
        const shortcut = getNavigationShortcut(e.key);
        if (!shortcut || !canAccessPath(currentUser, shortcut.path, rolePermissions)) return;
        e.preventDefault();
        navigate(shortcut.path);
        setShortcutAnnouncement(`Opened ${shortcut.label}.`);
        return;
      }

      if (e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        toggleTheme();
        setShortcutAnnouncement(`Switched to ${resolvedTheme === 'dark' ? 'day' : 'night'} mode.`);
        return;
      }

      if (e.key.toLowerCase() === 'g') {
        e.preventDefault();
        shortcutPrefixRef.current = 'g';
        setShortcutAnnouncement('Go to: press a page shortcut key.');
        if (shortcutTimerRef.current) window.clearTimeout(shortcutTimerRef.current);
        shortcutTimerRef.current = window.setTimeout(() => {
          shortcutPrefixRef.current = '';
          setShortcutAnnouncement('Navigation shortcut cancelled.');
        }, 8000);
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        if (!userCanCreateTasks) return;
        e.preventDefault();
        setCreateTaskModalOpen(true);
      } else if (e.key === '/') {
        const searchInput = Array.from(document.querySelectorAll<HTMLInputElement>('[data-global-search]'))
          .find(input => input.getClientRects().length > 0);
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
        } else {
          e.preventDefault();
          window.dispatchEvent(new Event('aitask-focus-search'));
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (shortcutTimerRef.current) window.clearTimeout(shortcutTimerRef.current);
    };
  }, [closeMobileMenu, currentUser, navigate, resolvedTheme, rolePermissions, setCreateTaskModalOpen, toggleTheme, userCanCreateTasks]);

  const pagePath = `${location.pathname}${location.search}`;
  const pagePathRef = useRef(pagePath);
  pagePathRef.current = pagePath;
  // A tab or filter changes the address without a scroll.
  useEffect(() => { if (mainRef.current) recordPageScroll(pagePath, mainRef.current.scrollTop); }, [pagePath]);

  useEffect(() => {
    if (isMobileMenuOpen) return;
    let stopRestoring: (() => void) | undefined;
    const frame = window.requestAnimationFrame(() => {
      const main = mainRef.current;
      if (!main) return;
      const spot = takeTaskSpot(pagePathRef.current);
      if (spot) {
        main.focus({ preventScroll: true });
        stopRestoring = restoreTaskSpot(main, spot);
        return;
      }
      main.scrollTop = 0;
      // A user may already have chosen a control before this deferred route focus runs.
      if (document.activeElement !== main && main.contains(document.activeElement)) return;
      // A guide or dialog that opened this page keeps the keyboard.
      if (document.activeElement?.closest('[role="dialog"]')) return;
      main.focus({ preventScroll: true });
    });
    return () => { window.cancelAnimationFrame(frame); stopRestoring?.(); };
  }, [isMobileMenuOpen, location.pathname]);

  useEffect(() => {
    const content = appContentRef.current;
    if (!content) return;
    if (isMobileMenuOpen) content.setAttribute('inert', '');
    else content.removeAttribute('inert');
    return () => content.removeAttribute('inert');
  }, [isMobileMenuOpen]);

  // Mobile Notification Calculations
  const unreadNotifs = useMemo(() => {
    return getUnreadNotifications(currentUser, notifications || [])
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [notifications, currentUser]);

  const unreadCount = shouldUseSecureSupabase() ? notificationUnreadCount : unreadNotifs.length;
  // Keep the bottom bar focused on the highest-frequency destinations while
  // keeping Delivery tracker visible for internal operators.
  const hodWaiting = useHodWaitingCounts();
  const hodWaitingTitle = t('ui.toAssignToReview', { assign: hodWaiting.toAssign, review: hodWaiting.toReview });
  const mobileNavItems = useMemo(() => getMobileNavigation(currentUser, rolePermissions), [currentUser, rolePermissions]);
  const canOpenSettings = Boolean(currentUser?.mustResetPassword)
    || canAccessPath(currentUser, '/settings', rolePermissions);

  const backendStatus = getBackendStatus();
  const hostedLocalBuild = backendStatus.mode === 'local' && backendStatus.isHostedRuntime;
  const missingSupabaseConfig = backendStatus.mode === 'supabase' && !backendStatus.ready;
  const upgradeRequired = backend.upgradeRequired === true;
  const pendingResolution = isPendingMutationResolution(backend);
  // A remote update that arrives while the user's own save is still in flight
  // is re-pulled automatically once the save finishes, so it is not something
  // to act on. Only surface it when nothing local is pending.
  const localSaveInFlight = backend.isSaving || backend.pendingMutations > 0 || backend.hasLocalChanges;
  const remoteUpdateNeedsAttention = backend.hasRemoteUpdate && !localSaveInFlight;
  const syncNeedsAttention = Boolean(syncActionError) || hostedLocalBuild || missingSupabaseConfig || upgradeRequired || Boolean(backend.error) || remoteUpdateNeedsAttention || pendingResolution;
  const syncBannerTitle = hostedLocalBuild
    ? t('Shared workspace is unavailable')
    : missingSupabaseConfig
      ? t('Shared workspace is unavailable')
      : backend.errorCode === 'AUTH_REQUIRED'
        ? t('Sign in again')
      : upgradeRequired
        ? t('Workspace update required')
        : backend.status === 'conflict'
        ? t('Sync conflict needs review')
        : backend.status === 'retry_required'
          ? t('A change needs to be retried')
          : backend.status === 'offline'
            ? t('AiTask is offline')
      // The server refused the change itself; the connection is fine.
      : pendingResolution
        ? t('Your last change was not saved')
      : backend.hasRemoteUpdate
        ? t('New saved data available')
        : t('Workspace connection needs attention');
  const syncBannerMessage = hostedLocalBuild
    ? 'This build saves changes only in this browser. Ask your workspace administrator to enable shared workspace data.'
    : missingSupabaseConfig
      ? 'Workspace sharing is not configured. Changes cannot sync between users. Ask your workspace administrator to finish setup.'
      : syncActionError || backend.error || backend.message;
  const syncBannerDetail = syncBannerMessage;
  const telemetryBanner = upgradeRequired ? 'upgrade' : backend.errorCode === 'AUTH_REQUIRED' ? 'auth' : backend.status === 'conflict' ? 'conflict' : backend.status === 'retry_required' ? 'retry' : backend.status === 'offline' ? 'offline' : remoteUpdateNeedsAttention ? 'remote_update' : 'connection';
  const previousTelemetryBanner = useRef('');
  useEffect(() => {
    setClientTelemetryActor(currentUser ? { id: currentUser.id, role: currentUser.role } : null);
    return () => setClientTelemetryActor(null);
  }, [currentUser]);
  useEffect(() => {
    const key = syncNeedsAttention && currentUser ? `${currentUser.id}:${telemetryBanner}` : '';
    // A refused save is already logged as save_failure; it is not a connection problem.
    if (key && !refusedSave && key !== previousTelemetryBanner.current && currentUser) void recordClientEvent(currentUser, { type: 'banner_shown', banner: telemetryBanner });
    previousTelemetryBanner.current = key;
  }, [syncNeedsAttention, currentUser, telemetryBanner, refusedSave]);

  useEffect(keepBusyButtonWidth, []);
  const pageKind = getPageKind(location.pathname);

  return (
    <div className="app-frame relative flex h-[100dvh] overflow-hidden bg-canvas font-sans text-ink">
      <a href="#main-content" className="fixed left-3 top-3 z-[100] -translate-y-20 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform focus:translate-y-0">
        {t('Skip to main content')}
      </a>
      <p className="sr-only" aria-live="polite" aria-atomic="true"><SystemMessage message={shortcutAnnouncement} /></p>
      <Sidebar isOpen={isMobileMenuOpen} onClose={closeMobileMenu} isCollapsed={isSidebarCollapsed} onToggleCollapsed={toggleSidebar} />
      <div ref={appContentRef} className="relative flex min-w-0 w-full flex-1 flex-col overflow-hidden">
        <Navbar
          onMenuClick={openMobileMenu}
          notificationReadActions={notificationReadActions}
          showNotifications={isNotificationsOpen}
          onToggleNotifications={toggleNotifications}
          onCloseNotifications={closeNotifications}
          resolvedTheme={resolvedTheme}
          themePreference={preference}
          onSetThemePreference={setPreference}
          onToggleTheme={toggleTheme}
          onOpenShortcuts={() => setIsShortcutHelpOpen(true)}
        />
        {syncNeedsAttention && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-amber-900 sm:px-6 lg:px-7">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{syncBannerTitle}</p>
                  <p className="mt-0.5 text-sm leading-5 text-amber-800"><SystemMessage message={syncBannerDetail} /></p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {backendStatus.mode === 'supabase' && backendStatus.ready && !pendingResolution && backend.errorCode !== 'AUTH_REQUIRED' && (
                  <button
                    type="button"
                    onClick={() => pullBackendNow({ silent: false })}
                    disabled={resolvingSync || backend.isPulling || backend.isSaving}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-amber-900 shadow-sm transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <RefreshCw className={cn('h-4 w-4', backend.isPulling && 'animate-spin')} />
                    {t('Refresh')}
                  </button>
                )}
                {backend.errorCode === 'AUTH_REQUIRED' && <button type="button" onClick={() => { clearWorkspaceSession(); routerNavigate('/login', { replace: true }); }} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white">{t('Sign in again')}</button>}
                {pendingResolution && (
                  <>
                    {canRetrySave(backend) && <button
                      type="button"
                      onClick={() => void resolveSync(true)}
                      disabled={resolvingSync || backend.isPulling || backend.isSaving || backend.status === 'offline'}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-amber-900 shadow-sm transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <RotateCcw className="h-4 w-4" />
                      {t('Retry my changes')}
                    </button>}
                    <button
                      type="button"
                      onClick={() => void resolveSync(false)}
                      disabled={resolvingSync || backend.isPulling || backend.isSaving || backend.status === 'offline'}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-amber-900 shadow-sm transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <X className="h-4 w-4" />
                      {t('Restore saved data')}
                    </button>
                  </>
                )}
                {canOpenSettings && (
                  <Link
                    to="/settings"
                    className="inline-flex min-h-11 items-center justify-center rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-700"
                  >
                    {t('Open Settings')}
                  </Link>
                )}
              </div>
            </div>
          </div>
        )}
        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          onScroll={event => { if (event.target === event.currentTarget) recordPageScroll(pagePath, event.currentTarget.scrollTop); }}
          className="app-main min-w-0 flex-1 scroll-mt-20 scroll-pb-[calc(5rem+env(safe-area-inset-bottom))] overflow-x-hidden overflow-y-auto bg-canvas px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-4 outline-none sm:px-6 sm:pt-6 desk:pb-6 lg:px-8 lg:pb-8 lg:pt-8"
        >
          {/* A boundary of its own per page: the menu answers a click at once,
              and only this area waits for the page's code. */}
          <ErrorBoundary inPage resetKey={location.pathname}>
          <React.Suspense key={pageKind} fallback={<PageSkeleton kind={pageKind} portfolio={isPortfolioHomeUser(currentUser)} />}>
            <Outlet context={{ notificationReadActions }} />
          </React.Suspense>
          </ErrorBoundary>
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav aria-label={t('Mobile navigation')} className="app-bottom-nav fixed bottom-0 left-0 right-0 z-40 flex h-[calc(4rem+env(safe-area-inset-bottom))] items-start justify-around border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] desk:hidden">
          {mobileNavItems.map(item => {
            const Icon = item.icon;
            const onboardingTarget = item.path === '/' ? 'dashboard' : item.path === '/tasks' ? 'tasks' : item.path === '/clients' ? 'clients' : item.path === '/reports' ? 'reports' : item.path === '/help' ? 'help' : undefined;
            const renderContent = (isActive: boolean) => (
              <>
                <span className="relative flex h-7 w-7 items-center justify-center">
                  <Icon aria-hidden="true" className={cn("h-5 w-5", isActive && "text-accent")} />
                  {item.path === '/' && hodWaiting.total > 0 && <span aria-hidden="true" title={hodWaitingTitle} className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full border border-surface bg-brand px-0.5 text-xs font-semibold leading-none text-white">{hodWaiting.total > 99 ? '99+' : hodWaiting.total}</span>}
                  {item.path === '/notifications' && unreadCount > 0 && <span aria-hidden="true" className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full border border-surface bg-brand px-0.5 text-xs font-semibold leading-none text-white">{unreadCount > 99 ? '99+' : unreadCount}</span>}
                </span>
                <span className="line-clamp-2 max-w-full text-center text-xs leading-[14px]">{t(item.label)}</span>
              </>
            );
            const navClass = (isActive: boolean) => cn(
              "flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-control px-0.5 text-muted transition-[background-color,color,transform] duration-160 active:translate-y-px focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-inset",
              isActive && "bg-accent-soft font-semibold text-ink",
            );
            return (
              <NavItemLink
                key={item.path}
                to={item.path}
                alsoActiveOn={item.alsoActiveOn}
                {...(onboardingTarget ? { 'data-onboarding-target': onboardingTarget } : {})}
                aria-label={item.path === '/notifications'
                  ? `${t(item.label)}${unreadCount > 0 ? `, ${t(`${unreadCount} unread`)}` : ''}`
                  : item.path === '/' && hodWaiting.total > 0 ? `${t(item.label)}, ${hodWaitingTitle}` : t(item.label)}
                className={({ isActive }) => navClass(isActive)}
              >
                {({ isActive }) => renderContent(isActive)}
              </NavItemLink>
            );
          })}

          <button
            type="button"
            onClick={openMobileMenu}
            aria-label={t('Open more destinations')}
            className="flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-control px-0.5 text-muted transition-[background-color,color,transform] duration-160 hover:bg-inset hover:text-ink active:translate-y-px focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-inset"
          >
            <span className="flex h-7 w-7 items-center justify-center"><Menu aria-hidden="true" className="h-5 w-5" /></span>
            <span className="max-w-full truncate text-xs leading-4">{t('More')}</span>
          </button>
        </nav>
      </div>

      {currentUser && !backend.isLoading && (
        <React.Suspense fallback={null}>
          <NotificationPopupHost
            currentUser={currentUser}
            notifications={notifications}
            isReady
            readActions={notificationReadActions}
          />
        </React.Suspense>
      )}
      {currentUser && !backend.isLoading && (
        <React.Suspense fallback={null}>
          <ReleaseNotice currentUser={isClientLinkMember(currentUser) ? null : currentUser} isReady />
        </React.Suspense>
      )}
      <React.Suspense fallback={null}>
        <ToastContainer />
      </React.Suspense>
      {isCreateTaskModalOpen && (
        <React.Suspense fallback={<DialogSkeleton />}>
          <CreateTaskModal isOpen onClose={() => setCreateTaskModalOpen(false)} />
        </React.Suspense>
      )}
      {isShortcutHelpOpen && (
        <React.Suspense fallback={null}>
          <KeyboardShortcutsDialog
            isOpen
            canCreateTask={userCanCreateTasks}
            onClose={() => setIsShortcutHelpOpen(false)}
          />
        </React.Suspense>
      )}
      {isCommandPaletteOpen && (
        <React.Suspense fallback={null}>
          <CommandPalette
            isOpen
            onClose={() => setIsCommandPaletteOpen(false)}
            onOpenShortcuts={() => setIsShortcutHelpOpen(true)}
          />
        </React.Suspense>
      )}
      <SlowSaveNotice />
      <OnboardingExperience />
    </div>
  );
};

export default Layout;
