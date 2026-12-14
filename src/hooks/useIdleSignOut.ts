import { useEffect } from 'react';
import { hasUnsavedChanges } from '../lib/unsavedChanges';
import { isIdleExpired, markIdleSignOutNotice, readLastActivity, recordActivity } from '../lib/idleSignOut';
import { shouldUseSecureSupabase, signOutSecureSession } from '../lib/supabaseClient';
import { clearWorkspaceSession, useStore } from '../store';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
const CHECK_EVERY_MS = 60 * 1000;

/**
 * Signs a member out after 8 hours with no activity in any tab. Work that is
 * not saved yet is never thrown away: the sign-out waits until it is saved.
 * The sign-in page brings them back to the same page.
 */
export const useIdleSignOut = (signedIn: boolean) => {
  useEffect(() => {
    if (!signedIn || !shouldUseSecureSupabase()) return;
    recordActivity(Date.now(), true);
    let signingOut = false;

    const check = () => {
      if (signingOut || !isIdleExpired(readLastActivity(), Date.now())) return;
      const backend = useStore.getState().backend;
      if (hasUnsavedChanges() || backend.pendingMutations > 0) return;
      signingOut = true;
      markIdleSignOutNotice();
      clearWorkspaceSession();
      void signOutSecureSession();
    };
    const onActivity = () => recordActivity();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };

    ACTIVITY_EVENTS.forEach(name => window.addEventListener(name, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    return () => {
      ACTIVITY_EVENTS.forEach(name => window.removeEventListener(name, onActivity));
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [signedIn]);
};
