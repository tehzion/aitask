import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('./supabaseClient', () => ({ supabase: { from: mocks.from, rpc: mocks.rpc, auth: { refreshSession: vi.fn() } }, shouldUseSecureSupabase: () => true }));
import { loadSecureWorkspace, WORKSPACE_ENTITY_TYPES } from './secureWorkspace';
import { invalidateWorkspaceSession } from './workspaceSession';

const authId = '00000000-0000-4000-8000-000000000002';
const member = { id: 'changes-pm', workspace_id: 'aitask-main', auth_user_id: authId, name: 'Changes PM', email: 'pm@example.com', role: 'Project Manager', departments: ['Management'], department: 'Management', is_super_admin: true, version: 1, updated_at: '2026-12-12T00:00:00Z' };
const task = (id: string, title: string) => ({ workspace_id: 'aitask-main', entity_type: 'task', entity_id: id, parent_id: null, version: 1, updated_at: '2026-12-12T00:00:00Z',
  data: { id, title, clientName: 'Client', serviceType: 'Design', department: 'Designer', assignedTo: '', createdBy: member.id, startDate: '2026-12-01', dueDate: '2026-12-30', priority: 'Medium', status: 'Pending' } });
const plan = (id: string, name: string) => ({ workspace_id: 'aitask-main', entity_type: 'task_status', entity_id: id, parent_id: null, version: 1, updated_at: '2026-12-12T00:00:00Z', data: { status: name } });

let rows: ReturnType<typeof task | typeof plan>[];
let typeReads: string[];
let idReads: string[][];
let changes: { asOf: string; full?: boolean; changes?: { type: string; id: string }[] };
let contextCalls: number;

beforeEach(() => {
  invalidateWorkspaceSession();
  rows = [task('task-a', 'First'), task('task-b', 'Second'), plan('status-a', 'Pending')];
  typeReads = []; idReads = []; contextCalls = 0;
  changes = { asOf: '2026-12-12T01:00:00Z', full: true };
  mocks.rpc.mockReset(); mocks.from.mockReset();
  mocks.rpc.mockImplementation(async (name: string) => {
    if (name === 'aitask_entity_changes') return { data: changes, error: null };
    if (name === 'aitask_get_workflow_task_context') { contextCalls += 1; return { data: { ok: true, tasks: [] }, error: null }; }
    return { data: { ok: true, memberId: member.id, tasks: [], items: [], unreadCount: 0 }, error: null };
  });
  mocks.from.mockImplementation((table: string) => {
    const query: Record<string, (...args: never[]) => unknown> = {};
    let entityType: string | undefined;
    let ids: string[] | undefined;
    for (const method of ['select', 'neq', 'order', 'abortSignal']) query[method] = () => query;
    query.eq = (column: string, value: string) => { if (column === 'entity_type') entityType = value; return query; };
    query.in = (column: string, values: string[]) => { if (column === 'entity_id') ids = values; return query; };
    query.single = () => Promise.resolve({ data: { version: 1, updated_at: '2026-12-12T00:00:00Z', sync_protocol_version: 1 }, error: null });
    query.range = () => {
      if (table === 'aitask_members') return Promise.resolve({ data: [member], error: null });
      if (ids) { idReads.push(ids); return Promise.resolve({ data: rows.filter(row => ids!.includes(row.entity_id)), error: null }); }
      typeReads.push(entityType!);
      return Promise.resolve({ data: rows.filter(row => row.entity_type === entityType), error: null });
    };
    return query;
  });
});

const load = () => loadSecureWorkspace({ id: authId, role: 'Project Manager' } as never);

describe('reloading only what changed', () => {
  it('re-reads just the changed records after a full load', async () => {
    await load();
    expect(typeReads).toHaveLength(WORKSPACE_ENTITY_TYPES.length);
    expect(contextCalls).toBe(1);

    typeReads = [];
    rows[0] = task('task-a', 'First, renamed');
    changes = { asOf: '2026-12-12T01:05:00Z', full: false, changes: [{ type: 'task', id: 'task-a' }] };
    const loaded = await load();
    expect(typeReads).toEqual([]);
    expect(idReads).toEqual([['task-a']]);
    expect(loaded.state.tasks.map(item => [item.id, item.title])).toEqual([['task-a', 'First, renamed'], ['task-b', 'Second']]);
    expect(contextCalls).toBe(2);
  });

  it('drops a changed record that is gone or no longer visible', async () => {
    await load();
    rows = rows.filter(row => row.entity_id !== 'task-b');
    changes = { asOf: '2026-12-12T01:05:00Z', full: false, changes: [{ type: 'task', id: 'task-b' }] };
    const loaded = await load();
    expect(loaded.state.tasks.map(item => item.id)).toEqual(['task-a']);
  });

  it('reuses the task context when no task changed', async () => {
    await load();
    rows[2] = plan('status-a', 'Waiting');
    changes = { asOf: '2026-12-12T01:05:00Z', full: false, changes: [{ type: 'task_status', id: 'status-a' }] };
    const loaded = await load();
    expect(contextCalls).toBe(1);
    expect(loaded.state.taskStatuses).toContain('Waiting');
  });

  it('reloads everything when the server says the change may affect who sees what', async () => {
    await load();
    typeReads = [];
    changes = { asOf: '2026-12-12T01:05:00Z', full: true };
    await load();
    expect(typeReads).toHaveLength(WORKSPACE_ENTITY_TYPES.length);
    expect(idReads).toEqual([]);
  });

  it('reloads everything when the change list is unavailable', async () => {
    await load();
    typeReads = [];
    mocks.rpc.mockImplementation(async (name: string) => name === 'aitask_entity_changes'
      ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
      : { data: { ok: true, memberId: member.id, tasks: [], items: [], unreadCount: 0 }, error: null });
    await load();
    expect(typeReads).toHaveLength(WORKSPACE_ENTITY_TYPES.length);
  });

  it('starts over after the session changes', async () => {
    await load();
    invalidateWorkspaceSession();
    typeReads = [];
    changes = { asOf: '2026-12-12T01:05:00Z', full: false, changes: [] };
    await load();
    expect(typeReads).toHaveLength(WORKSPACE_ENTITY_TYPES.length);
  });
});
