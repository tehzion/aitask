import NavigationGuard from '../components/NavigationGuard';
import ConfirmHost from '../components/ConfirmHost';
import TaskEntryTracker from './TaskEntryTracker';
import NotFound from '../components/NotFound';
import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useI18n } from '../components/I18nProvider';
import { useAppLifecycle } from './useAppLifecycle';
import { PrivateRoute, RoleRoute } from './routeGuards';
import BootScreen from '../components/BootScreen';
import { getPageKind, type PageKind } from '../lib/pageKind';
import { isClientLinkTab } from '../lib/clientLinkMember';
import { useStore } from '../store';
import { hasUnsavedChanges } from '../lib/unsavedChanges';

const loadLayout = () => import('../components/Layout');
const pages = {
  home: () => import('../pages/Dashboard'),
  tasks: () => import('../pages/Tasks'),
  manage: () => import('../pages/ManageWork'),
  calendar: () => import('../pages/Calendar'),
  clients: () => import('../pages/DeliveryTracker'),
  client: () => import('../pages/ClientWorkspace'),
  clientReport: () => import('../pages/ClientMonthReport'),
  projects: () => import('../pages/Clients'),
  reports: () => import('../pages/Reports'),
  approvals: () => import('../pages/Approvals'),
  notifications: () => import('../modules/notifications/pages/Notifications'),
  settings: () => import('../pages/Settings'),
  help: () => import('../pages/Help'),
} satisfies Record<PageKind, () => Promise<{ default: React.ComponentType }>>;

const Layout = React.lazy(loadLayout);
const Dashboard = React.lazy(pages.home);
const Tasks = React.lazy(pages.tasks);
const ManageWork = React.lazy(pages.manage);
const Calendar = React.lazy(pages.calendar);
const DeliveryTracker = React.lazy(pages.clients);
const ClientWorkspace = React.lazy(pages.client);
const ClientMonthReport = React.lazy(pages.clientReport);
const Companies = React.lazy(pages.projects);
const Reports = React.lazy(pages.reports);
const Approvals = React.lazy(pages.approvals);
const Notifications = React.lazy(pages.notifications);
const Settings = React.lazy(pages.settings);
const Help = React.lazy(pages.help);
const Login = React.lazy(() => import('../pages/Login'));
const AccountPassword = React.lazy(() => import('../pages/AccountPassword'));
const ClientLink = React.lazy(() => import('../pages/ClientLink'));
const Feedback = React.lazy(() => import('../pages/Feedback'));
const FeedbackResults = React.lazy(() => import('../pages/FeedbackResults'));

const PUBLIC_PATH = /^\/(?:login|client-link|account|feedback)(?:\/|$)/;

/** A signed-in person waits for their work and the page together, not one after the other. */
const preloadOpeningPage = () => {
  try {
    const signedIn = Object.keys(window.sessionStorage).some(key => /^sb-.+-auth-token$/.test(key));
    if (!signedIn || PUBLIC_PATH.test(window.location.pathname)) return;
  } catch { return; }
  // A failed early download is reported when the page itself is opened.
  void loadLayout().catch(() => undefined);
  void pages[getPageKind(window.location.pathname)]().catch(() => undefined);
};
preloadOpeningPage();

function AppContent() {
  const { t } = useI18n();
  const { hasDrafts, isOnline, isUpdateReady } = useAppLifecycle();
  const isStartupUnreachable = useStore(state => !state.currentUser && Boolean(state.backend.startupUnreachable));
  const isSignedIn = useStore(state => Boolean(state.currentUser));

  return (
    <>
      <NavigationGuard />
      <ConfirmHost />
      <TaskEntryTracker />
      <React.Suspense fallback={<BootScreen />}>
        <Routes>
          {/* A client who came in through a private link has no password to sign in with. */}
          <Route path="/login" element={isClientLinkTab() ? <Navigate to="/client-link" replace /> : <Login />} />
          <Route path="/client-link" element={<ClientLink />} />
          <Route path="/account/password" element={<AccountPassword />} />
          <Route path="/feedback" element={<Feedback />} />
          <Route path="/feedback/results" element={<FeedbackResults />} />
          <Route path="/dashboard" element={<Navigate to="/" replace />} />

          <Route path="/" element={
            <PrivateRoute>
              <Layout />
            </PrivateRoute>
          }>
            <Route index element={<RoleRoute path="/"><Dashboard /></RoleRoute>} />
            <Route path="tasks" element={<RoleRoute path="/tasks"><Tasks /></RoleRoute>} />
            <Route path="manage" element={<RoleRoute path="/manage"><ManageWork /></RoleRoute>} />
            <Route path="calendar" element={<RoleRoute path="/calendar"><Calendar /></RoleRoute>} />
            <Route path="clients" element={<RoleRoute path="/clients"><DeliveryTracker /></RoleRoute>} />
            {/* ClientWorkspace performs client ownership and assigned-staff checks itself. */}
            <Route path="clients/:clientId" element={<ClientWorkspace />} />
            {/* The report checks PM ownership of the company itself. */}
            <Route path="clients/:clientId/report" element={<ClientMonthReport />} />
            <Route path="projects" element={<RoleRoute path="/projects"><Companies /></RoleRoute>} />
            <Route path="reports" element={<RoleRoute path="/reports"><Reports /></RoleRoute>} />
            <Route path="approvals" element={<RoleRoute path="/approvals"><Approvals /></RoleRoute>} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="settings" element={<RoleRoute path="/settings"><Settings /></RoleRoute>} />
            <Route path="help" element={<Help />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </React.Suspense>

      {!isOnline && !isStartupUnreachable && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-4 right-4 z-[70] mx-auto flex max-w-xl items-start gap-3 rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-white shadow-xl shadow-slate-950/20 md:bottom-auto md:left-auto md:right-5 md:top-20"
        >
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-sky-300" />
          <div>
            <p className="text-sm font-semibold">{t('shell.offlineTitle')}</p>
            <p className="mt-0.5 text-xs leading-5 text-slate-300">{t(isSignedIn ? 'shell.offlineDescription' : 'shell.offlineSignedOut')}</p>
          </div>
        </div>
      )}

      {isUpdateReady && isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-4 right-4 z-[70] mx-auto flex max-w-xl items-center gap-3 rounded-lg border border-blue-200 bg-white px-4 py-3 text-slate-900 shadow-xl shadow-slate-950/10 md:bottom-5 md:left-auto md:right-5"
        >
          <RefreshCw className="h-5 w-5 shrink-0 text-blue-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t('App update available')}</p>
            <p className="mt-0.5 text-xs leading-5 text-slate-500">{hasDrafts ? t('Save or discard your changes before updating.') : t('Refresh to use the latest AiTask fixes.')}</p>
          </div>
          <button
            type="button"
            disabled={hasDrafts}
            onClick={() => { if (!hasUnsavedChanges()) window.location.reload(); }}
            className="shrink-0 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand/90 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
          >
            {t('Refresh now')}
          </button>
        </div>
      )}
    </>
  );
}

export default AppContent;
