import { confirmLeave } from '../lib/askConfirm';
import { recordDiagnostic } from '../lib/diagnostics';
import { useEffect, useRef } from 'react';
import { useBlocker, useLocation } from 'react-router-dom';
import { useStore } from '../store';
import { hasBlockingUnsavedChanges, hasUnsavedChanges } from '../lib/unsavedChanges';
import { useI18n } from './I18nProvider';

export default function NavigationGuard() {
  const { t } = useI18n();
  const location = useLocation();
  useEffect(() => {
    const start = performance.now();
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => recordDiagnostic('route.ready', performance.now() - start)); });
    return () => cancelAnimationFrame(frame);
  }, [location.key]);
  // A navigation the app makes for the user (e.g. clearing a list filter that
  // would hide a record they just saved) marks itself and is not a leave.
  // Settings keeps every tab mounted, so switching tabs loses nothing.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => Boolean(useStore.getState().currentUser) && hasUnsavedChanges()
    && !(nextLocation.state as { skipUnsavedGuard?: boolean } | null)?.skipUnsavedGuard
    && !(currentLocation.pathname === '/settings' && nextLocation.pathname === '/settings') && (
    currentLocation.pathname !== nextLocation.pathname
    || currentLocation.search !== nextLocation.search
    || currentLocation.hash !== nextLocation.hash
  ));
  const asking = useRef(false);
  const latest = useRef(blocker);
  latest.current = blocker;
  useEffect(() => {
    if (blocker.state !== 'blocked' || asking.current) return;
    if (hasBlockingUnsavedChanges()) { blocker.reset(); return; }
    asking.current = true;
    void confirmLeave(t).then(leave => {
      asking.current = false;
      const held = latest.current;
      if (held.state !== 'blocked') return;
      if (leave) held.proceed(); else held.reset();
    });
  }, [blocker, t]);
  return null;
}
