import { beforeEach, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  process.env.VITE_AITASK_BACKEND = 'supabase';
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
});
const mocks = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));
vi.mock('../lib/supabaseClient', () => ({
  supabase: { auth: {
    getSession: async () => ({ data: { session: { user: { id: 'auth-1' } } }, error: null }),
    getUser: async () => ({ data: { user: { id: 'auth-1' } }, error: null }),
  } },
  shouldUseSecureSupabase: () => true,
  resolveAuthEmail: (value: string) => value,
}));
vi.mock('../lib/secureWorkspace', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/secureWorkspace')>(),
  loadSecureWorkspace: mocks.load,
  saveSecureWorkspace: mocks.save,
  savedCopyNeedsRefresh: async () => false,
  loadSecureBackendCapabilities: async () => ({ compatible: true }),
}));
import { clearWorkspaceSession, useStore } from './index';
import type { User } from '../types';
import type { PersistedWorkspaceState } from '../lib/supabaseSnapshot';

const initial = useStore.getState();
const actor: User = { id: 'pm', authUserId: 'auth-1', name: 'PM', role: 'Project Manager', departments: ['Management'] };
const saved = () => ({
  state: { ...initial, users: [actor], clients: [], projects: [], tasks: [], clientPlans: [], serviceCycles: [], deliverables: [] },
  currentUser: actor, notificationFeed: { unreadCount: 0 }, revision: { version: 1, updatedAt: '2026-12-24T00:00:00Z' },
});
const plan = { clientName: 'Late Load Co', planName: 'Late load plan', origin: 'custom' as const, serviceItems: [{ id: 'item', name: 'Design', platforms: [], unit: 'item', quantity: 1, unitPriceMinor: 100 }], startDate: '2026-09-01', billingDay: 1, discountType: 'none' as const, discountValue: 0, taxRateBps: 0 };
const planNames = (state: Pick<PersistedWorkspaceState, 'clientPlans'>) => (state.clientPlans || []).map(item => item.name);

beforeEach(() => {
  vi.resetAllMocks();
  clearWorkspaceSession();
  mocks.save.mockResolvedValue({ ok: true, commandId: 'saved', workspaceVersion: 2 });
});

// React's development mode starts the app twice. The first start opened the page
// and the second, slower one put the older saved copy over an edit made meanwhile:
// nothing was sent, and the form was told "saved".
it('saves an edit made while a second start of the app was still loading', async () => {
  let finishLate = () => undefined as void;
  mocks.load.mockResolvedValueOnce(saved()).mockImplementationOnce(() => new Promise(resolve => { finishLate = () => resolve(saved()); }));
  const first = useStore.getState().initializeBackend();
  const second = useStore.getState().initializeBackend();
  await first;
  expect(useStore.getState().backend.isLoading).toBe(false);

  // A background refresh is running, so the save has to wait its turn.
  useStore.setState(state => ({ backend: { ...state.backend, isPulling: true } }));
  expect(useStore.getState().createClientWithPlan(plan).ok).toBe(true);
  const saving = useStore.getState().commitPendingMutation('client_plan.manage');
  finishLate();
  await second;
  useStore.setState(state => ({ backend: { ...state.backend, isPulling: false } }));

  expect(await saving).toEqual({ ok: true });
  expect(planNames(useStore.getState())).toContain('Late load plan');
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(planNames(mocks.save.mock.calls[0][0])).toContain('Late load plan');
});

it('starts again for a new sign-in, and after an earlier start has finished', async () => {
  mocks.load.mockImplementation(async () => saved());
  const before = useStore.getState().initializeBackend();
  clearWorkspaceSession();
  await Promise.all([before, useStore.getState().initializeBackend()]);
  expect(useStore.getState().currentUser?.id).toBe('pm');
  const loads = mocks.load.mock.calls.length;
  await useStore.getState().initializeBackend();
  expect(mocks.load).toHaveBeenCalledTimes(loads + 1);
});
