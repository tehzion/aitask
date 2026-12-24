/** Pauses between automatic tries to open the workspace; the last one repeats. */
export const STARTUP_RETRY_DELAYS_MS = [4_000, 8_000, 15_000, 30_000];

/**
 * True when opening the workspace failed because the server could not be
 * reached or could not answer just now. A refused sign-in or a missing permission is an answer, so it is not.
 */
export const isConnectionFailure = (error: unknown): boolean => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!error || typeof error !== 'object') return false;
  const { name, status, code, message } = error as { name?: string; status?: number; code?: string; message?: string };
  if (name === 'AuthRetryableFetchError' || (typeof status === 'number' && status >= 500)) return true;
  if (name === 'AbortError' || name === 'TimeoutError' || name === 'SyncRequestTimeoutError') return true;
  // The server answered, but its database was down, full, restarting or too slow.
  if (typeof code === 'string' && /^(PGRST00[0-3]|08|53|57)/.test(code)) return true;
  if (code || (typeof status === 'number' && status > 0)) return false;
  // A gateway in front of the server answers with a web page, not with data.
  return /^\s*<|failed to fetch|fetch failed|network|load failed|connection|timed? ?out|abort|gateway|unavailable|changed during loading/i.test(message || '');
};

/** This tab holds a sign-in, whether or not the server could confirm it yet. */
export const hasStoredSignIn = (): boolean => {
  if (typeof window === 'undefined') return false;
  try { return Object.keys(window.sessionStorage).some(key => /^sb-.+-auth-token$/.test(key)); } catch { return false; }
};

/** How long opening waits for the sign-in check before saying so. The next try picks up a slow answer. */
export const SIGN_IN_CHECK_LIMIT_MS = 10_000;

export const withSignInLimit = async <T>(request: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Checking the sign-in timed out.')), SIGN_IN_CHECK_LIMIT_MS); }),
    ]);
  } finally { clearTimeout(timer); }
};
