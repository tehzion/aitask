import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistedWorkspaceState } from './supabaseSnapshot';
import type { ServiceWorkflowTemplate, Task } from '../types';
import { BUILTIN_HOD_ROLE_ID, defaultRolePermissions } from './access';
import { invalidateWorkspaceSession } from './workspaceSession';

const { rpc, refreshSession, from } = vi.hoisted(() => ({
  rpc: vi.fn(),
  refreshSession: vi.fn(),
  from: vi.fn(),
}));

vi.mock('./supabaseClient', () => ({
  supabase: { rpc, from, auth: { refreshSession } },
}));

import {
  BACKEND_UPGRADE_REQUIRED_MESSAGE,
  transientRetryPolicy,
  buildOperations,
  acknowledgeSecureReleaseNotice,
  discardSecureWorkspaceCommand,
  discardRetainedSecureMemberMutation,
  findUnsavedRows,
  getRetainedSecureMemberMutation,
  getRetainedSecureCommand,
  getSecureReleaseNoticeAcknowledgement,
  inferSecureCommandType,
  isSecureCommandType,
  isWorkspaceConflict,
  loadSecureBackendCapabilities,
  loadSecureNotificationPage,
  loadSecureWorkspace,
  overlayRetainedWorkspaceEntities,
  partitionOperationsWithExplicitType,
  rebaseRetryableCommand,
  restoreSecureWorkspaceCommand,
  restoreSecureMemberMutation,
  retryRetainedSecureMemberMutation,
  retrySecureWorkspaceCommand,
  saveSecureMemberDepartments,
  saveSecureMemberPermissions,
  saveSecureMemberRole,
  saveSecureWorkspace,
  serializeClientProjectedTask,
  setSecureNotificationsRead,
  type WorkspaceOperation,
  partitionOperationsForRpc,
} from './secureWorkspace';

beforeEach(() => {
  invalidateWorkspaceSession();
  // Most cases exercise the manual retry path; the automatic resend has its own tests.
  transientRetryPolicy.attempts = 0;
});

afterEach(() => {
  discardSecureWorkspaceCommand();
  vi.unstubAllGlobals();
});

describe('Client portal command projection', () => {
  it('serializes only allowlisted client-visible task fields', () => {
    const projected = serializeClientProjectedTask({
      id: 'client-task',
      version: 4,
      clientName: 'Acme',
      projectId: 'project-1',
      serviceType: 'Design',
      title: 'Client artwork',
      description: 'Visible brief',
      department: 'Client',
      assignedTo: 'staff-1',
      createdBy: 'internal-admin',
      startDate: '2026-08-01',
      dueDate: '2026-08-08',
      priority: 'Urgent',
      status: 'Waiting Approval',
      completionPercentage: 100,
      notes: 'Private agency note',
      isCompleted: true,
      revisionCount: 1,
      clientApprovalStatus: 'Pending',
      isRecurring: true,
      recurrenceFrequency: 'Weekly',
      dueReminderSent: true,
      clientProjection: true,
      // Read-only: the server refuses an approval that carries an unknown field.
      finishedOnTime: true,
      updatedAt: '2026-08-01T10:00:00.000Z',
    });

    expect(projected).not.toHaveProperty('assignedTo');
    expect(projected).toMatchObject({
      id: 'client-task',
      title: 'Client artwork',
      status: 'Waiting Approval',
      clientApprovalStatus: 'Pending',
    });
    expect(Object.keys(projected)).not.toEqual(expect.arrayContaining([
      'notes', 'priority', 'department', 'assignedTo', 'createdBy', 'isRecurring',
      'recurrenceFrequency', 'dueReminderSent', 'version', 'updatedAt',
    ]));
  });
});

describe('Client rating in the save projection', () => {
  it('sends the rating a client gave with their approval, and nothing internal', () => {
    const projected = serializeClientProjectedTask({
      id: 'rated-task',
      clientName: 'Acme',
      title: 'Logo',
      status: 'Approved',
      clientApprovalStatus: 'Approved',
      clientRating: { stars: 2, comment: 'Not what we asked', ratedBy: 'client-1', ratedAt: '2026-11-19T10:00:00.000Z' },
      dateChange: { from: '2026-11-01', reason: 'Internal reason', changedBy: 'pm-1', changedAt: '2026-11-02T00:00:00.000Z' },
      assignedTo: 'staff-1',
    } as never);
    expect(projected).toMatchObject({ clientRating: { stars: 2, comment: 'Not what we asked' } });
    expect(projected).not.toHaveProperty('dateChange');
    expect(projected).not.toHaveProperty('assignedTo');
  });
});

describe('session changes while loading deferred handlers', () => {
  it.each(['departments', 'permissions', 'role', 'notifications'] as const)('blocks %s before issuing an RPC', async action => {
    rpc.mockClear();
    discardRetainedSecureMemberMutation();
    const member = { ...stateWithUser('deferred-member').users[0], role: 'Staff' as const };
    const operations = {
      departments: () => saveSecureMemberDepartments(member, ['Designer']),
      permissions: () => saveSecureMemberPermissions(member, null),
      role: () => saveSecureMemberRole(member, { role: 'HOD', departments: ['Designer'] }),
      notifications: () => setSecureNotificationsRead(['notification-1'], true),
    };
    const pending = operations[action]();
    invalidateWorkspaceSession();
    expect(await pending).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(rpc).not.toHaveBeenCalled();
    expect(getRetainedSecureMemberMutation()).toBeNull();
  });
});

const operation = (
  entityType: string,
  action: WorkspaceOperation['action'] = 'update',
): WorkspaceOperation => ({
  kind: entityType === 'member' ? 'member' : 'entity',
  action,
  entityType,
  entityId: `${entityType}-1`,
  expectedVersion: action === 'insert' ? 0 : 2,
  data: action === 'delete' ? undefined : { id: `${entityType}-1` },
});

describe('inferSecureCommandType', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('labels focused task commands', () => {
    expect(inferSecureCommandType([operation('task', 'insert')])).toBe('task.create');
    expect(inferSecureCommandType([operation('task')])).toBe('task.update');
    expect(inferSecureCommandType([operation('task', 'delete')])).toBe('task.delete');
  });

  it('labels notification and administration commands', () => {
    expect(inferSecureCommandType([operation('notification')])).toBe('notification.read');
    expect(inferSecureCommandType([operation('notification'), { ...operation('notification'), entityId: 'notification-2' }])).toBe('notification.read_all');
    expect(inferSecureCommandType([operation('member')])).toBe('member.update');
    expect(inferSecureCommandType([operation('custom_role')])).toBe('role.manage');
  });

  it('uses a transactional workspace patch for cross-entity changes', () => {
    expect(inferSecureCommandType([operation('project', 'delete'), operation('task')])).toBe('workspace.patch');
  });

  it('treats a self profile update bundled with other entities as member.update', () => {
    const operations = [operation('member'), operation('client', 'insert')];
    expect(inferSecureCommandType(operations, { selfMemberId: 'member-1' })).toBe('member.update');
  });

  it('keeps an update to another member on the Boss-only member.manage command', () => {
    const operations = [
      { ...operation('member'), entityId: 'member-2' },
      operation('task'),
    ];
    expect(inferSecureCommandType(operations, { selfMemberId: 'member-1' })).toBe('member.manage');
  });

  it('keeps a deliverable and its derived cycle update on the service RPC', () => {
    expect(inferSecureCommandType([operation('deliverable'), operation('service_cycle')])).toBe('deliverable.manage');
  });

  it('rejects command names that the Supabase RPC does not support', () => {
    expect(isSecureCommandType('task.update')).toBe(true);
    expect(isSecureCommandType('task_date_range')).toBe(false);
  });
});

const stateWithUser = (id: string): PersistedWorkspaceState => ({
  users: [{
    id,
    authUserId: `00000000-0000-4000-8000-${id.padStart(12, '0').slice(-12)}`,
    workspaceId: 'aitask-main',
    name: `User ${id}`,
    email: `${id}@example.com`,
    role: 'Staff',
    departments: ['Designer'],
    department: 'Designer',
  }],
  clients: [],
  projects: [],
  tasks: [],
  notifications: [],
  registrations: [],
  rolePermissions: [],
  taskStatuses: [],
});

describe('buildOperations', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('strips client-side unread tombstones from notification diffs', () => {
    const notification = {
      id: 'notice-1',
      title: 'Notice',
      message: 'A task changed.',
      route: { page: 'tasks' as const, entityId: 'task-1' },
      isRead: false,
      readByUserIds: ['member-1'],
      unreadByUserIds: ['member-2'],
      createdAt: '2026-08-16T00:00:00.000Z',
      iconType: 'status' as const,
    };
    const state: PersistedWorkspaceState = {
      ...stateWithUser('member-1'),
      notifications: [notification],
    };
    const operations = buildOperations(state);
    const notificationOp = operations.find(operation => (
      operation.entityType === 'notification' && operation.entityId === 'notice-1'
    ));
    expect(notificationOp).toBeDefined();
    expect(notificationOp?.data).not.toHaveProperty('unreadByUserIds');
    expect(notificationOp?.data).not.toHaveProperty('visibleToCurrentUser');
    expect(notificationOp?.data).toHaveProperty('readByUserIds');
  });

  it('keeps Boss-only entity types out of a non-super-admin diff', () => {
    const builtinRole = {
      id: BUILTIN_HOD_ROLE_ID,
      name: 'HOD',
      baseRole: 'HOD' as const,
      permissions: defaultRolePermissions.HOD,
      departmentScoped: true,
      isProtected: false,
      isBuiltin: true,
      createdAt: '2026-09-18T00:00:00.000Z',
      updatedAt: '2026-09-18T00:00:00.000Z',
    };
    const state: PersistedWorkspaceState = {
      ...stateWithUser('member-1'),
      rolePermissions: [builtinRole],
      taskStatuses: ['Pending'],
      clients: [{ id: 'client-1', clientName: 'Acme', createdAt: '2026-09-18T00:00:00.000Z', updatedAt: '2026-09-18T00:00:00.000Z' }],
    };

    const bossOperations = buildOperations(state);
    expect(bossOperations.some(operation => operation.entityType === 'custom_role')).toBe(true);
    expect(bossOperations.some(operation => operation.entityType === 'task_status')).toBe(true);

    const projectManagerOperations = buildOperations(state, { excludeSuperAdminEntities: true });
    expect(projectManagerOperations.some(operation => operation.entityType === 'custom_role')).toBe(false);
    expect(projectManagerOperations.some(operation => operation.entityType === 'task_status')).toBe(false);
    expect(projectManagerOperations.some(operation => operation.entityType === 'client' && operation.entityId === 'client-1')).toBe(true);
  });

  it('never emits another member in a non-super-admin diff', () => {
    const base = stateWithUser('member-1');
    const state: PersistedWorkspaceState = {
      ...base,
      users: [
        base.users[0],
        { id: 'member-2', workspaceId: 'aitask-main', name: 'Other', role: 'Staff', departments: ['Designer'], department: 'Designer' },
      ],
    };

    const operations = buildOperations(state, { excludeSuperAdminEntities: true, actorMemberId: 'member-1' });

    expect(operations.some(operation => operation.entityType === 'member' && operation.entityId === 'member-2')).toBe(false);
    expect(operations.some(operation => operation.entityType === 'member' && operation.entityId === 'member-1')).toBe(true);
  });

  it('sends a balanced client insert as client.upsert for a non-super-admin', () => {
    const state: PersistedWorkspaceState = {
      users: [],
      clients: [{ id: 'client-1', clientName: 'Acme', createdAt: '2026-09-18T00:00:00.000Z', updatedAt: '2026-09-18T00:00:00.000Z' }],
      projects: [],
      tasks: [],
      notifications: [],
      registrations: [],
      rolePermissions: [{
        id: BUILTIN_HOD_ROLE_ID,
        name: 'HOD',
        baseRole: 'HOD',
        permissions: defaultRolePermissions.HOD,
        departmentScoped: true,
        isProtected: false,
        isBuiltin: true,
        createdAt: '2026-09-18T00:00:00.000Z',
        updatedAt: '2026-09-18T00:00:00.000Z',
      }],
      taskStatuses: ['Pending'],
    };
    const operations = buildOperations(state, { excludeSuperAdminEntities: true });
    expect(operations).toHaveLength(1);
    expect(inferSecureCommandType(operations)).toBe('client.upsert');
  });

  it('omits service metadata the actor cannot read', () => {
    const template: ServiceWorkflowTemplate = {
      id: 'SWT-default', name: 'Default', serviceTypes: ['Design'], revision: 1,
      isActive: true, steps: [], createdAt: '2026-09-25T00:00:00.000Z', updatedAt: '2026-09-25T00:00:00.000Z',
    };
    const state: PersistedWorkspaceState = { ...stateWithUser('reader-1'), serviceWorkflowTemplates: [template] };

    const included = buildOperations(state);
    expect(included.some(operation => operation.entityType === 'service_workflow_template')).toBe(true);

    const excluded = buildOperations(state, { excludedEntityTypes: new Set(['service_workflow_template']) });
    expect(excluded.some(operation => operation.entityType === 'service_workflow_template')).toBe(false);
  });

  it('lets the caller skip rows the actor can never write', () => {
    const state: PersistedWorkspaceState = {
      ...stateWithUser('hod-1'),
      clients: [
        { id: 'CL-owned', clientName: 'Owned Co', createdBy: 'hod-1', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' },
        { id: 'CL-theirs', clientName: 'Theirs Co', createdBy: 'pm-1', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' },
      ],
    };
    const all = buildOperations(state);
    expect(all.filter(operation => operation.entityType === 'client').map(operation => operation.entityId).sort()).toEqual(['CL-owned', 'CL-theirs']);
    const filtered = buildOperations(state, {
      skipRow: row => row.entityType === 'client' && row.data.createdBy !== 'hod-1',
    });
    expect(filtered.filter(operation => operation.entityType === 'client').map(operation => operation.entityId)).toEqual(['CL-owned']);
  });

  it('never emits an auto-discovered placeholder client as an insert', () => {
    const state: PersistedWorkspaceState = {
      ...stateWithUser('member-1'),
      clients: [{
        id: 'CL-urbaneats',
        clientName: 'UrbanEats',
        discovered: true,
        createdAt: '1970-01-01T00:00:00.000Z',
        updatedAt: '1970-01-01T00:00:00.000Z',
      }],
    };
    const operations = buildOperations(state, { excludeSuperAdminEntities: true, actorMemberId: 'member-1' });
    expect(operations.some(op => op.entityType === 'client')).toBe(false);
  });

  it('sends a Project Manager task insert as task.create without Boss-only ops', () => {
    const task: Task = {
      id: 'task-1',
      version: 1,
      clientName: 'Acme',
      serviceType: 'Design',
      title: 'Artwork',
      description: '',
      department: 'Designer',
      assignedTo: 'member-1',
      createdBy: 'member-1',
      startDate: '2026-09-18',
      dueDate: '',
      priority: 'Medium',
      status: 'Pending',
      completionPercentage: 0,
      isCompleted: false,
      revisionCount: 0,
      clientApprovalStatus: 'Pending',
      isRecurring: false,
      recurrenceFrequency: 'None',
    };
    const state: PersistedWorkspaceState = {
      users: [],
      clients: [],
      projects: [],
      tasks: [task],
      notifications: [],
      registrations: [],
      rolePermissions: [{
        id: BUILTIN_HOD_ROLE_ID,
        name: 'HOD',
        baseRole: 'HOD',
        permissions: defaultRolePermissions.HOD,
        departmentScoped: true,
        isProtected: false,
        isBuiltin: true,
        createdAt: '2026-09-18T00:00:00.000Z',
        updatedAt: '2026-09-18T00:00:00.000Z',
      }],
      taskStatuses: ['Pending'],
    };
    const operations = buildOperations(state, { excludeSuperAdminEntities: true });
    expect(operations.every(operation => operation.entityType === 'task')).toBe(true);
    expect(inferSecureCommandType(operations)).toBe('task.create');
  });
});

describe('secure command retry identity', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('does not send an unsupported command to Supabase at runtime', async () => {
    const result = await saveSecureWorkspace(stateWithUser('invalid'), 'task_date_range' as never);

    expect(result).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('routes a mixed task and service diff to both RPCs under task.create', () => {
    const operations = [
      operation('task', 'insert'),
      operation('notification', 'insert'),
      operation('service_cycle'),
    ];
    const groups = partitionOperationsWithExplicitType(operations, 'task.create');
    const byType = new Map(groups.map(group => [group.type, group.operations.map(item => item.entityType)]));
    expect(byType.get('task.create')).toEqual(['task', 'notification']);
    expect(byType.get('service_cycle.manage')).toEqual(['service_cycle']);
  });

  it('isolates payment rows from a mixed task, service and notification diff', () => {
    const operations = [
      operation('task', 'insert'),
      operation('service_cycle'),
      operation('service_cycle_payment', 'insert'),
      operation('notification', 'insert'),
    ];
    const groups = partitionOperationsWithExplicitType(operations, 'task.create');
    const byType = new Map(groups.map(group => [group.type, group.operations.map(item => item.entityType)]));
    expect(byType.get('task.create')).toEqual(['task', 'notification']);
    expect(byType.get('service_cycle.manage')).toEqual(['service_cycle']);
    expect(byType.get('service_cycle_payment.record')).toEqual(['service_cycle_payment']);
    expect(groups.filter(group => group.type === 'service_cycle_payment.record')).toHaveLength(1);
  });

  it('splits multiple payment rows and keeps related service work on its owner', () => {
    const groups = partitionOperationsWithExplicitType([
      operation('service_cycle_payment', 'insert'),
      operation('service_cycle_payment'),
      operation('service_cycle'),
    ], 'service_cycle_payment.record');
    const byType = new Map(groups.map(group => [group.type, group.operations.map(item => item.entityType)]));
    expect(byType.get('service_cycle_payment.record')).toEqual(['service_cycle_payment']);
    expect(byType.get('service_cycle_payment.void')).toEqual(['service_cycle_payment']);
    expect(byType.get('service_cycle.manage')).toEqual(['service_cycle']);
  });

  it('sends a pending catalog template in its own command beside a deliverable update', () => {
    const operations = [
      operation('task'),
      operation('service_workflow_template', 'insert'),
      operation('deliverable'),
    ];
    const groups = partitionOperationsWithExplicitType(operations, 'task.update');
    const byType = new Map(groups.map(group => [group.type, group.operations.map(item => item.entityType)]));
    expect(byType.get('task.update')).toEqual(['task']);
    expect(byType.get('service_workflow.manage')).toEqual(['service_workflow_template']);
    expect(byType.get('deliverable.manage')).toEqual(['deliverable']);
  });

  it('does not send generic-only rows to the service RPC under an explicit service type', () => {
    const groups = partitionOperationsWithExplicitType([
      operation('service_cycle'), operation('notification', 'insert'),
    ], 'service_cycle.manage');
    expect(groups.find(group => group.type === 'service_cycle.manage')?.operations.map(item => item.entityType)).toEqual(['service_cycle']);
    expect(groups.find(group => group.type !== 'service_cycle.manage')?.operations.map(item => item.entityType)).toEqual(['notification']);
  });

  it('sends a pending plan price update under the plan command when a month change is the named save', () => {
    const groups = partitionOperationsWithExplicitType([
      operation('service_cycle'), operation('service_pricing_snapshot'),
    ], 'service_cycle.manage');
    expect(groups.map(group => [group.type, group.operations.map(item => item.entityType)])).toEqual([
      ['service_cycle.manage', ['service_cycle']],
      ['client_plan.manage', ['service_pricing_snapshot']],
    ]);
  });

  it('keeps a price-only plan save under the plan command', () => {
    const operations = [operation('service_pricing_snapshot')];
    expect(partitionOperationsWithExplicitType(operations, 'client_plan.manage')).toEqual([{ type: 'client_plan.manage', operations }]);
  });

  it('keeps a service-typed command whole', () => {
    const operations = [operation('deliverable'), operation('service_cycle')];
    const groups = partitionOperationsWithExplicitType(operations, 'deliverable.manage');
    expect(groups).toEqual([{ type: 'deliverable.manage', operations }]);
  });

  it('sends versioned multi-department updates through the dedicated RPC', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        commandId: '00000000-0000-4000-8000-000000000120',
        workspaceVersion: 12,
        member: {
          id: '12',
          departments: ['Video Editor', 'Designer'],
          department: 'Video Editor',
          version: 2,
          updated_at: '2026-07-29T00:00:00Z',
        },
      },
      error: null,
    });
    const member = stateWithUser('12').users[0];
    const result = await saveSecureMemberDepartments(member, ['Designer', 'Video Editor']);

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('aitask_update_member_departments', expect.objectContaining({
      p_member_id: '12',
      p_departments: ['Video Editor', 'Designer'],
      p_expected_version: 1,
    }));
  });

  it('refreshes an expired session once and keeps the command ID', async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } })
      .mockResolvedValueOnce({
        data: { ok: true, workspaceVersion: 2, changed: [{ entityType: 'member', entityId: '3', version: 1, updatedAt: '2026-07-15T00:00:00Z' }] },
        error: null,
      });
    refreshSession.mockResolvedValueOnce({ data: { session: { access_token: 'refreshed' } }, error: null });

    const result = await saveSecureWorkspace(stateWithUser('3'));

    expect(result.ok).toBe(true);
    expect(refreshSession).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1].p_command_id).toBe(rpc.mock.calls[0][1].p_command_id);
  });

  it('resends the retained offline command after an expired token is refreshed', async () => {
    const connection = { onLine: false };
    vi.stubGlobal('navigator', connection);
    const first = await saveSecureWorkspace(stateWithUser('offline-expiry'));
    expect(first).toMatchObject({ ok: false, code: 'OFFLINE' });
    const originalId = getRetainedSecureCommand()?.id;
    expect(originalId).toBeTruthy();
    connection.onLine = true;
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } })
      .mockResolvedValueOnce({ data: { ok: true, workspaceVersion: 2, changed: [] }, error: null });
    refreshSession.mockResolvedValueOnce({ data: { session: { access_token: 'refreshed' } }, error: null });
    expect(await retrySecureWorkspaceCommand()).toMatchObject({ ok: true });
    expect(refreshSession).toHaveBeenCalledOnce();
    expect(rpc.mock.calls.map(call => call[1].p_command_id)).toEqual([originalId, originalId]);
    expect(getRetainedSecureCommand()).toBeNull();
  });

  it('keeps a command and requests sign-in when an expired session cannot refresh', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } });
    refreshSession.mockResolvedValueOnce({ data: { session: null }, error: { message: 'Refresh token invalid' } });

    const result = await saveSecureWorkspace(stateWithUser('expired-session'));

    expect(result).toMatchObject({ ok: false, code: 'AUTH_REQUIRED' });
    if (result.ok === true) throw new Error('Expected sign-in to be required');
    expect(result.error).toMatch(/sign in/i);
    expect(getRetainedSecureCommand()?.id).toBe(rpc.mock.calls[0][1].p_command_id);
  });

  it('bounds a stalled session refresh and retains the original command for retry', async () => {
    vi.useFakeTimers();
    try {
      rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } });
      refreshSession.mockImplementationOnce(() => new Promise(() => undefined));
      let outcome: unknown;
      const request = saveSecureWorkspace(stateWithUser('refresh-stalled')).then(result => { outcome = result; });
      await vi.advanceTimersByTimeAsync(20_001);
      expect(outcome).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
      expect(getRetainedSecureCommand()?.id).toBe(rpc.mock.calls[0][1].p_command_id);
      await request;
    } finally { vi.useRealTimers(); }
  });

  it('resends once automatically after a dropped request, with the same command id', async () => {
    transientRetryPolicy.attempts = 1;
    transientRetryPolicy.delayMs = 0;
    rpc
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({
        data: { ok: true, workspaceVersion: 2, changed: [{ entityType: 'member', entityId: '5', version: 1, updatedAt: '2026-07-15T00:00:00Z' }] },
        error: null,
      });

    const result = await saveSecureWorkspace(stateWithUser('5'));

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1].p_command_id).toBe(rpc.mock.calls[0][1].p_command_id);
  });

  it.each([
    ['P0001', 'Members may update only their own name, email, avatar, and password-reset completion'],
    ['22008', 'date/time field value out of range: "2026-13-40"'],
    ['23502', 'null value in column "name" violates not-null constraint'],
  ])('does not keep resending a save the database refused outright (%s)', async (code, message) => {
    rpc.mockResolvedValueOnce({ data: null, error: { code, message } });

    const result = await saveSecureWorkspace(stateWithUser(`refused-${code}`));

    expect(result).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(getRetainedSecureCommand()).toBeNull();
  });

  it.each(['40001', '40P01', '57014', '53300'])('keeps a save that hit a temporary database problem (%s)', async code => {
    rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'temporary problem' } });

    const result = await saveSecureWorkspace(stateWithUser(`temporary-${code}`));

    expect(result).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    expect(getRetainedSecureCommand()).not.toBeNull();
  });

  it('recovers from a workspace statement timeout using the original command and expected version', async () => {
    transientRetryPolicy.attempts = 2;
    transientRetryPolicy.delayMs = 0;
    rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
      .mockResolvedValueOnce({ data: { ok: true, workspaceVersion: 2, changed: [] }, error: null });
    const result = await saveSecureWorkspace(stateWithUser('slow'));
    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(getRetainedSecureCommand()).toBeNull();
  });

  it.each([
    ['57014','canceling statement due to statement timeout',2],
    ['57014','canceling statement due to user request',1],
    ['42501','permission denied',1],
    ['23514','invalid input',1],
  ] as const)('limits automatic resends for %s %s', async (code, message, attempts) => {
    transientRetryPolicy.attempts = 2;
    transientRetryPolicy.delayMs = 0;
    rpc.mockResolvedValue({ data: null, error: { code, message } });
    const result = await saveSecureWorkspace(stateWithUser('slow'));
    expect(result.ok).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(attempts);
    if (attempts === 2) expect(getRetainedSecureCommand()).not.toBeNull();
  });

  it('asks the user to retry when the automatic resend also fails', async () => {
    transientRetryPolicy.attempts = 1;
    transientRetryPolicy.delayMs = 0;
    rpc.mockRejectedValueOnce(new Error('fetch failed')).mockRejectedValueOnce(new Error('fetch failed'));

    const result = await saveSecureWorkspace(stateWithUser('6'));

    expect(result).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('retains a command after a thrown network error', async () => {
    rpc
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({
        data: { ok: true, workspaceVersion: 2, changed: [{ entityType: 'member', entityId: '4', version: 1, updatedAt: '2026-07-15T00:00:00Z' }] },
        error: null,
      });

    const first = await saveSecureWorkspace(stateWithUser('4'));
    expect(first).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    const firstCommandId = rpc.mock.calls[0][1].p_command_id;

    const retry = await retrySecureWorkspaceCommand();
    expect(retry.ok).toBe(true);
    expect(rpc.mock.calls[1][1].p_command_id).toBe(firstCommandId);
  });

  it('blocks a captured batch when Boss privileges change without rewriting its identity', async () => {
    rpc
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({ data: { ok: true, workspaceVersion: 4, changed: [] }, error: null });

    const state: PersistedWorkspaceState = {
      users: [],
      clients: [{ id: 'client-1', clientName: 'Acme', createdAt: '2026-09-18T00:00:00.000Z', updatedAt: '2026-09-18T00:00:00.000Z' }],
      projects: [],
      tasks: [],
      notifications: [],
      registrations: [],
      rolePermissions: [{
        id: BUILTIN_HOD_ROLE_ID,
        name: 'HOD',
        baseRole: 'HOD',
        permissions: defaultRolePermissions.HOD,
        departmentScoped: true,
        isProtected: false,
        isBuiltin: true,
        createdAt: '2026-09-18T00:00:00.000Z',
        updatedAt: '2026-09-18T00:00:00.000Z',
      }],
      taskStatuses: ['Pending'],
    };

    const first = await saveSecureWorkspace(state);
    expect(first).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    const firstOperations = rpc.mock.calls[0][1].p_operations as WorkspaceOperation[];
    expect(firstOperations.some(operation => operation.entityType === 'custom_role')).toBe(true);
    expect(firstOperations.some(operation => operation.entityType === 'task_status')).toBe(true);

    const retry = await retrySecureWorkspaceCommand(undefined, { excludeSuperAdminEntities: true });
    expect(retry).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(getRetainedSecureCommand()?.operations.some(operation => operation.entityType === 'custom_role')).toBe(true);
    expect(getRetainedSecureCommand()?.operations.some(operation => operation.entityType === 'client' && operation.entityId === 'client-1')).toBe(true);
  });

  it.each([
    ['Task title is required.', 'VALIDATION'],
    ['Complete every required predecessor before completing this step.', 'VALIDATION'],
    ['Workspace membership required.', 'FORBIDDEN'],
  ])('classifies a database requirement correctly: %s', async (message, code) => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '23514', message } });
    const result = await saveSecureWorkspace(stateWithUser('requirement-classification'), 'task.create');
    expect(result).toMatchObject({ ok: false, code, error: message });
    expect(getRetainedSecureCommand()).toBeNull();
  });

  it('does not retain a task command rejected by a database permission rule', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '23514', message: 'Create tasks permission required.' },
    });

    const result = await saveSecureWorkspace(stateWithUser('permission-denied'), 'task.create');

    expect(result).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
      error: 'Create tasks permission required.',
    });
    expect(getRetainedSecureCommand()).toBeNull();
  });

  it('keeps one retry command in account-scoped session storage', async () => {
    const values = new Map<string, string>();
    const sessionStorage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: key => values.get(key) ?? null,
      key: index => [...values.keys()][index] ?? null,
      removeItem: key => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); },
    };
    vi.stubGlobal('window', { sessionStorage });
    restoreSecureWorkspaceCommand('auth-user-9');
    rpc.mockRejectedValueOnce(new Error('fetch failed'));

    const result = await saveSecureWorkspace(stateWithUser('9'));

    expect(result).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    expect(sessionStorage.length).toBe(1);
    expect(restoreSecureWorkspaceCommand('auth-user-9')).not.toBeNull();
    discardSecureWorkspaceCommand({ preserveSession: true });
    expect(sessionStorage.length).toBe(0);
    rpc.mockRejectedValueOnce(new Error('another uncertain save after restore'));
    await saveSecureWorkspace(stateWithUser('after-restore'));
    expect(sessionStorage.length).toBe(1);
    expect(restoreSecureWorkspaceCommand('auth-user-9')?.operations.some(operation => operation.entityId === 'after-restore')).toBe(true);
    discardSecureWorkspaceCommand();
    expect(sessionStorage.length).toBe(0);
  });

  it('keeps each account’s retained command when the authenticated account changes', async () => {
    const values = new Map<string, string>();
    const sessionStorage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: key => values.get(key) ?? null,
      key: index => [...values.keys()][index] ?? null,
      removeItem: key => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); },
    };
    vi.stubGlobal('window', { sessionStorage });
    restoreSecureWorkspaceCommand('auth-user-a');
    rpc.mockRejectedValueOnce(new Error('fetch failed'));
    await saveSecureWorkspace(stateWithUser('10'));

    expect(sessionStorage.length).toBe(1);
    expect(restoreSecureWorkspaceCommand('auth-user-b')).toBeNull();
    expect(sessionStorage.length).toBe(1);
    const restoredForA = restoreSecureWorkspaceCommand('auth-user-a');
    expect(restoredForA).not.toBeNull();
    expect(restoredForA?.operations[0]?.entityId).toBe('10');
  });

  it('keeps a member department retry in account-scoped session storage across a reload', async () => {
    const values = new Map<string, string>();
    const sessionStorage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: key => values.get(key) ?? null,
      key: index => [...values.keys()][index] ?? null,
      removeItem: key => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); },
    };
    vi.stubGlobal('window', { sessionStorage });
    const member = stateWithUser('member-retry').users[0];
    restoreSecureMemberMutation('auth-member-retry');
    rpc.mockRejectedValueOnce(new Error('response lost'));

    const first = await saveSecureMemberDepartments(member, ['Designer', 'Video Editor']);
    expect(first).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    const commandId = rpc.mock.calls[0][1].p_command_id;
    expect(sessionStorage.length).toBe(1);

    restoreSecureMemberMutation('different-auth-user');
    expect(getRetainedSecureMemberMutation()).toBeNull();
    expect(restoreSecureMemberMutation('auth-member-retry')).toMatchObject({
      kind: 'departments', memberId: member.id, departments: ['Video Editor', 'Designer'],
    });

    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        commandId,
        workspaceVersion: 3,
        member: { id: member.id, departments: ['Designer', 'Video Editor'], department: 'Designer', version: 2, updated_at: '2026-09-10T00:00:00.000Z' },
      },
      error: null,
    });
    const retried = await retryRetainedSecureMemberMutation(member);
    expect(retried.ok).toBe(true);
    expect(rpc.mock.calls[1][1].p_command_id).toBe(commandId);
    expect(sessionStorage.length).toBe(0);
    discardRetainedSecureMemberMutation();
  });

  it('clears a retained member role retry when the workspace command is discarded', async () => {
    const values = new Map<string, string>();
    const sessionStorage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: key => values.get(key) ?? null,
      key: index => [...values.keys()][index] ?? null,
      removeItem: key => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); },
    };
    vi.stubGlobal('window', { sessionStorage });
    const member = stateWithUser('member-role-retry').users[0];
    restoreSecureMemberMutation('auth-member-role-retry');
    rpc.mockRejectedValueOnce(new Error('response lost'));

    const first = await saveSecureMemberRole(member, { role: 'HOD', departments: ['Operation'] });
    expect(first).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    expect(getRetainedSecureMemberMutation()).toMatchObject({ kind: 'role', memberId: member.id, role: 'HOD' });
    expect(sessionStorage.length).toBe(1);

    discardSecureWorkspaceCommand();
    expect(getRetainedSecureMemberMutation()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it('translates a missing command signature without exposing PostgREST internals', async () => {
    restoreSecureWorkspaceCommand('auth-user-11');
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.aitask_execute_command in the schema cache.' },
    });

    const result = await saveSecureWorkspace(stateWithUser('11'));

    expect(result).toMatchObject({
      ok: false,
      code: 'RETRY_REQUIRED',
      error: BACKEND_UPGRADE_REQUIRED_MESSAGE,
    });
    expect(JSON.stringify(result)).not.toContain('schema cache');
  });

  it('reuses the command ID after an uncertain request', async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'Network response was interrupted.' } })
      .mockResolvedValueOnce({
        data: { ok: true, workspaceVersion: 2, changed: [{ entityType: 'member', entityId: '1', version: 1, updatedAt: '2026-07-15T00:00:00Z' }] },
        error: null,
      });

    const first = await saveSecureWorkspace(stateWithUser('1'));
    expect(first.ok).toBe(false);
    const firstCommandId = rpc.mock.calls[0][1].p_command_id;

    const retry = await retrySecureWorkspaceCommand();
    expect(retry.ok).toBe(true);
    expect(rpc.mock.calls[1][1].p_command_id).toBe(firstCommandId);
  });

  it('reuses the command ID and adopts the reviewed version after a conflict', async () => {
    const conflict = {
      entityType: 'member',
      entityId: '2',
      expectedVersion: 0,
      actualVersion: 4,
      current: { name: 'Latest name' },
      changedFields: ['name'],
    };
    rpc
      .mockResolvedValueOnce({ data: { ok: false, code: 'CONFLICT', error: 'Conflict', conflict }, error: null })
      .mockResolvedValueOnce({
        data: { ok: true, workspaceVersion: 3, changed: [{ entityType: 'member', entityId: '2', version: 5, updatedAt: '2026-07-15T00:00:01Z' }] },
        error: null,
      });

    const first = await saveSecureWorkspace(stateWithUser('2'));
    expect(first.ok).toBe(false);
    const firstCommandId = rpc.mock.calls[0][1].p_command_id;
    expect(rebaseRetryableCommand(conflict)).toBe(true);

    const retry = await retrySecureWorkspaceCommand();
    expect(retry.ok).toBe(true);
    // The command id is preserved so an already-applied command can replay
    // through the server receipt instead of conflicting again.
    expect(rpc.mock.calls[1][1].p_command_id).toBe(firstCommandId);
    const sentMemberOperation = (rpc.mock.calls[1][1].p_operations as WorkspaceOperation[])
      .find(operation => operation.entityType === 'member' && operation.entityId === '2');
    expect(sentMemberOperation?.expectedVersion).toBe(4);
  });
});

describe('secure backend compatibility', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('enables writes only after the complete capability contract is confirmed', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        schemaVersion: 5,
        workspaceOptimisticLock: true,
        serviceOperations: true,
        releaseNoticeAcknowledgements: true,
        memberPermissionManagement: true, workflowReviewGate: true,
      },
      error: null,
    });

    const result = await loadSecureBackendCapabilities();

    expect(result).toMatchObject({ compatible: true, capabilities: { schemaVersion: 5, memberPermissionManagement: true, workflowReviewGate: true } });
    expect(rpc).toHaveBeenCalledWith('aitask_get_backend_capabilities', { p_workspace_id: 'aitask-main' });
  });

  it('turns a missing PostgREST function into a read-only upgrade state', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function in the schema cache.' },
    });

    const result = await loadSecureBackendCapabilities();

    expect(result).toEqual({
      compatible: false,
      code: 'PGRST202',
      error: BACKEND_UPGRADE_REQUIRED_MESSAGE,
    });
    expect(JSON.stringify(result)).not.toContain('schema cache');
  });

  it.each([[3, true], [5, false]])('keeps writes disabled for schema %s with review support %s', async (schemaVersion, workflowReviewGate) => {
    rpc.mockResolvedValueOnce({ data: { ok: true, schemaVersion, workflowReviewGate, workspaceOptimisticLock: true, serviceOperations: true, releaseNoticeAcknowledgements: true, memberPermissionManagement: true }, error: null });
    expect(await loadSecureBackendCapabilities()).toEqual({ compatible: false, error: BACKEND_UPGRADE_REQUIRED_MESSAGE });
  });
});

describe('workspace optimistic lock', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('sends the expected workspace version with save commands', async () => {
    rpc.mockResolvedValueOnce({
      data: { ok: true, workspaceVersion: 9, changed: [{ entityType: 'member', entityId: '5', version: 3, updatedAt: '2026-08-16T00:00:00Z' }] },
      error: null,
    });

    const result = await saveSecureWorkspace(stateWithUser('5'), undefined, 8);

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('aitask_execute_command', expect.objectContaining({
      p_expected_workspace_version: 8,
    }));
  });

  it('omits the workspace precondition when no version is known', async () => {
    rpc.mockResolvedValueOnce({
      data: { ok: true, workspaceVersion: 2, changed: [{ entityType: 'member', entityId: '6', version: 1, updatedAt: '2026-08-16T00:00:00Z' }] },
      error: null,
    });

    await saveSecureWorkspace(stateWithUser('6'));

    expect(rpc).toHaveBeenCalledWith('aitask_execute_command', expect.objectContaining({
      p_expected_workspace_version: null,
    }));
  });

  it('resends once against the newer workspace version when only the workspace moved on', async () => {
    const conflict = {
      entityType: 'workspace',
      entityId: 'aitask-main',
      expectedVersion: 8,
      actualVersion: 9,
      current: { workspaceVersion: 9, updatedAt: '2026-08-16T00:00:00Z' },
    };
    rpc
      .mockResolvedValueOnce({ data: { ok: false, code: 'CONFLICT', error: 'The workspace changed since your last sync. Review the latest data before retrying.', conflict }, error: null })
      .mockResolvedValueOnce({ data: { ok: true, workspaceVersion: 10, changed: [{ entityType: 'member', entityId: '7', version: 1, updatedAt: '2026-08-16T00:00:00Z' }] }, error: null });

    const result = await saveSecureWorkspace(stateWithUser('7'), undefined, 8);

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0][1].p_expected_workspace_version).toBe(8);
    expect(rpc.mock.calls[1][1].p_expected_workspace_version).toBe(9);
    expect(rpc.mock.calls[1][1].p_command_id).toBe(rpc.mock.calls[0][1].p_command_id);
  });

  it('surfaces a workspace-scoped conflict that persists after the automatic resend', async () => {
    const conflict = {
      entityType: 'workspace',
      entityId: 'aitask-main',
      expectedVersion: 8,
      actualVersion: 9,
      current: { workspaceVersion: 9, updatedAt: '2026-08-16T00:00:00Z' },
    };
    const response = {
      data: { ok: false, code: 'CONFLICT', error: 'The workspace changed since your last sync. Review the latest data before retrying.', conflict },
      error: null,
    };
    rpc.mockResolvedValueOnce(response).mockResolvedValueOnce(response);

    const result = await saveSecureWorkspace(stateWithUser('7'), undefined, 8);

    expect(rpc).toHaveBeenCalledTimes(2);

    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' });
    if (result.ok === false) {
      expect(isWorkspaceConflict(result.conflict)).toBe(true);
      expect(result.conflict).toMatchObject({ entityType: 'workspace', expectedVersion: 8, actualVersion: 9 });
    }
    expect(isWorkspaceConflict(undefined)).toBe(false);
    expect(isWorkspaceConflict({ entityType: 'task', entityId: 't-1', expectedVersion: 1, actualVersion: 2 })).toBe(false);
  });

  it('sends the expected workspace version when retrying a retained command', async () => {
    rpc
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({
        data: { ok: true, workspaceVersion: 3, changed: [{ entityType: 'member', entityId: '8', version: 1, updatedAt: '2026-08-16T00:00:00Z' }] },
        error: null,
      });

    await saveSecureWorkspace(stateWithUser('8'), undefined, 2);
    const retry = await retrySecureWorkspaceCommand(2);

    expect(retry.ok).toBe(true);
    expect(rpc.mock.calls[1][1].p_expected_workspace_version).toBe(2);
  });
});

describe('overlayRetainedWorkspaceEntities', () => {
  const task = (id: string, title: string) => ({ id, title });
  const member = (id: string, name: string) => ({ id, name });

  const remote = (): PersistedWorkspaceState => ({
    ...stateWithUser('member-1'),
    users: [member('member-1', 'Remote me'), member('member-2', 'Teammate')] as unknown as PersistedWorkspaceState['users'],
    clients: [{ id: 'client-1', clientName: 'Acme' }] as unknown as NonNullable<PersistedWorkspaceState['clients']>,
    projects: [],
    tasks: [task('task-1', 'Remote title'), task('task-2', 'Untouched'), task('task-3', 'Delete me')] as unknown as PersistedWorkspaceState['tasks'],
    notifications: [],
    registrations: [],
    rolePermissions: [],
    taskStatuses: ['Pending', 'Cancelled'],
  });

  const local = (): PersistedWorkspaceState => ({
    ...remote(),
    users: [member('member-1', 'Local edit'), member('member-2', 'Teammate')] as unknown as PersistedWorkspaceState['users'],
    tasks: [
      task('task-1', 'Local edit'),
      task('task-2', 'Untouched'),
      task('task-3', 'Delete me'),
      task('task-4', 'Fresh insert'),
      { ...task('task-1', 'Local edit'), comments: [{ id: 'comment-1', text: 'Local note' }] },
    ] as unknown as PersistedWorkspaceState['tasks'],
    taskStatuses: ['Pending', 'Cancelled', 'Archived'],
  });

  it('overlays only the entities touched by the retained operations', () => {
    const operations: WorkspaceOperation[] = [
      { kind: 'member', action: 'update', entityType: 'member', entityId: 'member-1', expectedVersion: 2, data: { name: 'Local edit' } },
      { kind: 'entity', action: 'update', entityType: 'task', entityId: 'task-1', expectedVersion: 2, data: { title: 'Local edit' } },
    ];

    const merged = overlayRetainedWorkspaceEntities(remote(), local(), operations);

    expect((merged.users as { id: string; name: string }[]).find(user => user.id === 'member-1')?.name).toBe('Local edit');
    expect((merged.users as { id: string; name: string }[]).find(user => user.id === 'member-2')?.name).toBe('Teammate');
    expect((merged.tasks as { id: string; title: string }[]).find(item => item.id === 'task-1')?.title).toBe('Local edit');
    expect((merged.tasks as { id: string; title: string }[]).find(item => item.id === 'task-2')?.title).toBe('Untouched');
  });

  it('reconstructs a retained edit from command data after a page reload', () => {
    const operations: WorkspaceOperation[] = [
      {
        kind: 'entity',
        action: 'update',
        entityType: 'task',
        entityId: 'task-1',
        expectedVersion: 2,
        data: { id: 'task-1', title: 'Recovered from session storage' },
      },
    ];

    const merged = overlayRetainedWorkspaceEntities(remote(), remote(), operations);

    expect((merged.tasks as { id: string; title: string }[]).find(item => item.id === 'task-1')?.title)
      .toBe('Recovered from session storage');
  });

  it('re-adds inserted entities and honours deletions', () => {
    const operations: WorkspaceOperation[] = [
      { kind: 'entity', action: 'insert', entityType: 'task', entityId: 'task-4', expectedVersion: 0, data: { title: 'Fresh insert' } },
      { kind: 'entity', action: 'delete', entityType: 'task', entityId: 'task-3', expectedVersion: 2 },
    ];

    const merged = overlayRetainedWorkspaceEntities(remote(), local(), operations);
    const ids = (merged.tasks as { id: string }[]).map(item => item.id);

    expect(ids).toContain('task-4');
    expect(ids).not.toContain('task-3');
  });

  it('overlays the parent task when only child comments changed', () => {
    const operations: WorkspaceOperation[] = [
      { kind: 'entity', action: 'insert', entityType: 'comment', entityId: 'comment-1', parentId: 'task-1', expectedVersion: 0, data: { text: 'Local note' } },
    ];

    const merged = overlayRetainedWorkspaceEntities(remote(), local(), operations);
    const overlaid = (merged.tasks as { id: string; comments?: unknown[] }[]).find(item => item.id === 'task-1');

    expect(overlaid?.comments).toHaveLength(1);
  });

  it('applies task status additions and removals', () => {
    const operations: WorkspaceOperation[] = [
      { kind: 'entity', action: 'insert', entityType: 'task_status', entityId: 'Archived', expectedVersion: 0 },
      { kind: 'entity', action: 'delete', entityType: 'task_status', entityId: 'Cancelled', expectedVersion: 2 },
    ];

    const merged = overlayRetainedWorkspaceEntities(remote(), local(), operations);

    expect(merged.taskStatuses).toEqual(['Pending', 'Archived']);
  });
});

describe('secure notification transport', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('loads a whitelisted cursor page and maps the current member receipt', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        memberId: 'staff-1',
        unreadCount: 7,
        items: [{
          id: 'notice-1',
          version: 3,
          updatedAt: '2026-08-02T10:01:00.000Z',
          title: 'New Task Assigned',
          message: 'A task needs your attention.',
          route: { page: 'tasks', entityId: 'task-1' },
          isRead: true,
          createdAt: '2026-08-02T10:00:00.000Z',
          iconType: 'task',
          category: 'assignment',
          importance: 'action',
        }],
        nextCursor: { createdAt: '2026-08-02T10:00:00.000Z', id: 'notice-1' },
      },
      error: null,
    });

    const page = await loadSecureNotificationPage({ limit: 80, unreadOnly: true, search: ' assigned ' });

    expect(rpc).toHaveBeenCalledWith('aitask_read_notifications', expect.objectContaining({
      p_limit: 50,
      p_unread_only: true,
      p_search: 'assigned',
    }));
    expect(page).toMatchObject({ unreadCount: 7, nextCursor: { id: 'notice-1' } });
    expect(page.items[0]).toMatchObject({
      id: 'notice-1',
      readByUserIds: ['staff-1'],
      visibleToCurrentUser: true,
    });
    expect(page.items[0].targetUserId).toBeUndefined();
  });

  it('reuses an uncertain read command receipt and keeps task commands separate', async () => {
    rpc
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({
        data: {
          ok: true,
          commandId: '00000000-0000-4000-8000-000000000116',
          memberId: 'staff-1',
          workspaceVersion: 44,
          unreadCount: 6,
          changedNotifications: [{ id: 'notice-1', version: 4 }],
        },
        error: null,
      });

    const first = await setSecureNotificationsRead(['notice-1'], true);
    expect(first).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    const firstCommandId = rpc.mock.calls[0][1].p_command_id;

    const unrelated = await setSecureNotificationsRead(['notice-2'], true);
    expect(unrelated).toMatchObject({ ok: false, code: 'RETRY_REQUIRED' });
    expect(rpc).toHaveBeenCalledTimes(1);

    const retry = await setSecureNotificationsRead(['notice-1'], true);
    expect(retry).toMatchObject({ ok: true, workspaceVersion: 44 });
    expect(rpc.mock.calls[1][0]).toBe('aitask_set_notifications_read');
    expect(rpc.mock.calls[1][1].p_command_id).toBe(firstCommandId);
  });
});

describe('secure release notice acknowledgement transport', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('checks the fixed notice for the current secure workspace', async () => {
    rpc.mockResolvedValueOnce({
      data: { ok: true, noticeId: '2026-11-everyday-saves', acknowledged: false },
      error: null,
    });

    const result = await getSecureReleaseNoticeAcknowledgement('2026-11-everyday-saves');

    expect(result).toEqual({ ok: true, acknowledged: false });
    expect(rpc).toHaveBeenCalledWith('aitask_get_release_notice_acknowledgement', {
      p_workspace_id: 'aitask-main',
      p_notice_id: '2026-11-everyday-saves',
    });
  });

  it('refreshes an expired session before acknowledging the notice', async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } })
      .mockResolvedValueOnce({
        data: { ok: true, noticeId: '2026-11-everyday-saves', acknowledged: true },
        error: null,
      });
    refreshSession.mockResolvedValueOnce({ data: { session: { access_token: 'refreshed' } }, error: null });

    const result = await acknowledgeSecureReleaseNotice('2026-11-everyday-saves');

    expect(result).toEqual({ ok: true, acknowledged: true });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('aitask_acknowledge_release_notice', {
      p_workspace_id: 'aitask-main',
      p_notice_id: '2026-11-everyday-saves',
    });
  });

  it('does not accept an acknowledgement response for a different release', async () => {
    rpc.mockResolvedValueOnce({
      data: { ok: true, noticeId: 'unexpected-release', acknowledged: true },
      error: null,
    });

    await expect(acknowledgeSecureReleaseNotice('2026-11-everyday-saves')).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
  });
});

describe('secure workspace baseline', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('does not turn parser defaults into unrelated task updates', async () => {
    const member = {
      id: 'staff-9',
      workspace_id: 'aitask-main',
      auth_user_id: '00000000-0000-4000-8000-000000000009',
      name: 'Staff Nine',
      email: 'staff9@example.com',
      role: 'Staff',
      departments: ['Designer'],
      department: 'Designer',
      avatar: null,
      client_name: null,
      is_super_admin: false,
      must_reset_password: false,
      custom_role_id: null,
      custom_role_name: null,
      permissions: {},
      version: 3,
      updated_at: '2026-07-18T00:00:00Z',
    };
    const existingTask = {
      workspace_id: 'aitask-main',
      entity_type: 'task',
      entity_id: 'task-existing',
      parent_id: 'project-admin',
      data: {
        id: 'task-existing',
        projectId: 'project-admin',
        clientName: 'Acme',
        serviceType: 'Design',
        title: 'Existing artwork',
        department: 'Designer',
        assignedTo: member.id,
        createdBy: member.id,
        startDate: '2026-07-18',
        priority: 'Medium',
        status: 'Pending',
      },
      version: 7,
      updated_at: '2026-07-18T00:00:00Z',
    };

    from.mockImplementation((table: string) => {
      const result = table === 'aitask_workspaces'
        ? Promise.resolve({ data: { version: 11, updated_at: '2026-07-18T00:00:00Z', sync_protocol_version: 1 }, error: null })
        : table === 'aitask_entities'
          ? Promise.resolve({ data: [existingTask], error: null })
          : Promise.resolve({ data: [member], error: null });
      const fluent: Record<string, () => unknown> = {};
      fluent.select = () => fluent;
      fluent.eq = () => fluent;
      fluent.neq = () => fluent;
      fluent.order = () => fluent;
      fluent.range = () => result;
      fluent.single = () => result;
      return fluent;
    });
    rpc.mockResolvedValueOnce({
      data: { ok: true, memberId: member.id, items: [], unreadCount: 0, nextCursor: null },
      error: null,
    });

    rpc.mockResolvedValueOnce({ data: { ok: true, tasks: [] }, error: null });

    const loaded = await loadSecureWorkspace({ id: member.auth_user_id } as never);
    rpc.mockClear();
    const newTask = {
      ...loaded.state.tasks[0],
      id: 'task-new',
      version: undefined,
      title: 'New artwork',
    };
    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        workspaceVersion: 12,
        changed: [{ entityType: 'task', entityId: newTask.id, version: 1, updatedAt: '2026-07-18T00:01:00Z' }],
      },
      error: null,
    });

    const result = await saveSecureWorkspace({ ...loaded.state, tasks: [...loaded.state.tasks, newTask] });

    expect(result.ok).toBe(true);
    expect(rpc.mock.calls[0][1].p_operations).toEqual([
      expect.objectContaining({ action: 'insert', entityType: 'task', entityId: 'task-new', expectedVersion: 0 }),
    ]);

    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        workspaceVersion: 13,
        changed: [{ entityType: 'task', entityId: existingTask.entity_id, version: 8, updatedAt: '2026-07-18T00:02:00Z' }],
      },
      error: null,
    });
    const updatedExistingTask = {
      ...loaded.state.tasks[0],
      startDate: '2026-07-20',
      dueDate: '2026-07-24',
    };
    const dateResult = await saveSecureWorkspace({
      ...loaded.state,
      tasks: [updatedExistingTask, newTask],
    });

    expect(dateResult.ok).toBe(true);
    expect(rpc.mock.calls[1][1].p_command_type).toBe('task.update');
    expect(rpc.mock.calls[1][1].p_operations).toEqual([
      expect.objectContaining({
        action: 'update',
        entityType: 'task',
        entityId: existingTask.entity_id,
        expectedVersion: 7,
        data: expect.objectContaining({
          startDate: '2026-07-20',
          dueDate: '2026-07-24',
        }),
      }),
    ]);
  });

  it('sends edited company contact details to the Supabase client upsert command', async () => {
    const member = {
      id: 'staff-client-edit',
      workspace_id: 'aitask-main',
      auth_user_id: '00000000-0000-4000-8000-000000000210',
      name: 'Client Editor',
      email: 'editor@example.com',
      role: 'Project Manager',
      departments: ['Management'],
      department: 'Management',
      avatar: null,
      client_name: null,
      is_super_admin: true,
      must_reset_password: false,
      custom_role_id: null,
      custom_role_name: null,
      permissions: {},
      version: 1,
      updated_at: '2026-09-20T00:00:00Z',
    };
    const clientRow = {
      workspace_id: 'aitask-main',
      entity_type: 'client',
      entity_id: 'client-profile-save',
      parent_id: null,
      data: {
        id: 'client-profile-save',
        clientName: 'Acme Studio',
        createdBy: member.id,
        contactPerson: 'Old contact',
        email: 'old@example.com',
        phone: '111-222',
        notes: 'Existing notes',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-09-19T00:00:00Z',
      },
      version: 3,
      updated_at: '2026-09-19T00:00:00Z',
    };

    from.mockImplementation((table: string) => {
      const result = table === 'aitask_workspaces'
        ? Promise.resolve({ data: { version: 7, updated_at: '2026-09-20T00:00:00Z', sync_protocol_version: 1 }, error: null })
        : table === 'aitask_entities'
          ? Promise.resolve({ data: [clientRow], error: null })
          : Promise.resolve({ data: [member], error: null });
      const fluent: Record<string, () => unknown> = {};
      fluent.select = () => fluent;
      fluent.eq = () => fluent;
      fluent.neq = () => fluent;
      fluent.order = () => fluent;
      fluent.range = () => result;
      fluent.single = () => result;
      return fluent;
    });
    rpc.mockResolvedValueOnce({
      data: { ok: true, memberId: member.id, items: [], unreadCount: 0, nextCursor: null },
      error: null,
    });

    const loaded = await loadSecureWorkspace({ id: member.auth_user_id } as never);
    rpc.mockClear();
    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        workspaceVersion: 8,
        changed: [{ entityType: 'client', entityId: clientRow.entity_id, version: 4, updatedAt: '2026-09-20T00:01:00Z' }],
      },
      error: null,
    });

    const editedClient = {
      ...loaded.state.clients?.[0],
      contactPerson: 'Alicia Tan',
      email: 'alicia@acme.example',
      phone: '+60 12-345 6789',
      notes: 'Call before visiting',
      updatedAt: '2026-09-20T00:01:00Z',
    };
    const result = await saveSecureWorkspace({
      ...loaded.state,
      clients: [editedClient],
    }, undefined, loaded.revision.version, { actorMemberId: member.id });

    expect(result).toMatchObject({ ok: true, workspaceVersion: 8 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('aitask_execute_command', expect.objectContaining({
      p_command_type: 'client.upsert',
      p_expected_workspace_version: 7,
      p_operations: [expect.objectContaining({
        action: 'update',
        entityType: 'client',
        entityId: clientRow.entity_id,
        expectedVersion: 3,
        data: expect.objectContaining({
          clientName: 'Acme Studio',
          contactPerson: 'Alicia Tan',
          email: 'alicia@acme.example',
          phone: '+60 12-345 6789',
          notes: 'Call before visiting',
        }),
      })],
    }));
  });

  it('sends a company delete through the atomic Supabase cascade and clears returned child versions', async () => {
    const member = {
      id: 'staff-company-delete',
      workspace_id: 'aitask-main',
      auth_user_id: '00000000-0000-4000-8000-000000000211',
      name: 'Company Deleter',
      email: 'deleter@example.com',
      role: 'Project Manager',
      departments: ['Management'],
      department: 'Management',
      avatar: null,
      client_name: null,
      is_super_admin: true,
      must_reset_password: false,
      custom_role_id: null,
      custom_role_name: null,
      permissions: {},
      version: 1,
      updated_at: '2026-09-20T00:00:00Z',
    };
    const companyRows = [
      {
        workspace_id: 'aitask-main', entity_type: 'client', entity_id: 'client-cascade', parent_id: null,
        data: { id: 'client-cascade', clientName: 'Acme Studio', createdBy: member.id, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-19T00:00:00Z' },
        version: 2, updated_at: '2026-09-19T00:00:00Z',
      },
      {
        workspace_id: 'aitask-main', entity_type: 'project', entity_id: 'project-cascade', parent_id: null,
        data: { id: 'project-cascade', clientName: 'Acme Studio', projectName: 'Brand refresh', createdBy: member.id, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-19T00:00:00Z' },
        version: 4, updated_at: '2026-09-19T00:00:00Z',
      },
      {
        workspace_id: 'aitask-main', entity_type: 'task', entity_id: 'task-cascade', parent_id: 'project-cascade',
        data: { id: 'task-cascade', clientName: 'Acme Studio', projectId: 'project-cascade', serviceType: 'Design', title: 'Brand board', department: 'Designer', assignedTo: member.id, createdBy: member.id, startDate: '2026-09-01', status: 'Pending', updatedAt: '2026-09-19T00:00:00Z' },
        version: 5, updated_at: '2026-09-19T00:00:00Z',
      },
    ];
    from.mockImplementation((table: string) => {
      const result = table === 'aitask_workspaces'
        ? Promise.resolve({ data: { version: 12, updated_at: '2026-09-20T00:00:00Z', sync_protocol_version: 1 }, error: null })
        : table === 'aitask_entities'
          ? Promise.resolve({ data: companyRows, error: null })
          : Promise.resolve({ data: [member], error: null });
      const fluent: Record<string, () => unknown> = {};
      fluent.select = () => fluent;
      fluent.eq = () => fluent;
      fluent.neq = () => fluent;
      fluent.order = () => fluent;
      fluent.range = () => result;
      fluent.single = () => result;
      return fluent;
    });
    rpc.mockResolvedValueOnce({
      data: { ok: true, memberId: member.id, items: [], unreadCount: 0, nextCursor: null },
      error: null,
    });

    const loaded = await loadSecureWorkspace({ id: member.auth_user_id } as never);
    rpc.mockClear();
    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        workspaceVersion: 13,
        changed: [],
        deleted: [
          { entityType: 'client', entityId: 'client-cascade' },
          { entityType: 'project', entityId: 'project-cascade' },
          { entityType: 'task', entityId: 'task-cascade' },
        ],
        refreshScope: 'workspace',
      },
      error: null,
    });

    const result = await saveSecureWorkspace({
      ...loaded.state,
      clients: [],
      projects: [],
      tasks: [],
    }, undefined, loaded.revision.version, { actorMemberId: member.id });

    expect(result).toMatchObject({ ok: true, workspaceVersion: 13 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('aitask_execute_command', expect.objectContaining({
      p_command_type: 'client.delete',
      p_expected_workspace_version: 12,
      p_operations: [expect.objectContaining({
        action: 'delete',
        entityType: 'client',
        entityId: 'client-cascade',
        expectedVersion: 2,
      })],
    }));

    rpc.mockResolvedValueOnce({
      data: {
        ok: true,
        workspaceVersion: 14,
        changed: [{ entityType: 'task', entityId: 'task-other-company', version: 1, updatedAt: '2026-09-20T00:02:00Z' }],
      },
      error: null,
    });
    const nextTask: Task = {
      id: 'task-other-company',
      clientName: 'Other Company',
      serviceType: 'Design',
      title: 'New independent work',
      description: '',
      department: 'Designer' as const,
      assignedTo: member.id,
      createdBy: member.id,
      startDate: '2026-09-20',
      dueDate: '',
      priority: 'Medium',
      status: 'Pending',
      completionPercentage: 0,
      isCompleted: false,
      revisionCount: 0,
      clientApprovalStatus: 'Pending',
      isRecurring: false,
      recurrenceFrequency: 'None',
    };
    const nextSave = await saveSecureWorkspace({
      ...loaded.state,
      clients: [],
      projects: [],
      tasks: [nextTask],
    }, undefined, result.ok ? result.workspaceVersion : undefined, { actorMemberId: member.id });

    expect(nextSave.ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1].p_command_type).toBe('task.create');
    expect(rpc.mock.calls[1][1].p_operations).toEqual([
      expect.objectContaining({ action: 'insert', entityType: 'task', entityId: 'task-other-company' }),
    ]);
  });

  it('discards full Client rows and maps only projected tasks and read-only contacts', async () => {
    const clientMember = {
      id: 'client-1',
      workspace_id: 'aitask-main',
      auth_user_id: '00000000-0000-4000-8000-000000000101',
      name: 'Acme Client',
      email: 'client@acme.example',
      role: 'Client',
      departments: ['Client'],
      department: 'Client',
      avatar: null,
      client_name: 'Acme',
      is_super_admin: false,
      must_reset_password: false,
      custom_role_id: null,
      custom_role_name: null,
      permissions: {},
      version: 2,
      updated_at: '2026-08-01T00:00:00Z',
    };
    const internalMember = {
      ...clientMember,
      id: 'staff-private',
      auth_user_id: '00000000-0000-4000-8000-000000000102',
      name: 'Private Staff',
      email: 'private@agency.example',
      role: 'Staff',
      departments: ['Management'],
      department: 'Management',
      client_name: null,
      permissions: { editTasks: true },
    };
    const fullTask = {
      workspace_id: 'aitask-main',
      entity_type: 'task',
      entity_id: 'task-client',
      parent_id: null,
      data: {
        id: 'task-client',
        clientName: 'Acme',
        serviceType: 'Design',
        title: 'Private full row',
        description: 'Visible description',
        department: 'Management',
        assignedTo: internalMember.id,
        createdBy: internalMember.id,
        startDate: '2026-08-01',
        dueDate: '2026-08-08',
        priority: 'Urgent',
        status: 'Waiting Approval',
        completionPercentage: 100,
        notes: 'Never return this note',
        isCompleted: true,
        revisionCount: 0,
        clientApprovalStatus: 'Pending',
        isRecurring: true,
      },
      version: 8,
      updated_at: '2026-08-01T03:00:00Z',
    };

    from.mockImplementation((table: string) => {
      const result = table === 'aitask_workspaces'
        ? Promise.resolve({ data: { version: 30, updated_at: '2026-08-01T03:00:00Z', sync_protocol_version: 1 }, error: null })
        : table === 'aitask_entities'
          ? Promise.resolve({ data: [fullTask], error: null })
          : Promise.resolve({ data: [clientMember, internalMember], error: null });
      const fluent: Record<string, () => unknown> = {};
      fluent.select = () => fluent;
      fluent.eq = () => fluent;
      fluent.neq = () => fluent;
      fluent.order = () => fluent;
      fluent.range = () => result;
      fluent.single = () => result;
      return fluent;
    });
    rpc.mockResolvedValueOnce({
      data: { ok: true, memberId: clientMember.id, items: [], unreadCount: 0, nextCursor: null },
      error: null,
    });
    rpc.mockResolvedValueOnce({
      data: {
        workspaceId: 'aitask-main',
        clientName: 'Acme',
        tasks: [{
          id: 'task-client',
          version: 8,
          clientName: 'Acme',
          serviceType: 'Design',
          title: 'Projected title',
          description: 'Visible description',
          assignedTo: internalMember.id,
          startDate: '2026-08-01',
          dueDate: '2026-08-08',
          status: 'Waiting Approval',
          completionPercentage: 100,
          isCompleted: true,
          revisionCount: 0,
          clientApprovalStatus: 'Pending',
          updatedAt: '2026-08-01T03:00:00Z',
        }],
        projects: [],
        clients: [],
        contacts: [{ id: internalMember.id, name: internalMember.name, avatar: null }],
        serviceCycles: [{ id: 'public-cycle', clientId: 'public-company', clientName: clientMember.client_name, planId: 'public-plan', status: 'Published', serviceItems: [], periodStart: '2026-08-01', periodEnd: '2026-08-31' }],
      },
      error: null,
    });

    const loaded = await loadSecureWorkspace({ id: clientMember.auth_user_id } as never);

    expect(loaded.state.tasks).toHaveLength(1);
    expect(loaded.state.tasks[0]).toMatchObject({
      title: 'Projected title',
      department: 'Client',
      priority: 'Medium',
      clientProjection: true,
    });
    expect(loaded.state.tasks[0].notes).toBeUndefined();
    expect(loaded.state.users.map(user => user.id)).toEqual(['client-1']);
    expect(JSON.stringify(loaded.state.users)).not.toContain('Private Staff');
    expect(rpc).toHaveBeenCalledWith('aitask_read_client_portal', { p_workspace_id: 'aitask-main' });
  });
});

describe('secure command insert-conflict rebase', () => {
  const seedRetainedCommand = (authUserId: string, command: unknown) => {
    const values = new Map<string, string>();
    const sessionStorage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: key => values.get(key) ?? null,
      key: index => [...values.keys()][index] ?? null,
      removeItem: key => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); },
    };
    vi.stubGlobal('window', { sessionStorage });
    sessionStorage.setItem(
      `aitask:secure-pending-command:v1:aitask-main:${authUserId}`,
      JSON.stringify({ version: 1, workspaceId: 'aitask-main', authUserId, command }),
    );
    restoreSecureWorkspaceCommand(authUserId);
  };

  const clientInsertCommand = () => ({
    id: 'cmd-insert-client',
    type: 'client.upsert',
    operations: [{
      kind: 'entity' as const,
      action: 'insert' as const,
      entityType: 'client',
      entityId: 'client-1',
      expectedVersion: 0,
      data: {
        id: 'client-1',
        clientName: 'Acme',
        contactPerson: 'Alicia',
        createdAt: '2026-09-18T00:00:00.000Z',
        updatedAt: '2026-09-18T00:00:00.000Z',
      },
    }],
  });

  const existingClientRow = (contactPerson: string) => ({
    id: 'client-1',
    clientName: 'Acme',
    contactPerson,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  });

  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
  });

  it('converts an insert conflict into an update against the existing row', async () => {
    seedRetainedCommand('auth-conflict', clientInsertCommand());
    expect(getRetainedSecureCommand()?.operations[0]).toMatchObject({ action: 'insert', entityId: 'client-1' });

    rebaseRetryableCommand({
      entityType: 'client',
      entityId: 'client-1',
      expectedVersion: 0,
      actualVersion: 3,
      current: existingClientRow('Old'),
      changedFields: ['contactPerson'],
    });

    const rebased = getRetainedSecureCommand()?.operations[0];
    expect(rebased).toMatchObject({ action: 'update', entityType: 'client', entityId: 'client-1', expectedVersion: 3 });
    expect((rebased?.data as Record<string, unknown>).contactPerson).toBe('Alicia');
    expect((rebased?.data as Record<string, unknown>).clientName).toBe('Acme');

    rpc.mockResolvedValueOnce({ data: { ok: true, workspaceVersion: 5, changed: [] }, error: null });
    const retry = await retrySecureWorkspaceCommand();
    expect(retry.ok).toBe(true);
    const sent = (rpc.mock.calls[0][1].p_operations as WorkspaceOperation[])[0];
    expect(sent).toMatchObject({ action: 'update', entityType: 'client', entityId: 'client-1', expectedVersion: 3 });
    expect((sent.data as Record<string, unknown>).contactPerson).toBe('Alicia');
  });

  it('drops an insert whose data already matches the server row', async () => {
    seedRetainedCommand('auth-conflict', clientInsertCommand());

    rebaseRetryableCommand({
      entityType: 'client',
      entityId: 'client-1',
      expectedVersion: 0,
      actualVersion: 3,
      current: existingClientRow('Alicia'),
      changedFields: [],
    });

    expect(getRetainedSecureCommand()?.operations ?? []).toHaveLength(0);

    from.mockImplementation(() => {
      const result = Promise.resolve({ data: { version: 9, updated_at: '2026-09-18T00:00:00Z', sync_protocol_version: 1 }, error: null });
      const fluent: Record<string, () => unknown> = {};
      fluent.select = () => fluent;
      fluent.eq = () => fluent;
      fluent.single = () => result;
      return fluent;
    });
    rpc.mockClear();

    const retry = await retrySecureWorkspaceCommand();
    expect(retry.ok).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('task workflow backend versions', () => {
  it.each([{ version: 4, gate: false, compatible: true }, { version: 5, gate: true, compatible: true }, { version: 5, gate: false, compatible: false }, { version: 6, gate: true, compatible: false }])('requires known capability contracts for schema $version with gate $gate', async ({ version, gate, compatible }) => {
    rpc.mockResolvedValueOnce({ data: { ok: true, schemaVersion: version, workflowReviewGate: gate, workspaceOptimisticLock: true, serviceOperations: true, releaseNoticeAcknowledgements: true, memberPermissionManagement: true }, error: null });
    expect((await loadSecureBackendCapabilities()).compatible).toBe(compatible);
  });
});

describe('minimal Client service projection', () => {
  it('loads and diffs a public cycle', () => {
    const state = stateWithUser('client');
    state.users[0].role = 'Client';
    state.serviceCycles = [{ id: 'cycle', clientId: 'company', planId: 'plan', serviceItems: [] } as unknown as NonNullable<PersistedWorkspaceState['serviceCycles']>[number]];
    expect(() => buildOperations(state)).not.toThrow();
  });
});

describe('review evidence command boundary', () => {
  it('keeps canonical file evidence and reviewer access out of task mutations', () => {
    const state = { ...stateWithUser('evidence-reader'), tasks: [{ id: 'runtime-evidence-task', title: 'Reviewed output', clientName: 'Company', reviewAccess: { actorId: 'evidence-reader', canApprove: true }, reviewEvidence: { actorId: 'evidence-reader', attachments: [{ id: 'file', bucket: 'client-service-files', path: 'aitask-main/client/cycle/output.pdf' }] } } as Task] };
    const operation = buildOperations(state).find(item => item.entityType === 'task');
    expect(operation?.data).toHaveProperty('title', 'Reviewed output');
    expect(operation?.data).not.toHaveProperty('reviewAccess');
    expect(operation?.data).not.toHaveProperty('reviewEvidence');
  });
});

describe('service command grouping by entity owner', () => {
  const op = (entityType: string, action: 'insert' | 'update', entityId = `${entityType}-1`) => ({ kind: 'entity' as const, action, entityType, entityId, expectedVersion: action === 'insert' ? 0 : 1, data: { id: entityId } });

  it('sends an update-only rename across service rows as one command per owner', () => {
    const groups = partitionOperationsForRpc([
      op('client_plan', 'update'), op('service_cycle', 'update'), op('deliverable', 'update'), op('cycle_comment', 'update'),
    ]);
    expect(groups.map(group => [group.type, group.operations.map(item => item.entityType)])).toEqual([
      ['client_plan.manage', ['client_plan']],
      ['service_cycle.manage', ['service_cycle']],
      ['deliverable.manage', ['deliverable']],
      ['cycle_comment.manage', ['cycle_comment']],
    ]);
  });

  it('keeps a plan activation together under the plan command', () => {
    const groups = partitionOperationsForRpc([
      op('client_plan', 'update'), op('service_cycle', 'insert'), op('deliverable', 'insert'), op('service_pricing_snapshot', 'insert'),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].type).toBe('client_plan.manage');
  });

  it('leaves a deliverable status change with its cycle on the deliverable command', () => {
    const groups = partitionOperationsForRpc([op('deliverable', 'update'), op('service_cycle', 'update')]);
    expect(groups.map(group => group.type)).toEqual(['deliverable.manage']);
  });
});

describe('findUnsavedRows', () => {
  beforeEach(() => {
    rpc.mockReset();
    refreshSession.mockReset();
    from.mockReset();
    discardSecureWorkspaceCommand();
  });

  it('reports a change the save skipped, and not the one it sent', async () => {
    const state: PersistedWorkspaceState = {
      ...stateWithUser('pm-unsaved'),
      clients: [
        { id: 'CL-mine', clientName: 'Mine Co', createdBy: 'pm-unsaved', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z' },
        { id: 'CL-theirs', clientName: 'Theirs Co', createdBy: 'pm-other', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z' },
      ],
    };
    rpc.mockResolvedValue({ data: { ok: true, workspaceVersion: 2, changed: [] }, error: null });

    const result = await saveSecureWorkspace(state, undefined, 1, {
      skipRow: row => row.entityType === 'client' && row.data.createdBy !== 'pm-unsaved',
    });

    expect(result.ok).toBe(true);
    const refs = [
      { entityType: 'client', entityId: 'CL-mine', label: 'Mine Co' },
      { entityType: 'client', entityId: 'CL-theirs', label: 'Theirs Co' },
    ];
    expect(findUnsavedRows(state, refs).map(ref => ref.entityId)).toEqual(['CL-theirs']);
    expect(findUnsavedRows(state, [])).toEqual([]);
  });
});
