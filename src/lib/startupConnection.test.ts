import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasStoredSignIn, isConnectionFailure } from './startupConnection';
import { isAppleTouchDevice } from './installApp';

// A small stand-in for the browser's per-tab storage.
const storage = new Map<string, string>();
const sessionStorage = new Proxy({
  setItem: (key: string, value: string) => { storage.set(key, value); },
  getItem: (key: string) => storage.get(key) ?? null,
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => storage.clear(),
}, { ownKeys: () => [...storage.keys()], getOwnPropertyDescriptor: (_, key) => storage.has(String(key)) ? { enumerable: true, configurable: true, value: storage.get(String(key)) } : undefined });

beforeEach(() => { vi.stubGlobal('window', { sessionStorage }); });
afterEach(() => { vi.unstubAllGlobals(); storage.clear(); });

describe('opening AiTask without a connection', () => {
  it('counts an unreachable server as a connection failure', () => {
    expect(isConnectionFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(isConnectionFailure(new TypeError('Load failed'))).toBe(true);
    expect(isConnectionFailure({ name: 'AuthRetryableFetchError', status: 0, message: '{}' })).toBe(true);
    expect(isConnectionFailure({ status: 503, message: 'Service Unavailable' })).toBe(true);
    expect(isConnectionFailure(new Error('Workspace loading timed out. Please retry.'))).toBe(true);
  });

  it('counts a server that is down, overloaded or hanging as a connection failure', () => {
    expect(isConnectionFailure({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' })).toBe(true);
    expect(isConnectionFailure({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(true);
    expect(isConnectionFailure({ code: '53300', message: 'too many connections' })).toBe(true);
    expect(isConnectionFailure({ message: '<html><body>502 Bad Gateway</body></html>' })).toBe(true);
    expect(isConnectionFailure({ message: 'upstream request timeout' })).toBe(true);
    expect(isConnectionFailure(new DOMException('The operation was aborted.', 'AbortError'))).toBe(true);
    const slow = Object.assign(new Error('The server took too long to respond. Please try again.'), { name: 'SyncRequestTimeoutError' });
    expect(isConnectionFailure(slow)).toBe(true);
    expect(isConnectionFailure(new Error('Workspace changed during loading. Please retry.'))).toBe(true);
  });

  it('sends a refused sign-in or a missing permission to the sign-in page', () => {
    expect(isConnectionFailure({ name: 'AuthApiError', status: 403, code: 'bad_jwt', message: 'invalid JWT' })).toBe(false);
    expect(isConnectionFailure({ code: '42501', message: 'permission denied' })).toBe(false);
    expect(isConnectionFailure(new Error('Your session has expired. Sign in again.'))).toBe(false);
    expect(isConnectionFailure({ code: 'PGRST301', message: 'JWT expired' })).toBe(false);
    expect(isConnectionFailure(new Error('This authenticated account is not an AiTask workspace member.'))).toBe(false);
    expect(isConnectionFailure(null)).toBe(false);
  });

  it('is a connection failure whenever the phone itself is offline', () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(isConnectionFailure(new Error('anything'))).toBe(true);
  });

  it('finds a sign-in kept for this tab', () => {
    expect(hasStoredSignIn()).toBe(false);
    sessionStorage.setItem('sb-project-auth-token', '{}');
    expect(hasStoredSignIn()).toBe(true);
  });
});

it('tells an iPad from a Mac by its touch screen', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
  expect(isAppleTouchDevice(mac, 5)).toBe(true);
  expect(isAppleTouchDevice(mac, 0)).toBe(false);
  expect(isAppleTouchDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', 5)).toBe(true);
});
