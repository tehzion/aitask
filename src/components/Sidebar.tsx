import { SIDE_MENU_QUERY } from '../lib/shellLayout';
import { canOfferHomeScreen } from '../lib/installApp';
import { isClientLinkMember } from '../lib/clientLinkMember';
import '../lib/pageCopy';
import React from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import NavItemLink from './NavItemLink';
import { NAVIGATION_SHORTCUTS } from '../lib/keyboard';
import { ChevronDown, LogOut, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, X, Smartphone } from 'lucide-react';
import { clearWorkspaceSession, useStore } from '../store';
import clsx from 'clsx';
import { canCreateTasksFromAnywhere } from '../lib/access';
import { clearPasswordResetBypass } from '../lib/auth';
import { shouldUseSecureSupabase, signOutSecureSession } from '../lib/supabaseClient';
import { getRetainedSecureCommand } from '../lib/secureWorkspace';
import { useHodWaitingCounts } from '../hooks/useHodWaitingCounts';
import { getMobileNavigation, getNavigationSections, type NavigationItem } from '../lib/navigation';
import { useI18n } from './I18nProvider';
import { markSignedOutOnPurpose } from '../lib/signOutIntent';
const ConfirmDialog = React.lazy(() => import('./ConfirmDialog'));

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
}

type CollapsedLabel = {
  label: string;
  top: number;
  left: number;
};

const HomeScreenGuide = React.lazy(() => import('./HomeScreenGuide'));

const Sidebar: React.FC<SidebarProps> = ({ isOpen, onClose, isCollapsed, onToggleCollapsed }) => {
  const [isDesktop, setIsDesktop] = React.useState(() => (
    typeof window !== 'undefined' && window.matchMedia(SIDE_MENU_QUERY).matches
  ));
  const [collapsedLabel, setCollapsedLabel] = React.useState<CollapsedLabel | null>(null);
  const [showLogoutConfirmation, setShowLogoutConfirmation] = React.useState(false);
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);
  const [showHomeScreenGuide, setShowHomeScreenGuide] = React.useState(false);
  const logoutConfirmationTitleId = React.useId();
  const sidebarRef = React.useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();
  const currentUser = useStore((state) => state.currentUser);
  const rolePermissions = useStore((state) => state.rolePermissions);
  const clients = useStore((state) => state.clients);
  const setCreateTaskModalOpen = useStore((state) => state.setCreateTaskModalOpen);
  // HODs see what waits on them (to assign + to review) on My work.
  const hodWaiting = useHodWaitingCounts();
  // A private client link signs in only the tab it opened, so an icon would not work.
  const offerHomeScreen = canOfferHomeScreen() && !isClientLinkMember(currentUser);
  const isStaff = currentUser?.role === 'Staff' || currentUser?.role === 'HOD';
  const isClient = currentUser?.role === 'Client';
  const clientProfile = isClient
    ? clients.find(item => item.clientName.trim().toLowerCase() === currentUser.companyName?.trim().toLowerCase())
    : undefined;
  const { primary, secondary, footer } = getNavigationSections(
    currentUser,
    rolePermissions,
    clientProfile ? `/clients/${clientProfile.id}` : undefined,
  );
  const mobilePrimaryPaths = new Set(getMobileNavigation(currentUser, rolePermissions).map(item => item.path));
  const visibleSecondary = isDesktop
    ? secondary
    : secondary.filter(item => !mobilePrimaryPaths.has(item.path));
  const moreActive = visibleSecondary.some(item => location.pathname === item.path || location.pathname.startsWith(`${item.path}/`));
  const [staffMoreOpen, setStaffMoreOpen] = React.useState(moreActive);

  const completeLogout = async () => {
    const signingOutUser = useStore.getState().currentUser;
    markSignedOutOnPurpose();
    clearWorkspaceSession({ discardPending: true });
    if (shouldUseSecureSupabase()) {
      await signOutSecureSession();
    }
    clearPasswordResetBypass(signingOutUser?.id);
    navigate('/login', { replace: true });
  };
  const handleLogout = () => {
    const backend = useStore.getState().backend;
    const hasPendingChange = backend.pendingMutations > 0 || getRetainedSecureCommand() !== null;
    if (shouldUseSecureSupabase() && hasPendingChange) {
      setShowLogoutConfirmation(true);
      return;
    }
    void completeLogout();
  };

  const showCollapsedLabel = (event: React.SyntheticEvent<HTMLElement>, label: string) => {
    if (!isDesktop || !isCollapsed) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setCollapsedLabel({
      label,
      top: rect.top + rect.height / 2,
      left: Math.min(rect.right + 12, window.innerWidth - 16),
    });
  };

  const hideCollapsedLabel = () => setCollapsedLabel(null);

  const collapsedLabelHandlers = (label: string) => ({
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType !== 'touch') showCollapsedLabel(event, label);
    },
    onPointerLeave: hideCollapsedLabel,
    onFocus: (event: React.FocusEvent<HTMLElement>) => showCollapsedLabel(event, label),
    onBlur: (event: React.FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hideCollapsedLabel();
    },
  });

  const renderNavItem = (item: NavigationItem) => {
    const label = t(item.label);
    // Shortcut hint on hover (role UX): the same G-then-key shortcuts as the help dialog.
    const navShortcut = NAVIGATION_SHORTCUTS.find(shortcut => shortcut.path === item.path);
    const shortcutHint = navShortcut ? t('ui.shortcut', { keys: `G ${navShortcut.key.toUpperCase()}` }) : '';
    const badge = item.path === '/' && hodWaiting.total > 0
      ? { count: hodWaiting.total, title: t('ui.toAssignToReview', { assign: hodWaiting.toAssign, review: hodWaiting.toReview }) }
      : null;
    const onboardingTarget = item.path === '/' ? 'dashboard' : item.path === '/tasks' ? 'tasks' : item.path === '/projects' ? 'projects' : item.path === '/clients' ? 'clients' : item.path === '/reports' ? 'reports' : item.path === '/approvals' ? 'approvals' : item.path === '/help' ? 'help' : undefined;
    return (
      <div key={item.path} className="group/nav-item relative" {...collapsedLabelHandlers(item.label)}>
        <NavItemLink
          to={item.path}
          alsoActiveOn={item.alsoActiveOn}
          onClick={onClose}
          {...(onboardingTarget ? { 'data-onboarding-target': onboardingTarget } : {})}
          aria-label={isCollapsed ? (badge ? `${label}, ${badge.title}` : label) : undefined}
          title={isCollapsed ? [label, shortcutHint].filter(Boolean).join(' · ') : shortcutHint || undefined}
          className={({ isActive }) => clsx(
            'group relative flex min-h-11 items-center rounded-control px-3 py-2.5 transition-[background-color,color,box-shadow] duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
            isCollapsed && 'desk:justify-center desk:px-2',
            isActive
              ? 'bg-accent-soft font-semibold text-ink before:absolute before:bottom-2 before:left-0 before:top-2 before:w-0.5 before:rounded-full before:bg-accent'
              : 'text-muted hover:bg-inset hover:text-ink',
          )}
        >
          {({ isActive }) => (
            <>
              <span className={clsx(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-control transition-colors',
                isActive ? 'text-accent' : 'text-muted group-hover:text-ink',
              )}>
                <item.icon aria-hidden="true" className="h-[18px] w-[18px]" />
              </span>
              <span className={clsx('min-w-0 truncate text-sm', isCollapsed && 'desk:hidden')}>{label}</span>
              {badge && <span
                title={badge.title}
                className={clsx(
                  'ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-semibold leading-5 text-white',
                  isCollapsed && 'desk:absolute desk:right-1 desk:top-1 desk:ml-0',
                )}
              ><span aria-hidden="true">{badge.count > 99 ? '99+' : badge.count}</span><span className="sr-only">{badge.title}</span></span>}
            </>
          )}
        </NavItemLink>
      </div>
    );
  };

  React.useEffect(() => {
    if (moreActive) setStaffMoreOpen(true);
  }, [moreActive]);

  React.useEffect(() => {
    if ((isStaff || isClient) && isOpen && !isDesktop) setStaffMoreOpen(true);
  }, [isClient, isDesktop, isOpen, isStaff]);

  React.useEffect(() => {
    const media = window.matchMedia(SIDE_MENU_QUERY);
    const handleChange = () => setIsDesktop(media.matches);
    handleChange();
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  React.useLayoutEffect(() => {
    if (!sidebarRef.current) return;
    if (!isDesktop && !isOpen) sidebarRef.current.setAttribute('inert', '');
    else sidebarRef.current.removeAttribute('inert');
  }, [isDesktop, isOpen]);

  React.useLayoutEffect(() => {
    // Read the media query at the moment the drawer opens.  Viewport changes
    // can occur without a MediaQueryList event in test runners and embedded
    // browsers, so the stateful desktop hint is not sufficient here.
    if (!isOpen || window.matchMedia(SIDE_MENU_QUERY).matches) return;
    const firstLink = sidebarRef.current?.querySelector<HTMLElement>('a[href]');
    firstLink?.focus({ preventScroll: true });
  }, [isOpen, isDesktop]);

  React.useEffect(() => {
    if (isDesktop || !isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const sidebar = sidebarRef.current;
      if (!sidebar) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(sidebar.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(element => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        sidebar.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isDesktop, isOpen, onClose]);

  React.useEffect(() => {
    if (!isCollapsed || !isDesktop) setCollapsedLabel(null);
  }, [isCollapsed, isDesktop]);

  return (
    <>
      {isOpen && (
        <div
          role="presentation"
          aria-hidden="true"
          className="fixed inset-0 z-20 bg-slate-950/35 backdrop-blur-sm transition-opacity desk:hidden"
          onClick={onClose}
        />
      )}

      <nav
        ref={sidebarRef}
        tabIndex={-1}
        aria-label={t('Primary navigation')}
        aria-hidden={!isDesktop && !isOpen}
        className={clsx(
          'app-sidebar short-menu fixed inset-y-0 left-0 z-30 flex w-[17rem] flex-col border-r border-line/80 bg-surface text-ink transition-transform duration-160 ease-out pb-[calc(4rem+env(safe-area-inset-bottom))] desk:static desk:translate-x-0 desk:pb-0 desk:shadow-none',
          isCollapsed && 'desk:w-20',
          isOpen ? 'translate-x-0 shadow-float' : '-translate-x-full',
        )}
      >
        <div className={clsx('flex h-[4.5rem] shrink-0 items-center gap-3 border-b border-line/70 px-5', isCollapsed && 'desk:justify-center desk:px-2')}>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-brand text-sm font-semibold tracking-tight text-white shadow-[0_10px_24px_-16px_rgb(var(--calm-brand)/0.9)]">
            <span data-i18n-skip>AT</span>
          </div>
          <div className={clsx('min-w-0', isCollapsed && 'desk:hidden')}>
            <div data-i18n-skip className="font-sans text-lg font-semibold tracking-tight text-ink">AiTask</div>
            <p className="text-xs font-medium text-muted">{t(isClient ? 'Client workspace' : 'Operations workspace')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close navigation menu')}
            title={t('Close navigation menu')}
            className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 desk:hidden"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        <div className="short-menu-list custom-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-5">
          <p className={clsx('calm-eyebrow mb-3 px-3', isCollapsed && 'desk:sr-only')}>{t('Workspace')}</p>
          <div className="space-y-1">{primary.map(renderNavItem)}</div>
          {(isStaff || isClient) && visibleSecondary.length > 0 && (
            <div className="pt-3">
              <button
                type="button"
                onClick={() => setStaffMoreOpen(value => !value)}
                aria-expanded={staffMoreOpen}
                aria-controls="staff-more-menu"
                aria-label={isCollapsed ? t('More') : undefined}
                title={isCollapsed ? t('More') : undefined}
                {...collapsedLabelHandlers('More')}
                className={clsx(
                  'group relative hidden min-h-11 w-full items-center rounded-control px-3 py-2.5 transition-[background-color,color,box-shadow] duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface desk:flex',
                  isCollapsed && 'desk:justify-center desk:px-2',
                  moreActive ? 'bg-accent-soft font-semibold text-ink before:absolute before:bottom-2 before:left-0 before:top-2 before:w-0.5 before:rounded-full before:bg-accent' : 'text-muted hover:bg-inset hover:text-ink',
                )}
              >
                <span className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-control', moreActive ? 'text-accent' : 'text-muted group-hover:text-ink')}>
                  <MoreHorizontal aria-hidden="true" className="h-[18px] w-[18px]" />
                </span>
                <span className={clsx('flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-sm', isCollapsed && 'desk:hidden')}>
                  <span>{t('More')}</span>
                  <ChevronDown aria-hidden="true" className={clsx('h-4 w-4 transition-transform', staffMoreOpen && 'rotate-180')} />
                </span>
              </button>
              <div className="mb-2 mt-3 px-3 desk:hidden">
                <p className="calm-eyebrow">{t('More destinations')}</p>
              </div>
              <div id="staff-more-menu" hidden={isDesktop && !staffMoreOpen} className={clsx('mt-1 space-y-1', !isCollapsed && 'ml-4 border-l border-line pl-2', 'desk:mt-2')}>
                {isStaff && canCreateTasksFromAnywhere(currentUser, rolePermissions) && (
                  <div className="group/nav-item relative" {...collapsedLabelHandlers('New task')}>
                    <button
                      type="button"
                      onClick={() => { setCreateTaskModalOpen(true); onClose(); }}
                      aria-label={isCollapsed ? t('New task') : undefined}
                      aria-keyshortcuts="N"
                      title={`${isCollapsed ? `${t('New task')} · ` : ''}${t('ui.shortcut', { keys: 'N' })}`}
                      className={clsx('group flex min-h-11 w-full items-center rounded-control px-3 py-2.5 text-accent transition-[background-color,color,box-shadow] duration-160 hover:bg-accent-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface', isCollapsed && 'desk:justify-center desk:px-2')}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-accent"><Plus aria-hidden="true" className="h-[18px] w-[18px]" /></span>
                      <span className={clsx('min-w-0 truncate text-left text-sm font-semibold', isCollapsed && 'desk:hidden')}>{t('New task')}</span>
                    </button>
                  </div>
                )}
                {visibleSecondary.map(renderNavItem)}
              </div>
            </div>
          )}
        </div>

        <div className="shrink-0 space-y-1 border-t border-line/70 p-3">
          {offerHomeScreen && !isDesktop && (
            <button
              type="button"
              onClick={() => { setShowHomeScreenGuide(true); onClose(); }}
              className="group relative flex min-h-11 w-full items-center rounded-control px-3 py-2.5 text-muted transition-[background-color,color,box-shadow] duration-160 hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control"><Smartphone aria-hidden="true" className="h-[18px] w-[18px]" /></span>
              <span className="min-w-0 truncate text-sm font-medium">{t('Add to Home Screen')}</span>
            </button>
          )}
          <div className="group/nav-item relative" {...collapsedLabelHandlers('Logout')}>
            <button
              type="button"
              onClick={handleLogout}
              title={isCollapsed ? t('Logout') : undefined}
              aria-label={isCollapsed ? t('Logout') : undefined}
              className={clsx('group relative flex min-h-11 w-full items-center rounded-control px-3 py-2.5 text-muted transition-[background-color,color,box-shadow] duration-160 hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface', isCollapsed && 'desk:justify-center desk:px-2')}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control"><LogOut aria-hidden="true" className="h-[18px] w-[18px]" /></span>
              <span className={clsx('min-w-0 truncate text-sm font-medium', isCollapsed && 'desk:hidden')}>{t('Logout')}</span>
            </button>
          </div>
          {footer.map(renderNavItem)}
          <button
            type="button"
            onClick={onToggleCollapsed}
            {...collapsedLabelHandlers(isCollapsed ? 'Expand navigation' : 'Collapse navigation')}
            className="group relative hidden min-h-11 w-full items-center justify-center rounded-control text-muted transition-[background-color,color,box-shadow] duration-160 hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface desk:flex"
            aria-label={t(isCollapsed ? 'Expand navigation' : 'Collapse navigation')}
            title={t(isCollapsed ? 'Expand navigation' : 'Collapse navigation')}
          >
            {isCollapsed ? <PanelLeftOpen aria-hidden="true" className="h-[19px] w-[19px]" /> : <><PanelLeftClose aria-hidden="true" className="mr-3 h-[19px] w-[19px]" /><span className="text-sm font-medium">{t('Collapse')}</span></>}
          </button>
        </div>
      </nav>
      {showHomeScreenGuide && <React.Suspense fallback={null}><HomeScreenGuide onClose={() => setShowHomeScreenGuide(false)} /></React.Suspense>}
      {isCollapsed && isDesktop && collapsedLabel && typeof document !== 'undefined' && createPortal(
        <span
          role="tooltip"
          className="pointer-events-none fixed z-[100] -translate-y-1/2 whitespace-nowrap rounded-control border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink shadow-float"
          style={{ top: collapsedLabel.top, left: collapsedLabel.left }}
        >
          {t(collapsedLabel.label)}
        </span>,
        document.body,
      )}
      {showLogoutConfirmation && (
        <React.Suspense fallback={<p className="sr-only" role="status">{t('Loading…')}</p>}>
        <ConfirmDialog
          labelledBy={logoutConfirmationTitleId}
          title={t('Sign out with an unsaved change?')}
          description={t('Your pending change in this tab will be permanently discarded.')}
          confirmLabel={t('Sign out anyway')}
          busy={isLoggingOut}
          onClose={() => setShowLogoutConfirmation(false)}
          onConfirm={async () => {
            setIsLoggingOut(true);
            await completeLogout();
            setIsLoggingOut(false);
            setShowLogoutConfirmation(false);
          }}
        />
        </React.Suspense>
      )}
    </>
  );
};

export default Sidebar;
