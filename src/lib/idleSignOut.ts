/**
 * Sign out after a long time with no activity in any tab, so an unattended,
 * signed-in computer does not stay open on client prices and payments.
 * Activity in one tab counts for all tabs of this browser.
 */
export const IDLE_SIGN_OUT_MS = 8 * 60 * 60 * 1000;
const ACTIVITY_KEY = 'aitask.lastActivityAt';
const NOTICE_KEY = 'aitask.idleSignOutNotice';
/** Writing on every keystroke is wasteful; a minute is precise enough. */
const RECORD_EVERY_MS = 60 * 1000;

let lastRecorded = 0;

export const readLastActivity = (): number | null => {
  try {
    const value = Number(window.localStorage.getItem(ACTIVITY_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
};

export const recordActivity = (now = Date.now(), force = false) => {
  if (!force && now - lastRecorded < RECORD_EVERY_MS) return;
  lastRecorded = now;
  try { window.localStorage.setItem(ACTIVITY_KEY, String(now)); } catch { /* storage unavailable */ }
};

/** No activity recorded yet counts as active: the clock starts now. */
export const isIdleExpired = (lastActivity: number | null, now: number, limit = IDLE_SIGN_OUT_MS) =>
  lastActivity !== null && now - lastActivity >= limit;

export const markIdleSignOutNotice = () => {
  try { window.sessionStorage.setItem(NOTICE_KEY, '1'); } catch { /* storage unavailable */ }
};

/** Whether the sign-in page should explain an idle sign-out. Reading does not clear it. */
export const hasIdleSignOutNotice = () => {
  try { return window.sessionStorage.getItem(NOTICE_KEY) === '1'; } catch { return false; }
};

/** The sign-in page clears the notice once shown, so it appears only once. */
export const clearIdleSignOutNotice = () => {
  try { window.sessionStorage.removeItem(NOTICE_KEY); } catch { /* storage unavailable */ }
};

export const resetIdleSignOutForTests = () => { lastRecorded = 0; };
