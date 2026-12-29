import { recordDiagnostic } from './diagnostics';
import { taskCascadeKeys, withoutTaskCascadeDeletes } from './secureTaskDelete';
import { assertWorkspaceSession, captureWorkspaceSession, isWorkspaceSessionCurrent, onWorkspaceSessionInvalidated } from './workspaceSession';
import type { User } from '@supabase/supabase-js';
import type {
  AppNotification,
  ClientPortalPayload,
  ClientProfile,
  ClientServicePlan,
  ServicePackage,
  ServiceCyclePayment,
  ServiceCycle,
  ServiceItem,
  Deliverable,
  CycleComment,
  ServiceWorkflowTemplate,
  ServicePricingSnapshot,
  CustomRole,
  Department,
  Project,
  NotificationCategory,
  NotificationCursor,
  NotificationFeedPage,
  Registration,
  Role,
  RolePermissions,
  Task,
  WorkspaceMember,
} from '../types';
import type { PersistedWorkspaceState } from './supabaseSnapshot';
import {
  getLegacyDepartmentMirror,
  normalizeMemberDepartments,
} from './departments';
import { parseWorkspaceSnapshot } from './security';
import { supabase } from './supabaseClient';
import { parsePmTeamCalendarRows, type PmTeamCalendarRow } from './pmTeamCalendar';
import { stripServiceItemPrices } from './serviceManagement';
import { enMessages, msg } from './messages';
import { userFacingText } from './userFacingMessage';
import { refusalCode } from './refusalCode';
import { isReadBackType, storedCopyDiffers } from './savedCopy';
import { useToastStore } from '../store/useToastStore';

import { SECURE_WORKSPACE_ID } from './secureWorkspaceIds';
export { SECURE_WORKSPACE_ID };
export const SECURE_SYNC_PROTOCOL_VERSION = 1;
export const SECURE_BACKEND_SCHEMA_VERSION = 4;
export const BACKEND_UPGRADE_REQUIRED_MESSAGE = enMessages['errors.workspaceUpgrade'];
export const BACKEND_RETRY_REQUIRED_MESSAGE = enMessages['errors.workspaceRetry'];
const SYNC_REQUEST_TIMEOUT_MS = 20_000;
const WORKSPACE_PAGE_SIZE = 500;
/** A full reload still happens this often, to catch anything the change list cannot show. */
const ENTITY_FULL_RELOAD_MS = 15 * 60 * 1000;
/** Re-read a little before the last load, so a save still in flight then is not missed. */
const ENTITY_CHANGE_OVERLAP_MS = 60 * 1000;
const ENTITY_CHANGE_FETCH_CHUNK = 100;
const WORKFLOW_CONTEXT_TYPES = new Set(['task', 'approval', 'comment', 'deliverable']);
type WorkflowContextResponse = { data: { ok?: boolean; tasks?: Partial<Task>[] } | null; error: unknown };
/**
 * The last workspace rows this session read, so a reload can re-read only the
 * records changed since (aitask_entity_changes). Team members only: client
 * accounts read a projected portal and always reload in full.
 */
let entityCache: {
  authUserId: string;
  generation: number;
  rows: EntityRow[];
  asOf: string;
  fullAt: number;
  workflowContext?: WorkflowContextResponse;
} | null = null;
export const clearWorkspaceEntityCache = () => { entityCache = null; };
onWorkspaceSessionInvalidated(clearWorkspaceEntityCache);

// Equality filters let PostgreSQL use the (workspace_id, entity_type, entity_id)
// index before running the scoped RLS checks. A broad `<> notification` scan
// evaluates expensive portfolio checks across the entire workspace and can hit
// PostgREST's statement timeout even when only a few rows are visible.
export const WORKSPACE_ENTITY_TYPES = [
  'task', 'project', 'client', 'comment', 'approval', 'task_status', 'custom_role',
  'registration', 'service_package', 'client_plan', 'service_cycle', 'deliverable',
  'service_cycle_payment', 'cycle_comment', 'service_workflow_template', 'service_pricing_snapshot',
] as const;
const PENDING_COMMAND_STORAGE_VERSION = 1;
const PENDING_COMMAND_STORAGE_PREFIX = 'aitask:secure-pending-command';
const PENDING_MEMBER_MUTATION_STORAGE_VERSION = 1;
const PENDING_MEMBER_MUTATION_STORAGE_PREFIX = 'aitask:secure-pending-member-mutation';
const PENDING_NOTIFICATION_STORAGE_VERSION = 1;
const PENDING_NOTIFICATION_STORAGE_PREFIX = 'aitask:secure-pending-notification';

export const SECURE_COMMAND_TYPES = [
  'workspace.patch',
  'task.create',
  'task.update',
  'task.delete',
  'project.create',
  'project.update',
  'project.delete',
  'client.upsert',
  'client.rename',
  'client.delete',
  'comment.add',
  'approval.review',
  'approval.revision',
  'notification.read',
  'notification.read_all',
  'member.update',
  'member.manage',
  'role.manage',
  'registration.review',
  'task_status.manage',
  'reminder.generate',
  'service_package.manage',
  'client_plan.manage',
  'service_cycle.manage',
  'service_cycle_payment.record',
  'service_cycle_payment.void',
  'deliverable.manage',
  'cycle_comment.manage',
  'service_workflow.manage',
  'deliverable.workflow.generate',
] as const;

export type SecureCommandType = typeof SECURE_COMMAND_TYPES[number];

const secureCommandTypeSet = new Set<string>(SECURE_COMMAND_TYPES);
export const isSecureCommandType = (value: unknown): value is SecureCommandType => (
  typeof value === 'string' && secureCommandTypeSet.has(value)
);

export type MutationErrorCode = 'OFFLINE' | 'CONFLICT' | 'FORBIDDEN' | 'VALIDATION' | 'NOT_FOUND' | 'RETRY_REQUIRED' | 'AUTH_REQUIRED';

export interface MutationConflict {
  entityType: string;
  entityId: string;
  expectedVersion: number;
  actualVersion: number;
  current?: Record<string, unknown>;
  attempted?: Record<string, unknown>;
  changedFields?: string[];
  /** Fields someone else changed since this screen loaded the record. */
  serverChangedFields?: string[];
}

export type MutationResult<T> =
  | { ok: true; data: T; commandId: string; workspaceVersion: number; replayed?: boolean }
  // `reason` is a fingerprint of the database rule that refused the save.
  | { ok: false; code: MutationErrorCode; error: string; conflict?: MutationConflict; reason?: string };

const commandErrorCode = (error: { code?: string; message?: string }): MutationErrorCode => {
  const message = error.message || '';
  // PostgreSQL reports trigger check violations as 23514. Permission failures
  // are permanent until an administrator changes access, so retaining and
  // retrying the exact same task command only traps the user in retry mode.
  if (error.code === '42501' || /permission|(?:workspace membership|authentication|authorization)(?: is)? required|not permitted|forbidden/i.test(message)) {
    return 'FORBIDDEN';
  }
  // Class 22 (bad value), class 23 (broken rule) and P0001 (a guard's own
  // refusal) give the same answer every time. Keeping such a save for retry
  // blocks every later save.
  if (/^(?:22|23)...$|^P0001$/.test(error.code || '')) {
    return 'VALIDATION';
  }
  return 'RETRY_REQUIRED';
};

export type ReleaseNoticeAcknowledgementResult =
  | { ok: true; acknowledged: boolean }
  | { ok: false; code: MutationErrorCode; error: string };

type MemberRow = {
  id: string;
  workspace_id: string;
  auth_user_id: string | null;
  name: string;
  email: string | null;
  role: WorkspaceMember['role'];
  department: WorkspaceMember['department'] | null;
  departments: WorkspaceMember['departments'] | null;
  avatar: string | null;
  client_name: string | null;
  is_super_admin: boolean;
  must_reset_password: boolean;
  custom_role_id: string | null;
  custom_role_name: string | null;
  permissions: WorkspaceMember['permissions'] | null;
  worker_type: WorkspaceMember['workerType'] | null;
  version: number;
  updated_at: string;
};

export type EntityRow = {
  workspace_id: string;
  entity_type: string;
  entity_id: string;
  parent_id?: string | null;
  data: Record<string, unknown>;
  version: number;
  updated_at: string;
};

export type WorkspaceOperation = {
  kind: 'member' | 'entity';
  action: 'insert' | 'update' | 'delete';
  entityType: string;
  entityId: string;
  parentId?: string;
  expectedVersion: number;
  data?: Record<string, unknown>;
};

export type BaselineRow = {
  kind: WorkspaceOperation['kind'];
  entityType: string;
  entityId: string;
  parentId?: string;
  version: number;
  data: Record<string, unknown>;
  serialized: string;
};

export type CommandResponse = {
  ok: boolean;
  code?: MutationErrorCode;
  error?: string;
  commandId?: string;
  workspaceVersion?: number;
  changed?: Array<{ entityType: string; entityId: string; version: number; updatedAt: string }>;
  deleted?: Array<{ entityType: string; entityId: string }>;
  refreshScope?: 'rows' | 'workspace';
  conflict?: MutationConflict;
  replayed?: boolean;
};

export type MemberDepartmentsResponse = CommandResponse & {
  member?: {
    id: string;
    departments: Department[];
    department: Department;
    version: number;
    updated_at: string;
  };
};

export type MemberPermissionsResponse = CommandResponse & {
  member?: {
    id: string;
    permissions: RolePermissions | Record<string, never>;
    version: number;
    updated_at: string;
  };
};

export type MemberRoleResponse = CommandResponse & {
  member?: {
    id: string;
    role: Role;
    customRoleId?: string;
    customRoleName?: string;
    clientName?: string;
    departments: Department[];
    department: Department;
    version: number;
    updated_at: string;
  };
};

export interface NotificationFeedQuery {
  cursor?: NotificationCursor;
  limit?: number;
  unreadOnly?: boolean;
  category?: NotificationCategory;
  search?: string;
}

export type NotificationReadResponse = CommandResponse & {
  memberId?: string;
  unreadCount?: number;
  changedNotifications?: Array<{
    id: string;
    version: number;
    updatedAt: string;
    isRead: boolean;
  }>;
};

export type SecureCommand = {
  id: string;
  type: SecureCommandType;
  operations: WorkspaceOperation[];
};

export type SecureBackendCapabilities = {
  schemaVersion: number;
  hodReviewRemediation?: boolean;
  optionalTaskApproval?: boolean;
  workflowReviewGate?: boolean;
  workspaceOptimisticLock: boolean;
  serviceOperations: boolean;
  releaseNoticeAcknowledgements: boolean;
  memberPermissionManagement: boolean;
};

export type SecureBackendCompatibility =
  | { compatible: true; capabilities: SecureBackendCapabilities; error?: undefined; code?: undefined; retryable?: undefined }
  | { compatible: false; error: string; code?: string; retryable?: boolean };

type PendingCommandEnvelope = {
  version: number;
  workspaceId: string;
  authUserId: string;
  command: SecureCommand;
  batch?: PendingCommandBatch;
};

export type MemberRoleAssignment = {
  role: Role;
  customRoleId?: string;
  companyName?: string;
  departments: Department[];
};

type RetainedSecureMemberMutationWithId =
  | { kind: 'departments'; id: string; memberId: string; departments: Department[]; expectedVersion: number }
  | { kind: 'permissions'; id: string; memberId: string; permissions: RolePermissions | null; expectedVersion: number }
  | {
      kind: 'role';
      id: string;
      memberId: string;
      role: Role;
      customRoleId: string | null;
      companyName: string | null;
      departments: Department[];
      expectedVersion: number;
    };

type PendingMemberMutationEnvelope = {
  version: number;
  workspaceId: string;
  authUserId: string;
  mutation: RetainedSecureMemberMutationWithId;
};

type PendingNotificationEnvelope = {
  version: number;
  workspaceId: string;
  authUserId: string;
  mutation: { id: string; notificationIds: string[]; isRead: boolean; markAll: boolean };
};

export type PendingCommandBatch = {
  commands: SecureCommand[];
  before: BaselineRow[];
  cursor: number;
  workspaceVersion?: number;
  attempted: boolean;
};
let retryableBatch: PendingCommandBatch | null = null;
let saveInFlight = false;
let baseline = new Map<string, BaselineRow>();
let retryableCommand: SecureCommand | null = null;
let activeSecureAuthUserId: string | null = null;
let retryableMemberDepartments: Extract<RetainedSecureMemberMutationWithId, { kind: 'departments' }> | null = null;
let retryableMemberPermissions: Extract<RetainedSecureMemberMutationWithId, { kind: 'permissions' }> | null = null;
let retryableMemberRole: Extract<RetainedSecureMemberMutationWithId, { kind: 'role' }> | null = null;
let retryableNotificationMutation: {
  id: string;
  notificationIds: string[];
  isRead: boolean;
  markAll: boolean;
  restored?: boolean;
} | null = null;

const entityKey = (type: string, id: string) => `${type}:${id}`;
const stable = (value: unknown) => JSON.stringify(value);
const commandId = () => crypto.randomUUID();

const pendingCommandStorageKey = (authUserId: string) => (
  `${PENDING_COMMAND_STORAGE_PREFIX}:v${PENDING_COMMAND_STORAGE_VERSION}:${SECURE_WORKSPACE_ID}:${authUserId}`
);

const pendingMemberMutationStorageKey = (authUserId: string) => (
  `${PENDING_MEMBER_MUTATION_STORAGE_PREFIX}:v${PENDING_MEMBER_MUTATION_STORAGE_VERSION}:${SECURE_WORKSPACE_ID}:${authUserId}`
);

const pendingNotificationStorageKey = (authUserId: string) => (
  `${PENDING_NOTIFICATION_STORAGE_PREFIX}:v${PENDING_NOTIFICATION_STORAGE_VERSION}:${SECURE_WORKSPACE_ID}:${authUserId}`
);

const getSessionStorage = (): Storage | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

const isWorkspaceOperation = (value: unknown): value is WorkspaceOperation => {
  if (!value || typeof value !== 'object') return false;
  const operation = value as Partial<WorkspaceOperation>;
  return (operation.kind === 'member' || operation.kind === 'entity')
    && (operation.action === 'insert' || operation.action === 'update' || operation.action === 'delete')
    && typeof operation.entityType === 'string'
    && operation.entityType.length > 0
    && operation.entityType.length <= 80
    && typeof operation.entityId === 'string'
    && operation.entityId.length > 0
    && operation.entityId.length <= 240
    && Number.isInteger(operation.expectedVersion)
    && operation.expectedVersion! >= 0
    && (operation.parentId === undefined || (typeof operation.parentId === 'string' && operation.parentId.length <= 240))
    && (operation.data === undefined || (typeof operation.data === 'object' && operation.data !== null && !Array.isArray(operation.data)));
};

const isSecureCommand = (value: unknown, allowEmpty = false): value is SecureCommand => {
  if (!value || typeof value !== 'object') return false;
  const command = value as Partial<SecureCommand>;
  return typeof command.id === 'string'
    && command.id.length > 0
    && command.id.length <= 160
    && isSecureCommandType(command.type)
    && Array.isArray(command.operations)
    && (allowEmpty || command.operations.length > 0)
    && command.operations.length <= 500
    && command.operations.every(isWorkspaceOperation);
};

const isRetainedSecureMemberMutation = (value: unknown): value is RetainedSecureMemberMutationWithId => {
  if (!value || typeof value !== 'object') return false;
  const mutation = value as Partial<RetainedSecureMemberMutationWithId>;
  if (
    (mutation.kind !== 'departments' && mutation.kind !== 'permissions' && mutation.kind !== 'role')
    || typeof mutation.id !== 'string' || mutation.id.length === 0 || mutation.id.length > 160
    || typeof mutation.memberId !== 'string' || mutation.memberId.length === 0 || mutation.memberId.length > 240
    || !Number.isInteger(mutation.expectedVersion) || mutation.expectedVersion! < 1
  ) return false;
  if (mutation.kind === 'role') {
    return ['Project Manager', 'HOD', 'Staff', 'Client'].includes(mutation.role as Role)
      && (mutation.customRoleId === null || (typeof mutation.customRoleId === 'string' && mutation.customRoleId.length <= 240))
      && (mutation.companyName === null || (typeof mutation.companyName === 'string' && mutation.companyName.length <= 240))
      && Array.isArray(mutation.departments)
      && mutation.departments.length <= 16
      && mutation.departments.every(department => typeof department === 'string' && department.length > 0 && department.length <= 80);
  }
  if (mutation.kind === 'departments') {
    return Array.isArray(mutation.departments)
      && mutation.departments.length > 0
      && mutation.departments.length <= 16
      && mutation.departments.every(department => typeof department === 'string' && department.length > 0 && department.length <= 80);
  }
  return mutation.permissions === null
    || (typeof mutation.permissions === 'object' && !Array.isArray(mutation.permissions));
};

const persistRetryableCommand = () => {
  if (!retryableCommand || !activeSecureAuthUserId) return;
  const storage = getSessionStorage();
  if (!storage) return;
  const envelope: PendingCommandEnvelope = {
    version: 2,
    workspaceId: SECURE_WORKSPACE_ID,
    authUserId: activeSecureAuthUserId,
    command: retryableCommand,
    batch: retryableBatch || undefined,
  };
  try {
    storage.setItem(pendingCommandStorageKey(activeSecureAuthUserId), JSON.stringify(envelope));
  } catch {
    // In-memory retry remains available; large payloads may exceed session storage quota.
    useToastStore.getState().addToast(msg('errors.storageFullPending'), 'warning');
  }
};

const retainSecureWorkspaceCommand = (command: SecureCommand) => {
  retryableCommand = command;
  persistRetryableCommand();
};

const clearPersistedRetryableCommand = (authUserId = activeSecureAuthUserId) => {
  if (!authUserId) return;
  try {
    getSessionStorage()?.removeItem(pendingCommandStorageKey(authUserId));
  } catch {
    // The in-memory command is still cleared by the caller.
  }
};

const retainedMemberMutationWithId = (): RetainedSecureMemberMutationWithId | null => (
  retryableMemberDepartments || retryableMemberPermissions || retryableMemberRole
);

const persistRetryableMemberMutation = () => {
  const mutation = retainedMemberMutationWithId();
  if (!mutation || !activeSecureAuthUserId) return;
  const storage = getSessionStorage();
  if (!storage) return;
  const envelope: PendingMemberMutationEnvelope = {
    version: PENDING_MEMBER_MUTATION_STORAGE_VERSION,
    workspaceId: SECURE_WORKSPACE_ID,
    authUserId: activeSecureAuthUserId,
    mutation,
  };
  try {
    storage.setItem(pendingMemberMutationStorageKey(activeSecureAuthUserId), JSON.stringify(envelope));
  } catch {
    useToastStore.getState().addToast(msg('errors.storageFullMember'), 'warning');
  }
};

const clearPersistedRetryableMemberMutation = (authUserId = activeSecureAuthUserId) => {
  if (!authUserId) return;
  try {
    getSessionStorage()?.removeItem(pendingMemberMutationStorageKey(authUserId));
  } catch {
    // The in-memory member mutation is still cleared by the caller.
  }
};

const setRetryableNotificationMutation = (value: typeof retryableNotificationMutation) => {
  retryableNotificationMutation = value;
  if (!activeSecureAuthUserId) return;
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    if (value) {
      const envelope: PendingNotificationEnvelope = {
        version: PENDING_NOTIFICATION_STORAGE_VERSION,
        workspaceId: SECURE_WORKSPACE_ID,
        authUserId: activeSecureAuthUserId,
        mutation: value,
      };
      storage.setItem(pendingNotificationStorageKey(activeSecureAuthUserId), JSON.stringify(envelope));
    } else {
      storage.removeItem(pendingNotificationStorageKey(activeSecureAuthUserId));
    }
  } catch {
    // Session storage may be unavailable; the in-memory value still applies.
  }
};

const restoreRetryableNotificationMutation = (authUserId: string): typeof retryableNotificationMutation => {
  if (!authUserId) return null;
  if (retryableNotificationMutation) return retryableNotificationMutation;
  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(pendingNotificationStorageKey(authUserId));
    if (!raw) return null;
    const envelope = JSON.parse(raw) as Partial<PendingNotificationEnvelope>;
    const mutation = envelope.mutation;
    if (
      envelope.version !== PENDING_NOTIFICATION_STORAGE_VERSION
      || envelope.workspaceId !== SECURE_WORKSPACE_ID
      || envelope.authUserId !== authUserId
      || !mutation
      || typeof mutation.id !== 'string'
      || typeof mutation.isRead !== 'boolean'
      || typeof mutation.markAll !== 'boolean'
      || !Array.isArray(mutation.notificationIds)
      || !mutation.notificationIds.every(id => typeof id === 'string')
    ) {
      storage.removeItem(pendingNotificationStorageKey(authUserId));
      return null;
    }
    retryableNotificationMutation = { ...mutation, restored: true };
    return retryableNotificationMutation;
  } catch {
    storage.removeItem(pendingNotificationStorageKey(authUserId));
    return null;
  }
};

export const restoreSecureWorkspaceCommand = (authUserId: string): SecureCommand | null => {
  if (!authUserId) return null;
  if (activeSecureAuthUserId && activeSecureAuthUserId !== authUserId) {
    retryableCommand = null;
    retryableBatch = null;
    retryableMemberDepartments = null;
    retryableMemberPermissions = null;
    retryableMemberRole = null;
    retryableNotificationMutation = null;
  }
  activeSecureAuthUserId = authUserId;
  restoreRetryableNotificationMutation(authUserId);
  if (retryableCommand) return retryableCommand;
  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(pendingCommandStorageKey(authUserId));
    if (!raw) return null;
    const envelope = JSON.parse(raw) as Partial<PendingCommandEnvelope>;
    if (
      ![1, 2].includes(envelope.version || 0)
      || envelope.workspaceId !== SECURE_WORKSPACE_ID
      || envelope.authUserId !== authUserId
      || !isSecureCommand(envelope.command, envelope.version === 2 && Boolean(envelope.batch))
    ) {
      storage.removeItem(pendingCommandStorageKey(authUserId));
      return null;
    }
    if (envelope.batch !== undefined) {
      const batch = envelope.batch;
      if (!Array.isArray(batch.commands) || batch.commands.length === 0 || batch.commands.length > 500
        || !batch.commands.every(command => isSecureCommand(command, true)) || batch.commands.reduce((n, c) => n + c.operations.length, 0) > 500
        || !Number.isInteger(batch.cursor) || batch.cursor < 0 || batch.cursor >= batch.commands.length
        || typeof batch.attempted !== 'boolean' || !Array.isArray(batch.before)
        || batch.before.length > 2000 || !batch.before.every(row => row && typeof row.serialized === 'string'
          && isWorkspaceOperation({ ...row, action: 'update', expectedVersion: row.version }))
        || (batch.workspaceVersion !== undefined && (!Number.isInteger(batch.workspaceVersion) || batch.workspaceVersion < 1))
        || batch.commands[batch.cursor].id !== envelope.command.id) {
        storage.removeItem(pendingCommandStorageKey(authUserId));
        return null;
      }
      // A restored batch must re-run derived-progress reconciliation before
      // sending its next group; a persisted `attempted` would skip it.
      batch.attempted = false;
      retryableBatch = batch;
    }
    retryableCommand = envelope.command;
    // Older single-command envelopes become a durable one-group batch on retry.
    persistRetryableCommand();
    return retryableCommand;
  } catch {
    storage.removeItem(pendingCommandStorageKey(authUserId));
    return null;
  }
};

export const restoreSecureMemberMutation = (authUserId: string): RetainedSecureMemberMutation | null => {
  if (!authUserId) return null;
  if (activeSecureAuthUserId && activeSecureAuthUserId !== authUserId) {
    retryableCommand = null;
    retryableBatch = null;
    retryableMemberDepartments = null;
    retryableMemberPermissions = null;
    retryableMemberRole = null;
  }
  activeSecureAuthUserId = authUserId;
  const retained = getRetainedSecureMemberMutation();
  if (retained) return retained;
  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(pendingMemberMutationStorageKey(authUserId));
    if (!raw) return null;
    const envelope = JSON.parse(raw) as Partial<PendingMemberMutationEnvelope>;
    if (
      envelope.version !== PENDING_MEMBER_MUTATION_STORAGE_VERSION
      || envelope.workspaceId !== SECURE_WORKSPACE_ID
      || envelope.authUserId !== authUserId
      || !isRetainedSecureMemberMutation(envelope.mutation)
    ) {
      storage.removeItem(pendingMemberMutationStorageKey(authUserId));
      return null;
    }
    if (envelope.mutation.kind === 'departments') retryableMemberDepartments = envelope.mutation;
    else if (envelope.mutation.kind === 'permissions') retryableMemberPermissions = envelope.mutation;
    else retryableMemberRole = envelope.mutation;
    return getRetainedSecureMemberMutation();
  } catch {
    storage.removeItem(pendingMemberMutationStorageKey(authUserId));
    return null;
  }
};

class SyncRequestTimeoutError extends Error {
  constructor() {
    super('The server took too long to respond. Please try again.');
    this.name = 'SyncRequestTimeoutError';
  }
}

const withSyncTimeout = async <T>(request: PromiseLike<T>): Promise<T> => {
  const started = performance.now();
  const sessionToken = captureWorkspaceSession();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let rejectAborted: (() => void) | undefined;
  try {
    assertWorkspaceSession(sessionToken);
    const result = await Promise.race([
      Promise.resolve(request),
      new Promise<never>((_, reject) => {
        rejectAborted = () => reject(new DOMException('Workspace session changed.', 'AbortError'));
        sessionToken.signal.addEventListener('abort', rejectAborted, { once: true });
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new SyncRequestTimeoutError()), SYNC_REQUEST_TIMEOUT_MS);
      }),
    ]);
    assertWorkspaceSession(sessionToken);
    recordDiagnostic('sync.request', performance.now() - started);
    return result;
  } catch (error) {
    recordDiagnostic('sync.request', performance.now() - started, error instanceof SyncRequestTimeoutError ? 'timeout' : error instanceof DOMException && error.name === 'AbortError' ? 'aborted' : 'failed');
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
    if (rejectAborted) sessionToken.signal.removeEventListener('abort', rejectAborted);
  }
};

const bindSessionRequest = <T,>(request: () => Promise<T>) => {
  const token = captureWorkspaceSession();
  return async () => {
    assertWorkspaceSession(token);
    const result = await request();
    assertWorkspaceSession(token);
    return result;
  };
};

const isAuthError = (error: { code?: string; message?: string; details?: string } | null) => {
  if (!error) return false;
  const detail = `${error.code || ''} ${error.message || ''} ${error.details || ''}`;
  return /PGRST301|JWT|token.*expired|not authenticated|authentication required|\b401\b/i.test(detail);
};

const refreshSecureSession = async () => {
  const { data, error } = await withSyncTimeout(supabase.auth.refreshSession());
  return !error && Boolean(data.session);
};

const commandDiagnostic = (command: SecureCommand) => ({
  commandId: command.id,
  commandType: command.type,
  operations: command.operations.map(operation => ({
    kind: operation.kind,
    action: operation.action,
    entityType: operation.entityType,
    entityId: operation.entityId,
    expectedVersion: operation.expectedVersion,
    changedFields: changedFieldsForConflict(
      operation,
      baseline.get(entityKey(operation.entityType, operation.entityId))?.data,
    ),
  })),
});

const stripRuntimeFields = <T extends Record<string, unknown>>(value: T) => {
  const copy = { ...value };
  delete copy.version;
  delete copy.updatedAt;
  delete copy.directoryOnly;
  delete copy.clientProjection;
  delete copy.visibleToCurrentUser;
  delete copy.unreadByUserIds;
  delete copy.discovered;
  delete copy.localDateActivity;
  return copy;
};

const CLIENT_TASK_PROJECTION_KEYS = [
  'id',
  'clientName',
  'projectId',
  'deliverableId',
  'projectName',
  'serviceType',
  'title',
  'description',
  'startDate',
  'dueDate',
  'status',
  'completionPercentage',
  'attachmentLink',
  'attachmentName',
  'website',
  'facebookPage',
  'isCompleted',
  'completedAt',
  'clientApprovalStatus',
  // A client's rating travels with their approval; the server validates it and stamps who rated.
  'clientRating',
  'visibility',
] as const;

export const serializeClientProjectedTask = (task: Task): Record<string, unknown> => {
  const source = task as unknown as Record<string, unknown>;
  return Object.fromEntries(
    CLIENT_TASK_PROJECTION_KEYS
      .filter(key => source[key] !== undefined)
      .map(key => [key, source[key]])
  );
};

const memberToUser = (row: MemberRow): WorkspaceMember => {
  const departments = normalizeMemberDepartments(row.role, row.departments, row.department);
  return {
    id: row.id,
    authUserId: row.auth_user_id || undefined,
    hasLogin: Boolean(row.auth_user_id),
    workspaceId: row.workspace_id,
    name: row.name,
    email: row.email || undefined,
    role: row.role,
    departments,
    department: getLegacyDepartmentMirror(row.role, departments),
    avatar: row.avatar || undefined,
    companyName: row.client_name || undefined,
    isSuperAdmin: row.is_super_admin,
    mustResetPassword: row.must_reset_password,
    customRoleId: row.custom_role_id || undefined,
    customRoleName: row.custom_role_name || undefined,
    permissions: row.permissions && Object.keys(row.permissions).length > 0 ? row.permissions : undefined,
    workerType: row.worker_type || 'employee',
    version: Number(row.version) || 1,
    updatedAt: row.updated_at,
  };
};

const memberData = (user: WorkspaceMember): Record<string, unknown> => {
  const departments = normalizeMemberDepartments(user.role, user.departments, user.department);
  return {
    auth_user_id: user.authUserId || null,
    name: user.name,
    email: user.email || null,
    role: user.role,
    departments,
    department: getLegacyDepartmentMirror(user.role, departments),
    avatar: user.avatar || null,
    client_name: user.companyName || null,
    is_super_admin: Boolean(user.isSuperAdmin),
    must_reset_password: Boolean(user.mustResetPassword),
    custom_role_id: user.customRoleId || null,
    custom_role_name: user.customRoleName || null,
    permissions: user.permissions || {},
    worker_type: user.workerType || 'employee',
  };
};

const omitRemovedAddonSnapshots = (cycle: ServiceCycle) => {
  const copy: Record<string, unknown> = { ...cycle };
  delete copy.addonSnapshots;
  return copy as unknown as ServiceCycle;
};

const stateToRows = (state: PersistedWorkspaceState) => {
  const rows: BaselineRow[] = [];
  const push = (
    kind: BaselineRow['kind'],
    entityType: string,
    entityId: string,
    data: Record<string, unknown>,
    version?: number,
    parentId?: string,
  ) => {
    const normalized = stripRuntimeFields(data);
    rows.push({
      kind,
      entityType,
      entityId,
      parentId,
      version: Number(version) || 0,
      data: normalized,
      serialized: stable({ parentId: parentId || null, data: normalized }),
    });
  };

  state.users.filter(user => !user.directoryOnly).forEach(user => (
    push('member', 'member', user.id, memberData(user), user.version)
  ));
  // Clients discovered from work records exist only in the local view. Skipping
  // them here keeps them out of the command diff so a save never tries to insert
  // a placeholder that collides with a company another member owns.
  state.clients?.filter(item => !item.discovered).forEach(item => {
    const data = { ...item };
    delete data.awaitingPublication;
    push('entity', 'client', item.id, data as unknown as Record<string, unknown>, item.version);
  });
  state.projects.forEach(item => push('entity', 'project', item.id, item as unknown as Record<string, unknown>, item.version));
  state.tasks.forEach(item => {
    const { comments = [], approvalHistory = [], ...task } = item;
    delete task.reviewAccess;
    delete task.reviewEvidence;
    delete task.reviewDecision;
    delete task.workflowStepKind;
    delete task.workflowOutputVersion;
    delete task.workflowDependenciesReady;
    delete task.internalReview;
    push(
      'entity',
      'task',
      item.id,
      item.clientProjection
        ? serializeClientProjectedTask(item)
        : task as unknown as Record<string, unknown>,
      item.version,
      item.projectId,
    );
    comments.forEach(comment => push(
      'entity',
      'comment',
      comment.id,
      { ...comment, taskId: item.id } as unknown as Record<string, unknown>,
      comment.version,
      item.id,
    ));
    approvalHistory.forEach(event => push(
      'entity',
      'approval',
      event.id,
      { ...event, taskId: item.id } as unknown as Record<string, unknown>,
      event.version,
      item.id,
    ));
  });
  state.notifications.forEach(item => push('entity', 'notification', item.id, stripRuntimeFields(item as unknown as Record<string, unknown>), item.version));
  state.registrations.forEach(item => push('entity', 'registration', item.id, item as unknown as Record<string, unknown>, item.version));
  state.rolePermissions?.forEach(item => push('entity', 'custom_role', item.id, item as unknown as Record<string, unknown>, item.version));
  state.taskStatuses?.forEach(status => {
    const existing = baseline.get(entityKey('task_status', status));
    push('entity', 'task_status', status, { status }, existing?.version);
  });
  state.servicePackages?.forEach(item => push('entity', 'service_package', item.id, item as unknown as Record<string, unknown>, item.version));
  state.clientPlans?.forEach(item => push('entity', 'client_plan', item.id, {
    ...item,
    serviceItems: stripServiceItemPrices(item.serviceItems),
    discountValue: 0,
    taxRateBps: 0,
  } as unknown as Record<string, unknown>, item.version, item.clientId));
  // Add-ons were removed (10 Nov 2026); a cycle read before the cleanup may
  // still carry the old addonSnapshots key, which is not written back.
  state.serviceCycles?.forEach(item => push('entity', 'service_cycle', item.id, {
    ...omitRemovedAddonSnapshots(item),
    serviceItems: stripServiceItemPrices(item.serviceItems),
    discountValue: 0,
    taxRateBps: 0,
  } as unknown as Record<string, unknown>, item.version, item.planId));
  state.serviceCyclePayments?.forEach(item => push('entity', 'service_cycle_payment', item.id, item as unknown as Record<string, unknown>, item.version, item.cycleId));
  state.deliverables?.forEach(item => push('entity', 'deliverable', item.id, item as unknown as Record<string, unknown>, item.version, item.cycleId));
  state.cycleComments?.forEach(item => push('entity', 'cycle_comment', item.id, item as unknown as Record<string, unknown>, item.version, item.cycleId));
  state.serviceWorkflowTemplates?.forEach(item => push('entity', 'service_workflow_template', item.id, item as unknown as Record<string, unknown>, item.version));
  state.servicePricingSnapshots?.forEach(item => push('entity', 'service_pricing_snapshot', item.id, item as unknown as Record<string, unknown>, item.version, item.parentId));
  return rows;
};

const rowsToBaseline = (members: MemberRow[], entities: EntityRow[]) => {
  const next = new Map<string, BaselineRow>();
  members.forEach(row => {
    const data = memberData(memberToUser(row));
    next.set(entityKey('member', row.id), {
      kind: 'member', entityType: 'member', entityId: row.id, version: Number(row.version) || 1,
      data, serialized: stable({ parentId: null, data }),
    });
  });
  entities.forEach(row => {
    const data = stripRuntimeFields(row.data);
    next.set(entityKey(row.entity_type, row.entity_id), {
      kind: 'entity', entityType: row.entity_type, entityId: row.entity_id,
      parentId: row.parent_id || undefined, version: Number(row.version) || 1,
      data, serialized: stable({ parentId: row.parent_id || null, data }),
    });
  });
  baseline = next;
};

const alignBaselineToCanonicalState = (state: PersistedWorkspaceState) => {
  const canonical = new Map<string, BaselineRow>();
  stateToRows(state).forEach(row => {
    const previous = baseline.get(entityKey(row.entityType, row.entityId));
    canonical.set(entityKey(row.entityType, row.entityId), {
      ...row,
      version: previous?.version || row.version || 1,
    });
  });
  baseline = canonical;
};

// Entity types only Boss Koo (super admin) may write through the generic
// command path. Non-super-admins must never emit these operations, otherwise a
// routine save (e.g. adding a company) gets rejected by the server guard with
// "Super Admin permission required."
const superAdminOnlyEntityTypes = new Set(['custom_role', 'task_status', 'registration']);

// Entity types served by the service RPC (`aitask_execute_service_command`).
// That RPC also accepts `client` and `task`, which the generic command RPC
// handles too.
const serviceEntityTypes = new Set([
  'service_package', 'service_workflow_template', 'service_pricing_snapshot',
  'client_plan', 'service_cycle', 'service_cycle_payment', 'deliverable', 'cycle_comment',
]);

// Command types handled by the service RPC. The generic RPC rejects service
// entity types, so a mixed diff must never be sent under a single generic type.
const serviceCommandTypes = new Set<SecureCommandType>([
  'service_package.manage', 'client_plan.manage', 'service_cycle.manage',
  'service_cycle_payment.record', 'service_cycle_payment.void',
  'deliverable.manage', 'cycle_comment.manage',
  'service_workflow.manage', 'deliverable.workflow.generate',
]);

export type BuildOperationsOptions = {
  excludeSuperAdminEntities?: boolean;
  actorMemberId?: string;
  // Entity types the actor cannot read. The server row stays hidden from the
  // baseline, so the locally seeded copy would otherwise look like a new insert
  // the actor is not allowed to send.
  excludedEntityTypes?: Set<string>;
  // Rows the actor may never write. The local copy can differ from the server
  // only because the app normalised it on load; sending that as an update would
  // be refused and, because a command is all-or-nothing, would block every
  // other change in the same save.
  // `previous` is the server copy the row is being changed from, so a row can be
  // judged by who owned it before this change (a company handed to someone else).
  skipRow?: (row: Pick<BaselineRow, 'kind' | 'entityType' | 'entityId' | 'data'>, previous?: Pick<BaselineRow, 'data'>) => boolean;
};

export const buildOperations = (
  state: PersistedWorkspaceState,
  options: BuildOperationsOptions = {},
): WorkspaceOperation[] => {
  const nextRows = stateToRows(state);
  // A local approval draft has no server decision ID. Send its task even when
  // the status was already Completed, so PostgreSQL can journal the sign-off.
  const reviewDrafts = new Set(state.tasks.filter(task => task.internalReview && !task.internalReview.decisionId).map(task => entityKey('task', task.id)));
  const nextKeys = new Set(nextRows.map(row => entityKey(row.entityType, row.entityId)));
  const excludedEntityTypes = new Set<string>(
    options.excludeSuperAdminEntities ? superAdminOnlyEntityTypes : [],
  );
  options.excludedEntityTypes?.forEach(entityType => excludedEntityTypes.add(entityType));
  // A non-super-admin can only ever change their own member row. Never emit
  // another member's update, otherwise the whole command is classified as the
  // Boss-only `member.manage` and rejected with "Super Admin permission required."
  const skipsRow = (row: BaselineRow, previous?: BaselineRow) => (
    excludedEntityTypes.has(row.entityType)
    || options.skipRow?.(row, previous) === true
    || (
      options.excludeSuperAdminEntities === true
      && Boolean(options.actorMemberId)
      && row.entityType === 'member'
      && row.entityId !== options.actorMemberId
    )
  );
  const operations: WorkspaceOperation[] = [];

  nextRows.forEach(row => {
    const key = entityKey(row.entityType, row.entityId);
    const previous = baseline.get(key);
    if (skipsRow(row, previous)) return;
    if (!previous) {
      operations.push({
        kind: row.kind,
        action: 'insert',
        entityType: row.entityType,
        entityId: row.entityId,
        parentId: row.parentId,
        expectedVersion: 0,
        data: row.data,
      });
      return;
    }
    if (previous.serialized !== row.serialized || reviewDrafts.has(key)) {
      operations.push({
        kind: row.kind,
        action: 'update',
        entityType: row.entityType,
        entityId: row.entityId,
        parentId: row.parentId,
        expectedVersion: previous.version,
        data: row.data,
      });
    }
  });

  baseline.forEach(row => {
    if (skipsRow(row)) return;
    const key = entityKey(row.entityType, row.entityId);
    if (!nextKeys.has(key)) {
      operations.push({
        kind: row.kind,
        action: 'delete',
        entityType: row.entityType,
        entityId: row.entityId,
        parentId: row.parentId,
        expectedVersion: row.version,
      });
    }
  });

  // Deliverable execution triggers cycle completion. Persist the child first
  // so a derived cycle update is validated against its completed deliveries.
  return withoutTaskCascadeDeletes(operations, baseline).sort((left, right) =>
    Number(left.entityType === 'service_cycle' && left.action === 'update')
    - Number(right.entityType === 'service_cycle' && right.action === 'update'));
};

export type RowRef = { entityType: string; entityId: string };

// After a confirmed save, the rows of `saved` (the state that was sent) that no
// command sent since the last check and that the server copy does not match. A
// row the save skipped (one the actor may not write) is left out of the command,
// so the save succeeds while that change never reaches the server; this finds it
// so the app does not report "Saved." A row the server did confirm counts as
// saved even when a conflict retry merged it with newer server fields.
export const findUnsavedRows = <T extends RowRef>(saved: PersistedWorkspaceState, refs: T[]): T[] => {
  const confirmed = confirmedRowKeys;
  confirmedRowKeys = new Set();
  // No server copy loaded yet: there is nothing to compare against.
  if (refs.length === 0 || baseline.size === 0) return [];
  const rows = new Map(stateToRows(saved).map(row => [entityKey(row.entityType, row.entityId), row]));
  return refs.filter(ref => {
    const key = entityKey(ref.entityType, ref.entityId);
    if (confirmed.has(key)) return false;
    const row = rows.get(key);
    const previous = baseline.get(key);
    if (!row) return Boolean(previous);
    return !previous || previous.serialized !== row.serialized;
  });
};

const changedFieldsForConflict = (operation: WorkspaceOperation, current?: Record<string, unknown>) => {
  if (!operation.data) return [];
  const keys = new Set([...Object.keys(operation.data), ...Object.keys(current || {})]);
  return [...keys].filter(key => stable(operation.data?.[key]) !== stable(current?.[key])).sort();
};

export const inferSecureCommandType = (
  operations: WorkspaceOperation[],
  options: { selfMemberId?: string } = {},
): SecureCommandType => {
  const entityTypes = new Set(operations.map(operation => operation.entityType));
  const actions = new Set(operations.map(operation => operation.action));
  const only = (entityType: string) => entityTypes.size === 1 && entityTypes.has(entityType);

  // A deliverable status update may also advance its parent cycle. The store
  // subscription can save that paired change before its UI handler supplies a
  // command type, so keep the whole operation on the service RPC.
  if ([...entityTypes].every(entityType => serviceEntityTypes.has(entityType))) {
    if (entityTypes.has('service_cycle_payment')) return actions.has('update') ? 'service_cycle_payment.void' : 'service_cycle_payment.record';
    if (entityTypes.has('deliverable')) return 'deliverable.manage';
    if (entityTypes.has('service_cycle')) return 'service_cycle.manage';
    if (entityTypes.has('cycle_comment')) return 'cycle_comment.manage';
    if (entityTypes.has('client_plan')) return 'client_plan.manage';
    if (entityTypes.has('service_workflow_template')) return 'service_workflow.manage';
    return 'service_package.manage';
  }

  if (entityTypes.has('member')) {
    // A self profile update is a `member.update`. Only member inserts/deletes
    // or updates to another member require the Boss-only `member.manage`.
    const memberOperations = operations.filter(operation => operation.entityType === 'member');
    const selfUpdatesOnly = memberOperations.length > 0
      && memberOperations.every(operation => (
        operation.action === 'update'
        && (!options.selfMemberId || operation.entityId === options.selfMemberId)
      ));
    return selfUpdatesOnly ? 'member.update' : 'member.manage';
  }
  if (only('task')) return actions.size === 1 && actions.has('insert')
    ? 'task.create'
    : actions.size === 1 && actions.has('delete')
      ? 'task.delete'
      : 'task.update';
  if (only('project')) return actions.size === 1 && actions.has('insert')
    ? 'project.create'
    : actions.size === 1 && actions.has('delete')
      ? 'project.delete'
      : 'project.update';
  if (only('client')) return actions.has('delete') ? 'client.delete' : 'client.upsert';
  if (only('comment')) return 'comment.add';
  if (only('approval')) return 'approval.review';
  if (only('notification')) return operations.length === 1 ? 'notification.read' : 'notification.read_all';
  if (only('custom_role')) return 'role.manage';
  if (only('registration')) return 'registration.review';
  if (only('task_status')) return 'task_status.manage';
  return 'workspace.patch';
};

// Group service rows for the service RPC. Catalog rows (workflow templates,
// service packages) can only be written by their own command type, so a
// pending default template must not ride along with a deliverable or cycle
// update.
const serviceCommandGroups = (
  serviceOperations: WorkspaceOperation[],
  selfMemberId?: string,
): { type: SecureCommandType; operations: WorkspaceOperation[] }[] => {
  const groups: { type: SecureCommandType; operations: WorkspaceOperation[] }[] = [];
  const catalogCommandTypes: [string, SecureCommandType][] = [
    ['service_workflow_template', 'service_workflow.manage'],
    ['service_package', 'service_package.manage'],
  ];
  let remaining = serviceOperations;
  catalogCommandTypes.forEach(([entityType, commandType]) => {
    const catalogOperations = remaining.filter(operation => operation.entityType === entityType);
    if (catalogOperations.length === 0 || catalogOperations.length === remaining.length) return;
    groups.push({ type: commandType, operations: catalogOperations });
    remaining = remaining.filter(operation => operation.entityType !== entityType);
  });
  if (remaining.length > 0) {
    const type = inferSecureCommandType(remaining, { selfMemberId });
    // The server binds each service command to the entity types it owns. An
    // update-only diff across several types (a company rename touching its
    // plans, cycles and deliverables) is sent as one command per owner;
    // diffs that create rows (plan activation) stay together.
    const unowned = remaining.some(operation => !serviceCommandOwnsEntity(type, operation.entityType));
    if (unowned && remaining.every(operation => operation.action === 'update')) {
      const byOwner = new Map<SecureCommandType, WorkspaceOperation[]>();
      remaining.forEach(operation => {
        const owner = serviceEntityOwner[operation.entityType] || type;
        byOwner.set(owner, [...(byOwner.get(owner) || []), operation]);
      });
      byOwner.forEach((operations, owner) => groups.push({ type: owner, operations }));
    } else {
      // A diff that creates rows belongs to the command that may create them:
      // plan activation (client_plan.manage).
      const entityTypes = new Set(remaining.map(operation => operation.entityType));
      const creator = !unowned ? type
        : entityTypes.has('client_plan') ? 'client_plan.manage'
          : type;
      groups.push({ type: creator, operations: remaining });
    }
  }
  return groups;
};

// Mirrors private.aitask_service_command_allows_entity.
const serviceEntityOwner: Record<string, SecureCommandType> = {
  client_plan: 'client_plan.manage',
  service_pricing_snapshot: 'client_plan.manage',
  service_cycle: 'service_cycle.manage',
  deliverable: 'deliverable.manage',
  cycle_comment: 'cycle_comment.manage',
};
const serviceCommandOwnsEntity = (type: SecureCommandType, entityType: string) => {
  switch (entityType) {
    case 'client_plan': case 'service_pricing_snapshot': case 'client': return type === 'client_plan.manage';
    case 'service_cycle': return type === 'service_cycle.manage' || type === 'deliverable.manage';
    case 'deliverable': return type === 'deliverable.manage' || type === 'deliverable.workflow.generate';
    case 'cycle_comment': return type === 'cycle_comment.manage';
    default: return true;
  }
};

// Split a mixed local diff into command groups that each map to a single RPC.
// The generic command RPC rejects service entity types, and the service RPC
// rejects member rows, so an unpartitioned diff could otherwise be sent to the
// wrong RPC and be stuck as a retry. The service RPC also accepts `client` and
// `task`, so any generic-only operation forces a separate service command.
export const partitionOperationsForRpc = (
  operations: WorkspaceOperation[],
  selfMemberId?: string,
): { type: SecureCommandType; operations: WorkspaceOperation[] }[] => {
  const genericOperations = operations.filter(operation => !serviceEntityTypes.has(operation.entityType));
  const serviceOperations = operations.filter(operation => serviceEntityTypes.has(operation.entityType));
  const groups: { type: SecureCommandType; operations: WorkspaceOperation[] }[] = [];
  if (genericOperations.length > 0) {
    groups.push({
      type: inferSecureCommandType(genericOperations, { selfMemberId }),
      operations: genericOperations,
    });
  }
  groups.push(...serviceCommandGroups(serviceOperations.filter(operation => operation.entityType !== 'service_cycle_payment'), selfMemberId));
  groups.push(...serviceOperations.filter(operation => operation.entityType === 'service_cycle_payment').map(operation => ({ type: inferSecureCommandType([operation]), operations: [operation] })));
  return groups;
};

// A caller may supply the command type it knows its own change belongs to (for
// example `task.create`). The local diff can still contain unrelated service
// rows (a cycle that changed server-side, derived deliverable progress), and the
// generic RPC rejects service entity types, failing the whole command with
// "Unsupported entity type." Keep the requested generic type on the generic
// operations and send the service rows to the service RPC. Service-typed
// commands keep service, client and task rows together, while generic-only rows
// are sent separately. Generated workflow tasks remain with their service rows.
export const partitionOperationsWithExplicitType = (
  operations: WorkspaceOperation[],
  type: SecureCommandType,
  selfMemberId?: string,
): { type: SecureCommandType; operations: WorkspaceOperation[] }[] => {
  const paymentOperations = operations.filter(operation => operation.entityType === 'service_cycle_payment');
  if (paymentOperations.length > 0) {
    const remaining = operations.filter(operation => operation.entityType !== 'service_cycle_payment');
    return [
      ...(remaining.length ? partitionOperationsWithExplicitType(remaining, type.startsWith('service_cycle_payment.') ? inferSecureCommandType(remaining, { selfMemberId }) : type, selfMemberId) : []),
      ...paymentOperations.map(operation => ({ type: inferSecureCommandType([operation]), operations: [operation] })),
    ];
  }
  if (serviceCommandTypes.has(type)) {
    // The service RPC accepts service rows plus client/task rows, but rejects
    // notifications, members and other generic-only entities. Keep workflow
    // tasks with their service command and route the remaining rows separately.
    const serviceOperations = operations.filter(operation => serviceEntityTypes.has(operation.entityType) || operation.entityType === 'client' || operation.entityType === 'task');
    const genericOperations = operations.filter(operation => !serviceOperations.includes(operation));
    // The server binds each service command to the entity types it owns. An
    // unrelated pending update (a plan's price record saved while a month
    // change is the named command) goes under its own owner instead of
    // failing the whole save as VALIDATION. Inserts stay together.
    const strayUpdates = serviceOperations.filter(operation => operation.action === 'update'
      && !serviceCommandOwnsEntity(type, operation.entityType) && serviceEntityOwner[operation.entityType]);
    const ownedOperations = serviceOperations.filter(operation => !strayUpdates.includes(operation));
    const strayGroups = new Map<SecureCommandType, WorkspaceOperation[]>();
    strayUpdates.forEach(operation => {
      const owner = serviceEntityOwner[operation.entityType];
      strayGroups.set(owner, [...(strayGroups.get(owner) || []), operation]);
    });
    return [
      ...(ownedOperations.length ? [{ type, operations: ownedOperations }] : []),
      ...[...strayGroups].map(([owner, grouped]) => ({ type: owner, operations: grouped })),
      ...(genericOperations.length ? [{ type: inferSecureCommandType(genericOperations, { selfMemberId }), operations: genericOperations }] : []),
    ];
  }
  const genericOperations = operations.filter(operation => !serviceEntityTypes.has(operation.entityType));
  const serviceOperations = operations.filter(operation => serviceEntityTypes.has(operation.entityType));
  const groups: { type: SecureCommandType; operations: WorkspaceOperation[] }[] = [];
  if (genericOperations.length > 0) {
    groups.push({ type, operations: genericOperations });
  }
  groups.push(...serviceCommandGroups(serviceOperations.filter(operation => operation.entityType !== 'service_cycle_payment'), selfMemberId));
  groups.push(...serviceOperations.filter(operation => operation.entityType === 'service_cycle_payment').map(operation => ({ type: inferSecureCommandType([operation]), operations: [operation] })));
  return groups;
};

// Rows the server confirmed since the last findUnsavedRows check.
let confirmedRowKeys = new Set<string>();
// Saved rows not yet compared with the stored copy (see savedCopyNeedsRefresh).
let rowsToReadBack = new Set<string>();

const applyCommandVersions = (command: SecureCommand, response: CommandResponse) => {
  command.operations.filter(operation => operation.kind === 'entity' && operation.action !== 'delete' && isReadBackType(operation.entityType))
    .forEach(operation => rowsToReadBack.add(entityKey(operation.entityType, operation.entityId)));
  command.operations.forEach(operation => confirmedRowKeys.add(entityKey(operation.entityType, operation.entityId)));
  const versions = new Map((response.changed || []).map(item => [entityKey(item.entityType, item.entityId), item]));
  (response.deleted || []).forEach(item => baseline.delete(entityKey(item.entityType, item.entityId)));
  command.operations.forEach(operation => {
    const key = entityKey(operation.entityType, operation.entityId);
    if (operation.action === 'delete') {
      baseline.delete(key);
      if (operation.entityType === 'task') taskCascadeKeys(operation.entityId, baseline).forEach(child => baseline.delete(child));
      return;
    }
    const changed = versions.get(key);
    const data = operation.data || {};
    baseline.set(key, {
      kind: operation.kind,
      entityType: operation.entityType,
      entityId: operation.entityId,
      parentId: operation.parentId,
      version: Number(changed?.version) || Math.max(1, operation.expectedVersion + 1),
      data,
      serialized: stable({ parentId: operation.parentId || null, data }),
    });
  });
};

export const isWorkspaceConflict = (conflict?: MutationConflict | null) => (
  conflict?.entityType === 'workspace'
);

export const overlayRetainedWorkspaceEntities = (
  remote: PersistedWorkspaceState,
  local: PersistedWorkspaceState,
  operations: WorkspaceOperation[],
): PersistedWorkspaceState => {
  if (retryableBatch && operations === retryableCommand?.operations) operations = retryableBatch.commands.slice(retryableBatch.cursor).flatMap(command => command.operations);
  const opsByType = new Map<string, WorkspaceOperation[]>();
  operations.forEach(operation => {
    const list = opsByType.get(operation.entityType) || [];
    list.push(operation);
    opsByType.set(operation.entityType, list);
  });

  const overlayList = <T extends { id: string }>(
    remoteItems: T[],
    localItems: T[],
    type: string,
  ): T[] => {
    const ops = opsByType.get(type);
    if (!ops || ops.length === 0) return remoteItems;
    const deleted = new Set(ops.filter(operation => operation.action === 'delete').map(operation => operation.entityId));
    const touched = new Set(ops.filter(operation => operation.action !== 'delete').map(operation => operation.entityId));
    const localById = new Map(localItems.map(item => [item.id, item]));
    const operationById = new Map(ops.map(operation => [operation.entityId, operation]));
    const retainedItem = (id: string, remoteItem?: T): T | undefined => {
      const localItem = localById.get(id);
      const operation = operationById.get(id);
      if (!localItem && !operation?.data) return remoteItem;
      return {
        ...(remoteItem || {} as T),
        ...(localItem || {} as T),
        ...(operation?.data || {}),
        id,
        version: operation
          ? Math.max(1, operation.expectedVersion + 1)
          : Math.max(1, Number((localItem as { version?: number } | undefined)?.version) || 1),
      } as T;
    };
    const merged = remoteItems
      .filter(item => !deleted.has(item.id))
      .map(item => touched.has(item.id) ? retainedItem(item.id, item) || item : item);
    const insertedIds = ops
      .filter(operation => operation.action === 'insert' && !merged.some(existing => existing.id === operation.entityId))
      .map(operation => operation.entityId);
    const inserts = insertedIds
      .map(id => retainedItem(id))
      .filter((item): item is T => Boolean(item));
    return [...merged, ...inserts];
  };

  const taskIdsFromChildren = [
    ...(opsByType.get('comment') || []),
    ...(opsByType.get('approval') || []),
  ]
    .map(operation => operation.parentId)
    .filter((id): id is string => Boolean(id));
  const effectiveTaskOps = [
    ...(opsByType.get('task') || []),
    ...taskIdsFromChildren.map(id => ({
      kind: 'entity',
      action: 'update',
      entityType: 'task',
      entityId: id,
      expectedVersion: 0,
    } satisfies WorkspaceOperation)),
  ];

  const tasks = (() => {
    if (effectiveTaskOps.length === 0) return remote.tasks;
    const deleted = new Set(effectiveTaskOps.filter(operation => operation.action === 'delete').map(operation => operation.entityId));
    const touched = new Set(effectiveTaskOps.filter(operation => operation.action !== 'delete').map(operation => operation.entityId));
    const localById = new Map(local.tasks.map(item => [item.id, item]));
    const taskOperationById = new Map(
      (opsByType.get('task') || []).map(operation => [operation.entityId, operation]),
    );
    const retainedTask = (id: string, remoteTask?: Task): Task | undefined => {
      const localTask = localById.get(id);
      const operation = taskOperationById.get(id);
      if (!localTask && !operation?.data) return remoteTask;
      return {
        ...(remoteTask || {} as Task),
        ...(localTask || {} as Task),
        ...(operation?.data || {}),
        id,
        version: operation
          ? Math.max(1, operation.expectedVersion + 1)
          : Math.max(1, Number(localTask?.version) || 1),
      } as Task;
    };
    let merged = remote.tasks
      .filter(item => !deleted.has(item.id))
      .map(item => touched.has(item.id) ? retainedTask(item.id, item) || item : item);
    const inserts = (opsByType.get('task') || [])
      .filter(operation => operation.action === 'insert' && !merged.some(existing => existing.id === operation.entityId))
      .map(operation => retainedTask(operation.entityId))
      .filter((item): item is Task => Boolean(item));
    merged = [...merged, ...inserts];

    const applyChildOperations = (
      task: Task,
      type: 'comment' | 'approval',
      field: 'comments' | 'approvalHistory',
    ): Task => {
      const childOps = (opsByType.get(type) || []).filter(operation => operation.parentId === task.id);
      if (childOps.length === 0) return task;
      const existing = [...(task[field] || [])] as unknown as Array<Record<string, unknown> & { id: string }>;
      childOps.forEach(operation => {
        const index = existing.findIndex(item => item.id === operation.entityId);
        if (operation.action === 'delete') {
          if (index >= 0) existing.splice(index, 1);
          return;
        }
        const next = {
          ...(index >= 0 ? existing[index] : {}),
          ...(operation.data || {}),
          id: operation.entityId,
          version: Math.max(1, operation.expectedVersion + 1),
        } as Record<string, unknown> & { id: string };
        if (index >= 0) existing[index] = next;
        else existing.push(next);
      });
      return { ...task, [field]: existing } as Task;
    };

    return merged.map(task => (
      applyChildOperations(applyChildOperations(task, 'comment', 'comments'), 'approval', 'approvalHistory')
    ));
  })();

  const statuses = (() => {
    const ops = opsByType.get('task_status');
    if (!ops || ops.length === 0) return remote.taskStatuses;
    const next = [...remote.taskStatuses];
    ops.forEach(operation => {
      if (operation.action === 'delete') {
        const index = next.indexOf(operation.entityId);
        if (index >= 0) next.splice(index, 1);
      } else if (!next.includes(operation.entityId)) {
        next.push(operation.entityId);
      }
    });
    return next;
  })();

  return {
    ...remote,
    users: overlayList(remote.users, local.users, 'member'),
    clients: overlayList(remote.clients, local.clients, 'client'),
    projects: overlayList(remote.projects, local.projects, 'project'),
    tasks,
    notifications: overlayList(remote.notifications, local.notifications, 'notification'),
    registrations: overlayList(remote.registrations, local.registrations, 'registration'),
    rolePermissions: overlayList(remote.rolePermissions, local.rolePermissions, 'custom_role'),
    taskStatuses: statuses,
    servicePackages: overlayList(remote.servicePackages, local.servicePackages, 'service_package'),
    clientPlans: overlayList(remote.clientPlans, local.clientPlans, 'client_plan'),
    serviceCycles: overlayList(remote.serviceCycles, local.serviceCycles, 'service_cycle'),
    serviceCyclePayments: overlayList(remote.serviceCyclePayments, local.serviceCyclePayments, 'service_cycle_payment'),
    deliverables: overlayList(remote.deliverables, local.deliverables, 'deliverable'),
    cycleComments: overlayList(remote.cycleComments, local.cycleComments, 'cycle_comment'),
    serviceWorkflowTemplates: overlayList(remote.serviceWorkflowTemplates, local.serviceWorkflowTemplates, 'service_workflow_template'),
    servicePricingSnapshots: overlayList(remote.servicePricingSnapshots, local.servicePricingSnapshots, 'service_pricing_snapshot'),
  };
};

/** A request that never reached the database (no PostgreSQL/PostgREST code). */
const isNetworkFailure = (error: { code?: string; message?: string } | null | undefined) => Boolean(
  error && !error.code && /fetch|network|load failed|connection|timed? ?out|abort/i.test(error.message || ''),
);

/** Automatic resends after a network error or timeout, with growing pauses. */
export const transientRetryPolicy = { attempts: 2, delayMs: 1500 };

/** The newer workspace version when a command was rejected only because the workspace moved on. */
export const staleWorkspaceVersion = (data: unknown): number | undefined => {
  const response = data as CommandResponse | null;
  const conflict = response?.conflict as { entityType?: string; actualVersion?: unknown } | undefined;
  return response && response.ok === false && response.code === 'CONFLICT' && conflict?.entityType === 'workspace'
    && typeof conflict.actualVersion === 'number' ? conflict.actualVersion : undefined;
};

const executeCommand = async (
  command: SecureCommand,
  expectedWorkspaceVersion?: number,
): Promise<MutationResult<CommandResponse>> => {
  lastSaveAttempt = { ...lastSaveAttempt, commandType: command.type, saveId: command.id };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    retainSecureWorkspaceCommand(command);
    return { ok: false, code: 'OFFLINE', error: 'You are offline. Reconnect before retrying this change.' };
  }

  const sessionToken = captureWorkspaceSession();
  const { bindPendingServiceFiles, acknowledgePendingServiceFiles } = await import('./serviceFiles');
  assertWorkspaceSession(sessionToken);
  bindPendingServiceFiles(command.id, command.operations);
  const serviceCommand = serviceCommandTypes.has(command.type);
  let workspaceVersion = expectedWorkspaceVersion;
  const invoke = bindSessionRequest(() => command.type === 'deliverable.workflow.generate'
    ? withSyncTimeout(supabase.rpc('aitask_generate_deliverable_task_chain', {
      p_workspace_id: SECURE_WORKSPACE_ID,
      p_command_id: command.id,
      p_operations: command.operations,
      p_expected_workspace_version: workspaceVersion ?? null,
    }))
    : withSyncTimeout(supabase.rpc(command.type.startsWith('service_cycle_payment.') ? 'aitask_execute_payment_command' : serviceCommand ? 'aitask_execute_service_command' : 'aitask_execute_command', {
      p_workspace_id: SECURE_WORKSPACE_ID,
      p_command_id: command.id,
      p_command_type: command.type,
      p_operations: command.operations,
      p_expected_workspace_version: workspaceVersion ?? null,
    })));

  let rpcResult: Awaited<ReturnType<typeof invoke>>;
  try {
    // A dropped connection or a slow response. The command id makes a resend
    // safe (the server replays its stored receipt instead of applying the
    // change twice), so try again before asking the user.
    for (let attempt = 0; ; attempt += 1) {
      try {
        rpcResult = await invoke();
        // A busy workspace can block a version update until PostgreSQL rolls
        // the statement back. Retry once, never for explicit user cancellation.
        const timeout = rpcResult.error?.code === '57014' && /statement timeout/i.test(rpcResult.error.message);
        if (timeout && attempt === 0 && transientRetryPolicy.attempts > 0) throw rpcResult.error;
        // supabase-js reports a dropped connection as a returned error rather
        // than a throw; treat it like any other network failure.
        if (isNetworkFailure(rpcResult.error) && attempt < transientRetryPolicy.attempts) throw rpcResult.error;
        break;
      } catch (failure) {
        if (attempt >= transientRetryPolicy.attempts || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw failure;
        await new Promise(resolve => setTimeout(resolve, transientRetryPolicy.delayMs * (attempt + 1)));
        assertWorkspaceSession(sessionToken);
      }
    }
    if (isAuthError(rpcResult.error) && await refreshSecureSession()) {
      rpcResult = await invoke();
    }
    // Someone else saved since this screen last synced. The workspace check
    // runs before anything is applied or receipted, and every record still
    // carries its own expected version, so resend once against the current
    // workspace version instead of showing the user a conflict for an
    // unrelated edit. A real conflict on the same record is still reported.
    const workspaceConflict = staleWorkspaceVersion(rpcResult.data);
    if (workspaceConflict !== undefined && workspaceVersion !== undefined) {
      workspaceVersion = workspaceConflict;
      rpcResult = await invoke();
    }
  } catch (error) {
    try { assertWorkspaceSession(sessionToken); } catch { return { ok: false, code: 'FORBIDDEN', error: 'Your session changed. Sign in again.' }; }
    retainSecureWorkspaceCommand(command);
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    return {
      ok: false,
      code: offline ? 'OFFLINE' : 'RETRY_REQUIRED',
      error: offline
        ? 'You are offline. Reconnect before retrying this change.'
        : error instanceof SyncRequestTimeoutError
          ? "The save took longer than expected. Your change is kept safe — retrying it won't create duplicates."
          : "We couldn't reach the server. Your change is kept safe — please retry.",
    };
  }

  assertWorkspaceSession(sessionToken);
  const { data, error } = rpcResult;

  if (error) {
    if (isAuthError(error)) {
      retainSecureWorkspaceCommand(command);
      return { ok: false, code: 'AUTH_REQUIRED', error: 'Your session expired. Sign in again; your change is kept in this tab.' };
    }
    const code = commandErrorCode(error);
    if (code === 'RETRY_REQUIRED') retainSecureWorkspaceCommand(command);
    else {
      retryableCommand = null;
      clearPersistedRetryableCommand();
    }
    console.error('[AiTask sync] Supabase RPC failed.', JSON.stringify({ ...commandDiagnostic(command), code: error.code }));
    return isAuthError(error)
      ? { ok: false, code: 'FORBIDDEN', error: 'Your session expired. Sign in again, then retry the retained change.' }
      : error.code === 'PGRST202'
        ? { ok: false, code: 'RETRY_REQUIRED', error: BACKEND_UPGRADE_REQUIRED_MESSAGE }
        : { ok: false, code, error: userFacingText(error, 'The command could not be confirmed.'), reason: refusalCode(error.message) };
  }

  const response = data as CommandResponse;
  if (!response?.ok) {
    console.error('[AiTask sync] Command rejected.', JSON.stringify({ ...commandDiagnostic(command), code: response?.code }));
    const operation = command.operations.find(item => (
      item.entityType === response.conflict?.entityType && item.entityId === response.conflict?.entityId
    ));
    const loadedRow = operation
      ? retryableBatch?.before.find(row => row.entityType === operation.entityType && row.entityId === operation.entityId)?.data
        ?? baseline.get(entityKey(operation.entityType, operation.entityId))?.data
      : undefined;
    const conflict = response.conflict && operation
      ? {
        ...response.conflict,
        attempted: operation.data,
        changedFields: changedFieldsForConflict(operation, loadedRow ?? response.conflict.current),
        serverChangedFields: loadedRow && response.conflict.current
          ? changedFieldsForConflict({ ...operation, data: response.conflict.current }, loadedRow)
          : undefined,
      }
      : response.conflict;
    if (response.code === 'CONFLICT' || response.code === 'RETRY_REQUIRED') retainSecureWorkspaceCommand(command);
    else {
      retryableCommand = null;
      clearPersistedRetryableCommand();
    }
    return {
      ok: false,
      code: response.code || 'RETRY_REQUIRED',
      error: userFacingText(response.error, 'The command was not applied.'),
      conflict,
      reason: refusalCode(response.error),
    };
  }

  acknowledgePendingServiceFiles(command.id);
  applyCommandVersions(command, response);
  if (!retryableBatch) {
    retryableCommand = null;
    clearPersistedRetryableCommand();
  }
  return {
    ok: true,
    data: response,
    commandId: response.commandId || command.id,
    workspaceVersion: Number(response.workspaceVersion) || 1,
    replayed: response.replayed,
  };
};

export const loadSecureBackendCapabilities = async (): Promise<SecureBackendCompatibility> => {
  const invoke = bindSessionRequest(() => withSyncTimeout(supabase.rpc('aitask_get_backend_capabilities', {
    p_workspace_id: SECURE_WORKSPACE_ID,
  })));
  try {
    const { loadBackendCompatibility } = await import('./secureBackendCapabilities');
    return loadBackendCompatibility(invoke, refreshSecureSession, isAuthError, SECURE_BACKEND_SCHEMA_VERSION, BACKEND_UPGRADE_REQUIRED_MESSAGE, BACKEND_RETRY_REQUIRED_MESSAGE);
  } catch {
    // A thrown transport error is not a schema mismatch; let the caller retry.
    return { compatible: false, error: BACKEND_RETRY_REQUIRED_MESSAGE, code: 'RETRY_REQUIRED', retryable: true };
  }
};

/**
 * Other Project Managers' tasks for the calendar, read-only and slim (see
 * src/lib/pmTeamCalendar.ts). Any failure, including a server that does not
 * have the feed yet, shows the calendar without them.
 */
export const loadPmTeamCalendar = async (from: string, to: string): Promise<PmTeamCalendarRow[]> => {
  try {
    const { data, error } = await withSyncTimeout(supabase.rpc('aitask_read_pm_team_calendar', {
      p_workspace_id: SECURE_WORKSPACE_ID,
      p_from: from,
      p_to: to,
    }));
    if (error) return [];
    return parsePmTeamCalendarRows(data);
  } catch {
    return [];
  }
};

export const loadSecureWorkspaceRevision = async () => {
  const sessionToken = captureWorkspaceSession();
  const load = bindSessionRequest(() => withSyncTimeout(supabase
    .from('aitask_workspaces')
    .select('version,updated_at,sync_protocol_version')
    .eq('id', SECURE_WORKSPACE_ID)
    .single()));
  let { data, error } = await load();
  if (isAuthError(error) && await refreshSecureSession()) {
    ({ data, error } = await load());
  }
  assertWorkspaceSession(sessionToken);
  if (error) throw error;
  const syncProtocolVersion = Number(data.sync_protocol_version);
  if (syncProtocolVersion !== SECURE_SYNC_PROTOCOL_VERSION) {
    throw new Error(
      `AiTask sync protocol mismatch: app requires ${SECURE_SYNC_PROTOCOL_VERSION}, backend provides ${syncProtocolVersion || 'none'}.`,
    );
  }
  return { version: Number(data.version) || 1, updatedAt: String(data.updated_at), syncProtocolVersion };
};

// Mutation handlers load only when a member edit is submitted. State stays in this adapter.
const memberMutationRuntime = () => ({
  get retryableMemberDepartments() { return retryableMemberDepartments; },
  set retryableMemberDepartments(value: typeof retryableMemberDepartments) { retryableMemberDepartments = value; },
  get retryableMemberPermissions() { return retryableMemberPermissions; },
  set retryableMemberPermissions(value: typeof retryableMemberPermissions) { retryableMemberPermissions = value; },
  get retryableMemberRole() { return retryableMemberRole; },
  set retryableMemberRole(value: typeof retryableMemberRole) { retryableMemberRole = value; },
  get baseline() { return baseline; },
  captureWorkspaceSession, normalizeMemberDepartments, isWorkspaceSessionCurrent, stable, retainedMemberMutationWithId, commandId, persistRetryableMemberMutation, bindSessionRequest, withSyncTimeout, supabase, isAuthError, refreshSecureSession, SyncRequestTimeoutError, commandErrorCode, clearPersistedRetryableMemberMutation, getLegacyDepartmentMirror, entityKey, memberData, SECURE_WORKSPACE_ID,
});
export type SecureMemberMutationRuntime = ReturnType<typeof memberMutationRuntime>;

export const saveSecureMemberDepartments = async (member: WorkspaceMember, requestedDepartments: Department[]): Promise<MutationResult<MemberDepartmentsResponse>> => {
  const sessionToken = captureWorkspaceSession();
  try {
    const module = await import('./secureMemberMutations');
    if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, code: 'FORBIDDEN', error: 'Your session changed. Sign in again.' };
    return module.createSecureMemberMutations(memberMutationRuntime()).saveSecureMemberDepartments(member, requestedDepartments);
  } catch {
    return { ok: false, code: 'RETRY_REQUIRED', error: "We couldn't reach the server. Your draft is safe — please retry." };
  }
};

export const saveSecureMemberPermissions = async (member: WorkspaceMember, permissions: RolePermissions | null): Promise<MutationResult<MemberPermissionsResponse>> => {
  const sessionToken = captureWorkspaceSession();
  try {
    const module = await import('./secureMemberMutations');
    if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, code: 'FORBIDDEN', error: 'Your session changed. Sign in again.' };
    return module.createSecureMemberMutations(memberMutationRuntime()).saveSecureMemberPermissions(member, permissions);
  } catch {
    return { ok: false, code: 'RETRY_REQUIRED', error: "We couldn't reach the server. Your draft is safe — please retry." };
  }
};

export type RetainedSecureMemberMutation =
  | { kind: 'departments'; memberId: string; departments: Department[]; expectedVersion: number }
  | { kind: 'permissions'; memberId: string; permissions: RolePermissions | null; expectedVersion: number }
  | { kind: 'role'; memberId: string; role: Role; customRoleId: string | null; companyName: string | null; departments: Department[]; expectedVersion: number };

export const saveSecureMemberRole = async (member: WorkspaceMember, assignment: MemberRoleAssignment): Promise<MutationResult<MemberRoleResponse>> => {
  const sessionToken = captureWorkspaceSession();
  try {
    const module = await import('./secureMemberMutations');
    if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, code: 'FORBIDDEN', error: 'Your session changed. Sign in again.' };
    return module.createSecureMemberMutations(memberMutationRuntime()).saveSecureMemberRole(member, assignment);
  } catch {
    return { ok: false, code: 'RETRY_REQUIRED', error: "We couldn't reach the server. Your draft is safe — please retry." };
  }
};

export const getRetainedSecureMemberMutation = (): RetainedSecureMemberMutation | null => {
  if (retryableMemberDepartments) {
    return {
      kind: 'departments',
      memberId: retryableMemberDepartments.memberId,
      departments: retryableMemberDepartments.departments,
      expectedVersion: retryableMemberDepartments.expectedVersion,
    };
  }
  if (retryableMemberPermissions) {
    return {
      kind: 'permissions',
      memberId: retryableMemberPermissions.memberId,
      permissions: retryableMemberPermissions.permissions,
      expectedVersion: retryableMemberPermissions.expectedVersion,
    };
  }
  if (retryableMemberRole) {
    return {
      kind: 'role',
      memberId: retryableMemberRole.memberId,
      role: retryableMemberRole.role,
      customRoleId: retryableMemberRole.customRoleId,
      companyName: retryableMemberRole.companyName,
      departments: retryableMemberRole.departments,
      expectedVersion: retryableMemberRole.expectedVersion,
    };
  }
  return null;
};

export const retryRetainedSecureMemberMutation = async (
  member: WorkspaceMember,
): Promise<MutationResult<MemberDepartmentsResponse | MemberPermissionsResponse | MemberRoleResponse>> => {
  const pending = getRetainedSecureMemberMutation();
  if (!pending || pending.memberId !== member.id) {
    return { ok: false, code: 'NOT_FOUND', error: 'There is no member change waiting to retry.' };
  }
  if (pending.kind === 'departments') return saveSecureMemberDepartments(member, pending.departments);
  if (pending.kind === 'permissions') return saveSecureMemberPermissions(member, pending.permissions);
  return saveSecureMemberRole(member, {
    role: pending.role,
    customRoleId: pending.customRoleId || undefined,
    companyName: pending.companyName || undefined,
    departments: pending.departments,
  });
};

export const discardRetainedSecureMemberMutation = () => {
  retryableMemberDepartments = null;
  retryableMemberPermissions = null;
  retryableMemberRole = null;
  clearPersistedRetryableMemberMutation();
};

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const cleanPortalText = (value: unknown, maxLength: number) => (
  typeof value === 'string' ? value.trim().slice(0, maxLength) : ''
);

const releaseNoticeFailure = (
  code: MutationErrorCode,
  error: string,
): ReleaseNoticeAcknowledgementResult => ({ ok: false, code, error });

const releaseNoticeRuntime = () => ({ cleanPortalText, bindSessionRequest, withSyncTimeout, supabase, SECURE_WORKSPACE_ID, isAuthError, refreshSecureSession, commandErrorCode, SyncRequestTimeoutError });
export type SecureReleaseNoticeRuntime = ReturnType<typeof releaseNoticeRuntime>;

const requestReleaseNotice = async (noticeId: string, acknowledge: boolean): Promise<ReleaseNoticeAcknowledgementResult> => {
  const sessionToken = captureWorkspaceSession();
  try {
    const module = await import('./secureReleaseNotices');
    assertWorkspaceSession(sessionToken);
    return module.requestReleaseNotice(noticeId, acknowledge, releaseNoticeRuntime());
  } catch {
    return releaseNoticeFailure('RETRY_REQUIRED', acknowledge ? "We couldn't save your acknowledgement. Please try again." : "We couldn't check the release notice. Please try again.");
  }
};
export const getSecureReleaseNoticeAcknowledgement = (noticeId: string) => requestReleaseNotice(noticeId, false);
export const acknowledgeSecureReleaseNotice = (noticeId: string) => requestReleaseNotice(noticeId, true);

const notificationRuntime = () => ({
  get retryableNotificationMutation() { return retryableNotificationMutation; },
  set retryableNotificationMutation(value: typeof retryableNotificationMutation) { setRetryableNotificationMutation(value); },
  get baseline() { return baseline; },
  captureWorkspaceSession, isWorkspaceSessionCurrent, isRecord, cleanPortalText, bindSessionRequest, withSyncTimeout, supabase, SECURE_WORKSPACE_ID, isAuthError, refreshSecureSession, entityKey, stable, commandId, commandErrorCode, SyncRequestTimeoutError,
});
export type SecureNotificationRuntime = ReturnType<typeof notificationRuntime>;

export const loadSecureNotificationPage = async (query: NotificationFeedQuery = {}): Promise<NotificationFeedPage> => {
  const sessionToken = captureWorkspaceSession();
  const module = await import('../modules/notifications/services/secureNotifications');
  assertWorkspaceSession(sessionToken);
  return module.createSecureNotifications(notificationRuntime()).loadSecureNotificationPage(query);
};

export const setSecureNotificationsRead = async (notificationIds: string[], isRead: boolean, markAll = false): Promise<MutationResult<NotificationReadResponse>> => {
  const sessionToken = captureWorkspaceSession();
  try {
    const module = await import('../modules/notifications/services/secureNotifications');
    if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, code: 'FORBIDDEN', error: 'Your session changed. Sign in again.' };
    return module.createSecureNotifications(notificationRuntime()).setSecureNotificationsRead(notificationIds, isRead, markAll);
  } catch {
    return { ok: false, code: 'RETRY_REQUIRED', error: "We couldn't reach the server. Your draft is safe — please retry." };
  }
};

const loadClientPortalPayload = async (expectedClientName?: string): Promise<ClientPortalPayload> => {
  const invoke = bindSessionRequest(() => withSyncTimeout(supabase.rpc('aitask_read_client_portal', {
    p_workspace_id: SECURE_WORKSPACE_ID,
  })));
  let result = await invoke();
  if (isAuthError(result.error) && await refreshSecureSession()) result = await invoke();
  if (result.error) throw result.error;
  const { parseClientPortalPayload } = await import('./clientPortalPayload');
  return parseClientPortalPayload(result.data, SECURE_WORKSPACE_ID, expectedClientName);
};

export const WORKSPACE_LOAD_TIMEOUT_MS = 90000;
type WorkspaceLoadOptions = { preserveRetainedCommand?: boolean; consistencyAttempt?: number; shouldApplySnapshot?: () => boolean };
/**
 * The save path loads these modules on first use. A browser remembers a
 * failed module load for the rest of the page's life, so a first save made
 * while offline would otherwise fail on every later retry, even after the
 * connection returns. Loading them with the workspace avoids that.
 */
let saveModulesRequested = false;
const preloadSaveModules = () => {
  if (saveModulesRequested) return;
  saveModulesRequested = true;
  void Promise.all([
    import('./secureCommandBatch'),
    import('./serviceFiles'),
    import('./secureMemberMutations'),
  ]).catch(() => { saveModulesRequested = false; });
  // G10: other lazy modules on everyday paths. A browser keeps a failed dynamic
  // import for the page's life, so fetch them while the connection is good.
  // Loaded after the save modules, one by one, and failures are ignored.
  const later = () => {
    for (const load of [
      () => import('./secureBackendCapabilities'),
      () => import('../modules/notifications/services/secureNotifications'),
      () => import('./secureReleaseNotices'),
      () => import('./workflowContext'),
      () => import('./taskOutputUpload'),
      () => import('../store/taskReviewActions'),
    ]) void load().catch(() => undefined);
  };
  if (typeof window !== 'undefined') window.setTimeout(later, 3000);
};

export const loadSecureWorkspace = async (authUser: User, options: WorkspaceLoadOptions = {}) => {
  preloadSaveModules();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      loadSecureWorkspaceInternal(authUser, { ...options, loadSignal: controller.signal }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('Workspace loading timed out. Please retry.')); }, WORKSPACE_LOAD_TIMEOUT_MS); }),
    ]);
  } finally { if (timer) clearTimeout(timer); controller.abort(); }
};

const loadSecureWorkspaceInternal = async (authUser: User, options: WorkspaceLoadOptions & { loadSignal: AbortSignal }) => {
  const captured = captureWorkspaceSession();
  const sessionToken = { ...captured, signal: AbortSignal.any([captured.signal, options.loadSignal]) };
  const revisionBefore = await loadSecureWorkspaceRevision();
  assertWorkspaceSession(sessionToken);
  const retainedBeforeLoad = options.preserveRetainedCommand
    ? restoreSecureWorkspaceCommand(authUser.id)
    : null;
  const retainedMemberBeforeLoad = options.preserveRetainedCommand
    ? restoreSecureMemberMutation(authUser.id)
    : null;
  if (!options.preserveRetainedCommand) {
    if (activeSecureAuthUserId && activeSecureAuthUserId !== authUser.id) {
      clearPersistedRetryableCommand(activeSecureAuthUserId);
      clearPersistedRetryableMemberMutation(activeSecureAuthUserId);
      retryableCommand = null;
      retryableMemberDepartments = null;
      retryableMemberPermissions = null;
      retryableMemberRole = null;
    }
    activeSecureAuthUserId = authUser.id;
  }
  const loadPages = async <T,>(queryFactory: () => {
    abortSignal?: (signal: AbortSignal) => unknown;
    range?: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown | null }>;
  }): Promise<T[]> => {
    const rows: T[] = [];
    for (let from = 0; ; from += WORKSPACE_PAGE_SIZE) {
      const query = queryFactory();
      const pageController = new AbortController();
      const abortPage = () => pageController.abort();
      sessionToken.signal.addEventListener('abort', abortPage, { once: true });
      query.abortSignal?.(pageController.signal);
      const timer = setTimeout(abortPage, SYNC_REQUEST_TIMEOUT_MS);
      let response: { data: unknown[] | null; error: unknown | null };
      try {
        response = await withSyncTimeout(query.range
          ? query.range(from, from + WORKSPACE_PAGE_SIZE - 1)
          : query as unknown as PromiseLike<{ data: unknown[] | null; error: unknown | null }>);
      } finally {
        clearTimeout(timer);
        sessionToken.signal.removeEventListener('abort', abortPage);
      }
      assertWorkspaceSession(sessionToken);
      if (response.error) throw response.error;
      const page = (response.data || []) as T[];
      rows.push(...page);
      if (!query.range || page.length < WORKSPACE_PAGE_SIZE) return rows;
    }
  };
  const loadEntities = async () => {
    const groups: EntityRow[][] = new Array(WORKSPACE_ENTITY_TYPES.length);
    let nextType = 0;
    // Bound concurrency to avoid flooding the database with one request per
    // collection, while keeping each collection's pagination independent.
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (nextType < WORKSPACE_ENTITY_TYPES.length) {
        assertWorkspaceSession(sessionToken);
        const index = nextType++;
        const entityType = WORKSPACE_ENTITY_TYPES[index];
        groups[index] = await loadPages<EntityRow>(() => supabase.from('aitask_entities')
          .select('workspace_id,entity_type,entity_id,parent_id,data,version,updated_at')
          .eq('workspace_id', SECURE_WORKSPACE_ID)
          .eq('entity_type', entityType)
          .order('entity_id'));
      }
    }));
    return groups.flatMap((rows, index) => rows.filter(row => row.entity_type === WORKSPACE_ENTITY_TYPES[index]));
  };
  // Re-read only the records changed since the last load when that is safe;
  // the server says "full" when a change may alter who can see what.
  const readChanges = async (since: string | null) => {
    try {
      const { data, error } = await withSyncTimeout(supabase.rpc('aitask_entity_changes', { p_workspace_id: SECURE_WORKSPACE_ID, p_since: since }));
      if (error || !data || typeof data !== 'object' || typeof (data as { asOf?: unknown }).asOf !== 'string') return null;
      return data as { asOf: string; full?: boolean; changes?: { type?: unknown; id?: unknown }[] };
    } catch {
      return null;
    }
  };
  const loadChangedEntities = async (cache: NonNullable<typeof entityCache>) => {
    const since = new Date(Date.parse(cache.asOf) - ENTITY_CHANGE_OVERLAP_MS).toISOString();
    const result = await readChanges(since);
    assertWorkspaceSession(sessionToken);
    if (!result || result.full || !Array.isArray(result.changes)) return null;
    const knownTypes = new Set<string>(WORKSPACE_ENTITY_TYPES);
    const changed = result.changes
      .filter((item): item is { type: string; id: string } => typeof item?.type === 'string' && typeof item.id === 'string' && knownTypes.has(item.type));
    const keyOf = (type: string, id: string) => `${type}\u0000${id}`;
    const changedKeys = new Set(changed.map(item => keyOf(item.type, item.id)));
    const fetched = new Map<string, EntityRow>();
    const ids = [...new Set(changed.map(item => item.id))];
    for (let index = 0; index < ids.length; index += ENTITY_CHANGE_FETCH_CHUNK) {
      const chunk = ids.slice(index, index + ENTITY_CHANGE_FETCH_CHUNK);
      const rows = await loadPages<EntityRow>(() => supabase.from('aitask_entities')
        .select('workspace_id,entity_type,entity_id,parent_id,data,version,updated_at')
        .eq('workspace_id', SECURE_WORKSPACE_ID)
        .in('entity_id', chunk)
        .order('entity_id'));
      rows.forEach(row => { if (changedKeys.has(keyOf(row.entity_type, row.entity_id))) fetched.set(keyOf(row.entity_type, row.entity_id), row); });
    }
    // A changed record that did not come back was deleted, or is no longer visible.
    const typeOrder = new Map<string, number>(WORKSPACE_ENTITY_TYPES.map((type, index) => [type, index]));
    const rows = [...cache.rows.filter(row => !changedKeys.has(keyOf(row.entity_type, row.entity_id))), ...fetched.values()]
      // Same order as a full load: by record type, then id.
      .sort((left, right) => (typeOrder.get(left.entity_type)! - typeOrder.get(right.entity_type)!)
        || (left.entity_id < right.entity_id ? -1 : left.entity_id > right.entity_id ? 1 : 0));
    return { rows, asOf: result.asOf, changedTypes: new Set(changed.map(item => item.type)) };
  };
  // A full load counts from the workspace's last update, read before any rows:
  // every later change is newer than that.
  const loadAllEntities = async () => {
    const rows = await loadEntities();
    const asOf = Number.isFinite(Date.parse(revisionBefore.updatedAt)) ? revisionBefore.updatedAt : undefined;
    return { rows, asOf, changedTypes: null as Set<string> | null };
  };
  const cached = entityCache
    && authUser.role !== 'Client'
    && entityCache.authUserId === authUser.id
    && entityCache.generation === captured.generation
    && Date.now() - entityCache.fullAt < ENTITY_FULL_RELOAD_MS
    ? entityCache : null;
  const loadWorkspaceEntities = async () => {
    if (cached) {
      try {
        const changes = await loadChangedEntities(cached);
        if (changes) return changes;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        // Any trouble reading the changes falls back to a full reload.
      }
    }
    return loadAllEntities();
  };
  const [members, entityLoad, revision, notificationFeed] = await Promise.all([
    loadPages<MemberRow>(() => supabase.from('aitask_members').select('*').eq('workspace_id', SECURE_WORKSPACE_ID).order('id')),
    loadWorkspaceEntities(),
    loadSecureWorkspaceRevision(),
    loadSecureNotificationPage({ limit: 50 }),
  ]);
  const entities = entityLoad.rows;
  const usedChanges = entityLoad.changedTypes !== null;
  assertWorkspaceSession(sessionToken);
  const memberRows = members;
  const entityRows = entities;
  const authenticatedMemberRow = memberRows.find(member => member.auth_user_id === authUser.id);
  const currentUser = authenticatedMemberRow ? memberToUser(authenticatedMemberRow) : undefined;
  if (!currentUser) throw new Error('This authenticated account is not an AiTask workspace member.');

  let portalProjection: ReturnType<typeof import('./clientPortalPayload')['projectClientPortalWorkspace']> | null = null;
  if (currentUser.role === 'Client') {
    const clientPortal = await loadClientPortalPayload(currentUser.companyName);
    const { projectClientPortalWorkspace } = await import('./clientPortalPayload');
    assertWorkspaceSession(sessionToken);
    portalProjection = projectClientPortalWorkspace(clientPortal, currentUser, entityRows, authenticatedMemberRow.custom_role_id, SECURE_WORKSPACE_ID);
  }
  let users = portalProjection?.users || memberRows.map(memberToUser);
  if (currentUser.role === 'HOD' || (currentUser.role === 'Staff' && currentUser.customRoleId === 'builtin-hod')) {
    // Fail closed if the eligibility lookup is unavailable. The mutation
    // validator independently rechecks account status when a save is made.
    let eligibleIds = new Set<string>();
    try {
      const { data, error } = await withSyncTimeout(supabase.rpc('aitask_hod_eligible_staff', { p_workspace_id: SECURE_WORKSPACE_ID }));
      if (!error && Array.isArray(data)) eligibleIds = new Set(data.map(row => row.id).filter((id): id is string => typeof id === 'string'));
    } catch {
      // Continue loading the workspace without offering unverified assignees.
    }
    assertWorkspaceSession(sessionToken);
    users = users.map(user => ({ ...user, hodDelegationEligible: eligibleIds.has(user.id) }));
  }
  const clientTaskIds = portalProjection?.clientTaskIds || new Set<string>();
  const visibleEntityRows = portalProjection?.visibleEntityRows || entityRows;
  const projectedEntityRows = portalProjection?.projectedEntityRows || [];
  const notificationRows: EntityRow[] = notificationFeed.items.map(notification => ({
    workspace_id: SECURE_WORKSPACE_ID,
    entity_type: 'notification',
    entity_id: notification.id,
    parent_id: null,
    // The feed RPC only emits notifications this member may see, so mark them
    // visible: isNotificationVisible otherwise drops every row and no popups,
    // sounds or optimistic read counts ever resolve.
    data: { ...stripRuntimeFields(notification as unknown as Record<string, unknown>), visibleToCurrentUser: true },
    version: Math.max(1, Number(notification.version) || 1),
    updated_at: notification.updatedAt || notification.createdAt,
  }));
  const effectiveEntityRows = [...visibleEntityRows, ...projectedEntityRows, ...notificationRows];

  const comments = portalProjection?.comments || new Map<string, Task['comments']>();
  const approvals = portalProjection?.approvals || new Map<string, Task['approvalHistory']>();
  if (!portalProjection) {
    visibleEntityRows.forEach(row => {
      if (!row.parent_id) return;
      if (row.entity_type === 'comment') {
        const comment: Record<string, unknown> = { ...row.data, version: Number(row.version) || 1, updatedAt: row.updated_at };
        delete comment.taskId;
        comments.set(row.parent_id, [...(comments.get(row.parent_id) || []), comment as unknown as NonNullable<Task['comments']>[number]]);
      }
      if (row.entity_type === 'approval') {
        const approval: Record<string, unknown> = { ...row.data, version: Number(row.version) || 1, updatedAt: row.updated_at };
        delete approval.taskId;
        approvals.set(row.parent_id, [...(approvals.get(row.parent_id) || []), approval as unknown as NonNullable<Task['approvalHistory']>[number]]);
      }
    });
  }

  const dataFor = <T>(type: string) => effectiveEntityRows
    .filter(row => row.entity_type === type)
    .map(row => ({ ...row.data, version: Number(row.version) || 1, updatedAt: row.updated_at } as T));
  const raw: PersistedWorkspaceState = {
    users,
    clients: dataFor<ClientProfile>('client'),
    projects: dataFor<Project>('project'),
    tasks: dataFor<Task>('task').map(task => ({ ...task, comments: comments.get(task.id), approvalHistory: approvals.get(task.id) })),
    notifications: dataFor<AppNotification>('notification'),
    registrations: dataFor<Registration>('registration'),
    rolePermissions: dataFor<CustomRole>('custom_role'),
    taskStatuses: dataFor<{ status: string }>('task_status').map(item => item.status),
    servicePackages: dataFor<ServicePackage>('service_package'),
    clientPlans: dataFor<ClientServicePlan>('client_plan'),
    serviceCycles: dataFor<ServiceCycle>('service_cycle'),
    serviceCyclePayments: dataFor<ServiceCyclePayment>('service_cycle_payment'),
    deliverables: dataFor<Deliverable>('deliverable'),
    cycleComments: dataFor<CycleComment>('cycle_comment'),
    serviceWorkflowTemplates: dataFor<ServiceWorkflowTemplate>('service_workflow_template'),
    servicePricingSnapshots: dataFor<ServicePricingSnapshot>('service_pricing_snapshot'),
  };
  const state = parseWorkspaceSnapshot(raw);
  let workflowContext: WorkflowContextResponse | undefined = usedChanges ? cached?.workflowContext : undefined;
  if (currentUser.role !== 'Client' && state.tasks.length > 0) {
    // The task context is reused while no task, approval, comment or delivery changed.
    const reuseContext = usedChanges && cached?.workflowContext
      && ![...(entityLoad.changedTypes || [])].some(type => WORKFLOW_CONTEXT_TYPES.has(type));
    const liveQuery = bindSessionRequest(() => withSyncTimeout(supabase.rpc('aitask_get_workflow_task_context', { p_workspace_id: SECURE_WORKSPACE_ID })));
    const query = reuseContext
      ? () => Promise.resolve(cached!.workflowContext!)
      : async () => {
        const response = await liveQuery() as WorkflowContextResponse;
        if (!response.error && response.data?.ok === true) workflowContext = response;
        return response;
      };
    const { loadWorkflowContext } = await import('./workflowContext');
    assertWorkspaceSession(sessionToken);
    const tasks = await loadWorkflowContext(state.tasks, query, BACKEND_UPGRADE_REQUIRED_MESSAGE, currentUser.id);
    assertWorkspaceSession(sessionToken);
    state.tasks = tasks;
  }
  if (currentUser.role === 'Client') {
    state.users = users;
    state.tasks = state.tasks.map(task => clientTaskIds.has(task.id)
      ? { ...task, clientProjection: true }
      : task
    );
  }
  assertWorkspaceSession(sessionToken);
  const revisionAfter = await loadSecureWorkspaceRevision();
  assertWorkspaceSession(sessionToken);
  if (revisionBefore.version !== revision.version || revisionAfter.version !== revision.version) {
    const attempt = options.consistencyAttempt || 0;
    if (attempt >= 2) throw new Error('Workspace changed during loading. Please retry.');
    return loadSecureWorkspaceInternal(authUser, { ...options, consistencyAttempt: attempt + 1 });
  }
  if (currentUser.role !== 'Client' && entityLoad.asOf && isWorkspaceSessionCurrent(captured)) {
    entityCache = {
      authUserId: authUser.id,
      generation: captured.generation,
      rows: entityRows,
      asOf: entityLoad.asOf,
      fullAt: usedChanges && cached ? cached.fullAt : Date.now(),
      workflowContext,
    };
  } else {
    entityCache = null;
  }
  // A refresh superseded by a local edit must not replace the command
  // baseline either. Keep original row versions so concurrent remote edits
  // still conflict rather than becoming accidental local overwrites.
  if (options.shouldApplySnapshot?.() === false) return { state, currentUser, revision, notificationFeed };
  rowsToBaseline(
    currentUser.role === 'Client' && authenticatedMemberRow ? [authenticatedMemberRow] : memberRows,
    effectiveEntityRows,
  );
  alignBaselineToCanonicalState(state);
  if (!options.preserveRetainedCommand) {
    retryableCommand = null;
    retryableBatch = null;
    clearPersistedRetryableCommand();
  } else if (retainedBeforeLoad && retryableCommand === retainedBeforeLoad) {
    // Only keep it while it is still the change waiting to be saved. If it
    // was confirmed or discarded during the load, bringing it back would lock
    // every later edit behind a save that already happened.
    persistRetryableCommand();
  }
  if (!options.preserveRetainedCommand) {
    retryableMemberDepartments = null;
    retryableMemberPermissions = null;
    retryableMemberRole = null;
    clearPersistedRetryableMemberMutation();
  } else if (retainedMemberBeforeLoad) {
    persistRetryableMemberMutation();
  }
  return { state, currentUser, revision, notificationFeed };
};

/**
 * A client accepts or declines the team's request to move a delivery date.
 * The server checks the client owns the task and a request is pending, then
 * moves the date and tells the team; the realtime task signal reloads it here.
 */
export const decideSecureDeadlineExtension = async (taskId: string, accept: boolean): Promise<{ ok: boolean; error?: string }> => {
  const failure = "We couldn't save your answer. Please try again.";
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'Reconnect before answering the request.' };
  const invoke = bindSessionRequest(() => withSyncTimeout(supabase.rpc('aitask_client_decide_extension', {
    p_workspace_id: SECURE_WORKSPACE_ID,
    p_task_id: taskId,
    p_accept: accept,
  })));
  try {
    let result = await invoke();
    if (isAuthError(result.error) && await refreshSecureSession()) result = await invoke();
    return result.error ? { ok: false, error: userFacingText(result.error, failure) } : { ok: true };
  } catch {
    return { ok: false, error: failure };
  }
};

export const updateSecureClientPlanDates = async (
  planId: string,
  dates: { startDate: string; billingDay: number; contractEndDate?: string },
): Promise<{ ok: boolean; error?: string }> => {
  const failure = "We couldn't save the plan dates. Please try again.";
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'Reconnect before changing the plan dates.' };
  const invoke = bindSessionRequest(() => withSyncTimeout(supabase.rpc('aitask_update_client_plan_dates', {
    p_workspace_id: SECURE_WORKSPACE_ID,
    p_plan_id: planId,
    p_start_date: dates.startDate,
    p_billing_day: dates.billingDay,
    p_contract_end_date: dates.contractEndDate || '',
  })));
  try {
    let result = await invoke();
    if (isAuthError(result.error) && await refreshSecureSession()) result = await invoke();
    return result.error ? { ok: false, error: userFacingText(result.error, failure) } : { ok: true };
  } catch {
    return { ok: false, error: failure };
  }
};

const callMonthRpc = async (name: string, args: Record<string, unknown>, failure: string, offline: string): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: offline };
  const invoke = bindSessionRequest(() => withSyncTimeout(supabase.rpc(name, { p_workspace_id: SECURE_WORKSPACE_ID, ...args })));
  try {
    let result = await invoke();
    if (isAuthError(result.error) && await refreshSecureSession()) result = await invoke();
    if (result.error) return { ok: false, error: userFacingText(result.error, failure) };
    const data = result.data && typeof result.data === 'object' && !Array.isArray(result.data) ? result.data as Record<string, unknown> : undefined;
    return { ok: true, data };
  } catch {
    return { ok: false, error: failure };
  }
};

export const updateSecureServiceMonthDates = (cycleId: string, periodStart: string, periodEnd: string) => callMonthRpc(
  'aitask_update_service_month_dates',
  { p_cycle_id: cycleId, p_period_start: periodStart, p_period_end: periodEnd },
  "We couldn't save the month's dates. Please try again.",
  'Reconnect before changing the month.',
);

export const removeSecureServiceMonth = (cycleId: string, moveToCycleId?: string) => callMonthRpc(
  'aitask_remove_service_month',
  { p_cycle_id: cycleId, p_move_to_cycle_id: moveToCycleId || null },
  "We couldn't remove the month. Please try again.",
  'Reconnect before changing the month.',
);

/** Changes one month's services and price; the plan and other months stay as they are. */
export const editSecureMonthServices = (cycleId: string, data: { serviceItems: ServiceItem[]; discountType: string; discountValue: number; taxRateBps: number }, expectedVersion?: number) => callMonthRpc(
  'aitask_edit_month_services',
  { p_cycle_id: cycleId, p_service_items: data.serviceItems, p_discount_type: data.discountType, p_discount_value: data.discountValue, p_tax_rate_bps: data.taxRateBps, p_expected_version: expectedVersion ?? null },
  "We couldn't save the month. Please try again.",
  'Reconnect before changing the month.',
);

/** Edits a running plan; this month takes the change unless it is paid or has its own services or price. */
export const editSecureRunningPlan = (planId: string, data: { name: string; serviceItems: ServiceItem[]; discountType: string; discountValue: number; taxRateBps: number }) => callMonthRpc(
  'aitask_edit_running_plan',
  { p_plan_id: planId, p_name: data.name, p_service_items: data.serviceItems, p_discount_type: data.discountType, p_discount_value: data.discountValue, p_tax_rate_bps: data.taxRateBps },
  "We couldn't save the plan. Please try again.",
  'Reconnect before changing the plan.',
);

export const deleteSecureClientPlan = (planId: string) => callMonthRpc(
  'aitask_delete_client_plan',
  { p_plan_id: planId },
  "We couldn't delete the plan. Please try again.",
  'Reconnect before deleting the plan.',
);

export const addSecureMonthAddon = (cycleId: string, item: ServiceItem) => callMonthRpc(
  'aitask_add_month_addon',
  { p_cycle_id: cycleId, p_item: item },
  "We couldn't add the add-on. Please try again.",
  'Reconnect before adding an add-on.',
);

export const removeSecureMonthAddon = (cycleId: string, itemId: string) => callMonthRpc(
  'aitask_remove_month_addon',
  { p_cycle_id: cycleId, p_item_id: itemId },
  "We couldn't remove the add-on. Please try again.",
  'Reconnect before removing an add-on.',
);

export const completeSecurePasswordSetup = async (): Promise<MutationResult<CommandResponse>> => {
  const id = commandId();
  const invoke = bindSessionRequest(() => withSyncTimeout(supabase.rpc('aitask_complete_password_setup', {
    p_workspace_id: SECURE_WORKSPACE_ID,
    p_command_id: id,
  })));

  const { finalizePasswordSetup } = await import('./securePasswordSetup');
  return finalizePasswordSetup(invoke, id, isAuthError, refreshSecureSession);
};

export const saveSecureWorkspace = async (
  state: PersistedWorkspaceState,
  type?: SecureCommandType,
  expectedWorkspaceVersion?: number,
  options: BuildOperationsOptions = {},
): Promise<MutationResult<CommandResponse>> => {
  const saveSession = captureWorkspaceSession();
  // Another save is still preparing its batch: wait for it instead of
  // reporting an error for a change that will simply go next.
  for (const deadline = Date.now() + SYNC_REQUEST_TIMEOUT_MS; saveInFlight && Date.now() < deadline;) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (type !== undefined && !isSecureCommandType(type)) {
    return {
      ok: false,
      code: 'VALIDATION',
      error: 'The requested workspace command is not supported.',
    };
  }
  const pendingOperations = buildOperations(state, options);
  lastSaveAttempt = { entityTypes: [...new Set(pendingOperations.map(operation => operation.entityType))].sort() };
  if (pendingOperations.length === 0) {
    const revision = await loadSecureWorkspaceRevision();
    return { ok: true, data: { ok: true, workspaceVersion: revision.version }, commandId: commandId(), workspaceVersion: revision.version };
  }

  if (retryableBatch) return { ok: false, code: 'RETRY_REQUIRED', error: 'Save was not confirmed. Your pending change is retained for retry.' };
  if (pendingOperations.length > 500) return { ok: false, code: 'VALIDATION', error: 'This change touches too many records. Save it in smaller steps.' };
  // Guard synchronously: two interleaved saves must not both create a batch,
  // because the second would clobber the first (the dynamic import below is an
  // async boundary).
  if (saveInFlight) return { ok: false, code: 'RETRY_REQUIRED', error: 'A save is already in progress. Your pending change will be confirmed shortly.' };
  saveInFlight = true;
  try {
  const clientDeletes = pendingOperations.filter(operation => operation.entityType === 'client' && operation.action === 'delete');
  const remaining = pendingOperations.filter(operation => !clientDeletes.includes(operation));
  const remainingType = type === 'client.delete' ? undefined : type;
  const groups = remainingType
    ? partitionOperationsWithExplicitType(remaining, remainingType, options.actorMemberId)
    : partitionOperationsForRpc(remaining, options.actorMemberId);
  const commands: SecureCommand[] = [
    ...clientDeletes.map(operation => ({ id: commandId(), type: 'client.delete' as const, operations: [operation] })),
    ...groups.filter(group => group.operations.length > 0).map(group => ({ id: commandId(), ...group })),
  ];
  const { createCommandBatch } = await import('./secureCommandBatch');
  if (!isWorkspaceSessionCurrent(saveSession)) return { ok: false, code: 'FORBIDDEN', error: 'Your session changed. Sign in again.' };
  retryableBatch = createCommandBatch(commands, baseline, expectedWorkspaceVersion);
  // All later groups are retained before the first request can reach the server.
  retainSecureWorkspaceCommand(commands[0]);
  return runSecureCommandBatch(saveSession, options);
  } finally {
    saveInFlight = false;
  }
};

const runSecureCommandBatch = async (
  saveSession: ReturnType<typeof captureWorkspaceSession>,
  options: BuildOperationsOptions = {},
): Promise<MutationResult<CommandResponse>> => {
  const batch = retryableBatch;
  if (!batch) return { ok: false, code: 'NOT_FOUND', error: 'There is no command waiting to retry.' };
  const module = await import('./secureCommandBatch').catch(() => null);
  if (!module) return { ok: false, code: 'RETRY_REQUIRED', error: "We couldn't reach the server. Your change is kept safe — please retry." };
  const { runCommandBatch } = module;
  return runCommandBatch(batch, options, {
    isCurrent: () => isWorkspaceSessionCurrent(saveSession),
    superAdminOnlyEntityTypes, serviceCommandTypes,
    changedFields: changedFieldsForConflict, baseline,
    retain: retainSecureWorkspaceCommand,
    complete: () => { retryableBatch = null; retryableCommand = null; clearPersistedRetryableCommand(); },
    execute: executeCommand,
    loadEntity: async operation => {
      const query = await withSyncTimeout(supabase.from('aitask_entities')
        .select('entity_type,entity_id,parent_id,data,version,updated_at')
        .eq('workspace_id', SECURE_WORKSPACE_ID).eq('entity_type', operation.entityType)
        .eq('entity_id', operation.entityId).single());
      return { ...query, data: query.data as EntityRow | null };
    },
    canonicalRows: (collection, row) => stateToRows(parseWorkspaceSnapshot({
      [collection]: [{ ...row.data, version: row.version, updatedAt: row.updated_at }],
    })),
  });
};

export const retrySecureWorkspaceCommand = async (
  expectedWorkspaceVersion?: number,
  options: BuildOperationsOptions = {},
): Promise<MutationResult<CommandResponse>> => {
  if (!retryableCommand) {
    return { ok: false, code: 'NOT_FOUND', error: 'There is no command waiting to retry.' };
  }
  const command = { ...retryableCommand };
  // A non-super-admin must never retry an operation type the server reserves
  // for Boss Koo. Older retained commands can still carry those ops, or an
  // update to another member that the earlier bundling path misclassified.
  if (options.excludeSuperAdminEntities && !retryableBatch) {
    command.operations = command.operations.filter(operation => !superAdminOnlyEntityTypes.has(operation.entityType));
    if (options.skipRow) {
      command.operations = command.operations.filter(operation => operation.action === 'delete'
        || !options.skipRow!(
          { kind: operation.kind, entityType: operation.entityType, entityId: operation.entityId, data: operation.data || {} },
          baseline.get(entityKey(operation.entityType, operation.entityId)),
        ));
    }
    if (options.actorMemberId) {
      command.operations = command.operations.filter(operation => (
        operation.entityType !== 'member' || operation.entityId === options.actorMemberId
      ));
    }
  }
  if (command.operations.length === 0 && !retryableBatch) {
    // Nothing left to send (already applied, or every op was reserved for Boss).
    retryableCommand = null;
    clearPersistedRetryableCommand();
    const revision = await loadSecureWorkspaceRevision();
    return { ok: true, data: { ok: true, workspaceVersion: revision.version }, commandId: commandId(), workspaceVersion: revision.version };
  }
  // Commands retained by older app builds can have a generic workspace.patch
  // type even when every operation belongs to the service workspace. Upgrade
  // the envelope before retrying so users can keep their intended change.
  if (command.type === 'workspace.patch') {
    const inferredType = inferSecureCommandType(command.operations, { selfMemberId: options.actorMemberId });
    if (inferredType !== 'workspace.patch') command.type = inferredType;
  }
  // Older retained commands may carry the Boss-only `member.manage` envelope
  // for a self profile update that is now correctly classified as `member.update`.
  if (command.type === 'member.manage') {
    const inferredType = inferSecureCommandType(command.operations, { selfMemberId: options.actorMemberId });
    if (inferredType === 'member.update') command.type = 'member.update';
  }
  if (command.operations.some(operation => operation.expectedVersion < 0)) {
    return { ok: false, code: 'CONFLICT', error: 'Review the latest record before retrying.' };
  }
  if (!retryableBatch) retryableBatch = { commands: [command], before: structuredClone(command.operations.map(operation => baseline.get(entityKey(operation.entityType, operation.entityId))).filter((row): row is BaselineRow => Boolean(row))), cursor: 0, workspaceVersion: expectedWorkspaceVersion, attempted: true };
  else {
    retryableBatch.commands[retryableBatch.cursor] = command;
    // Never lower the version already advanced by earlier groups in this
    // batch; the caller's value can be stale after a partial save failure.
    if (expectedWorkspaceVersion !== undefined) {
      retryableBatch.workspaceVersion = Math.max(retryableBatch.workspaceVersion ?? 0, expectedWorkspaceVersion);
    }
  }
  return runSecureCommandBatch(captureWorkspaceSession(), options);
};

export const rebaseRetryableCommand = (conflict: MutationConflict) => {
  if (!retryableCommand) return false;
  const locallyChangedFields = (operation: WorkspaceOperation) => Object.fromEntries(
    (conflict.changedFields || []).map(key => [
      key,
      (operation.data as Record<string, unknown> | undefined)?.[key],
    ]),
  );
  const operations = retryableCommand.operations.flatMap(operation => {
    if (operation.entityType !== conflict.entityType || operation.entityId !== conflict.entityId) return [operation];
    // An insert over a row that already exists is rebased into an update against
    // the server copy, re-applying only the fields this client changed. If
    // nothing changed the insert was already applied and can be dropped.
    if (operation.action === 'insert' && conflict.current) {
      const changed = locallyChangedFields(operation);
      if (Object.keys(changed).length === 0) return [];
      return [{
        ...operation,
        action: 'update' as const,
        data: { ...conflict.current, ...changed },
        expectedVersion: conflict.actualVersion,
      }];
    }
    let mergedData = operation.data;
    // Only merge when we actually know which fields this client changed.
    // An empty changed-field set would otherwise replace the row with the
    // server copy and silently drop the local change.
    if (conflict.changedFields?.length && operation.data && conflict.current) {
      mergedData = { ...conflict.current, ...locallyChangedFields(operation) };
    }
    return [{ ...operation, data: mergedData, expectedVersion: conflict.actualVersion }];
  });
  // Keep the same command id: a previously applied command replays through the
  // server receipt instead of conflicting again.
  retryableCommand = { ...retryableCommand, operations };
  if (retryableBatch) retryableBatch.commands[retryableBatch.cursor] = retryableCommand;
  persistRetryableCommand();
  return true;
};

export const discardSecureWorkspaceCommand = (options: { preserveSession?: boolean } = {}) => {
  retryableCommand = null;
  retryableBatch = null;
  clearPersistedRetryableCommand();
  retryableMemberDepartments = null;
  retryableMemberPermissions = null;
  retryableMemberRole = null;
  clearPersistedRetryableMemberMutation();
  setRetryableNotificationMutation(null);
  if (!options.preserveSession) activeSecureAuthUserId = null;
};

export const getRetainedSecureCommand = (): SecureCommand | null => retryableCommand;

/**
 * Reads the rows of the save that just finished and tells whether the database
 * stored something other than what was sent. Without this, the screen keeps the
 * sent copy and the next save writes it back over the database's own changes.
 * Best effort: when the rows cannot be read, the normal refresh still applies.
 */
export const savedCopyNeedsRefresh = async (): Promise<boolean> => {
  const rows = [...rowsToReadBack].map(key => baseline.get(key)).filter((row): row is BaselineRow => Boolean(row));
  rowsToReadBack = new Set();
  if (rows.length === 0) return false;
  // Too many to check one by one: refreshing costs less.
  if (rows.length > 50) return true;
  try {
    const invoke = bindSessionRequest(() => withSyncTimeout(supabase.from('aitask_entities')
      .select('entity_type,entity_id,data')
      .eq('workspace_id', SECURE_WORKSPACE_ID)
      .in('entity_type', [...new Set(rows.map(row => row.entityType))])
      .in('entity_id', rows.map(row => row.entityId))));
    const { data, error } = await invoke();
    if (error || !data) return false;
    const stored = new Map((data as Pick<EntityRow, 'entity_type' | 'entity_id' | 'data'>[]).map(row => [entityKey(row.entity_type, row.entity_id), row.data]));
    return rows.some(row => {
      const copy = stored.get(entityKey(row.entityType, row.entityId));
      // Not returned: this save moved the record out of the member's view.
      return !copy || storedCopyDiffers(row.entityType, row.data, copy);
    });
  } catch {
    return false;
  }
};

// Entity type names, the action type and the save's own random id (never record
// ids or data) for the most recent save attempt, so a refused save can be
// diagnosed without reproducing it in the user's browser.
type SaveAttempt = { entityTypes: string[]; commandType?: SecureCommandType; saveId?: string };
let lastSaveAttempt: SaveAttempt = { entityTypes: [] };
export const getLastSaveAttempt = (): SaveAttempt => lastSaveAttempt;

onWorkspaceSessionInvalidated(() => {
  baseline = new Map();
  confirmedRowKeys = new Set();
  rowsToReadBack = new Set();
  retryableCommand = null;
  retryableBatch = null;
  retryableMemberDepartments = null;
  retryableMemberPermissions = null;
  retryableMemberRole = null;
  retryableNotificationMutation = null;
  activeSecureAuthUserId = null;
});
