import { APP_BUILD_ID } from './appVersion';
import { isChunkLoadError } from './chunkRecovery';
import { SECURE_WORKSPACE_ID } from './secureWorkspaceIds';
import { shouldUseSecureSupabase, supabase } from './supabaseClient';

export type ClientErrorKind = 'render' | 'error' | 'rejection';

/** At most this many reports leave one page load; the server also caps per person. */
const MAX_REPORTS_PER_PAGE = 10;
const sent = new Set<string>();

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LONG_TOKEN = /\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Za-z0-9_-]{40,})\b/g;

/** Keep error text useful but free of addresses and tokens. */
export const scrubErrorText = (text: string, max: number) =>
  text.replace(EMAIL, '[email]').replace(LONG_TOKEN, '[token]').slice(0, max);

const describe = (error: unknown) => {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack || '' };
  if (typeof error === 'string') return { message: error, stack: '' };
  try { return { message: JSON.stringify(error) ?? String(error), stack: '' }; } catch { return { message: String(error), stack: '' }; }
};

/** Errors that are noise or handled elsewhere: chunk reloads, aborted requests, browser extensions. */
export const isIgnorableError = (message: string, stack = '') =>
  !message.trim()
  || isChunkLoadError(message)
  || /AbortError|The user aborted a request|ResizeObserver loop/i.test(message)
  || /chrome-extension:|moz-extension:|safari-extension:/i.test(stack);

export const reportClientError = (kind: ClientErrorKind, error: unknown) => {
  if (typeof window === 'undefined' || !shouldUseSecureSupabase()) return;
  const { message, stack } = describe(error);
  if (isIgnorableError(message, stack)) return;
  const route = window.location.pathname;
  const key = `${kind}\u0000${message}\u0000${route}`;
  if (sent.has(key) || sent.size >= MAX_REPORTS_PER_PAGE) return;
  sent.add(key);
  void (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      await supabase.rpc('aitask_report_client_error', {
        p_workspace_id: SECURE_WORKSPACE_ID,
        p_kind: kind,
        p_message: scrubErrorText(message, 1000),
        p_stack: scrubErrorText(stack, 4000),
        p_route: route,
        p_app_version: APP_BUILD_ID,
        p_user_agent: navigator.userAgent.slice(0, 300),
      });
    } catch {
      // Reporting must never cause another error.
    }
  })();
};

export const registerErrorReporting = () => {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', event => reportClientError('error', event.error ?? event.message));
  window.addEventListener('unhandledrejection', event => reportClientError('rejection', (event as PromiseRejectionEvent).reason));
};

/** For tests. */
export const resetErrorReportingForTests = () => sent.clear();
