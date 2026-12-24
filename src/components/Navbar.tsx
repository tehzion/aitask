import '../lib/pageCopy';
import SystemMessage from './SystemMessage';
import { notificationIconType } from '../modules/notifications/services/notificationCenter';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useStore } from '../store';
import { useShallow } from 'zustand/react/shallow';
import { getMemberDepartments } from '../lib/departments';
import { Bell, Search, Menu, CheckCircle2, Info, AlertCircle, FileText, X, Volume2, VolumeX, Keyboard, Moon, Sun, Monitor, ChevronDown } from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { IconButton } from './ui';
import { inputBase } from './uiTokens';
import { cn } from '../lib/utils';
import { getEffectiveRoleName, getUnreadNotifications, isBossKoo } from '../lib/access';
import { NotificationReadActions } from '../modules/notifications/hooks/useNotificationReadActions';
import { getSoundEnabled, setSoundEnabled, SOUND_PREF_EVENT } from '../lib/sounds';
import { notificationRouteToPath } from '../lib/security';
import { shouldUseSecureSupabase } from '../lib/supabaseClient';
import type { ResolvedTheme, ThemePreference } from '../lib/theme';
import { LanguageSwitcher, useI18n } from './I18nProvider';
import { useImeSafeInput } from '../hooks/useImeSafeInput';
import GlobalSearchResults from './GlobalSearchResults';
import UserAvatar from './UserAvatar';
import { getLocalizedDepartment, getLocalizedRole } from '../lib/localeLabels';
import ShortcutKey from './ShortcutKey';

const NotificationPreviewText = React.lazy(() => import('../modules/notifications/components/NotificationPreviewText'));

interface NavbarProps {
  onMenuClick: () => void;
  notificationReadActions: NotificationReadActions;
  showNotifications: boolean;
  onToggleNotifications: () => void;
  onCloseNotifications: () => void;
  resolvedTheme: ResolvedTheme;
  themePreference: ThemePreference;
  onSetThemePreference: (preference: ThemePreference) => void;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
}

const Navbar: React.FC<NavbarProps> = ({
  onMenuClick,
  notificationReadActions,
  showNotifications,
  onToggleNotifications,
  onCloseNotifications,
  resolvedTheme,
  themePreference,
  onSetThemePreference,
  onToggleTheme,
  onOpenShortcuts,
}) => {
  const {
    currentUser,
    notifications,
    notificationUnreadCount,
    rolePermissions,
  } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    notifications: state.notifications,
    notificationUnreadCount: state.notificationUnreadCount,
    rolePermissions: state.rolePermissions,
  })));
  const [showMobileSearch, setShowMobileSearch] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchResultsOpen, setSearchResultsOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [soundEnabled, setSoundEnabledState] = useState(getSoundEnabled);
  const [showAppearance, setShowAppearance] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const appearanceRef = useRef<HTMLDivElement>(null);
  const appearanceTriggerRef = useRef<HTMLButtonElement>(null);
  const appearanceItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { locale, t } = useI18n();

  useEffect(() => {
    const handleSoundPreference = (event: Event) => {
      const enabled = (event as CustomEvent<boolean>).detail;
      setSoundEnabledState(enabled);
    };
    window.addEventListener(SOUND_PREF_EVENT, handleSoundPreference);
    return () => window.removeEventListener(SOUND_PREF_EVENT, handleSoundPreference);
  }, []);

  // Play sound on new notifications

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabledState(next);
    setSoundEnabled(next);
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-global-search-form]')) setSearchResultsOpen(false);
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        onCloseNotifications();
      }
      if (appearanceRef.current && !appearanceRef.current.contains(event.target as Node)) setShowAppearance(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onCloseNotifications]);

  useEffect(() => {
    onCloseNotifications();
  }, [location.pathname, onCloseNotifications]);

  useEffect(() => {
    if (!showAppearance) return;
    const selectedIndex = ['light', 'dark', 'system'].indexOf(themePreference);
    window.setTimeout(() => appearanceItemRefs.current[Math.max(0, selectedIndex)]?.focus(), 0);
  }, [showAppearance, themePreference]);

  const closeAppearance = (returnFocus = false) => {
    setShowAppearance(false);
    if (returnFocus) window.setTimeout(() => appearanceTriggerRef.current?.focus(), 0);
  };

  const handleAppearanceKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    // Only items shown at this width take part (the shortcuts item is hidden on phones).
    const items = appearanceItemRefs.current.filter((node): node is HTMLButtonElement => Boolean(node && node.offsetParent));
    const position = Math.max(0, items.indexOf(appearanceItemRefs.current[index]!));
    let nextIndex: number | undefined;
    if (event.key === 'ArrowDown') nextIndex = (position + 1) % items.length;
    if (event.key === 'ArrowUp') nextIndex = (position + items.length - 1) % items.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = items.length - 1;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAppearance(true);
      return;
    }
    if (nextIndex === undefined) return;
    event.preventDefault();
    items[nextIndex]?.focus();
  };

  useEffect(() => {
    const handleFocusSearch = () => {
      setShowMobileSearch(true);
      window.setTimeout(() => {
        mobileSearchRef.current?.focus();
        mobileSearchRef.current?.select();
      }, 0);
    };
    window.addEventListener('aitask-focus-search', handleFocusSearch);
    return () => window.removeEventListener('aitask-focus-search', handleFocusSearch);
  }, []);

  const unreadNotifs = useMemo(() => {
    return getUnreadNotifications(currentUser, notifications || [])
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [notifications, currentUser]);

  const unreadCount = shouldUseSecureSupabase() ? notificationUnreadCount : unreadNotifs.length;
  const previewNotifications = unreadNotifs.slice(0, 5);
  const isClient = currentUser?.role === 'Client';
  const pathname = location.pathname;
  const searchesCompanies = pathname === '/projects';
  const searchDestination = searchesCompanies
    ? '/projects'
    : pathname.startsWith('/clients')
      ? '/clients'
      : '/tasks';
  // Routes where the header search filters the current page through `?search=`.
  const liveSearchPlaceholder = (() => {
    if (isClient) return null;
    if (pathname === '/projects') return 'Search companies…';
    if (pathname === '/clients') return 'Search client work…';
    if (pathname === '/tasks') return 'Search tasks...';
    if (pathname === '/notifications') return 'Search notifications...';
    if (pathname === '/' && isBossKoo(currentUser)) return 'Search companies or projects';
    return null;
  })();
  const liveSearchActive = liveSearchPlaceholder !== null;

  const handleBellClick = () => {
    onToggleNotifications();
  };

  // The header is the single search. On a searchable page it drives `?search=`
  // live (the page reads it as its filter); elsewhere it navigates to the
  // relevant page's search.
  const urlSearch = searchParams.get('search') || '';
  const globalSearchValue = liveSearchActive ? urlSearch : globalSearch;
  const updateGlobalSearch = (value: string) => {
    setGlobalSearch(value);
    if (!liveSearchActive) return;
    const next = new URLSearchParams(searchParams);
    if (value) next.set('search', value);
    else next.delete('search');
    setSearchParams(next, { replace: true });
  };
  const globalSearchInput = useImeSafeInput(globalSearchValue, updateGlobalSearch, { commitDelayMs: 180 });
  const searchKeyDown = (event: React.KeyboardEvent<HTMLFormElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setSearchResultsOpen(false);
      event.currentTarget.querySelector<HTMLInputElement>('input')?.focus();
    }
    if (event.key === 'ArrowDown' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      event.currentTarget.querySelector<HTMLButtonElement>('[role="region"] button')?.focus();
    }
  };
  const closeSearchResults = () => { setSearchResultsOpen(false); setShowMobileSearch(false); };

  const handleGlobalSearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (liveSearchActive) {
      setShowMobileSearch(false);
      return;
    }
    const query = globalSearchInput.value.trim();
    if (!query) return;
    navigate(`${searchDestination}?search=${encodeURIComponent(query)}`);
    setShowMobileSearch(false);
  };

  const getIcon = (type: string) => {
    switch(type) {
      case 'task': return <FileText className="w-4 h-4 text-accent" />;
      case 'success': return <CheckCircle2 className="w-4 h-4 text-emerald-500" />;
      case 'status': return <Info className="w-4 h-4 text-amber-500" />;
      default: return <AlertCircle className="w-4 h-4 text-accent" />;
    }
  };

  const getBgColor = (type: string) => {
    switch(type) {
      case 'task': return 'bg-accent-soft';
      case 'success': return 'bg-emerald-50';
      case 'status': return 'bg-amber-50';
      default: return 'bg-accent-soft';
    }
  };

  return (
    <header className="app-toolbar sticky top-0 z-10 flex h-[4.5rem] shrink-0 items-center justify-between border-b border-line/80 bg-surface/95 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
      <div className="flex min-w-0 flex-1 items-center">
        <button
          type="button"
          onClick={onMenuClick}
          aria-label={t('Open menu')}
          title={t('Open menu')}
          className="mr-1 inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-control px-2 text-muted sm:mr-2 sm:px-3 transition-[background-color,color,transform] duration-160 hover:bg-inset hover:text-ink active:translate-y-px focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 desk:hidden"
        >
          <Menu aria-hidden="true" className="h-5 w-5" />
          <span className="hidden text-sm font-semibold min-[360px]:inline">{t('Menu')}</span>
        </button>
        <form data-global-search-form onKeyDown={searchKeyDown} onSubmit={handleGlobalSearch} className="relative w-full max-w-md hidden sm:block">
          <span className="absolute inset-y-0 left-0 flex items-center pl-3">
            <Search className="w-5 h-5 text-slate-400" />
          </span>
          <input
            type="text"
            aria-label={t(isClient ? 'Search deliveries' : pathname === '/notifications' ? 'Search notifications' : searchesCompanies ? 'Search companies' : searchDestination === '/clients' ? 'Search client work' : 'Search tasks')}
            aria-keyshortcuts="/"
            data-global-search
            className={cn(inputBase, 'border-transparent bg-inset py-2.5 pl-10 pr-10 shadow-none focus:bg-surface')}
            placeholder={t(liveSearchPlaceholder ?? (isClient ? 'Search deliveries…' : searchDestination === '/clients' ? 'Search client work…' : 'Search tasks...'))}
            {...globalSearchInput.inputProps}
            onChange={event => { setSearchResultsOpen(true); globalSearchInput.inputProps.onChange(event); }}
            onFocus={() => setSearchResultsOpen(true)}
          />
          {!globalSearchInput.value && <ShortcutKey className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">/</ShortcutKey>}
          {globalSearchInput.value && (
            <button type="button" aria-label={t('Clear search')} onClick={() => globalSearchInput.commit('')} className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          )}
          {searchResultsOpen && globalSearchInput.value.trim() && <GlobalSearchResults query={globalSearchValue} onClose={closeSearchResults} />}
        </form>
      </div>

      <div className="flex shrink-0 items-center gap-0 min-[360px]:gap-1 sm:gap-2">
        <LanguageSwitcher compact />
        <IconButton
          label={t('Search')}
          onClick={() => setShowMobileSearch(value => !value)}
          className="sm:hidden"
        >
          {showMobileSearch ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
        </IconButton>
        <div className="relative flex items-center" ref={appearanceRef}>
          <IconButton onClick={onToggleTheme} label={t('ui.switchMode', { mode: resolvedTheme === 'dark' ? t('day') : t('night') })} aria-pressed={resolvedTheme === 'dark'} aria-keyshortcuts="Shift+D" className="rounded-r-none">
            {resolvedTheme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </IconButton>
          <button ref={appearanceTriggerRef} type="button" onClick={() => setShowAppearance(value => !value)} onKeyDown={event => { if (event.key === 'Escape' && showAppearance) { event.preventDefault(); closeAppearance(true); } }} aria-label={t('Appearance settings')} aria-haspopup="menu" aria-expanded={showAppearance} aria-controls="appearance-menu" className="flex h-11 w-11 items-center justify-center rounded-r-control text-muted hover:bg-inset hover:text-ink"><ChevronDown className="h-4 w-4" /></button>
          {showAppearance && <div id="appearance-menu" role="menu" aria-label={t('Appearance')} className="absolute right-0 top-12 z-50 w-44 rounded-panel bg-surface p-1.5 shadow-float ring-1 ring-line">
            {([{ id: 'light', label: 'Light', icon: Sun }, { id: 'dark', label: 'Dark', icon: Moon }, { id: 'system', label: 'System', icon: Monitor }] as const).map((option, index) => <button key={option.id} ref={node => { appearanceItemRefs.current[index] = node; }} type="button" role="menuitemradio" aria-checked={themePreference === option.id} onKeyDown={event => handleAppearanceKeyDown(event, index)} onClick={() => { onSetThemePreference(option.id); closeAppearance(true); }} className={cn('flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 text-sm transition-colors duration-160', themePreference === option.id ? 'bg-accent-soft font-semibold text-accent' : 'text-muted hover:bg-inset hover:text-ink')}><option.icon className="h-4 w-4" />{t(option.label)}</button>)}
            {/* Less-used controls live here so the header keeps only search, language, theme and notifications. */}
            <div role="separator" className="my-1 h-px bg-line" />
            <button ref={node => { appearanceItemRefs.current[3] = node; }} type="button" role="menuitem" onKeyDown={event => handleAppearanceKeyDown(event, 3)} onClick={() => { closeAppearance(false); onOpenShortcuts(); }} aria-keyshortcuts="?" className="hidden min-h-11 w-full items-center gap-2.5 rounded-control px-3 text-sm text-muted transition-colors duration-160 hover:bg-inset hover:text-ink sm:flex"><Keyboard className="h-4 w-4" />{t('Keyboard shortcuts')}</button>
            <button ref={node => { appearanceItemRefs.current[4] = node; }} type="button" role="menuitemcheckbox" aria-checked={soundEnabled} onKeyDown={event => handleAppearanceKeyDown(event, 4)} onClick={handleToggleSound} className="flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 text-sm text-muted transition-colors duration-160 hover:bg-inset hover:text-ink">{soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}{t('Notification sound')}</button>
          </div>}
        </div>
        {/* Phones reach notifications from the bottom bar's Inbox, so the header keeps only search, language and theme. */}
        <div className="relative hidden sm:block" ref={notifRef}>
          <IconButton
            onClick={handleBellClick}
            label={t('Notifications')}
            aria-expanded={showNotifications}
            aria-controls="header-notifications-menu"
            className="relative"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-red-700 px-1 text-xs font-bold leading-none text-white">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </IconButton>

          {/* Notifications Dropdown */}
          {showNotifications && (
            <div id="header-notifications-menu" role="region" aria-label={t('Notification preview')} className="calm-raised absolute right-0 z-50 mt-2 w-[calc(100vw-2rem)] max-w-80 overflow-hidden">
              <div className="flex items-center justify-between border-b border-line/80 bg-inset/80 px-4 py-3">
                <div>
                  <h3 className="font-bold text-slate-900">{t('Notifications')}</h3>
                  <p className="text-xs text-slate-500">
                    {unreadCount > 0 ? t('ui.unreadCount', { count: unreadCount }) : t('All caught up')}
                  </p>
                </div>
                {unreadCount > 0 ? (
                  <span className="rounded-tag bg-accent-soft px-2 py-1 text-xs font-medium text-accent">
                    {unreadCount} {t('New')}
                  </span>
                ) : null}
              </div>
              {notificationReadActions.error && <p className="px-4 py-3 text-sm text-red-700" role="alert"><SystemMessage message={notificationReadActions.error} /></p>}
              <div className="max-h-80 overflow-y-auto custom-scrollbar">
                {previewNotifications.length > 0 ? previewNotifications.map(notif => (
                  <Link
                    key={notif.id}
                    to={notificationRouteToPath(notif.route ?? (notif as typeof notif & { link?: string }).link)}
                    onClick={() => {
                      void notificationReadActions.markRead(notif.id);
                      onCloseNotifications();
                    }}
                    className="flex items-start gap-3 border-b border-line/60 bg-surface px-4 py-3 transition-colors hover:bg-inset/70"
                  >
                    <div className={`rounded-lg p-2 shrink-0 ${getBgColor(notificationIconType(notif))}`}>
                      {getIcon(notificationIconType(notif))}
                    </div>
                    <div className="min-w-0 flex-1">
                      <React.Suspense fallback={<span className="text-sm text-muted">{t('Loading notifications...')}</span>}>
                        <NotificationPreviewText notification={notif} />
                      </React.Suspense>
                    </div>
                    <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand" aria-hidden="true"></div>
                  </Link>
                )) : (
                  <div className="px-4 py-8 text-center">
                    <p className="text-sm font-semibold text-slate-600">{t('No unread notifications')}</p>
                    <p className="mt-1 text-xs leading-5 text-slate-400">{t('You are all caught up.')}</p>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-line/80 bg-inset/80 px-3 py-2.5">
                <Link
                  to="/notifications"
                  onClick={onCloseNotifications}
                  className="rounded-tag px-2 py-1.5 text-xs font-semibold text-accent transition-colors hover:bg-accent-soft"
                >
                  {t('View all notifications')}
                </Link>
                {unreadCount > 0 && (
                  <button aria-busy={notificationReadActions.isUpdating}
                    type="button"
                    onClick={() => void notificationReadActions.markAllRead()}
                    disabled={notificationReadActions.isUpdating}
                    className="rounded-tag px-2 py-1.5 text-xs font-semibold text-muted transition-colors hover:bg-surface hover:text-accent disabled:cursor-wait disabled:opacity-60"
                  >
                    {notificationReadActions.isUpdating ? t('Saving...') : t('Mark all read')}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 border-l border-line pl-2 sm:pl-4">
          <div className="hidden flex-col items-end whitespace-nowrap lg:flex">
            <span data-i18n-skip className="text-sm font-semibold leading-tight text-slate-950">{currentUser.name}</span>
            <span className="text-xs text-slate-500">
              {getLocalizedRole(getEffectiveRoleName(currentUser, rolePermissions), locale)} - {getMemberDepartments(currentUser).map(item => getLocalizedDepartment(item, locale)).join(', ')}
            </span>
          </div>
          <UserAvatar src={currentUser.avatar} name={currentUser.name} className="h-9 w-9 rounded-control ring-1 ring-line" />
        </div>
      </div>
      {showMobileSearch && (
        <form data-global-search-form onKeyDown={searchKeyDown} onSubmit={handleGlobalSearch} className="absolute inset-x-0 top-16 border-b border-line bg-surface p-3 sm:hidden">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={mobileSearchRef}
              type="text"
              autoFocus
              aria-label={t(isClient ? 'Search deliveries' : searchesCompanies ? 'Search companies' : searchDestination === '/clients' ? 'Search client work' : 'Search tasks')}
              aria-keyshortcuts="/"
              data-global-search
              className={cn(inputBase, 'py-2.5 pl-10 pr-10')}
              placeholder={t(liveSearchPlaceholder ?? (isClient ? 'Search deliveries…' : searchDestination === '/clients' ? 'Search client work…' : 'Search tasks...'))}
              {...globalSearchInput.inputProps}
              onChange={event => { setSearchResultsOpen(true); globalSearchInput.inputProps.onChange(event); }}
              onFocus={() => setSearchResultsOpen(true)}
            />
            {globalSearchInput.value && (
              <button type="button" aria-label={t('Clear search')} onClick={() => globalSearchInput.commit('')} className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {searchResultsOpen && globalSearchInput.value.trim() && <GlobalSearchResults query={globalSearchValue} onClose={closeSearchResults} />}
        </form>
      )}
    </header>
  );
};

export default Navbar;
