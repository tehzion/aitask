import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  process.env.VITE_AITASK_BACKEND = 'supabase';
  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
});
const mocks = vi.hoisted(() => ({ load: vi.fn(), getUser: vi.fn(), save: vi.fn(), revision: vi.fn(), findUnsaved: vi.fn(), needsRefresh: vi.fn() }));
vi.mock('../lib/supabaseClient', () => ({
  supabase: { auth: { getUser: mocks.getUser } },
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
  saveSecureWorkspace: mocks.save,
  loadSecureWorkspaceRevision: mocks.revision,
  loadSecureBackendCapabilities: async () => ({ compatible: true }),
  findUnsavedRows: mocks.findUnsaved,
  savedCopyNeedsRefresh: mocks.needsRefresh,
}));
import { useStore, clearWorkspaceSession } from './index';
import type { ClientProfile, Task, User } from '../types';

const initial = useStore.getState();
const pm: User = { id: 'pm-intent', authUserId: 'pm-intent-auth', name: 'Intent PM', role: 'Project Manager', departments: ['Operation'], department: 'Operation' };
const company: ClientProfile = { id: 'CL-intent', clientName: 'Intent Co', createdBy: pm.id, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' };

beforeEach(() => {
  vi.clearAllMocks();
  const storage = () => { const values = new Map<string, string>(); return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) }; };
  vi.stubGlobal('window', { localStorage: storage(), sessionStorage: storage(), setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, location: { hostname: 'localhost' }, setInterval: vi.fn(() => 1), clearInterval: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: vi.fn(), removeEventListener: vi.fn() });
  clearWorkspaceSession();
  useStore.setState({ ...initial, currentUser: pm, users: [pm], tasks: [], clients: [company], projects: [], notifications: [], rolePermissions: [], clientPlans: [], serviceCycles: [], deliverables: [], cycleComments: [], backend: { ...initial.backend, mode: 'supabase', status: 'live', isConfigured: true, isLoading: false, isSaving: false, isPulling: false, hasLocalChanges: false, pendingMutations: 0, workspaceVersion: 1 } }, true);
  mocks.revision.mockResolvedValue({ version: 2 });
  mocks.save.mockResolvedValue({ ok: true, data: { ok: true, workspaceVersion: 2 }, commandId: 'cmd-intent', workspaceVersion: 2 });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a workflow step save', () => {
  it('reports Saved. before the follow-up workspace reload, which then runs in the background', async () => {
    mocks.findUnsaved.mockReturnValue([]);
    mocks.getUser.mockResolvedValue({ data: { user: { id: pm.authUserId } }, error: null });
    let releaseLoad: () => void = () => undefined;
    mocks.load.mockImplementation(() => new Promise(resolve => { releaseLoad = () => resolve({ state: useStore.getState(), currentUser: pm, revision: { version: 2 } }); }));
    const step = { id: 'T-step', clientName: 'Intent Co', serviceType: 'Design', title: 'Step', description: '', department: 'Operation', assignedTo: pm.id, createdBy: pm.id, startDate: '2026-12-01', dueDate: '', priority: 'Medium', status: 'Pending', completionPercentage: 0, isCompleted: false, revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false, workflowStepId: 'WS-1', updatedAt: '2026-12-01T00:00:00.000Z' } as unknown as Task;
    useStore.setState(state => ({ tasks: [step], backend: { ...state.backend, hasLocalChanges: true, pendingMutations: 1 } }));

    const result = await useStore.getState().commitPendingMutation('task.update');

    expect(result.ok).toBe(true);
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.load).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledOnce());
    releaseLoad();
  });

  it('waits for the server decision before reporting a review approval as saved', async () => {
    mocks.findUnsaved.mockReturnValue([]);
    mocks.getUser.mockResolvedValue({ data: { user: { id: pm.authUserId } }, error: null });
    mocks.load.mockImplementation(async () => ({ state: useStore.getState(), currentUser: pm, revision: { version: 2 } }));
    const review = { id: 'T-review', clientName: 'Intent Co', serviceType: 'Design', title: 'Review', description: '', department: 'Operation', assignedTo: pm.id, createdBy: pm.id, startDate: '2026-12-01', dueDate: '', priority: 'Medium', status: 'Approved', completionPercentage: 80, isCompleted: false, revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false, workflowStepId: 'WS-2', internalReview: { reviewedBy: pm.id, reviewedAt: '2026-12-03T00:00:00.000Z', inputVersions: [] }, updatedAt: '2026-12-01T00:00:00.000Z' } as unknown as Task;
    useStore.setState(state => ({ tasks: [review], backend: { ...state.backend, hasLocalChanges: true, pendingMutations: 1 } }));

    const result = await useStore.getState().commitPendingMutation('task.update');

    expect(result.ok).toBe(true);
    expect(mocks.load).toHaveBeenCalledOnce();
  });
});

describe('an ordinary save', () => {
  const save = async (needsRefresh: boolean) => {
    mocks.findUnsaved.mockReturnValue([]);
    mocks.needsRefresh.mockResolvedValue(needsRefresh);
    mocks.getUser.mockResolvedValue({ data: { user: { id: pm.authUserId } }, error: null });
    mocks.load.mockImplementation(async () => ({ state: { ...useStore.getState(), clients: [{ ...company, clientName: 'Stored Co' }] }, currentUser: pm, revision: { version: 2 }, notificationFeed: { items: [], unreadCount: 0 } }));
    useStore.setState(state => ({ clients: [{ ...company, clientName: 'Sent Co' }], backend: { ...state.backend, hasLocalChanges: true, pendingMutations: 1 } }));
    expect((await useStore.getState().commitPendingMutation('client.upsert')).ok).toBe(true);
    await vi.waitFor(() => expect(mocks.needsRefresh).toHaveBeenCalledOnce());
  };

  it('picks up the stored copy when the database changed what was sent', async () => {
    await save(true);
    await vi.waitFor(() => expect(useStore.getState().clients[0].clientName).toBe('Stored Co'));
  });

  it('does not reload when the database stored exactly what was sent', async () => {
    await save(false);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(mocks.load).not.toHaveBeenCalled();
    expect(useStore.getState().clients[0].clientName).toBe('Sent Co');
  });
});
