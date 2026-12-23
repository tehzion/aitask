import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  process.env.VITE_AITASK_BACKEND = 'supabase';
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
});
const mocks = vi.hoisted(() => ({ load: vi.fn(), signIn: vi.fn() }));
vi.mock('../lib/supabaseClient', () => ({
  supabase: { auth: { signInWithPassword: mocks.signIn, signOut: vi.fn() } },
  shouldUseSecureSupabase: () => true,
  resolveAuthEmail: (value: string) => value,
  subscribeToCurrentMemberAccessChanges: () => () => undefined,
  subscribeToWorkspaceRevisionChanges: () => () => undefined,
  subscribeToWorkspaceTaskChanges: () => () => undefined,
  subscribeToWorkspaceNotificationChanges: () => () => undefined,
}));
vi.mock('../lib/secureWorkspace', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/secureWorkspace')>(),
  loadSecureWorkspace: mocks.load,
  loadSecureBackendCapabilities: async () => ({ compatible: true }),
}));
import { useStore, clearWorkspaceSession } from './index';
import type { Task, User } from '../types';

const initial = useStore.getState();
const client: User = { id: 'client-a', authUserId: 'client-a-auth', name: 'Client', role: 'Client', departments: ['Client'], department: 'Client', companyName: 'Acme' };

beforeEach(() => {
  const storage = () => { const values = new Map<string, string>(); return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) }; };
  vi.stubGlobal('window', { localStorage: storage(), sessionStorage: storage(), setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, location: { hostname: 'localhost' }, setInterval: vi.fn(() => 1), clearInterval: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: vi.fn(), removeEventListener: vi.fn() });
  clearWorkspaceSession();
  mocks.signIn.mockResolvedValue({ data: { user: { id: client.authUserId } }, error: null });
});
afterEach(() => vi.unstubAllGlobals());

// Without the marker the save sends masked fields (department, priority…) and
// the server refuses the client's approval.
it('keeps the client marker on tasks after sign-in', async () => {
  const task = { id: 'T-client', clientName: 'Acme', serviceType: 'Design', title: 'Logo', description: '', department: 'Client', assignedTo: 'staff-a', createdBy: 'client-portal', recurrenceFrequency: 'None', updatedAt: '2026-12-01T00:00:00.000Z', priority: 'Medium', startDate: '2026-12-01', dueDate: '', status: 'Approved', completionPercentage: 100, isCompleted: false, revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false, visibility: 'client-visible', clientProjection: true } as unknown as Task;
  mocks.load.mockResolvedValue({ state: { ...initial, users: [client], tasks: [task] }, currentUser: client, revision: { version: 1 } });

  expect(await useStore.getState().login('client@acme.test', 'pw')).toEqual({ ok: true });

  expect(useStore.getState().tasks.find(item => item.id === 'T-client')?.clientProjection).toBe(true);
});
