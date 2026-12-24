import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  process.env.VITE_AITASK_BACKEND = 'supabase';
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
});
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn(), load: vi.fn(), stored: vi.fn() }));
vi.mock('../lib/supabaseClient', () => ({
  supabase: { auth: { getSession: mocks.getSession, getUser: mocks.getUser } },
  shouldUseSecureSupabase: () => true,
  resolveAuthEmail: (value: string) => value,
}));
vi.mock('../lib/secureWorkspace', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/secureWorkspace')>(),
  loadSecureWorkspace: mocks.load,
  loadSecureBackendCapabilities: async () => ({ compatible: true }),
}));
vi.mock('../lib/startupConnection', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/startupConnection')>(),
  hasStoredSignIn: mocks.stored,
}));
import { SIGN_IN_CHECK_LIMIT_MS } from '../lib/startupConnection';
import { clearWorkspaceSession, useStore } from './index';

const initial = useStore.getState();
const session = { user: { id: 'auth-1' } };
const open = () => useStore.getState().initializeBackend();
const backend = () => useStore.getState().backend;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
  clearWorkspaceSession();
  mocks.stored.mockReturnValue(true);
  mocks.getSession.mockResolvedValue({ data: { session }, error: null });
  mocks.getUser.mockResolvedValue({ data: { user: session.user }, error: null });
});

describe('opening the workspace when the server cannot be reached', () => {
  it('says so instead of treating the person as signed out, and recovers on the next try', async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 }) });
    await open();
    expect(backend()).toMatchObject({ startupUnreachable: true, isLoading: false });

    const actor = { id: 'm1', authUserId: 'auth-1', name: 'PM', role: 'Project Manager', departments: ['Management'] };
    mocks.load.mockResolvedValue({ state: { ...initial, users: [actor] }, currentUser: actor, notificationFeed: { unreadCount: 0 }, revision: { version: 1, updatedAt: '2026-12-24T00:00:00Z' } });
    await open();
    expect(backend().startupUnreachable).toBe(false);
    expect(useStore.getState().currentUser?.id).toBe('m1');
  });

  it('still sends a refused sign-in to the sign-in page', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: Object.assign(new Error('invalid JWT'), { status: 403, code: 'bad_jwt' }) });
    await open();
    expect(backend().startupUnreachable).toBe(false);
  });

  it('does not claim a sign-in that this tab does not have', async () => {
    mocks.stored.mockReturnValue(false);
    mocks.getSession.mockRejectedValue(new TypeError('Failed to fetch'));
    await open();
    expect(backend().startupUnreachable).toBe(false);
  });

  it('stops waiting for a sign-in check that never answers', async () => {
    vi.useFakeTimers();
    mocks.getSession.mockReturnValue(new Promise(() => undefined));
    const opening = open();
    await vi.advanceTimersByTimeAsync(SIGN_IN_CHECK_LIMIT_MS);
    await opening;
    expect(backend().startupUnreachable).toBe(true);
  });
});
