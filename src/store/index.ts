import { hasStoredSignIn, isConnectionFailure, withSignInLimit } from '../lib/startupConnection';
import { nextDateChange } from '../lib/dateChange';
import { dateChangeNoticeMessage, isLowClientRating, isRoutineWorkingMove, withoutBossOversightNotice, withoutRoutineBossNotice } from '../lib/notificationRules';
import { normalizeIncludedRevisions } from '../lib/revisionAllowance';
import { recordClientEvent } from '../lib/clientTelemetry';
import { changedTaskIds, clearTaskSaveMarks, markTaskSavesFailed, markTasksChanged } from '../lib/taskSaveMarks';
import { cyclePaymentSummary } from '../lib/cyclePayments';
import { acknowledgeActionFeedback, clearActionFeedback, queueActionFeedback, taskStatusMessage } from '../lib/actionFeedback';
import { recordDiagnostic } from '../lib/diagnostics';
import { getTaskProgress } from '../lib/taskProgress';
import { canRequestTaskRevision, eligibleHodDelegationStaff, eligibleTaskHods, eligibleTaskStaff, getDepartmentReviewers, isTaskAssignmentLocked, resolveTaskAssignmentState, TASK_HOD_REQUIRED, taskAssignmentStageError, taskTransitionError } from '../lib/taskWorkflowAccess';
import { clearRecoveredDrafts } from '../lib/draftRecovery';
import { captureWorkspaceSession, invalidateWorkspaceSession, isWorkspaceSessionCurrent, onWorkspaceSessionInvalidated } from '../lib/workspaceSession';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { useToastStore } from './useToastStore';
import { deliverableLinkError, hasInvalidDeliveryLink } from '../lib/deliveryLinks';
import { applyTaskWorkIntent, recordTaskWorkTransition, taskWorkContactId, type TaskWorkIntent } from '../lib/staffWorkflow';
import { getTaskAssigneeIds } from '../lib/taskAssignees';
import {
  User,
  TaskEffort,
  ClientProfile,
  Project,
  Task,
  TaskStatus,
  Priority,
  AppNotification,
  TaskComment,
  Registration,
  Role,
  Department,
  ClientApprovalStatus,
  TaskApprovalEvent,
  CustomRole,
  ServiceItem,
  ServicePackage,
  ClientServicePlan,
  ServiceCyclePayment,
  ServiceCycle,
  Deliverable,
  CycleComment,
  PlanOrigin,
  ServiceCycleStatus,
  DeliverableStatus,
  CommentVisibility,
  AttachmentRef,
  ServiceWorkflowTemplate,
  ServicePricingSnapshot,
  LoginResult,
  RolePermissions,
  ProjectMilestone,
  ProjectLifecycleStatus,
} from '../types';
import { legacyDemoTaskIds, mockUsers, mockProjects, mockTasks, retiredDemoUserIds } from '../mock';
import {
  createLocalServiceDemoFixture,
  isLocalServiceDemoEnabled,
  isLocalServiceDemoRecordId,
  LOCAL_SERVICE_DEMO_VERSION,
  LOCAL_SERVICE_DEMO_VERSION_KEY,
} from '../mock/localServiceDemo';
import { canLoginWithSeedAccount, classifyLoginFailure, DEFAULT_USER_PASSWORD, loginFailure, shouldShowDemoLogin } from '../lib/auth';
import { msg, type MessageDescriptor } from '../lib/messages';
import { canManageProjectLifecycle, getEffectiveTaskApprovalMode, getProjectClosureWarnings, hasProjectClosureWarnings, isClosedProject, makeMilestoneId, projectDeletionBlocker } from '../lib/projectManagement';
import { clearLocalUserPassword, getLocalUserPassword, setLocalUserPassword, verifyLocalUserPassword } from '../lib/localCredentials';
import { getBackendStatus, shouldUseSupabase } from '../lib/backend';
import type { PersistedWorkspaceState, SnapshotResult } from '../lib/supabaseSnapshot';
import {
  canAssignTasksToOthers,
  canRenameClient,
  canDeleteProject,
  canDeleteTask,
  canEditClientProfile,
  canEditTask,
  canLinkTaskDelivery,
  canEditProject,
  canApproveRegistrations,
  canCreateManualTasks,
  canCreateTasks,
  canCreateUsers,
  canHandOverClientProfile,
  isClientHandoverTarget,
  canCreateClientProfiles,
  canDeleteClientProfile,
  canDeleteUser,
  canManageProjects,
  canCommentOnTask,
  canRecordClientApproval,
  canReviewTaskAsClient,
  canManageClientPlans,
  canEditClientPlanDates,
  canEditPlanMonths,
  PLAN_MONTHS_ROLE_MESSAGE,
  canEditClientPlans,
  canEditPastMonths,
  PLAN_EDIT_ROLE_MESSAGE,
  PLAN_DATES_ROLE_MESSAGE,
  canManageServiceCatalog,
  canManageServiceCycles,
  canEditCycleComment,
  canManageTaskTemplates,
  canViewServicePrices,
  canViewAllClients,
  canOpenServiceClient,
  defaultRolePermissions,
  getBuiltinRoleId,
  getAssignableProjects,
  getVisibleClientNames,
  isNotificationReadByUser,
  isNotificationVisible,
  isBossKoo,
  isHodUser,
  isProjectAssignedToUser,
  canViewTask,
  isHodRole,
  isDepartmentScopedUser,
  sanitizeRolePermissions, canChangeTaskDates, STAFF_DATE_CHANGE_MESSAGE } from '../lib/access';
import { parseWorkspaceSnapshot, safeAvatarSource, safeHttpsUrl } from '../lib/security';
import { getTodayInputDate } from '../lib/utils';
import { getBillingToday, isMonthEditLocked, MONTH_EDIT_LOCKED_MESSAGE, migrateLegacyPlanSchedules, validateRevisionItems } from '../lib/monthlyRecords';
import { addMonthAddon as addMonthAddonState, deleteClientPlan as deleteClientPlanState, editRunningPlan as editRunningPlanState, removeMonthAddon as removeMonthAddonState, type RunningPlanEdit, type RunningPlanEditOutcome } from '../lib/planEdits';
import { createAccessRefreshCoordinator } from '../lib/accessRefresh';
import {
  BACKEND_UPGRADE_REQUIRED_MESSAGE,
  discardRetainedSecureMemberMutation,
  discardSecureWorkspaceCommand,
  completeSecurePasswordSetup,
  getRetainedSecureMemberMutation,
  getRetainedSecureCommand,
  getLastAttemptedEntityTypes,
  findUnsavedRows,
  isWorkspaceConflict,
  decideSecureDeadlineExtension,
  updateSecureClientPlanDates,
  updateSecureServiceMonthDates,
  editSecureRunningPlan,
  deleteSecureClientPlan,
  addSecureMonthAddon,
  removeSecureMonthAddon,
  removeSecureServiceMonth,
  loadSecureBackendCapabilities,
  loadSecureWorkspace,
  loadSecureWorkspaceRevision,
  overlayRetainedWorkspaceEntities,
  rebaseRetryableCommand,
  restoreSecureMemberMutation,
  restoreSecureWorkspaceCommand,
  retryRetainedSecureMemberMutation,
  retrySecureWorkspaceCommand,
  saveSecureMemberDepartments,
  saveSecureMemberPermissions,
  saveSecureMemberRole,
  saveSecureWorkspace,
  SECURE_WORKSPACE_ID,
  type MutationConflict,
  type MutationErrorCode,
  type SecureCommandType,
} from '../lib/secureWorkspace';
import {
  resolveAuthEmail,
  shouldUseSecureSupabase,
  subscribeToCurrentMemberAccessChanges,
  subscribeToWorkspaceNotificationChanges,
  subscribeToWorkspaceTaskChanges,
  subscribeToWorkspaceRevisionChanges,
  supabase,
} from '../lib/supabaseClient';
import { userFacingText } from '../lib/userFacingMessage';
import {
  clearPasswordSetupMode,
  getPasswordSetupMode,
  passwordSetupRedirectUrl,
} from '../lib/authRecovery';
import { isValidRecoveryEmail } from '../lib/auth';
import {
  DEPARTMENTS,
  getLegacyDepartmentMirror,
  isMemberInDepartment,
  isEligibleTaskAssignee,
  normalizeMemberDepartments,
} from '../lib/departments';
import { isTaskCompleted, isTaskOpen, resolveTaskCompletedAt } from '../lib/taskCompletion';
import { isAwaitingClientReview } from '../lib/clientPortal';
import { findMentionedUserIds } from '../lib/mentions';
import { clearClientLinkTab, markClientLinkTab, requestClientLinkSignIn, type ClientLinkSignIn } from '../lib/clientLink';
import { canMessageClient, hasClientAccount, isClientFacingTask, type CommentAudience } from '../lib/clientMessages';
import { applyExtensionDecision, buildExtensionRequest, extensionRequestError, pendingExtension, withoutStaleExtension } from '../lib/deadlineExtension';
import { TASK_EFFORTS } from '../lib/taskEffort';
import { CLIENT_REMINDER_COOLDOWN_MS, CLIENT_REMINDER_TITLE, lastClientReminderAt } from '../lib/clientReviewFollowUp';
import { isWorkflowTask, prepareWorkflowTasks, workflowTransitionError } from '../lib/workflowReview';
import { enrichNotificationMetadata } from '../modules/notifications/services/notificationCenter';
import {
  addDays,
  addDaysClamped,
  applyPricingSnapshot,
  makeCycleRecords,
  makePricingSnapshot,
  nextBillingDate,
  isLaterRevisionStart,
  isEarlyRevisionStart,
  earliestRevisionStart,
  resolveRevisionStart,
  resolveDeliverableStatus,
  canSetDeliverableStatus,
  getPlanContractStartDate,
  SHORT_VIDEO_WORKFLOW_TEMPLATE,
} from '../lib/serviceManagement';

export type SyncStatus = 'local' | 'loading' | 'live' | 'saving' | 'offline' | 'conflict' | 'retry_required' | 'refresh_required' | 'upgrade_required';

interface BackendRuntimeState {
  mode: 'local' | 'supabase';
  status: SyncStatus;
  isConfigured: boolean;
  isLoading: boolean;
  isSaving: boolean;
  isPulling: boolean;
  isRestoring?: boolean;
  lastSyncedAt?: string;
  lastSavedAt?: string;
  lastPulledAt?: string;
  /** Time of the latest background refresh that failed (G7); stale once older than lastPulledAt. */
  refreshFailedAt?: string;
  remoteVersion?: number;
  workspaceVersion?: number;
  remoteUpdatedAt?: string;
  hasRemoteUpdate: boolean;
  hasLocalChanges: boolean;
  pendingMutations: number;
  pendingCommandType?: SecureCommandType;
  /** Opening the workspace failed on the connection; the person is still signed in. */
  startupUnreachable?: boolean;
  upgradeRequired?: boolean;
  conflict?: MutationConflict;
  errorCode?: MutationErrorCode;
  error?: string;
  message: string;
}

type TaskUpdateInput = { dateChangeReason?: string; /** '' clears the size. */ effort?: TaskEffort | '' } & Partial<Pick<
  Task,
  | 'projectId'
  | 'serviceCycleId'
  | 'deliverableId'
  | 'clientId'
  | 'clientName'
  | 'customerDetails'
  | 'facebookPage'
  | 'website'
  | 'projectName'
  | 'serviceType'
  | 'title'
  | 'description'
  | 'department'
  | 'assignedTo'
  | 'secondaryAssigneeId'
  | 'startDate'
  | 'dueDate'
  | 'postingDate'
  | 'priority'
  | 'status'
  | 'completionPercentage'
  | 'attachmentLink'
  | 'attachmentName'
  | 'reviewOverrideReason'
  | 'notes'
  | 'isRecurring'
  | 'recurrenceFrequency'
  | 'visibility'
  | 'milestoneId'
>>;

// HODs manage execution inside an authorized project/department. These fields
// remain owned by the PM/project boundary even when a HOD can see the task and
// edit its brief, dates, priority, or assignee.
const HOD_RESTRICTED_TASK_FIELDS = [
  'projectId', 'projectName', 'clientId', 'clientName', 'serviceType',
  'serviceCycleId', 'deliverableId', 'milestoneId', 'department', 'visibility',
  'customerDetails', 'facebookPage', 'website', 'isRecurring',
  'recurrenceFrequency', 'assignedBy', 'assignedAt', 'responsibleHodId',
  'assignmentState', 'assignmentOverride',
] as const;

export type ClientPlanSetupInput = {
  clientName: string;
  contactPerson?: string;
  email?: string;
  phone?: string;
  address?: string;
  website?: string;
  facebookPage?: string;
  notes?: string;
  planName: string;
  origin: PlanOrigin;
  sourcePackageId?: string;
  sourcePackageRevision?: number;
  serviceItems: ServiceItem[];
  startDate: string;
  billingDay: number;
  discountType: ClientServicePlan['discountType'];
  discountValue: number;
  taxRateBps: number;
  contractEndDate?: string;
};

/** A brief written while creating a task: https links only, trimmed, stamped by the server-trusted actor. */
const sanitizeNewTaskBrief = (brief: Task['brief'], actorId: string, now: string): Task['brief'] => {
  if (!brief) return undefined;
  const references = (brief.references || []).map(item => safeHttpsUrl(item)).filter((item): item is string => Boolean(item)).slice(0, 5);
  const mustHave = brief.mustHave?.trim().slice(0, 1000) || undefined;
  const avoid = brief.avoid?.trim().slice(0, 1000) || undefined;
  return references.length || mustHave || avoid ? { references, mustHave, avoid, updatedBy: actorId, updatedAt: now } : undefined;
};

type ProjectUpdateInput = Partial<Pick<Project,
  'clientId' | 'clientName' | 'projectName' | 'services' | 'startDate' | 'deadline'
  | 'projectManagerIds' | 'hodMemberIds' | 'staffMemberIds' | 'memberResponsibilities'
  | 'defaultApprovalMode' | 'requireClearClosureChecklist' | 'includedRevisions'
>>;
type ClientProfileInput = Partial<Pick<ClientProfile, 'contactPerson' | 'email' | 'phone' | 'address' | 'website' | 'facebookPage' | 'notes' | 'clientSince'>>;
type ClientPlanInput = Omit<ClientPlanSetupInput, 'clientName' | 'contactPerson' | 'email' | 'phone' | 'address' | 'website' | 'facebookPage' | 'notes'>;
type AddMemberInput = Omit<User, 'id' | 'avatar' | 'isSuperAdmin'> & {
  registrationId?: string;
  memberId?: string;
  sendInvitation?: boolean;
  projectIds?: string[];
};

const BUILTIN_ROLE_DESCRIPTIONS: Record<Role, string> = {
  'Project Manager': 'Portfolio-scoped operational access. Account and role administration stays with Boss Koo.',
  HOD: 'Department lead with scoped task ownership and review access.',
  Staff: 'Standard employee access to assigned work.',
  Client: 'Reviews and approves their company work.',
};
const BUILTIN_ROLE_SEEDED_AT = '2026-09-18T00:00:00.000Z';
const BUILTIN_BASE_ROLES: Role[] = ['Project Manager', 'HOD', 'Staff', 'Client'];

const makeBuiltinRole = (role: Role): CustomRole => ({
  id: getBuiltinRoleId(role),
  name: role,
  description: BUILTIN_ROLE_DESCRIPTIONS[role],
  baseRole: role,
  permissions: { ...defaultRolePermissions[role] },
  departmentScoped: role === 'HOD',
  isProtected: false,
  isBuiltin: true,
  createdAt: BUILTIN_ROLE_SEEDED_AT,
  updatedAt: BUILTIN_ROLE_SEEDED_AT,
});

const ensureBuiltinRoleTemplate = (roles: CustomRole[] = []) => {
  const normalized = roles
    .filter(role => role.id !== 'system-hod')
    .filter(role => !(role.isBuiltin && !BUILTIN_BASE_ROLES.includes(role.baseRole)))
    .map(role => {
      if (!role.isBuiltin) return role;
      const builtin = makeBuiltinRole(role.baseRole);
      return {
        ...builtin,
        ...role,
        id: builtin.id,
        name: builtin.name,
        baseRole: builtin.baseRole,
        permissions: sanitizeRolePermissions(role.permissions, role.baseRole),
        departmentScoped: builtin.departmentScoped,
        isProtected: false,
        isBuiltin: true,
      };
    });
  const missing = BUILTIN_BASE_ROLES.filter(role => !normalized.some(item => item.id === getBuiltinRoleId(role)));
  return [...missing.map(makeBuiltinRole), ...normalized];
};

export type MutationActionResult = { ok: boolean; error?: string | MessageDescriptor };

export interface StoreState {
  currentUser: User | null;
  users: User[];
  clients: ClientProfile[];
  projects: Project[];
  tasks: Task[];
  notifications: AppNotification[];
  notificationUnreadCount: number;
  registrations: Registration[];
  rolePermissions: CustomRole[];
  backend: BackendRuntimeState;
  taskStatuses: string[];
  deletedUserIds: string[];
  deletedRoleIds: string[];
  deletedTaskStatuses: string[];
  deletedClientIds: string[];
  servicePackages: ServicePackage[];
  clientPlans: ClientServicePlan[];
  serviceCycles: ServiceCycle[];
  serviceCyclePayments: ServiceCyclePayment[];
  deliverables: Deliverable[];
  cycleComments: CycleComment[];
  serviceWorkflowTemplates: ServiceWorkflowTemplate[];
  servicePricingSnapshots: ServicePricingSnapshot[];
  isCreateTaskModalOpen: boolean;
  setCreateTaskModalOpen: (open: boolean) => void;
  createTaskInitialDate?: string;
  createTaskInitialAssignee?: string;
  createTaskInitialClientId?: string;
  createTaskInitialClientName?: string;
  createTaskInitialServiceType?: string;
  createTaskInitialCycleId?: string;
  createTaskInitialDeliverableId?: string;
  createTaskInitialProjectId?: string;
  openCreateTaskForDeliverable: (data: { clientId: string; clientName: string; serviceType: string; cycleId: string; deliverableId: string }) => void;
  /** Opens task creation inside a project: company and project are prefilled and locked. */
  openCreateTaskForProject: (data: { projectId: string; clientId?: string; clientName: string }) => void;

  initializeBackend: () => Promise<void>;
  syncBackendNow: (commandType?: SecureCommandType) => Promise<void>;
  pullBackendNow: (options?: { force?: boolean; silent?: boolean }) => Promise<void>;
  retryMutation: (options?: { reapplyWorkspaceConflict?: boolean; automatic?: boolean }) => Promise<{ ok: boolean; error?: string; code?: MutationErrorCode }>;
  reapplyMutationOnLatestWorkspace: () => Promise<{ ok: boolean; error?: string }>;
  retryPendingSave: (commandType?: SecureCommandType) => Promise<{ ok: boolean; error?: string; code?: MutationErrorCode }>;
  discardMutation: (options?: { reload?: boolean; confirm?: boolean }) => Promise<void>;
  /**
   * Sends the staged change. `queued` means the server has not answered yet
   * but the change is kept and is being resent automatically.
   */
  commitPendingMutation: (commandType?: SecureCommandType) => Promise<{ ok: boolean; error?: string; code?: MutationErrorCode; queued?: boolean }>;
  login: (name: string, password?: string) => Promise<LoginResult>;
  /** Signs a client in with the private link their PM sent and the last 6 phone digits. */
  loginWithClientLink: (token: string, digits: string) => Promise<ClientLinkSignIn>;
  requestPasswordRecovery: (email: string) => Promise<{ ok: boolean; error?: string }>;
  completePasswordSetup: (data: { newPassword: string; confirmPassword: string }) => Promise<{ ok: boolean; error?: string }>;
  updateCurrentUserProfile: (data: Pick<User, 'name' | 'email' | 'avatar'>) => { ok: boolean; error?: string };
  updateCurrentUserEmail: (email: string, currentPassword: string) => Promise<{ ok: boolean; error?: string; pendingConfirmation?: boolean }>;
  updateCurrentUserPassword: (data: { currentPassword?: string; newPassword: string; confirmPassword: string }) => Promise<{ ok: boolean; error?: string }>;
  updateTaskStatus: (taskId: string, status: TaskStatus) => MutationActionResult;
  updateTaskWork: (taskId: string, intent: TaskWorkIntent) => MutationActionResult;
  updateTaskPriority: (taskId: string, priority: Priority) => MutationActionResult;
  /** Record the satisfaction rating of an accepted delivery. Project Managers only for now. */
  rateTaskDelivery: (taskId: string, stars: number, comment?: string) => MutationActionResult;
  /** Write what the client asked for. Project Managers only. */
  updateTaskBrief: (taskId: string, brief: { references: string[]; mustHave?: string; avoid?: string }) => MutationActionResult;
  updateTaskAssignee: (taskId: string, assignedTo: string) => MutationActionResult;
  overrideTaskAssignee: (taskId: string, assignedTo: string, reason: string) => MutationActionResult;
  /** `reason` is optional and shown to the client when an existing date moves. */
  updateTaskDueDate: (taskId: string, newDueDate: string, reason?: string) => MutationActionResult;
  updateTaskAttachment: (taskId: string, attachmentLink: string, attachmentName?: string) => MutationActionResult;
  attachTaskOutput: (taskId: string, attachment: AttachmentRef) => Promise<MutationActionResult>;
  setTaskReviewConfig: (taskId: string, config: { cover?: Task['reviewCover'] | null; accountableLeadId?: string; requiresInternalApproval?: boolean; approvalMode?: Task['approvalMode'] }) => Promise<MutationActionResult>;
  updateTask: (taskId: string, data: TaskUpdateInput) => { ok: boolean; error?: string };
  deleteTask: (taskId: string) => { ok: boolean; error?: string };
  /** `rating` is optional and only valid with an approval; the server stamps who rated and when. */
  reviewClientApproval: (taskId: string, status: ClientApprovalStatus, note?: string, rating?: { stars: number; comment?: string }) => MutationActionResult;
  /** A PM or Boss Koo records an approval the client gave outside the app. */
  recordClientApproval: (taskId: string, note: string) => MutationActionResult;
  requestRevision: (taskId: string, note?: string) => MutationActionResult;
  addTask: (task: Omit<Task, 'id' | 'isCompleted' | 'completedAt' | 'revisionCount' | 'clientApprovalStatus' | 'dueReminderSent' | 'approvalHistory'>) => string;
  addProject: (project: Omit<Project, 'id'>) => string;
  updateProject: (projectId: string, data: ProjectUpdateInput) => { ok: boolean; error?: string };
  setProjectStatus: (projectId: string, status: ProjectLifecycleStatus, confirmWarnings?: boolean) => { ok: boolean; error?: string };
  saveProjectMilestone: (projectId: string, milestone: Omit<ProjectMilestone, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => { ok: boolean; id?: string; error?: string };
  deleteProjectMilestone: (projectId: string, milestoneId: string) => { ok: boolean; error?: string };
  deleteProject: (projectId: string) => { ok: boolean; error?: string };
  createClientProfile: (data: { clientName: string } & ClientProfileInput) => { ok: boolean; id?: string; error?: string };
  upsertClientProfile: (clientName: string, data: ClientProfileInput) => { ok: boolean; id?: string; error?: string };
  renameClient: (oldClientName: string, newClientName: string) => { ok: boolean; error?: string };
  assignClientOwner: (clientId: string, ownerId?: string) => { ok: boolean; error?: string };
  deleteClientProfile: (clientId: string) => { ok: boolean; error?: string };
  saveServicePackage: (data: Omit<ServicePackage, 'id' | 'revision' | 'createdAt' | 'updatedAt' | 'currency'> & { id?: string }) => { ok: boolean; id?: string; error?: string };
  deleteServicePackage: (id: string) => { ok: boolean; error?: string };
  saveWorkflowTemplate: (data: Omit<ServiceWorkflowTemplate, 'id' | 'revision' | 'createdAt' | 'updatedAt'> & { id?: string }) => { ok: boolean; id?: string; error?: string };
  deleteWorkflowTemplate: (id: string) => { ok: boolean; error?: string };
  createClientWithPlan: (data: ClientPlanSetupInput) => { ok: boolean; clientId?: string; planId?: string; error?: string };
  createClientPlan: (clientId: string, data: ClientPlanInput) => { ok: boolean; planId?: string; error?: string };
  createClientPlanRevision: (planId: string) => { ok: boolean; planId?: string; error?: string };
  scheduleClientPlanRevision: (planId: string, effectiveDate: string, expectedVersion?: number) => { ok: boolean; error?: string };
  returnClientPlanRevisionToDraft: (planId: string, expectedVersion?: number) => { ok: boolean; error?: string };
  updateDraftClientPlan: (planId: string, data: Partial<Pick<ClientServicePlan, 'name' | 'serviceItems' | 'discountType' | 'discountValue' | 'taxRateBps' | 'startDate' | 'billingDay' | 'contractEndDate'>>) => { ok: boolean; error?: string };
  updateActivePlanDates: (planId: string, data: Partial<Pick<ClientServicePlan, 'startDate' | 'billingDay' | 'contractEndDate'>>) => { ok: boolean; error?: string };
  /** Date-only change for a running, paused or ended plan, open to an HOD; the server applies it and tells the company's PMs. */
  changeClientPlanDates: (planId: string, data: { startDate: string; billingDay: number; contractEndDate?: string }) => Promise<{ ok: boolean; error?: string }>;
  /** Corrects a Plan History month's start and end dates; its price stays. */
  updateServiceMonthDates: (cycleId: string, periodStart: string, periodEnd: string) => Promise<{ ok: boolean; error?: string }>;
  /** Hides a month from Plan History, moving its deliveries, tasks and comments to the month kept. */
  removeServiceMonth: (cycleId: string, moveToCycleId?: string) => Promise<{ ok: boolean; error?: string }>;
  /** Edits a running plan's services and price from this month (PM). */
  editRunningPlan: (planId: string, edit: RunningPlanEdit) => Promise<{ ok: boolean; error?: string; outcome?: RunningPlanEditOutcome }>;
  /** Deletes a plan with its revisions and months, unless a payment is recorded (PM). */
  deleteClientPlan: (planId: string) => Promise<{ ok: boolean; error?: string }>;
  /** Adds a one-off add-on to one month (PM). */
  addMonthAddon: (cycleId: string, item: ServiceItem) => Promise<{ ok: boolean; error?: string }>;
  removeMonthAddon: (cycleId: string, itemId: string) => Promise<{ ok: boolean; error?: string }>;
  activateClientPlan: (planId: string) => { ok: boolean; cycleId?: string; error?: string };
  generateDueLocalServiceCycles: () => void;
  setClientPlanStatus: (planId: string, status: ClientServicePlan['status']) => { ok: boolean; error?: string };
  recordServiceCyclePayment: (cycleId: string, amountMinor: number, paymentDate: string) => { ok: boolean; id?: string; error?: string };
  voidServiceCyclePayment: (paymentId: string, reason: string) => { ok: boolean; error?: string };
  setServiceCycleStatus: (cycleId: string, status: ServiceCycleStatus) => { ok: boolean; error?: string };
  updateDeliverableStatus: (deliverableId: string, status: DeliverableStatus) => { ok: boolean; error?: string };
  /** Nudge the client about a delivery waiting for their review (once a day per task). */
  remindClientReview: (taskId: string) => MutationActionResult;
  linkTaskToDeliverable: (taskId: string, cycleId?: string, deliverableId?: string) => { ok: boolean; error?: string };
  correctDeliverableName: (deliverableId: string, title: string) => { ok: boolean; error?: string; previousTitle?: string };
  unlinkInvalidTaskDelivery: (taskId: string) => { ok: boolean; error?: string };
  generateDeliverableTaskChain: (deliverableId: string) => { ok: boolean; taskIds?: string[]; error?: string };
  carryForwardTaskToCycle: (taskId: string, targetCycleId: string, targetDeliverableId?: string) => { ok: boolean; taskId?: string; error?: string };
  addCycleComment: (cycleId: string, text: string, visibility: CommentVisibility) => { ok: boolean; id?: string; error?: string };
  addCycleCommentAttachment: (commentId: string, attachment: AttachmentRef) => { ok: boolean; error?: string };
  updateCycleComment: (commentId: string, text: string) => { ok: boolean; error?: string };
  /** PM/HOD asks the client to accept a later due date. */
  requestDeadlineExtension: (taskId: string, proposedDueDate: string, reason: string) => { ok: boolean; error?: string };
  /** PM/HOD takes back a request the client has not answered. */
  withdrawDeadlineExtension: (taskId: string) => { ok: boolean; error?: string };
  /** The client accepts or declines the team's request for more time. */
  decideDeadlineExtension: (taskId: string, accept: boolean) => Promise<{ ok: boolean; error?: string }>;
  /** Team members' comments are team notes unless `audience: 'client'` is chosen by someone who may message the client. */
  addComment: (taskId: string, text: string, options?: { audience?: CommentAudience }) => { ok: boolean; id?: string; error?: string };
  markNotificationRead: (id: string) => void;
  markNotificationUnread: (id: string) => void;
  markAllNotificationsRead: () => void;
  sendDueDateReminders: () => void;
  registerUser: (data: Omit<Registration, 'id' | 'status' | 'createdAt'>) => Promise<{ ok: boolean; error?: string }>;
  addUserBySuperAdmin: (data: AddMemberInput) => Promise<{ ok: boolean; error?: string }>;
  updateMemberDepartments: (userId: string, departments: Department[]) => Promise<{ ok: boolean; error?: string }>;
  updateMemberPermissions: (userId: string, permissions?: RolePermissions) => Promise<{ ok: boolean; error?: string }>;
  addCustomRole: (data: Omit<CustomRole, 'id' | 'createdAt' | 'updatedAt' | 'isProtected'>) => { ok: boolean; id?: string; error?: string };
  updateCustomRole: (id: string, data: Partial<Pick<CustomRole, 'name' | 'description' | 'baseRole' | 'permissions' | 'departmentScoped'>>) => { ok: boolean; error?: string };
  deleteCustomRole: (id: string) => { ok: boolean; error?: string };
  assignCustomRoleToUser: (userId: string, customRoleId?: string) => { ok: boolean; error?: string };
  changeMemberRole: (userId: string, role: Role, options?: { customRoleId?: string; companyName?: string; departments?: Department[] }) => Promise<{ ok: boolean; error?: string }>;
  approveRegistration: (id: string, role: Role, departments: Department[], companyName?: string, customRoleId?: string) => { ok: boolean; error?: string };
  rejectRegistration: (id: string) => MutationActionResult;
  requestMemberDeactivation: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  deleteUser: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  _forceSyncMockData: () => void;
  resetLocalServiceDemo: () => { ok: boolean; error?: string };
  addTaskStatus: (status: string) => { ok: boolean; error?: string };
  deleteTaskStatus: (status: string) => { ok: boolean; error?: string };
}

const nowId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
export const pendingMutationMessage = 'Changes are temporarily unavailable while AiTask resolves a pending save or completes a system update.';
const isTerminalMutationError = (code?: MutationErrorCode) => (
  code === 'VALIDATION' || code === 'FORBIDDEN' || code === 'NOT_FOUND'
);

// Companies and projects the user changed on purpose and that are not confirmed
// yet. The save leaves out rows the user may not write (so a collateral change
// cannot block the whole save); when one of these is left out, the save still
// succeeds and must not report "Saved." for a change the server never received.
type IntendedRowChange = { entityType: 'client' | 'project'; entityId: string; label: string };
const intendedRowChanges = new Map<string, IntendedRowChange>();
const markIntendedChange = (entityType: IntendedRowChange['entityType'], entityId: string, label: string) => {
  intendedRowChanges.set(`${entityType}:${entityId}`, { entityType, entityId, label });
};
onWorkspaceSessionInvalidated(() => intendedRowChanges.clear());
// Called once a save is confirmed with nothing newer waiting: returns the intended
// changes the server copy still does not match, and forgets the rest.
const takeUnsavedIntendedChanges = (saved: PersistedWorkspaceState) => {
  const intended = [...intendedRowChanges.values()];
  intendedRowChanges.clear();
  return findUnsavedRows(saved, intended);
};
export const unsavedChangeMessage = (unsaved: { label: string }[]) => {
  const names = [...new Set(unsaved.map(item => item.label).filter(Boolean))];
  return `Not saved: you don't have permission to change ${names.length ? names.join(', ') : 'this record'}. Refresh to see the saved version.`;
};
export const isPendingMutationResolution = (backend: {
  status: SyncStatus;
  upgradeRequired?: boolean;
  hasLocalChanges: boolean;
  pendingMutations: number;
  errorCode?: MutationErrorCode;
}) => (
  !backend.upgradeRequired
  && (
    backend.status === 'conflict'
    || backend.status === 'retry_required'
    || (backend.status === 'offline' && (backend.hasLocalChanges || backend.pendingMutations > 0))
    // A permanent rejection still needs an explicit restore before the
    // optimistic projection can be used for another save, but it must never
    // be presented as retryable. The rejected request has already been
    // cleared by the command batch runner.
    || (backend.status === 'refresh_required'
      && (backend.hasLocalChanges || backend.pendingMutations > 0)
      && isTerminalMutationError(backend.errorCode))
  )
);
const hasRetainedSecureMutation = () => (
  shouldUseSecureSupabase()
  && Boolean(getRetainedSecureCommand() || getRetainedSecureMemberMutation())
);
export const isWorkspaceMutationLocked = (state: StoreState) => (
  shouldUseSecureSupabase()
  && (
    state.backend.upgradeRequired === true
    || state.backend.isRestoring === true
    // A save that is still on its way, or a dropped save being resent
    // automatically, does not block new edits: they are saved right after it
    // (syncBackendNow / retryMutation send "newer changes" on success). A
    // conflict being merged keeps the lock until the record is reloaded.
    || (hasRetainedSecureMutation()
      && !((state.backend.isSaving && !state.backend.conflict) || autoRecoveryAcceptsEdits))
    || isPendingMutationResolution(state.backend)
  )
);
const isTerminalMemberMutationError = isTerminalMutationError;
// Set while a failed save waits for its automatic retry (see below).
let autoRecoveryPending = false;
const isSyncBusy = (state: StoreState) => autoRecoveryPending || state.backend.isSaving || state.backend.isPulling || state.backend.isRestoring === true;
const isPullBlockedByPendingChange = (state: StoreState) => (
  shouldUseSecureSupabase()
  && (
    state.backend.hasLocalChanges
    || state.backend.pendingMutations > 0
    || ['conflict', 'retry_required', 'offline'].includes(state.backend.status)
  )
);
// A background pull or save can legitimately take as long as a full workspace
// load (90 s). Waiting less than that reported "Another synchronization request
// is still running" for changes that were about to save normally.
export const syncIdleWaitPolicy = { timeoutMs: 95_000 };
const waitForSyncIdle = async (timeoutMs = syncIdleWaitPolicy.timeoutMs) => {
  if (!isSyncBusy(useStore.getState())) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
    if (!isSyncBusy(useStore.getState())) return true;
  }
  return !isSyncBusy(useStore.getState());
};
/**
 * Like waitForSyncIdle, but stops waiting once a dropped save has been resent
 * for a while: the change is kept and saves by itself, so the form need not
 * hold the person (see automaticRecoveryPolicy.queueAfterMs).
 */
const waitForSyncIdleOrQueued = async (timeoutMs = syncIdleWaitPolicy.timeoutMs): Promise<'idle' | 'queued' | 'timeout'> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!isSyncBusy(useStore.getState())) return 'idle';
    if (isTransientRecoveryQueued()) return 'queued';
    if (Date.now() >= deadline) return 'timeout';
    await new Promise(resolve => setTimeout(resolve, 50));
  }
};
/**
 * Saves that failed for a temporary reason (dropped connection, slow server,
 * offline device) are resent automatically until the server answers: the
 * change is kept on this device, so nobody is asked to "Retry my changes"
 * for a dropped save. The wait grows to the last delay and then repeats; it
 * is cut short when the browser comes back online or the tab is shown again.
 * A conflict on fields this user did not touch is merged automatically, but
 * only `conflictAttempts` times before the person decides.
 *
 * A save that is still being resent after `queueAfterMs` is reported to the
 * form as accepted (`queued`), so forms close normally and later edits are
 * saved right after it.
 */
export const automaticRecoveryPolicy = {
  delaysMs: [1000, 3000, 6000, 10_000, 15_000, 30_000],
  conflictAttempts: 3,
  queueAfterMs: 8000,
  // After this long the calm "Still saving" note says plainly it is not saved yet.
  escalateAfterMs: 5 * 60_000,
};
let autoRecoveryAttempt = 0;
let autoRecoveryToken = 0;
let autoRecoveryStartedAt = 0;
let autoRecoveryTimer: ReturnType<typeof setTimeout> | undefined;
let autoRecoveryFire: (() => void) | undefined;
let autoRecoveryListenersInstalled = false;
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
// While a network-type failure is resent, people can keep working: the resend
// carries exactly their earlier change, and anything edited meanwhile is saved
// next. A merged conflict keeps the short lock, because the local copy still
// holds the other person's old values until the next reload.
let autoRecoveryAcceptsEdits = false;
let autoRecoveryEpoch = 0;
// The server rebuilds these on every save (aitask_guard_task_workflow keeps
// the stored activity log), so both sides "changing" them is not a clash.
const SERVER_OWNED_CONFLICT_FIELDS = new Set(['updatedAt', 'workHistory']);
export const isMergeableConflict = (conflict?: MutationConflict) => Boolean(
  conflict && !isWorkspaceConflict(conflict) && conflict.current
  && conflict.serverChangedFields && conflict.changedFields?.length
  && !conflict.changedFields.some(field => !SERVER_OWNED_CONFLICT_FIELDS.has(field) && conflict.serverChangedFields!.includes(field)),
);
// Set when a form was told its edit was queued behind a save being resent. If
// that save is later refused, the form has closed, so a toast names it (G5).
let queuedEditReportedAsSaved = false;
const resetAutomaticRecovery = () => { autoRecoveryAttempt = 0; autoRecoveryAcceptsEdits = false; autoRecoveryStartedAt = 0; queuedEditReportedAsSaved = false; };
/** True while a dropped save is being resent and has been for `queueAfterMs`. */
const isTransientRecoveryQueued = () => (
  autoRecoveryAcceptsEdits
  && autoRecoveryStartedAt > 0
  && (isOffline() || Date.now() - autoRecoveryStartedAt >= automaticRecoveryPolicy.queueAfterMs)
);
// Coming back online (or back to the tab) resends a waiting save at once.
const installAutomaticRecoveryListeners = () => {
  if (autoRecoveryListenersInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  autoRecoveryListenersInstalled = true;
  const resendNow = () => {
    if (!autoRecoveryPending || !autoRecoveryFire || isOffline()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (autoRecoveryTimer !== undefined) clearTimeout(autoRecoveryTimer);
    autoRecoveryAttempt = 0;
    const fire = autoRecoveryFire;
    autoRecoveryFire = undefined;
    fire();
  };
  window.addEventListener('online', resendNow);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', resendNow);
};
const scheduleAutomaticRecovery = (
  result: { code?: MutationErrorCode; error?: string; conflict?: MutationConflict },
  sessionToken: ReturnType<typeof captureWorkspaceSession>,
) => {
  const delays = automaticRecoveryPolicy.delaysMs;
  const transient = (result.code === 'RETRY_REQUIRED' || result.code === 'OFFLINE') && result.error !== BACKEND_UPGRADE_REQUIRED_MESSAGE;
  const recoverable = transient || (result.code === 'CONFLICT' && isMergeableConflict(result.conflict));
  // A dropped save is resent until it is answered; a merge is tried a few times.
  const attemptLimit = transient ? Number.POSITIVE_INFINITY : Math.min(automaticRecoveryPolicy.conflictAttempts, delays.length);
  if (typeof window === 'undefined' || !recoverable || !delays.length || autoRecoveryAttempt >= attemptLimit) {
    autoRecoveryAcceptsEdits = false;
    autoRecoveryStartedAt = 0;
    return false;
  }
  installAutomaticRecoveryListeners();
  if (!autoRecoveryAcceptsEdits) autoRecoveryEpoch = localMutationEpoch;
  autoRecoveryAcceptsEdits = transient;
  if (!autoRecoveryStartedAt) autoRecoveryStartedAt = Date.now();
  const delay = delays[Math.min(autoRecoveryAttempt, delays.length - 1)];
  autoRecoveryAttempt += 1;
  autoRecoveryPending = true;
  const token = ++autoRecoveryToken;
  const offline = isOffline();
  useStore.setState(state => ({
    backend: {
      ...state.backend,
      status: 'saving',
      isSaving: false,
      hasLocalChanges: true,
      pendingMutations: 1,
      conflict: result.conflict,
      error: undefined,
      errorCode: undefined,
      message: offline
        ? 'No connection. Your change is kept and will save when you are back online.'
        : Date.now() - autoRecoveryStartedAt >= automaticRecoveryPolicy.escalateAfterMs
          ? 'Still not saved. Keep this tab open; it keeps trying.'
          : autoRecoveryAttempt > 2
            ? 'Still saving. Your change is kept on this device.'
            : 'Saving…',
    },
  }));
  const fire = () => {
    if (token !== autoRecoveryToken) return;
    autoRecoveryTimer = undefined;
    autoRecoveryFire = undefined;
    if (!isWorkspaceSessionCurrent(sessionToken)) { autoRecoveryPending = false; return; }
    if (getRetainedSecureCommand() || getRetainedSecureMemberMutation()) {
      // Stay busy across the handoff so waiting saves keep waiting.
      useStore.setState(state => ({ backend: { ...state.backend, isSaving: true } }));
      autoRecoveryPending = false;
      void useStore.getState().retryMutation({ automatic: true });
    } else {
      autoRecoveryPending = false;
      void useStore.getState().syncBackendNow();
    }
  };
  autoRecoveryFire = fire;
  autoRecoveryTimer = setTimeout(fire, delay);
  return true;
};
const resendRestoredChange = (sessionToken: ReturnType<typeof captureWorkspaceSession>) => {
  resetAutomaticRecovery();
  scheduleAutomaticRecovery({ code: 'RETRY_REQUIRED' }, sessionToken);
};
let isApplyingRemoteSnapshot = false;
let isApplyingNotificationRead = false;
// Monotonic counter of local workspace mutations. A pull captures it before its
// network work and refuses to overwrite edits that landed while it was in flight.
let localMutationEpoch = 0;
const legacyDemoTaskIdSet = new Set<string>(legacyDemoTaskIds);
const retiredDemoUserIdSet = new Set<string>(retiredDemoUserIds);
const allowedDepartments = new Set<Department>(DEPARTMENTS);
const allowedPriorities = new Set<Priority>(['Low', 'Medium', 'High', 'Urgent']);
const sensitiveSnapshotKeyPattern = /(password|secret|token|api[_-]?key|service[_-]?role)/i;
const safePasswordMetadataKeys = new Set(['mustResetPassword', 'must_reset_password']);
const normalizeClientKey = (value?: string | null) => value?.trim().toLowerCase() || '';
const profileEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9\s\-()]{7,20}$/;

const getFunctionErrorMessage = async (error: unknown, fallback: string) => {
  if (!error || typeof error !== 'object') return userFacingText(error, fallback);
  const context = (error as { context?: unknown }).context;
  if (typeof Response !== 'undefined' && context instanceof Response) {
    const payload = await context.clone().json().catch(() => null) as { error?: unknown; message?: unknown } | null;
    if (payload?.error || payload?.message) return userFacingText(payload.error || payload.message, fallback);
  }
  return userFacingText(error, fallback);
};

const isValidIsoDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const recordLocalPlanDateActivity = (state: StoreState, before: ClientServicePlan, next: ClientServicePlan) => {
  if (state.backend.mode !== 'local' || !state.currentUser) return next;
  const changes = (['startDate', 'billingDay', 'contractEndDate'] as const).flatMap(field => {
    const previous = before[field];
    const updated = next[field];
    return (previous ?? '') === (updated ?? '') ? [] : [{
      field,
      before: previous == null || previous === '' ? null : String(previous),
      after: updated == null || updated === '' ? null : String(updated),
    }];
  });
  if (!changes.length) return next;
  return { ...next, localDateActivity: [{
    id: nowId('PLAN-DATE'),
    planName: next.name,
    actorName: state.currentUser.name,
    occurredAt: next.updatedAt,
    changes,
  }, ...(before.localDateActivity || [])] };
};

const normalizeOptionalIsoDate = (value?: string) => value?.trim() || '';
const normalizeRequiredStartDate = (value?: string) => normalizeOptionalIsoDate(value) || getTodayInputDate();
const cleanProfileText = (value?: string, maxLength = 5000) => value?.trim().slice(0, maxLength) || undefined;
const cleanAccountEmail = (value?: string) => value?.trim().toLowerCase().slice(0, 320) || undefined;

const resolveTaskStatus = (status: string, statuses: string[]) => {
  const trimmed = status.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'approved') return 'Approved';
  if (trimmed.toLowerCase() === 'completed') return 'Completed';
  return [...statuses, 'Approved'].find(item => item.toLowerCase() === trimmed.toLowerCase()) || '';
};

export const stripSensitiveWorkspaceFields = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripSensitiveWorkspaceFields);
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => safePasswordMetadataKeys.has(key) || !sensitiveSnapshotKeyPattern.test(key))
      .map(([key, item]) => [key, stripSensitiveWorkspaceFields(item)])
  );
};

const sanitizeWorkspaceStateForSnapshot = (
  state: Pick<StoreState, 'users' | 'clients' | 'projects' | 'tasks' | 'notifications' | 'registrations' | 'rolePermissions' | 'taskStatuses' | 'deletedUserIds' | 'deletedRoleIds' | 'deletedTaskStatuses' | 'deletedClientIds' | 'servicePackages' | 'clientPlans' | 'serviceCycles' | 'serviceCyclePayments' | 'deliverables' | 'cycleComments' | 'serviceWorkflowTemplates' | 'servicePricingSnapshots'>
): PersistedWorkspaceState => stripSensitiveWorkspaceFields({
  users: state.users.map(user => stripPassword(user as User & { password?: string })),
  clients: state.clients || [],
  projects: state.projects,
  tasks: state.tasks,
  notifications: state.notifications || [],
  registrations: (state.registrations || []).map(registration => stripPassword(registration)),
  rolePermissions: state.rolePermissions || [],
  taskStatuses: state.taskStatuses || [],
  deletedUserIds: state.deletedUserIds || [],
  deletedRoleIds: state.deletedRoleIds || [],
  deletedTaskStatuses: state.deletedTaskStatuses || [],
  deletedClientIds: state.deletedClientIds || [],
  servicePackages: state.servicePackages || [],
  clientPlans: state.clientPlans || [],
  serviceCycles: state.serviceCycles || [],
  serviceCyclePayments: state.serviceCyclePayments || [],
  deliverables: state.deliverables || [],
  cycleComments: state.cycleComments || [],
  serviceWorkflowTemplates: state.serviceWorkflowTemplates || [],
  servicePricingSnapshots: state.servicePricingSnapshots || [],
}) as PersistedWorkspaceState;

export const selectPersistedWorkspaceState = sanitizeWorkspaceStateForSnapshot;

const makeBackendRuntimeState = (): BackendRuntimeState => {
  const status = getBackendStatus();
  return {
    mode: status.mode,
    status: status.mode === 'local' ? 'local' : 'loading',
    isConfigured: status.configured,
    isLoading: status.mode === 'supabase' && status.configured,
    isSaving: false,
    isPulling: false,
    hasRemoteUpdate: false,
    hasLocalChanges: false,
    pendingMutations: 0,
    upgradeRequired: false,
    message: status.message,
  };
};

type NotificationDraft = Omit<AppNotification, 'id' | 'isRead' | 'createdAt'>;

// Capabilities authorize an operation; PM ownership authorizes its target.
// Recheck current scope at the mutation boundary, including after an owner transfer.
export const isServiceClientInScope = (state: Pick<StoreState, 'currentUser' | 'clients' | 'tasks' | 'projects' | 'rolePermissions'>, clientId: string) => {
  const actor = state.currentUser;
  if (!actor) return false;
  if (isBossKoo(actor) || actor.role !== 'Project Manager') return true;
  const client = state.clients.find(item => item.id === clientId);
  if (!client) return false;
  // Authorize the exact record by id. When the company has an owner, a matching
  // name must never widen the portfolio: a duplicate "Acme" owned by another PM
  // is out of scope unless this PM participates via work bound to this clientId.
  if (client.createdBy) {
    if (client.createdBy === actor.id) return true;
    return state.tasks.some(task => task.clientId === clientId && (task.createdBy === actor.id || task.assignedTo === actor.id))
      || state.projects.some(project => project.clientId === clientId && project.createdBy === actor.id);
  }
  // Legacy/discovered records carry no owner, so fall back to the name-based check.
  return canOpenServiceClient(actor, client.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, client.id);
};

const serviceClientScopeError = 'This company is outside your portfolio.';
/** A plan and its revisions (linked by supersedesPlanId) form one line of months. */
const planLineage = (plans: ClientServicePlan[], planId: string) => {
  const ids = new Set([planId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const plan of plans) {
      const linked = ids.has(plan.id) || Boolean(plan.supersedesPlanId && ids.has(plan.supersedesPlanId));
      if (!linked) continue;
      for (const id of [plan.id, plan.supersedesPlanId]) if (id && !ids.has(id)) { ids.add(id); grew = true; }
    }
  }
  return ids;
};

/** After a month changes, the running plan continues the day after its last month. */
const realignNextMonth = <T extends { clientPlans: ClientServicePlan[]; serviceCycles: ServiceCycle[] }>(state: T, planId: string): T => {
  const lineage = planLineage(state.clientPlans, planId);
  const last = state.serviceCycles
    .filter(item => lineage.has(item.planId) && item.status !== 'Cancelled')
    .reduce((latest, item) => item.periodEnd > latest ? item.periodEnd : latest, '');
  if (!last) return state;
  const next = addDays(last, 1);
  return {
    ...state,
    clientPlans: state.clientPlans.map(plan => lineage.has(plan.id) && plan.status === 'Active' && plan.nextCycleStart !== next ? { ...plan, nextCycleStart: next } : plan),
  };
};

const checkServiceMonthDates = (
  state: Pick<StoreState, 'serviceCycles' | 'clientPlans' | 'currentUser' | 'clients' | 'tasks' | 'projects' | 'rolePermissions'>,
  cycleId: string, periodStart: string, periodEnd: string,
): { ok: true; cycle: ServiceCycle } | { ok: false; error: string } => {
  const cycle = state.serviceCycles.find(item => item.id === cycleId);
  if (!cycle) return { ok: false, error: 'Cycle not found.' };
  if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
  if (cycle.status === 'Cancelled') return { ok: false, error: 'This month has been removed.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) return { ok: false, error: 'Choose a valid start and end date for this month.' };
  if (periodEnd < periodStart) return { ok: false, error: 'The month cannot end before it starts.' };
  if (addDays(periodStart, 366) < periodEnd) return { ok: false, error: 'A month can cover at most one year.' };
  const lineage = planLineage(state.clientPlans, cycle.planId);
  const overlaps = state.serviceCycles.some(item => item.id !== cycleId && lineage.has(item.planId) && item.status !== 'Cancelled'
    && item.periodStart <= periodEnd && item.periodEnd >= periodStart);
  if (overlaps) return { ok: false, error: 'These dates overlap another month of this plan. Change or remove that month first.' };
  return { ok: true, cycle };
};

const allowedServiceCycleTransitions: Record<ServiceCycleStatus, readonly ServiceCycleStatus[]> = {
  Draft: ['Published', 'Cancelled'],
  Published: ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};

// Check the destination before the new task relationship can grant access.
// Unchanged legacy company links remain editable during routine task updates.
const taskCompanyScopeError = (state: StoreState, clientName: string, clientId?: string) => {
  const actor = state.currentUser;
  if (!actor || isBossKoo(actor) || actor.role !== 'Project Manager') return undefined;
  if (!canOpenServiceClient(actor, clientName, state.tasks, state.rolePermissions, state.clients, state.projects)) return serviceClientScopeError;
  if (clientId && !state.clients.some(client => client.id === clientId && normalizeClientKey(client.clientName) === normalizeClientKey(clientName))) {
    return 'Choose a company from the Companies database.';
  }
  return undefined;
};

export const shouldNotifyClientForTask = (
  task: Pick<Task, 'visibility' | 'clientName'>,
  nextStatus: string,
) => (
  (nextStatus === 'Completed' || nextStatus === 'Approved')
  && task.visibility === 'client-visible'
  && normalizeClientKey(task.clientName).length > 0
);

const makeNotification = (data: NotificationDraft): AppNotification | null => {
  const targetUserId = data.targetUserId?.trim() || undefined;
  const targetClient = data.targetClient?.trim() || undefined;
  const audienceCount = [targetUserId, data.targetRole, targetClient].filter(Boolean).length;

  // Keep malformed drafts out of both the local store and secure workspace
  // commands. The database enforces the same one-audience invariant for Staff
  // commands; enforcing it here avoids blank-target rows and retry loops.
  if (audienceCount !== 1) return null;

  return enrichNotificationMetadata({
    ...data,
    targetUserId,
    targetClient,
    id: nowId('N'),
    isRead: false,
    readByUserIds: [],
    createdAt: new Date().toISOString(),
  });
};

// Changing a start date and then a due date are two saves seconds apart; the
// people told about the first change open the task and see both. One notice
// per task and editor within this window, kept for this session only.
const DATE_NOTICE_MERGE_MS = 2 * 60 * 1000;
const recentDateNotices = new Map<string, number>();
const shouldSendDateNotice = (taskId: string, actorId: string, now = Date.now()) => {
  const key = `${actorId}:${taskId}`;
  const last = recentDateNotices.get(key);
  if (last !== undefined && now - last < DATE_NOTICE_MERGE_MS) return false;
  recentDateNotices.set(key, now);
  return true;
};
export const resetDateNoticeMerging = () => recentDateNotices.clear();

const appendNotification = (notifications: AppNotification[], data: NotificationDraft) => {
  const notification = makeNotification(data);
  if (notification) notifications.push(notification);
};

// Task update notices go to the people accountable for the task instead of a
// role-wide Project Manager fan-out: Boss Koo (super admin, oversight) plus
// eligible PM contacts and the PMs explicitly assigned to the linked project.
// Each PM is checked against the same project scope used for task visibility.
// Include the displayed
// task contact (the person who assigned or created the work) whenever they can
// still view the task, so a department-scoped lead who delegated work is not
// left dark. Reviewers get their own transactional handoff and are filtered by
// the caller on submission to avoid duplicate notices.
const resolveTaskUpdateRecipientIds = (
  users: User[],
  task: Task,
  clients: ClientProfile[],
  projects: Project[],
  roles: CustomRole[],
  includeTaskContact = true,
): string[] => {
  const recipientIds = new Set<string>();
  users.forEach(user => {
    if (user.isSuperAdmin) recipientIds.add(user.id);
  });
  const resolvePm = (id?: string) => {
    const user = id ? users.find(item => item.id === id) : undefined;
    return user && user.role === 'Project Manager' && !user.isSuperAdmin ? user.id : undefined;
  };
  const project = task.projectId ? projects.find(item => item.id === task.projectId) : undefined;
  const candidatePmIds = [resolvePm(task.assignedBy), resolvePm(task.createdBy)];
  if (project) {
    candidatePmIds.push(...(project.projectManagerIds ?? [project.createdBy]).map(resolvePm));
  } else {
    const client = clients.find(item => normalizeClientKey(item.clientName) === normalizeClientKey(task.clientName));
    candidatePmIds.push(resolvePm(client?.createdBy));
  }
  [...new Set(candidatePmIds.filter((id): id is string => Boolean(id)))].forEach(id => {
    const manager = users.find(user => user.id === id);
    if (manager && canViewTask(manager, task, roles, { clients, projects })) recipientIds.add(id);
  });
  const contact = users.find(user => user.id === taskWorkContactId(task));
  if (includeTaskContact && contact && contact.hasLogin !== false && contact.role !== 'Client'
    && canViewTask(contact, task, roles, { clients, projects })) recipientIds.add(contact.id);
  return [...recipientIds];
};

/** People personally on a task, for deciding when Boss Koo still needs a routine notice. */
const taskInvolvedIds = (task: Task, projects: Project[]) => [
  task.createdBy, task.assignedBy, taskWorkContactId(task), ...getTaskAssigneeIds(task),
  ...((task.projectId ? projects.find(item => item.id === task.projectId)?.projectManagerIds : undefined) ?? []),
];

/**
 * Who the actor may @mention on a task: internal members who can see it. The
 * server lets any Staff-role member (HODs included) notify only the assignees,
 * the owning PM, the task contact or a super admin, so their mentions are
 * limited to those people.
 */
export const getMentionCandidates = (
  state: Pick<StoreState, 'currentUser' | 'users' | 'clients' | 'projects' | 'rolePermissions'>,
  task: Task,
): { id: string; name: string }[] => {
  const actor = state.currentUser;
  if (!actor || actor.role === 'Client') return [];
  const scope = { users: state.users, clients: state.clients, projects: state.projects };
  const staffAllowed = actor.role === 'Staff'
    ? new Set([...resolveTaskUpdateRecipientIds(state.users, task, state.clients, state.projects, state.rolePermissions), task.assignedTo, task.secondaryAssigneeId])
    : null;
  return state.users
    .filter(user => user.id !== actor.id && user.role !== 'Client' && !user.directoryOnly && user.hasLogin !== false)
    .filter(user => !staffAllowed || staffAllowed.has(user.id))
    .filter(user => canViewTask(user, task, state.rolePermissions, scope))
    .map(user => ({ id: user.id, name: user.name }))
    .sort((left, right) => left.name.localeCompare(right.name));
};

const taskUpdateNotifications = (
  recipientIds: string[],
  data: Omit<AppNotification, 'id' | 'isRead' | 'createdAt' | 'targetUserId' | 'targetRole' | 'targetClient'>,
  excludeUserId?: string,
): AppNotification[] => recipientIds
  .filter(recipientId => recipientId !== excludeUserId)
  .map(targetUserId => makeNotification({ ...data, targetUserId }))
  .filter((notification): notification is AppNotification => Boolean(notification));

// Hosted review handoffs are generated atomically by the database. Mirror them
// only in local workspaces, so cached clients and the full editor behave alike.
const localHodReviewNotifications = (users: User[], roles: CustomRole[], before: Task | undefined, after: Task, actorId: string, scope: { clients: ClientProfile[]; projects: Project[] }) => {
  if (after.status !== 'Waiting Approval' || before?.status === after.status) return [];
  return taskUpdateNotifications(getDepartmentReviewers(users, after, roles, scope).map(user => user.id), {
    title: 'Task Ready for Approval',
    message: `"${after.title}" is ready for review.`,
    route: { page: 'tasks', entityId: after.id },
    iconType: 'status',
  }, actorId);
};

const getNotificationReadReceipts = (
  notification: AppNotification,
  users: User[],
) => {
  if (notification.readByUserIds !== undefined) return [...notification.readByUserIds];
  if (!notification.isRead) return [];
  return users
    .filter(user => isNotificationVisible(user, notification))
    .map(user => user.id);
};

const countUnreadForUser = (user: User | null | undefined, notifications: AppNotification[]) => (
  notifications.filter(notification => (
    isNotificationVisible(user, notification) && !isNotificationReadByUser(user, notification)
  )).length
);

const stripPassword = <T extends { password?: string }>(item: T): Omit<T, 'password'> => {
  const cleanItem = { ...item };
  delete cleanItem.password;
  return cleanItem;
};

const normalizeUserAccount = (user: User): User => {
  const hasCustomPassword = Boolean(getLocalUserPassword(user.id));
  const departments = normalizeMemberDepartments(user.role, user.departments, user.department);

  return {
    ...stripPassword(user as User & { password?: string }) as User,
    departments,
    department: getLegacyDepartmentMirror(user.role, departments),
    mustResetPassword: Boolean(user.mustResetPassword) || (!user.authUserId && !hasCustomPassword),
  };
};

export const normalizeWorkspaceUserForBackend = (user: User, secureAuth: boolean): User => (
  secureAuth
    ? stripPassword(user as User & { password?: string }) as User
    : normalizeUserAccount(user)
);

const normalizeWorkspaceState = (state: PersistedWorkspaceState): PersistedWorkspaceState => {
  const parsed = parseWorkspaceSnapshot(state);
  const pricingByParent = new Map(parsed.servicePricingSnapshots.map(item => [item.parentId, item]));
  const clients = [...parsed.clients];
  const byKey = new Map(clients.map(client => [normalizeClientKey(client.clientName), client]));
  // A company discovered from a plan, project, task, or client account should
  // inherit that record's creator so the owning PM/Staff keeps seeing it under
  // portfolio scoping. Rows with no derivable owner stay ownerless (Boss Koo).
  const ownerByKey = new Map<string, string>();
  const rememberOwner = (name: string | undefined, ownerId: string | undefined) => {
    const key = normalizeClientKey(name || '');
    if (!key || !ownerId || ownerByKey.has(key)) return;
    ownerByKey.set(key, ownerId);
  };
  (parsed.clientPlans || []).forEach(plan => rememberOwner(plan.clientName, plan.createdBy));
  parsed.projects.forEach(project => rememberOwner(project.clientName, project.createdBy));
  parsed.tasks.forEach(task => rememberOwner(task.clientName, task.createdBy));
  parsed.users
    .filter(user => user.role === 'Client' && user.companyName)
    .forEach(user => rememberOwner(user.companyName, user.id));
  // Account metadata can retain a deleted company name. Only work records
  // should discover a missing company profile.
  const discoveredNames = [
    ...parsed.tasks.map(task => task.clientName),
    ...parsed.projects.map(project => project.clientName),
  ].map(name => name.trim()).filter(Boolean);

  discoveredNames.forEach(name => {
    const key = normalizeClientKey(name);
    if (byKey.has(key)) return;
    const now = new Date(0).toISOString();
    const slug = key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'client';
    const client: ClientProfile = { id: `CL-${slug}`, clientName: name, createdBy: ownerByKey.get(key), discovered: true, createdAt: now, updatedAt: now };
    byKey.set(key, client);
    clients.push(client);
  });

  const clientIds = new Set(clients.map(client => client.id));
  const clientIdsByKey = new Map<string, Set<string>>();
  clients.forEach(client => {
    const key = normalizeClientKey(client.clientName);
    if (!key) return;
    const ids = clientIdsByKey.get(key) || new Set<string>();
    ids.add(client.id);
    clientIdsByKey.set(key, ids);
  });
  // Reattach legacy rows only when their stored client ID no longer resolves
  // and the normalized company name points to one unambiguous profile. Keep
  // valid IDs authoritative because names can become stale after a rename.
  const resolveClientId = (clientId: string | undefined, clientName: string | undefined) => {
    if (clientId && clientIds.has(clientId)) return clientId;
    const matches = clientIdsByKey.get(normalizeClientKey(clientName || ''));
    return matches?.size === 1 ? matches.values().next().value : clientId;
  };

  return {
    ...parsed,
    clients,
    tasks: parsed.tasks.map(task => ({ ...task, clientId: resolveClientId(task.clientId, task.clientName) })),
    projects: parsed.projects.map(project => ({ ...project, clientId: resolveClientId(project.clientId, project.clientName) })),
    clientPlans: parsed.clientPlans.map(item => applyPricingSnapshot({ ...item, clientId: resolveClientId(item.clientId, item.clientName) }, pricingByParent.get(item.id))),
    serviceCycles: parsed.serviceCycles.map(item => applyPricingSnapshot({ ...item, clientId: resolveClientId(item.clientId, item.clientName) }, pricingByParent.get(item.id))),
    deliverables: parsed.deliverables.map(item => ({ ...item, clientId: resolveClientId(item.clientId, item.clientName) })),
    cycleComments: parsed.cycleComments.map(item => ({ ...item, clientId: resolveClientId(item.clientId, item.clientName) })),
    serviceWorkflowTemplates: parsed.serviceWorkflowTemplates.length ? parsed.serviceWorkflowTemplates : [{ ...SHORT_VIDEO_WORKFLOW_TEMPLATE, steps: SHORT_VIDEO_WORKFLOW_TEMPLATE.steps.map(step => ({ ...step })) }],
  };
};

const deriveServiceProgress = (tasks: Task[], deliverables: Deliverable[], cycles: ServiceCycle[]) => {
  const state = useStore.getState();
  tasks = prepareWorkflowTasks(tasks, state.tasks, state.currentUser, cycles, deliverables, state.backend.mode !== 'supabase', state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
  // Keep canonical progress when this actor cannot see the complete task list.
  // Complete snapshots still derive paired link/progress writes together.
  const visibleTaskIds = new Set(tasks.map(task => task.id));
  const partialDeliverables = new Set(state.backend.mode === 'supabase'
    ? deliverables.filter(item => item.taskIds.some(id => !visibleTaskIds.has(id))).map(item => item.id)
    : []);
  const now = new Date().toISOString();
  const nextDeliverables = deliverables.map(deliverable => {
    if (partialDeliverables.has(deliverable.id)) return deliverable;
    const status = resolveDeliverableStatus(deliverable, tasks, cycles);
    if (status === deliverable.status) return deliverable;
    return {
      ...deliverable,
      status,
      deliveredAt: status === 'Delivered' ? deliverable.deliveredAt || now : undefined,
      updatedAt: now,
    };
  });
  const nextCycles = cycles.map(cycle => {
    if (!['Published', 'Completed'].includes(cycle.status)) return cycle;
    const cycleDeliverables = nextDeliverables.filter(item => item.cycleId === cycle.id);
    if (cycleDeliverables.some(item => partialDeliverables.has(item.id))) return cycle;
    const completed = cycleDeliverables.length > 0 && cycleDeliverables.every(item => item.status === 'Delivered');
    const status: ServiceCycleStatus = completed ? 'Completed' : cycle.status === 'Completed' ? 'Published' : cycle.status;
    return status === cycle.status ? cycle : { ...cycle, status, updatedAt: now };
  });
  return { tasks, deliverables: nextDeliverables, serviceCycles: nextCycles };
};

const workspaceStatesEqual = (left: PersistedWorkspaceState, right: PersistedWorkspaceState) => (
  JSON.stringify(normalizeWorkspaceState(left)) === JSON.stringify(normalizeWorkspaceState(right))
);

const getCurrentUserFromSnapshot = (currentUser: User | null, users: User[]) => {
  if (!currentUser) return null;
  const nextUser = users.find(user => user.id === currentUser.id);
  return nextUser ? stripPassword(normalizeUserAccount(nextUser)) as User : null;
};

// Service package/workflow/pricing rows are only readable with the matching
// manage/view permission. Without this, a member who cannot read them still
// carries the locally seeded default template and every save tries to insert a
// row they are not allowed to create (HOD and Staff hit this).
const excludedServiceMetadataEntityTypes = (user: User | null | undefined, rolePermissions: CustomRole[]) => {
  const excluded = new Set<string>();
  if (!canManageTaskTemplates(user, rolePermissions)) excluded.add('service_workflow_template');
  if (!canManageServiceCatalog(user, rolePermissions)) excluded.add('service_package');
  if (!canViewServicePrices(user, rolePermissions)) { excluded.add('service_pricing_snapshot'); excluded.add('service_cycle_payment'); }
  return excluded;
};

// A Project Manager, Department Head or Staff member can only write companies
// they created or work on, and Staff cannot write projects at all. The app normalises
// these rows when it loads them, so a company or project someone else owns can
// look "changed" locally; sending that update is refused by the server and, as
// a command is all-or-nothing, blocks every other change in the same save
// (assign, accept and submit all fail together).
export const unwritableRows = (user: User | null | undefined, state: Pick<StoreState, 'tasks' | 'rolePermissions' | 'clients'>) => {
  if (!user || isBossKoo(user) || user.role === 'Client') return undefined;
  const isStaffOnly = user.role !== 'Project Manager' && !isHodUser(user, state.rolePermissions);
  return (row: { entityType: string; entityId: string; data: Record<string, unknown> }, previous?: { data: Record<string, unknown> }) => (
    (row.entityType === 'project' && isStaffOnly)
    || (
      row.entityType === 'client'
      && row.data.createdBy !== user.id
      // A company the user owned on the server may be handed to another owner: the row no
      // longer names them, but the change is theirs to send. Skipping it would drop the
      // handover silently, so it looked saved and came back unchanged after a refresh.
      && previous?.data.createdBy !== user.id
      && !canEditClientProfile(user, String(row.data.clientName || ''), state.tasks, state.rolePermissions, state.clients, row.entityId)
    )
  );
};

const makeWorkspacePatch = (current: StoreState, snapshot: SnapshotResult) => {
  const workspace = normalizeWorkspaceState(snapshot.state);
  const secureAuth = shouldUseSecureSupabase();
  const users = workspace.users.map(user => normalizeWorkspaceUserForBackend(user, secureAuth));
  // Normalizing drops runtime-only fields. A client's tasks must keep this
  // marker, or their approval is sent with masked fields and the server refuses it.
  const projectedTaskIds = new Set(snapshot.source === 'supabase'
    ? snapshot.state.tasks.filter(task => task.clientProjection).map(task => task.id)
    : []);
  return {
    ...workspace,
    tasks: projectedTaskIds.size > 0
      ? workspace.tasks.map(task => projectedTaskIds.has(task.id) ? { ...task, clientProjection: true } : task)
      : workspace.tasks,
    users,
    rolePermissions: ensureBuiltinRoleTemplate(workspace.rolePermissions || []),
    taskStatuses: workspace.taskStatuses && workspace.taskStatuses.length > 0
      ? workspace.taskStatuses
      : ['Pending', 'In Progress', 'Waiting Approval', 'Completed', 'Cancelled'],
    currentUser: getCurrentUserFromSnapshot(current.currentUser, users),
  };
};

const PERSIST_KEY = 'market-task-storage';

const getLocalServiceDemoVersion = () => {
  try { return window.localStorage.getItem(LOCAL_SERVICE_DEMO_VERSION_KEY); }
  catch { return null; }
};

const setLocalServiceDemoVersion = () => {
  try { window.localStorage.setItem(LOCAL_SERVICE_DEMO_VERSION_KEY, LOCAL_SERVICE_DEMO_VERSION); }
  catch { /* Zustand persistence will still retain the fixture data when storage is available. */ }
};

const hasLocalServiceData = (state: Pick<StoreState,
  'servicePackages' | 'clientPlans' | 'serviceCycles' | 'serviceCyclePayments' | 'deliverables' | 'cycleComments' | 'servicePricingSnapshots'
>) => (
  state.servicePackages.length > 0 ||
  state.clientPlans.length > 0 ||
  state.serviceCycles.length > 0 ||
  state.deliverables.length > 0 ||
  state.cycleComments.length > 0 ||
  state.servicePricingSnapshots.length > 0
);

const replaceLocalServiceDemoRecords = <T extends { id: string }>(current: T[], fixture: T[]) => [
  ...current.filter(item => !isLocalServiceDemoRecordId(item.id)),
  ...fixture,
];

const seedUserIdentity = new Map([
  ...mockUsers,
  ...((import.meta.env.DEV || import.meta.env.VITE_AITASK_BACKEND === 'local') ? createLocalServiceDemoFixture().users : []),
].map(user => [user.id, user]));

const sanitizePersistedUsers = (users: User[]): User[] => (
  users.map(user => {
    const seed = seedUserIdentity.get(user.id);
    if (!seed) return { ...user, permissions: undefined };
    return {
      ...user,
      role: seed.role,
      isSuperAdmin: seed.isSuperAdmin === true,
      departments: seed.departments,
      department: seed.department,
      permissions: undefined,
    };
  })
);

let browserPersistFailed = false;
const safeStorageAdapter: StateStorage = {
  getItem: (name) => {
    try { return window.localStorage.getItem(name); } catch { return null; }
  },
  setItem: (name, value) => {
    try { window.localStorage.setItem(name, value); browserPersistFailed = false; }
    catch {
      browserPersistFailed = true;
      useToastStore.getState().addToast(msg('errors.storageFull'), 'error');
    }
  },
  removeItem: (name) => {
    try { window.localStorage.removeItem(name); } catch { /* storage unavailable */ }
  },
};

const retryLocalPersistence = async () => {
  if (typeof window === 'undefined' || !browserPersistFailed) return;
  const options = useStore.persist.getOptions();
  await options.storage?.setItem(options.name, { state: options.partialize ? options.partialize(useStore.getState()) : useStore.getState(), version: options.version });
};

const mergePersistedWorkspace = (persistedState: unknown, currentState: StoreState): StoreState => {
  if (shouldUseSupabase() || !persistedState || typeof persistedState !== 'object') return currentState;
  const persisted = persistedState as Record<string, unknown>;
  const normalized = normalizeWorkspaceState(persisted as unknown as PersistedWorkspaceState);
  const persistedCurrentUser = persisted.currentUser as User | null | undefined;
  const persistedUserId = typeof persistedCurrentUser?.id === 'string' ? persistedCurrentUser.id : '';
  const users = sanitizePersistedUsers(normalized.users);
  const rehydratedUser = persistedUserId ? users.find(user => user.id === persistedUserId) ?? null : null;
  let currentUser: User | null = null;
  if (rehydratedUser) {
    currentUser = stripPassword({ ...rehydratedUser, mustResetPassword: persistedCurrentUser?.mustResetPassword === true }) as User;
  } else if (persistedCurrentUser) {
    const seed = seedUserIdentity.get(persistedCurrentUser.id);
    currentUser = stripPassword({
      ...persistedCurrentUser,
      isSuperAdmin: seed?.isSuperAdmin === true,
      password: undefined,
    }) as User;
  }
  return {
    ...currentState,
    ...normalized,
    users,
    currentUser,
  };
};

const workspaceMutationFields: Array<keyof StoreState> = [
  'users', 'clients', 'projects', 'tasks', 'notifications', 'registrations', 'rolePermissions', 'taskStatuses',
  'deletedUserIds', 'deletedRoleIds', 'deletedTaskStatuses', 'deletedClientIds',
  'servicePackages', 'clientPlans', 'serviceCycles', 'serviceCyclePayments', 'deliverables', 'cycleComments',
  'serviceWorkflowTemplates', 'servicePricingSnapshots',
];

export const useStore = create<StoreState>()(
  persist(
    (rawSet, get) => {
      // Mutation bookkeeping must survive a stopped realtime/auto-sync listener.
      const set: typeof rawSet = (patch) => {
        let changedTasks: string[] = [];
        let savedBefore: string | undefined;
        rawSet(state => {
          const next = typeof patch === 'function' ? patch(state) : patch;
          const changed = workspaceMutationFields.some(key => key in next && next[key] !== state[key]);
          if (!changed || !state.currentUser || isApplyingRemoteSnapshot || isApplyingNotificationRead || !shouldUseSupabase() || (next.backend && next.backend.hasLocalChanges === false)) return next;
          localMutationEpoch += 1;
          if (next.tasks && next.tasks !== state.tasks) {
            changedTasks = changedTaskIds(state.tasks, next.tasks);
            savedBefore = state.backend.lastSavedAt;
          }
          return { ...next, backend: { ...(next.backend || state.backend), hasLocalChanges: true, pendingMutations: Math.max(1, (next.backend || state.backend).pendingMutations), status: 'saving' as const } };
        });
        // Per-task "Saving…/Saved" notes (role UX); outside the update so no store writes nest.
        markTasksChanged(changedTasks, savedBefore);
      };
      // Loads the workspace after Auth accepted a password or a client link.
      const finishSecureSignIn = async (
        authUser: Parameters<typeof loadSecureWorkspace>[0],
        sessionToken: ReturnType<typeof captureWorkspaceSession>,
      ): Promise<LoginResult> => {
        // A normal sign-in always discards any password-setup link mode left
        // over from an abandoned invite/recovery link in this tab.
        clearPasswordSetupMode();

        try {
          const retainedBeforeLogin = restoreSecureWorkspaceCommand(authUser.id);
          const retainedMemberBeforeLogin = restoreSecureMemberMutation(authUser.id);
          const [secure, compatibility] = await Promise.all([
            loadSecureWorkspace(authUser, { preserveRetainedCommand: true }),
            loadSecureBackendCapabilities(),
          ]);
          if (!isWorkspaceSessionCurrent(sessionToken)) return loginFailure('workspace_load_failed');
          const restoredWorkspace = retainedBeforeLogin
            ? overlayRetainedWorkspaceEntities(secure.state, secure.state, retainedBeforeLogin.operations)
            : secure.state;
          const restoredCurrentUser = restoredWorkspace.users.find(member => member.id === secure.currentUser.id)
            || secure.currentUser;
          isApplyingRemoteSnapshot = true;
          const hasRetainedChange = retainedBeforeLogin !== null || retainedMemberBeforeLogin !== null;
          set((state) => ({
            ...makeWorkspacePatch(state, {
              state: restoredWorkspace,
              source: 'supabase',
              version: 1,
              message: 'Secure workspace loaded.',
            }),
            currentUser: restoredCurrentUser,
            backend: {
              ...state.backend,
              status: compatibility.compatible
                ? (hasRetainedChange ? 'retry_required' : 'live')
                : compatibility.retryable ? 'retry_required' : 'upgrade_required',
              isLoading: false,
              workspaceVersion: secure.revision.version,
              remoteVersion: secure.revision.version,
              remoteUpdatedAt: secure.revision.updatedAt,
              lastPulledAt: new Date().toISOString(),
              pendingMutations: hasRetainedChange ? 1 : 0,
              pendingCommandType: hasRetainedChange ? retainedBeforeLogin?.type : undefined,
              hasLocalChanges: hasRetainedChange,
              upgradeRequired: !compatibility.compatible && !compatibility.retryable,
              error: compatibility.compatible ? undefined : compatibility.error,
              message: compatibility.compatible
                ? hasRetainedChange
                  ? "You're signed in. Review and retry your unsaved change."
                  : "You're securely connected."
                : compatibility.error,
            },
          }));
          isApplyingRemoteSnapshot = false;
          if (typeof window !== 'undefined') startBackendAutoSync();
          if (compatibility.compatible && hasRetainedChange) resendRestoredChange(sessionToken);
          return { ok: true };
        } catch (loadError) {
          isApplyingRemoteSnapshot = false;
          if (!isWorkspaceSessionCurrent(sessionToken)) return loginFailure('workspace_load_failed');
          await supabase.auth.signOut({ scope: 'local' });
          const message = loadError instanceof Error ? loadError.message : String(loadError || '');
          return loginFailure(classifyLoginFailure(message, 'workspace'));
        }
      };
      // Checks and applies a running, paused or ended plan's date change locally.
      // Callers decide who may make it.
      const applyActivePlanDates = (
        planId: string,
        data: Partial<Pick<ClientServicePlan, 'startDate' | 'billingDay' | 'contractEndDate'>>,
        options: { dryRun?: boolean } = {},
      ): { ok: boolean; error?: string } => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!plan) return { ok: false, error: 'Plan not found.' };
        if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        if (plan.status === 'Draft') return { ok: false, error: 'Edit the dates on the draft plan.' };
        if (data.startDate !== undefined && !isValidIsoDate(data.startDate)) return { ok: false, error: 'Choose a valid service start date.' };
        if (data.billingDay !== undefined && (!Number.isInteger(data.billingDay) || data.billingDay < 1 || data.billingDay > 31)) {
          return { ok: false, error: 'Billing day must be a whole number from 1 to 31.' };
        }
        if (data.contractEndDate && !isValidIsoDate(data.contractEndDate)) return { ok: false, error: 'Choose a valid contract end date.' };
        const startDate = data.startDate ?? plan.startDate;
        const billingDay = data.billingDay ?? plan.billingDay;
        const contractEndDate = data.contractEndDate === undefined ? plan.contractEndDate : data.contractEndDate || undefined;
        const next = { ...plan, startDate, billingDay, contractEndDate, updatedAt: new Date().toISOString() };
        if (contractEndDate && contractEndDate < getPlanContractStartDate(next, state.clientPlans)) {
          return { ok: false, error: 'Contract end date cannot be before the start date.' };
        }
        if (startDate === plan.startDate && billingDay === plan.billingDay && contractEndDate === plan.contractEndDate) return { ok: true };
        if (options.dryRun) return { ok: true };
        set(current => ({
          clientPlans: current.clientPlans.map(item => item.id === planId
            ? recordLocalPlanDateActivity(state, plan, next)
            : item),
        }));
        return { ok: true };
      };
      return ({
      currentUser: null,
      users: mockUsers.map(user => normalizeUserAccount(user)),
      clients: [],
      projects: mockProjects,
      tasks: mockTasks,
      taskStatuses: ['Pending', 'In Progress', 'Waiting Approval', 'Completed', 'Cancelled'],
      deletedUserIds: [],
      deletedRoleIds: [],
      deletedTaskStatuses: [],
      deletedClientIds: [],
      servicePackages: [],
      clientPlans: [],
      serviceCycles: [],
      serviceCyclePayments: [],
      deliverables: [],
      cycleComments: [],
      serviceWorkflowTemplates: [{ ...SHORT_VIDEO_WORKFLOW_TEMPLATE, steps: SHORT_VIDEO_WORKFLOW_TEMPLATE.steps.map(step => ({ ...step })) }],
      servicePricingSnapshots: [],
      isCreateTaskModalOpen: false,
      setCreateTaskModalOpen: (open) => set((state) => ({
        isCreateTaskModalOpen: open,
        createTaskInitialDate: open ? state.createTaskInitialDate : undefined,
        createTaskInitialAssignee: open ? state.createTaskInitialAssignee : undefined,
        createTaskInitialClientId: open ? state.createTaskInitialClientId : undefined,
        createTaskInitialClientName: open ? state.createTaskInitialClientName : undefined,
        createTaskInitialServiceType: open ? state.createTaskInitialServiceType : undefined,
        createTaskInitialCycleId: open ? state.createTaskInitialCycleId : undefined,
        createTaskInitialDeliverableId: open ? state.createTaskInitialDeliverableId : undefined,
        createTaskInitialProjectId: open ? state.createTaskInitialProjectId : undefined,
      })),
      createTaskInitialDate: undefined,
      createTaskInitialAssignee: undefined,
      createTaskInitialClientId: undefined,
      createTaskInitialClientName: undefined,
      createTaskInitialServiceType: undefined,
      createTaskInitialCycleId: undefined,
      createTaskInitialDeliverableId: undefined,
      createTaskInitialProjectId: undefined,
      openCreateTaskForProject: (data) => set({
        isCreateTaskModalOpen: true,
        createTaskInitialProjectId: data.projectId,
        createTaskInitialClientId: data.clientId,
        createTaskInitialClientName: data.clientName,
      }),
      openCreateTaskForDeliverable: (data) => set({
        isCreateTaskModalOpen: true,
        createTaskInitialClientId: data.clientId,
        createTaskInitialClientName: data.clientName,
        createTaskInitialServiceType: data.serviceType,
        createTaskInitialCycleId: data.cycleId,
        createTaskInitialDeliverableId: data.deliverableId,
        createTaskInitialProjectId: undefined,
      }),
      notifications: [],
      notificationUnreadCount: 0,
      registrations: [],
      rolePermissions: BUILTIN_BASE_ROLES.map(makeBuiltinRole),
      backend: makeBackendRuntimeState(),

      initializeBackend: async () => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const status = getBackendStatus();
        apply({
          backend: {
            mode: status.mode,
            status: status.mode === 'local' ? 'local' : 'loading',
            isConfigured: status.configured,
            isLoading: status.mode === 'supabase' && status.configured,
            isSaving: false,
            isPulling: false,
            hasRemoteUpdate: false,
            hasLocalChanges: false,
            pendingMutations: 0,
            upgradeRequired: false,
            // Stay on the "cannot reach" page while an automatic try is running.
            startupUnreachable: get().backend.startupUnreachable,
            message: status.message,
            error: status.ready ? undefined : status.message,
          }
        });

        if (!shouldUseSupabase()) return;

        try {
          if (shouldUseSecureSupabase()) {
            // Without a connection the sign-in check only waits, so say so at once.
            if (isOffline() && hasStoredSignIn()) throw new Error('Failed to fetch');
            const { data: { session }, error: sessionError } = await withSignInLimit(supabase.auth.getSession());
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            if (sessionError) throw sessionError;
            if (!session?.user) {
              apply((state) => ({
                currentUser: null,
                backend: {
                  ...state.backend,
                  status: 'live',
                  startupUnreachable: false,
                  isLoading: false,
                  message: 'Sign in to load your secure workspace.',
                },
              }));
              return;
            }

            const { data: { user: verifiedUser }, error: userError } = await withSignInLimit(supabase.auth.getUser());
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            if (userError) throw userError;
            if (!verifiedUser) throw new Error('Your session has expired. Sign in again.');

            const retained = restoreSecureWorkspaceCommand(verifiedUser.id);
            const retainedMemberMutation = restoreSecureMemberMutation(verifiedUser.id);
            const hasRetainedChange = Boolean(retained || retainedMemberMutation);
            const [secure, compatibility] = await Promise.all([
              loadSecureWorkspace(verifiedUser, { preserveRetainedCommand: true }),
              loadSecureBackendCapabilities(),
            ]);
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            const restoredWorkspace = retained
              ? overlayRetainedWorkspaceEntities(secure.state, secure.state, retained.operations)
              : secure.state;
            const restoredCurrentUser = restoredWorkspace.users.find(member => member.id === secure.currentUser.id)
              || secure.currentUser;
            const loadedAt = new Date().toISOString();
            isApplyingRemoteSnapshot = true;
            apply((state) => ({
              ...makeWorkspacePatch(state, {
                state: restoredWorkspace,
                source: 'supabase',
                version: 1,
                message: 'Secure workspace loaded.',
                updatedAt: loadedAt,
              }),
              currentUser: restoredCurrentUser,
              notificationUnreadCount: secure.notificationFeed.unreadCount,
              backend: {
                ...state.backend,
                startupUnreachable: false,
                status: compatibility.compatible
                  ? (hasRetainedChange ? 'retry_required' : 'live')
                  : compatibility.retryable ? 'retry_required' : 'upgrade_required',
                isLoading: false,
                lastSyncedAt: loadedAt,
                lastPulledAt: loadedAt,
                workspaceVersion: secure.revision.version,
                remoteVersion: secure.revision.version,
                remoteUpdatedAt: secure.revision.updatedAt,
                hasLocalChanges: hasRetainedChange,
                pendingMutations: hasRetainedChange ? 1 : 0,
                pendingCommandType: retained ? retained.type : undefined,
                upgradeRequired: !compatibility.compatible && !compatibility.retryable,
                error: compatibility.compatible ? undefined : compatibility.error,
                message: compatibility.compatible
                  ? hasRetainedChange
                    ? 'Your unsaved change was restored here. Review and retry it when ready.'
                    : "You're securely connected."
                  : compatibility.error,
              },
            }));
            isApplyingRemoteSnapshot = false;
            // A change kept from before the reload is resent by itself.
            if (compatibility.compatible && hasRetainedChange) resendRestoredChange(sessionToken);
            return;
          }
        } catch (error) {
          isApplyingRemoteSnapshot = false;
          const retainedCommand = getRetainedSecureCommand();
          const retainedMemberMutation = getRetainedSecureMemberMutation();
          const hasRetainedChange = Boolean(retainedCommand || retainedMemberMutation);
          apply({
            backend: {
              mode: 'supabase',
              status: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'retry_required',
              isConfigured: true,
              isLoading: false,
              isSaving: false,
              isPulling: false,
              hasRemoteUpdate: false,
              hasLocalChanges: hasRetainedChange,
              pendingMutations: hasRetainedChange ? 1 : 0,
              pendingCommandType: retainedCommand?.type,
              startupUnreachable: !get().currentUser && hasStoredSignIn() && isConnectionFailure(error),
              message: hasRetainedChange
                ? "We couldn't reach the server. Your unsaved change is kept here — please retry it."
                : "We couldn't reach the server. You can keep working; changes will sync when you're back online.",
              error: userFacingText(error, "We couldn't load your workspace. Please try again."),
            }
          });
        }
      },

      syncBackendNow: async (commandType) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        if (!shouldUseSupabase()) return;

        const current = get();
        const pendingCommandType = commandType || current.backend.pendingCommandType;
        if (
          autoRecoveryPending
          || current.backend.upgradeRequired === true
          || current.backend.isRestoring
          || current.backend.isLoading
          || current.backend.isPulling
          || current.backend.isSaving
          || !current.backend.hasLocalChanges
        ) {
          return;
        }
        if (current.backend.hasRemoteUpdate && !shouldUseSecureSupabase()) {
          await get().pullBackendNow();
          return;
        }

        apply((state) => ({
          backend: {
            ...state.backend,
            status: 'saving',
            isSaving: true,
            pendingMutations: Math.max(1, state.backend.pendingMutations),
            pendingCommandType,
            error: undefined,
            errorCode: undefined,
          }
        }));

        try {
          const stateToSave = get();
          if (shouldUseSecureSupabase()) {
            const hadRemoteUpdate = stateToSave.backend.hasRemoteUpdate;
            const savedWorkspace = selectPersistedWorkspaceState(stateToSave);
            const result = await saveSecureWorkspace(
              savedWorkspace,
              pendingCommandType,
              stateToSave.backend.workspaceVersion,
              {
                excludeSuperAdminEntities: !stateToSave.currentUser?.isSuperAdmin,
                actorMemberId: stateToSave.currentUser?.id,
                excludedEntityTypes: excludedServiceMetadataEntityTypes(stateToSave.currentUser, stateToSave.rolePermissions),
                skipRow: unwritableRows(stateToSave.currentUser, stateToSave),
              },
            );
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            if (result.ok === false) {
              if (stateToSave.currentUser) void recordClientEvent(stateToSave.currentUser, { type: 'save_failure', code: result.code, entityTypes: getLastAttemptedEntityTypes(), reason: result.reason });
              const upgradeRequired = result.error === BACKEND_UPGRADE_REQUIRED_MESSAGE;
              if (!upgradeRequired && scheduleAutomaticRecovery(result, sessionToken)) return;
              markTaskSavesFailed(get().backend.lastSavedAt, false);
              apply((state) => ({
                backend: {
                  ...state.backend,
                  status: upgradeRequired
                    ? 'upgrade_required'
                    : result.code === 'CONFLICT'
                    ? 'conflict'
                    : result.code === 'OFFLINE'
                      ? 'offline'
                      : result.code === 'AUTH_REQUIRED'
                        ? 'refresh_required'
                      : isTerminalMutationError(result.code)
                        ? 'refresh_required'
                      : 'retry_required',
                  upgradeRequired,
                  isSaving: false,
                  pendingMutations: 1,
                  conflict: result.conflict,
                  hasRemoteUpdate: result.code === 'CONFLICT' || state.backend.hasRemoteUpdate,
                  hasLocalChanges: true,
                  message: result.error,
                  error: result.error,
                  errorCode: result.code,
                },
              }));
              return;
            }
            if (autoRecoveryStartedAt && stateToSave.currentUser) void recordClientEvent(stateToSave.currentUser, { type: 'recovery_duration', durationMs: Date.now() - autoRecoveryStartedAt });
            resetAutomaticRecovery();
            const syncedAt = new Date().toISOString();
            const hasChangesAfterSave = !workspaceStatesEqual(savedWorkspace, selectPersistedWorkspaceState(get()));
            const unsaved = hasChangesAfterSave ? [] : takeUnsavedIntendedChanges(savedWorkspace);
            if (unsaved.length > 0) {
              const error = unsavedChangeMessage(unsaved);
              if (stateToSave.currentUser) void recordClientEvent(stateToSave.currentUser, { type: 'save_failure', code: 'FORBIDDEN', entityTypes: [...new Set(unsaved.map(item => item.entityType))].sort() });
              apply((state) => ({
                backend: {
                  ...state.backend,
                  status: 'refresh_required',
                  isSaving: false,
                  lastSyncedAt: syncedAt,
                  lastSavedAt: syncedAt,
                  workspaceVersion: Math.max(state.backend.workspaceVersion || 0, result.workspaceVersion),
                  remoteVersion: Math.max(state.backend.remoteVersion || 0, result.workspaceVersion),
                  hasRemoteUpdate: false,
                  hasLocalChanges: true,
                  pendingMutations: 1,
                  conflict: undefined,
                  error,
                  errorCode: 'FORBIDDEN',
                  message: error,
                },
              }));
              return;
            }
            apply((state) => ({
              backend: {
                ...state.backend,
                status: hasChangesAfterSave ? 'saving' : 'live',
                isSaving: false,
                lastSyncedAt: syncedAt,
                lastSavedAt: syncedAt,
                lastPulledAt: syncedAt,
                workspaceVersion: Math.max(state.backend.workspaceVersion || 0, result.workspaceVersion),
                remoteVersion: Math.max(state.backend.remoteVersion || 0, result.workspaceVersion),
                hasRemoteUpdate: false,
                hasLocalChanges: hasChangesAfterSave,
                pendingMutations: hasChangesAfterSave ? 1 : 0,
                pendingCommandType: hasChangesAfterSave ? pendingCommandType : undefined,
                conflict: undefined,
                error: undefined,
                errorCode: undefined,
                message: hasChangesAfterSave ? 'Saving newer changes.' : 'Saved.',
              },
            }));
            acknowledgeActionFeedback(get(), { tasks: savedWorkspace.tasks, clients: savedWorkspace.clients || [] });
            if (hasChangesAfterSave) queueMicrotask(() => { if (isWorkspaceSessionCurrent(sessionToken)) void get().syncBackendNow(pendingCommandType); });
            else {

              if (hadRemoteUpdate || (savedWorkspace.tasks.some(isWorkflowTask)
                && ['task.update', 'approval.review', 'approval.revision', 'deliverable.workflow.generate'].includes(pendingCommandType || ''))) {
                // A review approval is only final once the server's decision
                // record (decisionId, input versions) replaces the optimistic
                // copy, so those saves wait for the refresh. Ordinary step
                // changes (Start work, In review…) report "Saved" at once and
                // fetch the server's follow-on changes in the background, so a
                // button does not wait for a full workspace reload. A local
                // edit made meanwhile is never overwritten by that pull
                // (localMutationEpoch).
                const awaitsServerDecision = ['approval.review', 'approval.revision', 'deliverable.workflow.generate'].includes(pendingCommandType || '')
                  || savedWorkspace.tasks.some(task => Boolean(task.internalReview && !task.internalReview.decisionId));
                if (awaitsServerDecision) {
                  await get().pullBackendNow({ force: true, silent: true });
                } else {
                  setTimeout(() => {
                    if (isWorkspaceSessionCurrent(sessionToken)) void get().pullBackendNow({ force: true, silent: true });
                  }, 0);
                }
              }
            }
            return;
          }
        } catch (error) {
          const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
          if (isWorkspaceSessionCurrent(sessionToken) && get().currentUser) void recordClientEvent(get().currentUser!, { type: 'save_failure', code: offline ? 'OFFLINE' : 'RETRY_REQUIRED' });
          if (scheduleAutomaticRecovery({ code: offline ? 'OFFLINE' : 'RETRY_REQUIRED' }, sessionToken)) return;
          markTaskSavesFailed(get().backend.lastSavedAt, false);
          apply((state) => ({
            backend: {
              ...state.backend,
              status: offline ? 'offline' : 'retry_required',
              isSaving: false,
              pendingMutations: state.backend.hasLocalChanges ? 1 : 0,
              message: "We couldn't confirm your save yet. Your change is kept safe — please retry.",
              error: userFacingText(error, "We couldn't confirm your save. Please try again."),
              errorCode: 'RETRY_REQUIRED',
            }
          }));
        }
      },

      pullBackendNow: async (options = {}) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        if (!shouldUseSupabase()) return;
        if (get().backend.isPulling) return;
        if (get().backend.isRestoring && (!options.force || options.silent)) return;
        if (get().backend.isSaving && !options.force) return;
        if (!options.force && isPullBlockedByPendingChange(get())) return;
        const statusBeforePull = get().backend.status;

        apply((state) => ({
          backend: {
            ...state.backend,
            status: 'loading',
            isPulling: true,
            error: undefined,
            message: options.silent ? state.backend.message : 'Checking for the latest workspace data.',
          }
        }));
        const epochBeforeLoad = localMutationEpoch;

        try {
          if (shouldUseSecureSupabase()) {
            const { data: { user: capabilityUser }, error: capabilityUserError } = await supabase.auth.getUser();
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            if (capabilityUserError) throw capabilityUserError;
            if (!capabilityUser) throw new Error('Your session has expired. Sign in again.');
            restoreSecureWorkspaceCommand(capabilityUser.id);
            restoreSecureMemberMutation(capabilityUser.id);
            const compatibility = await loadSecureBackendCapabilities();
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            if (!compatibility.compatible && compatibility.retryable && (options.silent || autoRecoveryPending || autoRecoveryAcceptsEdits)) {
              // A background check that could not connect changes nothing; a
              // dropped save that is being resent stays "Saving…".
              const recovering = autoRecoveryPending || autoRecoveryAcceptsEdits;
              apply((state) => ({ backend: { ...state.backend, status: recovering ? 'saving' : statusBeforePull === 'loading' ? 'live' : statusBeforePull, isPulling: false, refreshFailedAt: new Date().toISOString() } }));
              return;
            }
            if (!compatibility.compatible) {
              apply((state) => ({
                backend: {
                  ...state.backend,
                  status: compatibility.retryable ? (isOffline() ? 'offline' : 'retry_required') : 'upgrade_required',
                  isPulling: false,
                  upgradeRequired: !compatibility.retryable,
                  error: compatibility.error,
                  message: compatibility.error,
                },
              }));
              return;
            }
            const revision = await loadSecureWorkspaceRevision();
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            const pulledAt = new Date().toISOString();
            const current = get();
            const currentVersion = current.backend.workspaceVersion || 0;
            const remoteIsNewer = revision.version > currentVersion;

            if (!options.force && (current.backend.hasLocalChanges || current.backend.pendingMutations > 0 || current.backend.status === 'conflict')) {
              apply((state) => ({
                backend: {
                  ...state.backend,
                  status: state.backend.status === 'conflict'
                    ? 'conflict'
                    : state.backend.hasLocalChanges
                      ? 'saving'
                      : 'live',
                  isPulling: false,
                  upgradeRequired: false,
                  lastPulledAt: pulledAt,
                  remoteVersion: revision.version,
                  remoteUpdatedAt: revision.updatedAt,
                  hasRemoteUpdate: remoteIsNewer || state.backend.hasRemoteUpdate,
                  message: remoteIsNewer
                    ? 'A newer workspace update is available. Resolve the pending change first.'
                    : state.backend.message,
                },
              }));
              return;
            }

            if (!options.force && !remoteIsNewer && currentVersion > 0) {
              apply((state) => ({
                backend: {
                  ...state.backend,
                  status: 'live',
                  isPulling: false,
                  upgradeRequired: false,
                  lastPulledAt: pulledAt,
                  remoteVersion: revision.version,
                  remoteUpdatedAt: revision.updatedAt,
                  hasRemoteUpdate: false,
                  error: undefined,
                  errorCode: undefined,
                  message: options.silent ? state.backend.message : 'Workspace is current.',
                },
              }));
              return;
            }

            const secure = await loadSecureWorkspace(capabilityUser, {
              preserveRetainedCommand: true,
              shouldApplySnapshot: () => localMutationEpoch === epochBeforeLoad,
            });
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            const latest = get();
            if (localMutationEpoch !== epochBeforeLoad) {
              // A local edit landed while the refresh was in flight. Never
              // overwrite it (a forced pull included); keep it and let the
              // auto-sync persist it.
              apply((state) => ({
                backend: {
                  ...state.backend,
                  isPulling: false,
                  lastPulledAt: pulledAt,
                  remoteVersion: secure.revision.version,
                  remoteUpdatedAt: secure.revision.updatedAt,
                },
              }));
              if (get().backend.hasLocalChanges || get().backend.pendingMutations > 0) {
                queueMicrotask(() => { if (isWorkspaceSessionCurrent(sessionToken)) void get().syncBackendNow(); });
              }
              return;
            }
            if (options.silent
              && (latest.backend.hasLocalChanges || latest.backend.pendingMutations > 0)
              && !['conflict', 'retry_required', 'offline', 'refresh_required'].includes(statusBeforePull)) {
              // A background refresh (realtime echo of the user's own save, the
              // 15 s poll) finished while that save is still in flight. This is
              // not a conflict: keep the local change, let the auto-sync finish,
              // and re-pull afterwards (hasRemoteUpdate triggers that pull once
              // the save succeeds). Showing the amber banner here made routine
              // saves look like failures.
              apply((state) => ({
                backend: {
                  ...state.backend,
                  status: state.backend.isSaving ? 'saving' : 'live',
                  isPulling: false,
                  lastPulledAt: pulledAt,
                  hasRemoteUpdate: true,
                },
              }));
              if (!get().backend.isSaving) {
                queueMicrotask(() => { if (isWorkspaceSessionCurrent(sessionToken)) void get().syncBackendNow(); });
              }
              return;
            }
            if (!options.force && (latest.backend.hasLocalChanges || latest.backend.pendingMutations > 0)) {
              apply((state) => ({
                backend: {
                  ...state.backend,
                  status: 'conflict',
                  isPulling: false,
                  lastPulledAt: pulledAt,
                  remoteVersion: secure.revision.version,
                  remoteUpdatedAt: secure.revision.updatedAt,
                  hasRemoteUpdate: true,
                  message: 'You made changes during the refresh. Review and retry your pending change.',
                },
              }));
              return;
            }
            isApplyingRemoteSnapshot = true;
            apply((state) => ({
              ...makeWorkspacePatch(state, {
                state: secure.state,
                source: 'supabase',
                version: 1,
                message: 'Secure workspace refreshed.',
                updatedAt: pulledAt,
              }),
              currentUser: secure.currentUser,
              notificationUnreadCount: secure.notificationFeed.unreadCount,
              backend: {
                ...state.backend,
                status: 'live',
                isPulling: false,
                upgradeRequired: false,
                lastPulledAt: pulledAt,
                lastSyncedAt: pulledAt,
                workspaceVersion: secure.revision.version,
                remoteVersion: secure.revision.version,
                remoteUpdatedAt: secure.revision.updatedAt,
                hasRemoteUpdate: false,
                hasLocalChanges: false,
                pendingMutations: 0,
                pendingCommandType: undefined,
                conflict: undefined,
                error: undefined,
                errorCode: undefined,
                message: 'Secure workspace is current.',
              },
            }));
            isApplyingRemoteSnapshot = false;
            return;
          }
        } catch (error) {
          isApplyingRemoteSnapshot = false;
          // A background check that fails (after a save, on a timer, on focus)
          // is simply tried again next time. Only a Refresh the person asked
          // for, or an ended session, is worth a banner.
          const sessionEnded = /session|sign in|jwt|not authenticated/i.test(error instanceof Error ? error.message : String(error || ''));
          if (options.silent && !sessionEnded) {
            apply((state) => ({
              backend: {
                ...state.backend,
                status: autoRecoveryPending || autoRecoveryAcceptsEdits || state.backend.isSaving
                  ? 'saving'
                  : statusBeforePull === 'loading' ? 'live' : statusBeforePull,
                isPulling: false,
                refreshFailedAt: new Date().toISOString(),
              },
            }));
            return;
          }
          apply((state) => ({
            backend: {
              ...state.backend,
              status: typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'offline'
                : state.backend.hasLocalChanges || state.backend.pendingMutations > 0 || hasRetainedSecureMutation()
                  ? state.backend.conflict ? 'conflict' : 'retry_required'
                  : 'refresh_required',
              isPulling: false,
              message: 'Unable to check for the latest updates.',
              error: userFacingText(error, "We couldn't load your workspace. Please try again."),
            }
          }));
        } finally {
          isApplyingRemoteSnapshot = false;
        }
      },

      reapplyMutationOnLatestWorkspace: async () => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const current = get();
        const retained = getRetainedSecureCommand();
        if (!retained || !isWorkspaceConflict(current.backend.conflict)) {
          return { ok: false, error: 'There is no workspace conflict to reapply.' };
        }
        // Refresh only the workspace envelope. Loading and overlaying whole rows
        // would replace the original row versions and silently bypass conflicts.
        let revision: Awaited<ReturnType<typeof loadSecureWorkspaceRevision>>;
        try { revision = await loadSecureWorkspaceRevision(); }
        catch (error) {
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          const message = userFacingText(error, 'Unable to load the latest workspace right now. Try again shortly.');
          apply(state => ({ backend: { ...state.backend, isSaving: false, error: message, message } }));
          return { ok: false, error: message };
        }
        if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
        apply((state) => ({
          backend: {
            ...state.backend,
            status: 'retry_required',
            isSaving: false,
            workspaceVersion: revision.version,
            remoteVersion: revision.version,
            hasLocalChanges: true,
            pendingMutations: 1,
            conflict: undefined,
            error: undefined,
            message: 'Reapplying your change on the latest workspace.',
          },
        }));
        const result = await get().retryMutation({ reapplyWorkspaceConflict: false });
        if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };

        return result;
      },

      retryMutation: async (options = {}) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        // An automatic retry has already marked the store busy for itself.
        if (!options.automatic && isSyncBusy(get())) {
          const idle = await waitForSyncIdle();
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (!idle) return { ok: false, error: 'Another synchronization request is still running.' };
        }
        const current = get();
        const retainedMemberMutation = getRetainedSecureMemberMutation();
        if (!getRetainedSecureCommand() && !retainedMemberMutation) {
          return get().retryPendingSave(current.backend.pendingCommandType);
        }
        if (retainedMemberMutation) {
          const targetUser = current.users.find(user => user.id === retainedMemberMutation.memberId);
          if (!targetUser) {
            apply((state) => ({
              backend: {
                ...state.backend,
                status: 'retry_required',
                isSaving: false,
                error: 'The member change is waiting, but that member is no longer available. Refresh before retrying.',
                message: 'The member change is waiting, but that member is no longer available. Refresh before retrying.',
              },
            }));
            return { ok: false, error: 'The member change is waiting, but that member is no longer available. Refresh before retrying.' };
          }

          apply((state) => ({
            backend: {
              ...state.backend,
              status: 'saving',
              isSaving: true,
              error: undefined,
              message: 'Retrying member change.',
            },
          }));
          const result = await retryRetainedSecureMemberMutation(targetUser);
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (result.ok === false) {
            const terminal = isTerminalMemberMutationError(result.code);
            apply((state) => ({
              backend: {
                ...state.backend,
                status: terminal
                  ? 'refresh_required'
                  : result.code === 'CONFLICT'
                    ? 'conflict'
                    : result.code === 'OFFLINE'
                      ? 'offline'
                      : 'retry_required',
                isSaving: false,
                hasLocalChanges: terminal ? true : state.backend.hasLocalChanges,
                pendingMutations: terminal ? 1 : Math.max(1, state.backend.pendingMutations),
                pendingCommandType: state.backend.pendingCommandType,
                conflict: result.conflict,
                errorCode: result.code,
                error: result.error,
                message: result.error,
              },
            }));
            return { ok: false, code: result.code, error: result.error };
          }

          const updatedAt = result.data.member?.updated_at || new Date().toISOString();
          const version = Number(result.data.member?.version) || Math.max(1, Number(targetUser.version) || 1) + 1;
          const roleMember = retainedMemberMutation.kind === 'role'
            && result.data.member
            && 'role' in result.data.member
            ? result.data.member
            : undefined;
          apply((state) => ({
            users: state.users.map(user => user.id === targetUser.id
              ? retainedMemberMutation.kind === 'departments'
                ? {
                    ...user,
                    departments: retainedMemberMutation.departments,
                    department: getLegacyDepartmentMirror(user.role, retainedMemberMutation.departments),
                    version,
                    updatedAt,
                  }
                : retainedMemberMutation.kind === 'permissions'
                  ? { ...user, permissions: retainedMemberMutation.permissions || undefined, version, updatedAt }
                  : {
                      ...user,
                      role: roleMember?.role ?? retainedMemberMutation.role,
                      customRoleId: roleMember?.customRoleId ?? retainedMemberMutation.customRoleId ?? undefined,
                      customRoleName: roleMember?.customRoleName ?? user.customRoleName,
                      companyName: roleMember?.clientName ?? retainedMemberMutation.companyName ?? undefined,
                      departments: roleMember?.departments ?? retainedMemberMutation.departments,
                      department: roleMember?.department ?? getLegacyDepartmentMirror(retainedMemberMutation.role, retainedMemberMutation.departments),
                      permissions: undefined,
                      version,
                      updatedAt,
                    }
              : user),
            backend: {
              ...state.backend,
              status: 'live',
              isSaving: false,
              hasRemoteUpdate: false,
              hasLocalChanges: false,
              pendingMutations: 0,
              pendingCommandType: undefined,
              workspaceVersion: Math.max(state.backend.workspaceVersion || 0, result.workspaceVersion),
              remoteVersion: Math.max(state.backend.remoteVersion || 0, result.workspaceVersion),
              lastSavedAt: updatedAt,
              lastSyncedAt: updatedAt,
              conflict: undefined,
              error: undefined,
              errorCode: undefined,
              message: 'Saved.',
            },
          }));

          return { ok: true };
        }
        if (shouldUseSecureSupabase()) {
          const compatibility = await loadSecureBackendCapabilities();
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (!compatibility.compatible && compatibility.retryable && options.automatic
            && scheduleAutomaticRecovery({ code: 'RETRY_REQUIRED' }, sessionToken)) {
            return { ok: false, code: 'RETRY_REQUIRED', error: 'Saving…' };
          }
          if (!compatibility.compatible) {
            const needsSignIn = compatibility.code === 'AUTH_REQUIRED';
            apply((state) => ({
              backend: {
                ...state.backend,
                status: needsSignIn ? 'refresh_required' : compatibility.retryable ? 'retry_required' : 'upgrade_required',
                isSaving: false,
                upgradeRequired: !needsSignIn && !compatibility.retryable,
                errorCode: needsSignIn ? 'AUTH_REQUIRED' : undefined,
                error: compatibility.error,
                message: compatibility.error,
              },
            }));
            return needsSignIn ? { ok: false, code: 'AUTH_REQUIRED', error: compatibility.error } : { ok: false, error: compatibility.error };
          }
        }
        const conflict = current.backend.conflict;
        if (options.reapplyWorkspaceConflict !== false && conflict && isWorkspaceConflict(conflict) && getRetainedSecureCommand()) {
          return get().reapplyMutationOnLatestWorkspace();
        }
        if (conflict) rebaseRetryableCommand(conflict);

        apply((state) => ({
          backend: {
            ...state.backend,
            status: 'saving',
            isSaving: true,
            pendingMutations: 1,
            pendingCommandType: getRetainedSecureCommand()?.type || state.backend.pendingCommandType,
            error: undefined,
            message: 'Retrying pending change.',
          },
        }));

        const workspaceBeforeRetry = selectPersistedWorkspaceState(get());
        const result = await retrySecureWorkspaceCommand(get().backend.workspaceVersion || undefined, {
          excludeSuperAdminEntities: !get().currentUser?.isSuperAdmin,
          actorMemberId: get().currentUser?.id,
          excludedEntityTypes: excludedServiceMetadataEntityTypes(get().currentUser, get().rolePermissions),
          skipRow: unwritableRows(get().currentUser, get()),
        });
        if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
        if (result.ok === false) {
          if (get().currentUser) void recordClientEvent(get().currentUser!, { type: 'save_failure', code: result.code, entityTypes: getLastAttemptedEntityTypes(), reason: result.reason });
          const upgradeRequired = result.error === BACKEND_UPGRADE_REQUIRED_MESSAGE;
          if (options.automatic && !upgradeRequired && scheduleAutomaticRecovery(result, sessionToken)) {
            return { ok: false, code: 'RETRY_REQUIRED', error: 'Saving…' };
          }
          markTaskSavesFailed(get().backend.lastSavedAt, false);
          if (queuedEditReportedAsSaved) {
            queuedEditReportedAsSaved = false;
            useToastStore.getState().addToast(msg('errors.earlierChangeNotSaved'), 'error');
          }
          apply((state) => ({
            backend: {
              ...state.backend,
              status: upgradeRequired
                ? 'upgrade_required'
                : result.code === 'CONFLICT'
                ? 'conflict'
                : result.code === 'OFFLINE'
                  ? 'offline'
                  : result.code === 'AUTH_REQUIRED'
                    ? 'refresh_required'
                  : isTerminalMutationError(result.code)
                    ? 'refresh_required'
                  : 'retry_required',
              upgradeRequired,
              isSaving: false,
              conflict: result.conflict,
              errorCode: result.code,
              error: result.error,
              message: result.error,
            },
          }));
          if (options.reapplyWorkspaceConflict !== false && result.code === 'CONFLICT' && isWorkspaceConflict(result.conflict)) {
            const reapplied = await get().reapplyMutationOnLatestWorkspace();
            if (reapplied.ok) return reapplied;
          }
          return { ok: false, code: result.code, error: result.error };
        }

        const editedDuringRecovery = autoRecoveryAcceptsEdits && localMutationEpoch !== autoRecoveryEpoch;
        if (autoRecoveryStartedAt && get().currentUser) void recordClientEvent(get().currentUser!, { type: 'recovery_duration', durationMs: Date.now() - autoRecoveryStartedAt });
        resetAutomaticRecovery();
        const savedAt = new Date().toISOString();
        const hasNewerChanges = editedDuringRecovery || !workspaceStatesEqual(workspaceBeforeRetry, selectPersistedWorkspaceState(get()));
        const unsaved = hasNewerChanges ? [] : takeUnsavedIntendedChanges(workspaceBeforeRetry);
        if (unsaved.length > 0) {
          const error = unsavedChangeMessage(unsaved);
          apply((state) => ({
            backend: {
              ...state.backend,
              status: 'refresh_required',
              isSaving: false,
              upgradeRequired: false,
              workspaceVersion: Math.max(state.backend.workspaceVersion || 0, result.workspaceVersion),
              remoteVersion: Math.max(state.backend.remoteVersion || 0, result.workspaceVersion),
              lastSavedAt: savedAt,
              lastSyncedAt: savedAt,
              conflict: undefined,
              hasRemoteUpdate: false,
              hasLocalChanges: true,
              pendingMutations: 1,
              error,
              errorCode: 'FORBIDDEN',
              message: error,
            },
          }));
          return { ok: false, code: 'FORBIDDEN', error };
        }
        apply((state) => ({
          backend: {
            ...state.backend,
            status: hasNewerChanges ? 'saving' : 'live',
            isSaving: false,
            upgradeRequired: false,
            workspaceVersion: Math.max(state.backend.workspaceVersion || 0, result.workspaceVersion),
            remoteVersion: Math.max(state.backend.remoteVersion || 0, result.workspaceVersion),
            lastSavedAt: savedAt,
            lastSyncedAt: savedAt,
            conflict: undefined,
            error: undefined,
            errorCode: undefined,
            hasRemoteUpdate: false,
            hasLocalChanges: hasNewerChanges,
            pendingMutations: hasNewerChanges ? 1 : 0,
            pendingCommandType: hasNewerChanges ? state.backend.pendingCommandType : undefined,
            message: hasNewerChanges ? 'Saving newer changes.' : 'Saved.',
          },
        }));

        acknowledgeActionFeedback(get(), { tasks: workspaceBeforeRetry.tasks, clients: workspaceBeforeRetry.clients || [] });
        if (hasNewerChanges) queueMicrotask(() => { if (isWorkspaceSessionCurrent(sessionToken)) void get().syncBackendNow(); });
        else await get().pullBackendNow({ force: true, silent: true });
        if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
        return { ok: true };
      },

      discardMutation: async (options = {}) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };
        if (isSyncBusy(get())) {
          const idle = await waitForSyncIdle();
          if (!isWorkspaceSessionCurrent(sessionToken)) return;
          if (!idle) throw new Error('Another synchronization request is still running.');
        }
        apply(state => ({ backend: { ...state.backend, isRestoring: true } }));
        const discardedCommandId = getRetainedSecureCommand()?.id;
        const lastSavedBeforeDiscard = get().backend.lastSavedAt;
        try {
          // Keep the overlay, retry identity and mutation lock until the canonical
          // reload succeeds. A failed restore must never turn abandoned edits into
          // apparently clean data that can leak into an unrelated later save.
          if (shouldUseSecureSupabase()) {
            await get().pullBackendNow({ force: true, silent: false });
            if (!isWorkspaceSessionCurrent(sessionToken)) return;
            if (get().backend.status !== 'live' || get().backend.hasLocalChanges) {
              apply(state => ({ backend: { ...state.backend,
                status: state.backend.upgradeRequired ? 'upgrade_required' : state.backend.status === 'offline' ? 'offline' : state.backend.conflict ? 'conflict' : 'retry_required',
                error: state.backend.error || 'Unable to reload saved data. Try again.',
              } }));
              return;
            }
          }
          // The abandoned change will never save: say so on the task (gap audit).
          markTaskSavesFailed(lastSavedBeforeDiscard, true);
          clearActionFeedback();
          discardSecureWorkspaceCommand({ preserveSession: true });
          discardRetainedSecureMemberMutation();
          const actorId = get().currentUser?.id;
          apply((state) => ({
            backend: {
              ...state.backend,
              status: shouldUseSecureSupabase() ? 'live' : state.backend.mode === 'local' ? 'local' : 'loading',
              conflict: undefined,
              error: undefined,
              hasRemoteUpdate: false,
              hasLocalChanges: false,
              pendingMutations: 0,
              pendingCommandType: undefined,
              errorCode: undefined,
              message: options.reload === false ? 'Pending change discarded.' : 'Loading the latest saved workspace.',
            },
          }));
          if (!shouldUseSecureSupabase() && options.reload !== false) {
            await get().pullBackendNow({ force: true, silent: false });
          }
          if (!isWorkspaceSessionCurrent(sessionToken) || !actorId) return;
          if (shouldUseSecureSupabase() && get().backend.status !== 'live') return;
          const { cleanupPendingServiceFiles, reconcilePendingServiceFiles } = await import('../lib/serviceFiles');
          if (!isWorkspaceSessionCurrent(sessionToken)) return;
          reconcilePendingServiceFiles(actorId, selectPersistedWorkspaceState(get()));
          const cleanup = await cleanupPendingServiceFiles(actorId, { abandonSubmitted: true, commandIds: discardedCommandId ? [discardedCommandId] : [], includeUnsubmitted: false });
          if (!cleanup.ok) apply(state => ({ backend: { ...state.backend, error: cleanup.error, message: cleanup.error } }));
        } finally { apply(state => ({ backend: { ...state.backend, isRestoring: false } })); }
      },

      retryPendingSave: async (commandType) => {
        const sessionToken = captureWorkspaceSession();
        if (!shouldUseSupabase()) {
          await retryLocalPersistence();
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (typeof window !== 'undefined' && browserPersistFailed) return { ok: false, error: 'This change could not be saved on this device. Keep this page open and try again.' };
          acknowledgeActionFeedback(get()); return { ok: true };
        }
        if (isSyncBusy(get())) {
          const idle = await waitForSyncIdle();
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (!idle) {
            return { ok: false, code: 'RETRY_REQUIRED', error: 'Another synchronization request is still running.' };
          }
        }
        const before = get().backend;
        if (before.status === 'refresh_required'
          && (before.hasLocalChanges || before.pendingMutations > 0)
          && isTerminalMutationError(before.errorCode)) {
          return { ok: false, code: before.errorCode, error: before.error || pendingMutationMessage };
        }
        if (getRetainedSecureCommand() || getRetainedSecureMemberMutation()) {
          return get().retryMutation();
        }
        if (!before.hasLocalChanges) {
          if (before.status === 'live') return { ok: true };
          // A failed read has no command to replay. Recover by refreshing;
          // resending a non-existent save leaves older tabs stuck forever.
          await get().pullBackendNow({ force: true, silent: false });
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          const refreshed = get().backend;
          return refreshed.status === 'live' && !refreshed.hasLocalChanges && !refreshed.error
            ? { ok: true }
            : { ok: false, code: refreshed.errorCode, error: refreshed.error || refreshed.message || 'Unable to reload saved data. Try again.' };
        }
        await get().syncBackendNow(commandType || before.pendingCommandType);
        if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
        const after = get().backend;
        return !after.hasLocalChanges && after.pendingMutations === 0 && ['live', 'refresh_required'].includes(after.status)
          ? { ok: true }
          : { ok: false, code: after.errorCode, error: after.error || before.error || after.message || 'The change has not been saved yet.' };
      },

      commitPendingMutation: async (commandType) => {
        const sessionToken = captureWorkspaceSession();
        if (!shouldUseSupabase()) {
          await retryLocalPersistence();
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (typeof window !== 'undefined' && browserPersistFailed) return { ok: false, error: 'This change could not be saved on this device. Keep this page open and try again.' };
          acknowledgeActionFeedback(get()); return { ok: true };
        }
        // A form stages its local edit before requesting confirmation. A
        // background pull (or an earlier save) must finish before we send it;
        // syncBackendNow intentionally returns immediately while either is busy.
        if (isSyncBusy(get())) {
          if (commandType && get().backend.hasLocalChanges && !hasRetainedSecureMutation()) {
            set(state => ({ backend: { ...state.backend, pendingCommandType: state.backend.pendingCommandType || commandType } }));
          }
          const waited = await waitForSyncIdleOrQueued();
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          // The earlier dropped save is still being resent; this edit is saved right after it.
          if (waited === 'queued') { queuedEditReportedAsSaved = true; return { ok: true, queued: true }; }
          if (waited === 'timeout') return { ok: false, code: 'RETRY_REQUIRED', error: 'Another synchronization request is still running.' };
        }
        const before = get().backend;
        if (before.status === 'upgrade_required') {
          return { ok: false, error: BACKEND_UPGRADE_REQUIRED_MESSAGE };
        }
        if (hasRetainedSecureMutation()) {
          return { ok: false, error: pendingMutationMessage };
        }
        if (
          before.hasLocalChanges &&
          (before.status === 'conflict' || before.status === 'retry_required' || before.status === 'offline'
            || (before.status === 'refresh_required' && isTerminalMutationError(before.errorCode)))
        ) {
          return {
            ok: false,
            error: pendingMutationMessage,
          };
        }
        await get().syncBackendNow(commandType);
        // An acknowledged write may have queued newer local edits. Wait for
        // that write too instead of reporting a generic false save failure.
        if (isSyncBusy(get())) {
          const waited = await waitForSyncIdleOrQueued();
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (waited === 'queued') { queuedEditReportedAsSaved = true; return { ok: true, queued: true }; }
          if (waited === 'timeout') return { ok: false, code: 'RETRY_REQUIRED', error: 'Another synchronization request is still running.' };
        }
        if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
        const backend = get().backend;
        if (!backend.hasLocalChanges && backend.pendingMutations === 0 && ['live', 'refresh_required'].includes(backend.status)) { acknowledgeActionFeedback(get()); return { ok: true }; }
        return {
          ok: false,
          code: backend.errorCode,
          error: backend.error || 'The change has not been saved yet.',
        };
      },

      loginWithClientLink: async (token, digits) => {
        // The person already signed in on this tab stays until the link is accepted.
        const opened = await requestClientLinkSignIn(token, digits);
        if (opened.ok === false) return opened;
        if (get().currentUser) clearWorkspaceSession();
        invalidateWorkspaceSession();
        const sessionToken = captureWorkspaceSession();
        const { data, error } = await supabase.auth.verifyOtp({ token_hash: opened.tokenHash, type: 'magiclink' });
        if (error || !data.user || !isWorkspaceSessionCurrent(sessionToken)) return { ok: false, reason: 'retry' };
        markClientLinkTab();
        const result = await finishSecureSignIn(data.user, sessionToken);
        return result.ok ? { ok: true, taskId: opened.taskId } : { ok: false, reason: 'retry' };
      },

      login: async (name, password): Promise<LoginResult> => {
        if (shouldUseSecureSupabase() && get().currentUser) clearWorkspaceSession();
        clearClientLinkTab();
        invalidateWorkspaceSession();
        const sessionToken = captureWorkspaceSession();
        if (shouldUseSecureSupabase()) {
          const { data, error } = await supabase.auth.signInWithPassword({
            email: resolveAuthEmail(name),
            password: password || '',
          });
          if (!isWorkspaceSessionCurrent(sessionToken)) return loginFailure('workspace_load_failed');
          if (error || !data.user) {
            return loginFailure(classifyLoginFailure(error?.message || ''));
          }
          return finishSecureSignIn(data.user, sessionToken);
        }

        // Match by name (case-insensitive) — never expose user IDs to the login UI
        const user = get().users.find(u => u.name.toLowerCase() === name.trim().toLowerCase());
        if (!user) return loginFailure('invalid_credentials');
        if (!canLoginWithSeedAccount(user.id)) return loginFailure('invalid_credentials');

        const normalizedUser = normalizeUserAccount(user);
        let isValid = false;
        try {
          isValid = await verifyLocalUserPassword(normalizedUser.id, password || '', {
            allowDefaultPassword: shouldShowDemoLogin() && !getBackendStatus().isHostedRuntime,
          });
        } catch {
          return loginFailure('workspace_load_failed');
        }
        if (!isWorkspaceSessionCurrent(sessionToken)) return loginFailure('workspace_load_failed');
        if (!isValid) {
          return loginFailure('invalid_credentials');
        }

        const nextUser = {
          ...normalizedUser,
          mustResetPassword: Boolean(normalizedUser.mustResetPassword),
        };

        // Strip sensitive fields before placing in currentUser session state
        set((state) => ({
          currentUser: stripPassword(nextUser) as User,
          users: state.users.map(account => (
            account.id === user.id ? nextUser : account
          )),
        }));
        if (typeof window !== 'undefined') startBackendAutoSync();
        return { ok: true };
      },

      requestPasswordRecovery: async (email) => {
        if (!shouldUseSecureSupabase()) {
          const normalized = email.trim().toLowerCase();
          const localAccount = get().users.find(user => user.email?.trim().toLowerCase() === normalized);
          if (localAccount?.isSuperAdmin) {
            return {
              ok: false,
              error: 'Local demo accounts sign in with the default password until a custom one is set. If a custom password was forgotten, clear the browser\'s AiTask data (site data for this app) and sign in with the default password again.',
            };
          }
          return { ok: false, error: 'Password recovery is available for secure hosted accounts only.' };
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return { ok: false, error: 'You are offline. Reconnect before requesting a password email.' };
        }

        const normalizedEmail = email.trim().toLowerCase();
        if (!isValidRecoveryEmail(normalizedEmail)) return { ok: true };

        try {
          const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
            redirectTo: passwordSetupRedirectUrl(),
          });
          if (error) {
            if (/fetch|network|offline/i.test(error.message)) {
              return { ok: false, error: 'The recovery service could not be reached. Please try again.' };
            }
            // Rate limits, SMTP and configuration failures must not be reported
            // as a sent email; Supabase already keeps unknown emails silent.
            return { ok: false, error: userFacingText(error, 'The recovery service could not be reached. Please try again.') };
          }
          return { ok: true };
        } catch {
          return { ok: false, error: 'The recovery service could not be reached. Please try again.' };
        }
      },

      completePasswordSetup: async (data) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        if (!shouldUseSecureSupabase()) {
          return { ok: false, error: 'This password link is only valid for secure hosted accounts.' };
        }
        if (!getPasswordSetupMode()) {
          return { ok: false, error: 'This password link is invalid or has already been used.' };
        }

        const newPassword = data.newPassword.trim();
        if (newPassword.length < 12) {
          return { ok: false, error: 'Use a password with at least 12 characters.' };
        }
        if (newPassword !== data.confirmPassword.trim()) {
          return { ok: false, error: 'Passwords do not match.' };
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return { ok: false, error: 'You are offline. Reconnect before setting your password.' };
        }

        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError || !authData.user) {
          return { ok: false, error: 'This password link has expired. Request a new email from Login.' };
        }

        const { error: passwordError } = await supabase.auth.updateUser({ password: newPassword });
        if (passwordError) return { ok: false, error: passwordError.message };

        const currentUser = get().currentUser;
        if (currentUser?.mustResetPassword) {
          const persisted = await completeSecurePasswordSetup();
          if (persisted.ok === false) {
            return {
              ok: false,
              error: persisted.error || 'The password changed, but account setup could not be finalized. Sign in with your new password and retry.',
            };
          }
          const now = new Date().toISOString();
          apply((state) => ({
            currentUser: state.currentUser
              ? { ...state.currentUser, mustResetPassword: false, updatedAt: now }
              : null,
            users: state.users.map(member => member.id === currentUser.id
              ? { ...member, mustResetPassword: false, updatedAt: now }
              : member),
            backend: {
              ...state.backend,
              workspaceVersion: persisted.workspaceVersion,
              remoteVersion: persisted.workspaceVersion,
              lastSavedAt: now,
              lastSyncedAt: now,
            },
          }));
          if (!get().backend.hasLocalChanges && get().backend.pendingMutations === 0) {
            await get().pullBackendNow({ force: true, silent: true });
          }
        }

        clearPasswordSetupMode();
        return { ok: true };
      },

      updateCurrentUserProfile: (data) => {
        const currentUser = get().currentUser;
        if (!currentUser) return { ok: false, error: 'You must be logged in to update your profile.' };
        if (isWorkspaceMutationLocked(get())) return { ok: false, error: pendingMutationMessage };

        const name = data.name.trim();
        const email = cleanAccountEmail(data.email);
        const avatar = data.avatar?.trim() ? safeAvatarSource(data.avatar) : undefined;

        if (!name) return { ok: false, error: 'Name is required.' };
        if (email && !profileEmailPattern.test(email)) {
          return { ok: false, error: 'Enter a valid email address.' };
        }

        const duplicate = get().users.some(user => (
          user.id !== currentUser.id &&
          (
            user.name.toLowerCase() === name.toLowerCase() ||
            (email && user.email?.trim().toLowerCase() === email)
          )
        ));
        if (duplicate) return { ok: false, error: 'Another user already uses that name or email.' };

        if (data.avatar?.trim() && !avatar) {
          return { ok: false, error: 'Avatar must be an uploaded photo, app image, generated avatar, or image link.' };
        }
        if (shouldUseSecureSupabase() && email !== cleanAccountEmail(currentUser.email)) {
          return { ok: false, error: 'Confirm the login email change with your current password first.' };
        }

        const now = new Date().toISOString();
        const nextCurrentUser: User = {
          ...currentUser,
          name,
          email,
          avatar,
          updatedAt: now,
        };

        set((state) => ({
          currentUser: nextCurrentUser,
          users: state.users.map(user => (
            user.id === currentUser.id
              ? { ...user, name, email, avatar, updatedAt: now }
              : user
          )),
        }));

        return { ok: true };
      },

      updateCurrentUserEmail: async (nextEmail, currentPassword) => {
        const currentUser = get().currentUser;
        if (!currentUser) return { ok: false, error: 'You must be logged in to update your email.' };
        if (isWorkspaceMutationLocked(get())) return { ok: false, error: pendingMutationMessage };

        const email = cleanAccountEmail(nextEmail);
        if (!email || !profileEmailPattern.test(email)) return { ok: false, error: 'Enter a valid email address.' };
        if (!currentPassword) return { ok: false, error: 'Enter your current password to change the login email.' };
        if (email === cleanAccountEmail(currentUser.email)) return { ok: true };
        if (get().users.some(user => user.id !== currentUser.id && cleanAccountEmail(user.email) === email)) {
          return { ok: false, error: 'Another user already uses that email.' };
        }

        if (!shouldUseSecureSupabase()) {
          let isValid = false;
          try {
            isValid = await verifyLocalUserPassword(currentUser.id, currentPassword, {
              allowDefaultPassword: shouldShowDemoLogin() && !getBackendStatus().isHostedRuntime,
            });
          } catch {
            isValid = false;
          }
          if (!isValid) return { ok: false, error: 'The current password is incorrect.' };
          const result = get().updateCurrentUserProfile({
            name: currentUser.name,
            email,
            avatar: currentUser.avatar,
          });
          return result;
        }

        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || !session?.access_token) {
          return { ok: false, error: 'Your secure session has expired. Sign out, then sign in again.' };
        }

        const { data, error } = await supabase.functions.invoke('invite-aitask-member', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          body: { action: 'update_self_email', email, currentPassword },
        });
        if (error) return { ok: false, error: await getFunctionErrorMessage(error, 'Unable to update the login email.') };
        if (data?.pendingConfirmation !== true) return { ok: false, error: 'Unable to start email confirmation. Please try again.' };
        return { ok: true, pendingConfirmation: true };
      },

      updateCurrentUserPassword: async (data) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const currentUser = get().currentUser;
        if (!currentUser) return { ok: false, error: 'You must be logged in to update your password.' };
        if (isWorkspaceMutationLocked(get())) return { ok: false, error: pendingMutationMessage };

        if (shouldUseSecureSupabase()) {
          const currentPassword = data.currentPassword || '';
          const newPassword = data.newPassword.trim();
          if (newPassword.length < 12) return { ok: false, error: 'New password must be at least 12 characters.' };
          if (newPassword !== data.confirmPassword.trim()) {
            return { ok: false, error: 'New password and confirmation do not match.' };
          }
          const { data: { user }, error: userError } = await supabase.auth.getUser();
          if (userError || !user?.email) return { ok: false, error: 'Your secure session has expired.' };
          const { error: reauthError } = await supabase.auth.signInWithPassword({
            email: user.email,
            password: currentPassword,
          });
          if (reauthError) return { ok: false, error: 'Current password is incorrect.' };
          const { error: passwordError } = await supabase.auth.updateUser({ password: newPassword });
          if (passwordError) return { ok: false, error: passwordError.message };
          const persisted = await completeSecurePasswordSetup();
          if (persisted.ok === false) {
            return {
              ok: false,
              error: persisted.error || 'The password changed, but account setup could not be finalized. Sign in with your new password and retry.',
            };
          }
          const now = new Date().toISOString();
          apply((state) => ({
            currentUser: state.currentUser ? { ...state.currentUser, mustResetPassword: false, updatedAt: now } : null,
            users: state.users.map(member => member.id === currentUser.id
              ? { ...member, mustResetPassword: false, updatedAt: now }
              : member),
            backend: {
              ...state.backend,
              workspaceVersion: persisted.workspaceVersion,
              remoteVersion: persisted.workspaceVersion,
              lastSavedAt: now,
              lastSyncedAt: now,
            },
          }));
          if (!get().backend.hasLocalChanges && get().backend.pendingMutations === 0) {
            await get().pullBackendNow({ force: true, silent: true });
          }
          return { ok: true };
        }

        const account = get().users.find(user => user.id === currentUser.id);
        if (!account) return { ok: false, error: 'User account was not found.' };

        const currentPassword = data.currentPassword || '';
        const newPassword = data.newPassword.trim();
        const confirmPassword = data.confirmPassword.trim();
        const normalizedAccount = normalizeUserAccount(account);

        let isCurrentValid = false;
        try {
          isCurrentValid = await verifyLocalUserPassword(normalizedAccount.id, currentPassword, {
            allowDefaultPassword: shouldShowDemoLogin() && !getBackendStatus().isHostedRuntime,
          });
        } catch {
          return { ok: false, error: 'This browser could not verify the current password.' };
        }
        if (!isCurrentValid) {
          return { ok: false, error: 'Current password is incorrect.' };
        }
        if (newPassword.length < 12) {
          return { ok: false, error: 'New password must be at least 12 characters.' };
        }
        if (newPassword !== confirmPassword) {
          return { ok: false, error: 'New password and confirmation do not match.' };
        }
        const isNewSameAsCurrent = await verifyLocalUserPassword(normalizedAccount.id, newPassword, {
          allowDefaultPassword: shouldShowDemoLogin() && !getBackendStatus().isHostedRuntime,
        });
        if (isNewSameAsCurrent) {
          return { ok: false, error: 'New password must be different from the current password.' };
        }

        const now = new Date().toISOString();
        try {
          await setLocalUserPassword(currentUser.id, newPassword);
        } catch {
          return { ok: false, error: 'This browser could not save the new password.' };
        }
        apply((state) => ({
          currentUser: {
            ...currentUser,
            mustResetPassword: false,
            updatedAt: now,
          },
          users: state.users.map(user => (
            user.id === currentUser.id
              ? { ...stripPassword(user as User & { password?: string }) as User, mustResetPassword: false, updatedAt: now }
              : user
          )),
        }));

        return { ok: true };
      },

      markNotificationRead: (id) => {
        isApplyingNotificationRead = true;
        set((state) => {
          const currentUser = state.currentUser;
          if (!currentUser) return state;
          const notifications = (state.notifications || []).map(notification => (
            notification.id === id
              ? {
                  ...notification,
                  readByUserIds: Array.from(new Set([
                    ...getNotificationReadReceipts(notification, state.users),
                    currentUser.id,
                  ])),
                  unreadByUserIds: (notification.unreadByUserIds || []).filter(userId => userId !== currentUser.id),
                  isRead: notification.targetUserId === currentUser.id && !notification.targetRole && !notification.targetClient
                    ? true
                    : notification.isRead,
                }
              : notification
          ));
          return { notifications, notificationUnreadCount: shouldUseSecureSupabase() ? state.notificationUnreadCount : countUnreadForUser(currentUser, notifications) };
        });
        isApplyingNotificationRead = false;
      },

      markNotificationUnread: (id) => {
        isApplyingNotificationRead = true;
        set((state) => {
          const currentUser = state.currentUser;
          if (!currentUser) return state;
          const notifications = (state.notifications || []).map(notification => (
            notification.id === id
              ? {
                  ...notification,
                  readByUserIds: getNotificationReadReceipts(notification, state.users)
                    .filter(userId => userId !== currentUser.id),
                  unreadByUserIds: Array.from(new Set([
                    ...(notification.unreadByUserIds || []),
                    currentUser.id,
                  ])),
                  isRead: false,
                }
              : notification
          ));
          return { notifications, notificationUnreadCount: shouldUseSecureSupabase() ? state.notificationUnreadCount : countUnreadForUser(currentUser, notifications) };
        });
        isApplyingNotificationRead = false;
      },

      markAllNotificationsRead: () => {
        isApplyingNotificationRead = true;
        set((state) => {
          const currentUser = state.currentUser;
          if (!currentUser) return state;
          const notifications = (state.notifications || []).map(notification => {
            const isMine = isNotificationVisible(currentUser, notification);
            if (!isMine || isNotificationReadByUser(currentUser, notification)) return notification;
            return {
              ...notification,
              readByUserIds: Array.from(new Set([
                ...getNotificationReadReceipts(notification, state.users),
                currentUser.id,
              ])),
              unreadByUserIds: (notification.unreadByUserIds || []).filter(userId => userId !== currentUser.id),
              isRead: notification.targetUserId === currentUser.id && !notification.targetRole && !notification.targetClient
                ? true
                : notification.isRead,
            };
          });
          return { notifications, notificationUnreadCount: shouldUseSecureSupabase() ? state.notificationUnreadCount : countUnreadForUser(currentUser, notifications) };
        });
        isApplyingNotificationRead = false;
      },

      updateTaskWork: (taskId, intent) => {
        const state = get();
        const task = state.tasks.find(item => item.id === taskId);
        const actor = state.currentUser;
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!actor || actor.role === 'Client' || !task || !canEditTask(actor, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) return { ok: false, error: 'You do not have permission to edit this task.' };
        if (!isTaskOpen(task)) return { ok: false, error: 'Only open tasks can accept work or request help.' };
        if (intent.kind === 'accept' && task.assignedTo !== actor.id) return { ok: false, error: 'Only the current assignee can accept this task.' };
        if (intent.kind === 'block' && (!intent.reason?.trim() || intent.reason.trim().length > 2000)) return { ok: false, error: 'Describe the blocker in 1–2000 characters.' };
        if (!['accept', 'block', 'unblock'].includes(intent.kind)) return { ok: false, error: 'Choose a valid work action.' };
        if (intent.kind === 'accept' && task.workState?.acceptedBy === actor.id) return { ok: true };
        if (intent.kind === 'unblock' && !task.workState?.blocker) return { ok: true };
        const updated = applyTaskWorkIntent(task, intent, actor.id);
        updated.completionPercentage = getTaskProgress(updated, state.users);
        const notices = taskUpdateNotifications(resolveTaskUpdateRecipientIds(state.users, task, state.clients, state.projects, state.rolePermissions), {
          title: 'Task Status Updated', message: `"${task.title}": ${intent.kind === 'accept' ? 'assignment accepted' : intent.kind === 'block' ? 'help requested' : 'blocker cleared'} by ${actor.name}.`,
          route: { page: 'tasks', entityId: taskId }, iconType: intent.kind === 'block' ? 'alert' : 'success',
          category: intent.kind === 'block' ? 'feedback' : 'status', importance: intent.kind === 'block' ? 'action' : 'informational',
        }, actor.id);
        queueActionFeedback(actor.id, `task:${taskId}:work`, msg(intent.kind === 'accept' ? 'feedback.assignmentAccepted' : intent.kind === 'block' ? 'feedback.helpRequested' : 'feedback.blockerCleared'), saved => saved.tasks.some(item => item.id === taskId && (intent.kind === 'accept' ? item.workState?.acceptedBy === actor.id : intent.kind === 'block' ? item.workState?.blocker?.reason === intent.reason?.trim() : !item.workState?.blocker)));
        const newTasks = state.tasks.map(item => item.id === taskId ? updated : item);
        set({ tasks: newTasks, notifications: [...notices, ...state.notifications], ...deriveServiceProgress(newTasks, state.deliverables, state.serviceCycles) });
        return { ok: true };
      },

      updateTaskStatus: (taskId, status) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to update the task status.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        const task = state.tasks.find(t => t.id === taskId);
        const currentUser = state.currentUser;
        if (!task || !canEditTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          result = { ok: false, error: 'You do not have permission to edit this task.' };
          return state;
        }

        const nextStatus = resolveTaskStatus(status, state.taskStatuses);
        if (!nextStatus) {
          useToastStore.getState().addToast(msg('task.statusRequired'), 'warning');
          result = { ok: false, error: 'Choose a valid task status.' };
          return state;
        }

        if (nextStatus === task.status && task.isCompleted === (nextStatus === 'Completed')) { result = { ok: true }; return state; }

        const isCompleted = nextStatus === 'Completed';
        const transitionError = taskTransitionError(currentUser, task, { ...task, status: nextStatus, isCompleted }, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
        if (transitionError) { result = { ok: false, error: transitionError }; return state; }
        const workflowError = workflowTransitionError(task, { ...task, status: nextStatus, isCompleted }, currentUser, state.tasks, state.serviceCycles, state.deliverables, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
        if (workflowError) { result = { ok: false, error: workflowError }; return state; }
        const isWaitingApproval = nextStatus === 'Waiting Approval';
        if (state.backend.mode === 'local' && isWaitingApproval && task.status !== nextStatus && !getDepartmentReviewers(state.users, { ...task, workState: { ...task.workState, reviewRequestedBy: currentUser!.id } }, state.rolePermissions, { clients: state.clients, projects: state.projects }).length) { result = { ok: false, error: TASK_HOD_REQUIRED }; return state; }
        const isReadyForClientReview = isCompleted || isWaitingApproval;
        const wasCompleted = isTaskCompleted(task);
        const now = new Date().toISOString();

        const newTasks = state.tasks.map(t => {
          if (t.id !== taskId) return t;

          const completionPercentage = isReadyForClientReview
            ? 100
            : wasCompleted || t.completionPercentage === 100
              ? 90
              : t.completionPercentage;

          const returningForRevision = ['In Progress', 'Revision'].includes(nextStatus) && ['Waiting Approval', 'Approved', 'Completed'].includes(t.status);
          const clientApprovalStatus = returningForRevision ? 'Rejected' : isReadyForClientReview
            ? isCompleted
              ? t.visibility !== 'internal' ? (t.clientApprovalStatus === 'Approved' ? 'Approved' : t.clientApprovalStatus === 'Rejected' ? 'Rejected' : 'Pending') : (nextStatus !== t.status ? 'Approved' : t.clientApprovalStatus)
              : 'Pending'
            : t.clientApprovalStatus === 'Approved' || wasCompleted
              ? 'Pending'
              : t.clientApprovalStatus;

          const updated = recordTaskWorkTransition(t, {
            ...t,
            status: nextStatus,
            isCompleted,
            completedAt: resolveTaskCompletedAt(t, isCompleted, now),
            completionPercentage,
            clientApprovalStatus,
            revisionCount: returningForRevision ? t.revisionCount + 1 : t.revisionCount,
            updatedAt: now,
          }, currentUser!.id, now);
          return { ...updated, completionPercentage: getTaskProgress(updated, state.users) };
        });

        // Initial review submission already has its canonical reviewer handoff,
        // so reviewers are notified there and filtered from the generic notice.
        const submittedForReview = isWaitingApproval && task.status !== nextStatus;
        const reviewerIds = new Set(
          getDepartmentReviewers(
            state.users,
            { ...task, workState: { ...task.workState, reviewRequestedBy: currentUser!.id } },
            state.rolePermissions,
            { clients: state.clients, projects: state.projects },
          ).map(reviewer => reviewer.id),
        );
        const newNotifs: AppNotification[] = taskUpdateNotifications(
          isRoutineWorkingMove(task.status, nextStatus)
            // Starting or pausing work is routine: only the assignee hears, when someone else moved it.
            ? getTaskAssigneeIds(task).filter((id): id is string => Boolean(id) && id !== currentUser?.id)
            // Boss Koo hears about milestones (approved, completed, cancelled, sent back), not every everyday move.
            : withoutRoutineBossNotice(
              resolveTaskUpdateRecipientIds(state.users, task, state.clients, state.projects, state.rolePermissions)
                .filter(id => !(submittedForReview && reviewerIds.has(id))),
              state.users, task.status, nextStatus, taskInvolvedIds(task, state.projects),
            ),
          {
            title: 'Task Status Updated',
            message: `"${task.title}" was moved to ${nextStatus} by ${currentUser?.name}.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'status',
          },
          currentUser?.id,
        );

        // Returning submitted work to the assignee must reach them even though
        // they are excluded from the accountability broadcast above.
        const returningWork = ['Waiting Approval', 'Approved', 'Completed'].includes(task.status)
          && ['Pending', 'In Progress', 'Revision'].includes(nextStatus);
        if (returningWork && task.assignedTo && task.assignedTo !== currentUser?.id
          && !newNotifs.some(notification => notification.targetUserId === task.assignedTo)) {
          appendNotification(newNotifs, {
            targetUserId: task.assignedTo,
            title: 'Task Status Updated',
            message: `"${task.title}" was returned to you by ${currentUser?.name}.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'status',
          });
        }

        if (state.backend.mode === 'local') newNotifs.push(...localHodReviewNotifications(
          state.users, state.rolePermissions, task, newTasks.find(item => item.id === taskId)!, currentUser!.id, { clients: state.clients, projects: state.projects },
        ));

        if (shouldNotifyClientForTask(task, nextStatus)) {
          appendNotification(newNotifs, {
            targetClient: task.clientName,
            title: isCompleted ? 'Task Completed' : 'Task Ready for Approval',
            message: `"${task.title}" is ready for client review.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'success'
          });
        }

        queueActionFeedback(currentUser!.id, `task:${taskId}:status`, taskStatusMessage(nextStatus), saved => saved.tasks.some(item => item.id === taskId && item.status === nextStatus));

        result = { ok: true };
        return {
          tasks: newTasks,
          notifications: [...newNotifs, ...(state.notifications || [])],
          ...deriveServiceProgress(newTasks, state.deliverables, state.serviceCycles),
        };
        });
        return result;
      },

      updateTaskPriority: (taskId, priority) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to update the task priority.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        const task = state.tasks.find(t => t.id === taskId);
        const currentUser = state.currentUser;
        if (!task || !canEditTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          result = { ok: false, error: 'You do not have permission to edit this task.' };
          return state;
        }
        if (!allowedPriorities.has(priority)) {
          useToastStore.getState().addToast(msg('task.priorityRequired'), 'warning');
          result = { ok: false, error: 'Choose a valid priority.' };
          return state;
        }

        const newTasks = state.tasks.map(t => {
          if (t.id !== taskId) return t;
          return recordTaskWorkTransition(t, { ...t, priority, updatedAt: new Date().toISOString() }, currentUser!.id);
        });

        queueActionFeedback(state.currentUser!.id, `task:${taskId}:priority`, msg('task.priorityUpdated', { priority }), saved => saved.tasks.some(item => item.id === taskId && item.priority === priority));

        result = { ok: true };
        return { tasks: newTasks };
        });
        return result;
      },

      rateTaskDelivery: (taskId, stars, comment) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to save the rating.' };
        set((state) => {
          if (isWorkspaceMutationLocked(state)) {
            useToastStore.getState().addToast(pendingMutationMessage, 'warning');
            result = { ok: false, error: pendingMutationMessage };
            return state;
          }
          const task = state.tasks.find(t => t.id === taskId);
          const currentUser = state.currentUser;
          const scope = { users: state.users, clients: state.clients, projects: state.projects };
          if (!task || !currentUser || currentUser.role !== 'Project Manager' || !canEditTask(currentUser, task, state.rolePermissions, scope)) {
            result = { ok: false, error: 'You do not have permission to rate this delivery.' };
            return state;
          }
          if (!(task.isCompleted || task.status === 'Completed')) {
            result = { ok: false, error: 'Only an accepted delivery can be rated.' };
            return state;
          }
          const rounded = Math.trunc(Number(stars));
          if (!(rounded >= 1 && rounded <= 5)) {
            result = { ok: false, error: 'Choose a rating from 1 to 5.' };
            return state;
          }
          const now = new Date().toISOString();
          const clientRating = { stars: rounded as 1 | 2 | 3 | 4 | 5, comment: comment?.trim().slice(0, 500) || undefined, ratedBy: currentUser.id, ratedAt: now };
          const newTasks = state.tasks.map(t => t.id === taskId ? { ...t, clientRating, updatedAt: now } : t);
          result = { ok: true };
          return { tasks: newTasks };
        });
        return result;
      },

      updateTaskBrief: (taskId, input) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to save the brief.' };
        set((state) => {
          if (isWorkspaceMutationLocked(state)) {
            useToastStore.getState().addToast(pendingMutationMessage, 'warning');
            result = { ok: false, error: pendingMutationMessage };
            return state;
          }
          const task = state.tasks.find(t => t.id === taskId);
          const currentUser = state.currentUser;
          const scope = { users: state.users, clients: state.clients, projects: state.projects };
          if (!task || !currentUser || currentUser.role !== 'Project Manager' || !canEditTask(currentUser, task, state.rolePermissions, scope)) {
            result = { ok: false, error: 'You do not have permission to edit this brief.' };
            return state;
          }
          const references = (input.references || []).map(item => safeHttpsUrl(item)).filter((item): item is string => Boolean(item)).slice(0, 5);
          if ((input.references || []).some(item => item.trim() && !safeHttpsUrl(item))) {
            result = { ok: false, error: 'Links must be valid HTTPS URLs.' };
            return state;
          }
          const mustHave = input.mustHave?.trim().slice(0, 1000) || undefined;
          const avoid = input.avoid?.trim().slice(0, 1000) || undefined;
          const now = new Date().toISOString();
          const brief = references.length || mustHave || avoid ? { references, mustHave, avoid, updatedBy: currentUser.id, updatedAt: now } : undefined;
          const newTasks = state.tasks.map(t => t.id === taskId ? { ...t, brief, updatedAt: now } : t);
          // Tell the people working on it that the requirements changed.
          const notices: AppNotification[] = [];
          if (task.status !== 'Completed' && task.status !== 'Cancelled') {
            for (const targetUserId of new Set([task.assignedTo, task.responsibleHodId].filter((id): id is string => Boolean(id) && id !== currentUser.id))) {
              appendNotification(notices, {
                targetUserId,
                title: 'Client Brief Updated',
                message: `${currentUser.name} updated the client brief for "${task.title}".`,
                route: { page: 'tasks', entityId: taskId },
                iconType: 'task',
              });
            }
          }
          result = { ok: true };
          return { tasks: newTasks, notifications: [...notices, ...(state.notifications || [])] };
        });
        return result;
      },

      updateTaskAssignee: (taskId, assignedTo) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to update the task assignee.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        const task = state.tasks.find(t => t.id === taskId);
        const currentUser = state.currentUser;
        if (!task || !canEditTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          result = { ok: false, error: 'You do not have permission to edit this task.' };
          return state;
        }
        if (assignedTo === task.assignedTo) {
          result = { ok: true };
          return state;
        }
        if (task.secondaryAssigneeId && (!assignedTo || assignedTo === task.secondaryAssigneeId)) {
          result = { ok: false, error: 'Choose a primary assignee different from the second assignee.' };
          return state;
        }
        if (!canAssignTasksToOthers(currentUser, state.rolePermissions, task, { users: state.users, clients: state.clients, projects: state.projects })) {
          result = { ok: false, error: 'You do not have permission to reassign this task.' };
          return state;
        }

        const assigneeUser = assignedTo ? state.users.find(u => u.id === assignedTo && u.role !== 'Client') : undefined;
        if (assignedTo && !assigneeUser) {
          result = { ok: false, error: 'Choose a valid internal assignee.' };
          return state;
        }
        const hodDelegation = isHodUser(currentUser, state.rolePermissions);
        if (hodDelegation && (task.assignedTo !== currentUser!.id && task.responsibleHodId !== currentUser!.id)) {
          result = { ok: false, error: 'You can only delegate tasks you own.' };
          return state;
        }
        const responsibleHodId = hodDelegation ? currentUser!.id : task.responsibleHodId
          || (task.assignedTo && isHodUser(state.users.find(user => user.id === task.assignedTo), state.rolePermissions)
            ? task.assignedTo
            : isHodUser(currentUser, state.rolePermissions) && isMemberInDepartment(currentUser, task.department)
              ? currentUser.id
              : undefined);
        if (hodDelegation && assignedTo && (!assigneeUser || !eligibleHodDelegationStaff(state.users, state.rolePermissions).some(user => user.id === assigneeUser.id))) {
          result = { ok: false, error: 'Choose active internal Staff with a login.' };
          return state;
        }
        if (!assignedTo && isHodUser(currentUser, state.rolePermissions) && responsibleHodId) {
          assignedTo = responsibleHodId;
        }
        if (!assignedTo && currentUser.role !== 'Project Manager' && task.assignmentState === 'pending_hod' && responsibleHodId) {
          assignedTo = responsibleHodId;
        }
        if (assigneeUser && (assigneeUser.hasLogin === false || (currentUser.role !== 'Project Manager' && !hodDelegation && !isEligibleTaskAssignee(assigneeUser, task.department)))) {
          useToastStore.getState().addToast(msg('errors.assigneeDepartment', { name: assigneeUser.name, department: task.department }), 'warning');
          result = { ok: false, error: `${assigneeUser.name} is not in the ${task.department} department.` };
          return state;
        }
        const stageError = taskAssignmentStageError(currentUser, task, assignedTo, state.users, state.rolePermissions);
        if (stageError) {
          useToastStore.getState().addToast(stageError, 'warning');
          result = { ok: false, error: stageError };
          return state;
        }
        // Submitted, approved, finished or cancelled work cannot change hands;
        // otherwise a Completed task silently transfers ownership, an Approved
        // task is reopened without the protected-output contract, a submitted
        // task is reset to Pending, or cancelled work pings a new assignee.
        if (['Waiting Approval', 'Approved', 'Completed', 'Cancelled'].includes(task.status) || task.isCompleted) {
          result = { ok: false, error: 'Return this work for revision before reassigning it.' };
          return state;
        }

        const nextAssigneeUser = assignedTo ? state.users.find(user => user.id === assignedTo) : undefined;
        const nextResponsibleHodId = currentUser.role === 'Project Manager' ? undefined : nextAssigneeUser && isHodUser(nextAssigneeUser, state.rolePermissions)
          ? nextAssigneeUser.id
          : responsibleHodId;
        const shouldPersistAssignmentRouting = Boolean(task.assignmentState || task.responsibleHodId || nextResponsibleHodId);
        const nextAssignmentState = currentUser.role === 'Project Manager' ? undefined : shouldPersistAssignmentRouting
          ? resolveTaskAssignmentState(assignedTo, nextResponsibleHodId, nextAssigneeUser)
          : task.assignmentState;
        const newTasks = state.tasks.map(t => {
          if (t.id !== taskId) return t;
          const now = new Date().toISOString();
          const updated = recordTaskWorkTransition(t, {
            ...t,
            assignedTo,
            responsibleHodId: nextResponsibleHodId,
            assignmentState: nextAssignmentState,
            status: ['Completed', 'Cancelled'].includes(t.status) ? t.status : 'Pending',
            clientApprovalStatus: ['Completed', 'Cancelled'].includes(t.status) ? t.clientApprovalStatus : 'Pending',
            // The database trigger stamps the authoritative assignment actor
            // and time. HOD route updates must not send a client-controlled
            // timestamp through the HOD permission boundary; keep the local
            // timestamp stable until the server response is pulled.
            assignedBy: currentUser?.id || t.assignedBy,
            assignedAt: isHodUser(currentUser, state.rolePermissions) ? t.assignedAt : now,
            updatedAt: now,
          }, currentUser!.id, now);
          return { ...updated, completionPercentage: getTaskProgress(updated, state.users) };
        });

        const newNotifs: AppNotification[] = [];
        if (assignedTo && assignedTo !== task.assignedTo) {
          appendNotification(newNotifs, {
            targetUserId: assignedTo,
            title: 'Task Assigned To You',
            message: `"${task.title}" has been assigned to you by ${currentUser?.name}.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'task'
          });
        }

        queueActionFeedback(currentUser!.id, `task:${taskId}:assignee`, nextAssigneeUser ? msg('task.assignedTo', { name: nextAssigneeUser.name }) : msg('task.unassigned'), saved => saved.tasks.some(item => item.id === taskId && item.assignedTo === assignedTo));

        result = { ok: true };
        return {
          tasks: newTasks,
          notifications: [...newNotifs, ...(state.notifications || [])],
          ...deriveServiceProgress(newTasks, state.deliverables, state.serviceCycles),
        };
        });
        return result;
      },

      overrideTaskAssignee: (taskId, assignedTo, reason) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to override the task assignee.' };
        set((state) => {
          if (isWorkspaceMutationLocked(state)) {
            result = { ok: false, error: pendingMutationMessage };
            return state;
          }
          const currentUser = state.currentUser;
          const task = state.tasks.find(item => item.id === taskId);
          const trimmedReason = reason.trim().slice(0, 2000);
          if (!currentUser || currentUser.role !== 'Project Manager' || !task || !trimmedReason) {
            result = { ok: false, error: 'A Project Manager override reason is required.' };
            return state;
          }
          if (!canEditTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })
            || !canAssignTasksToOthers(currentUser, state.rolePermissions, task, { users: state.users, clients: state.clients, projects: state.projects })) {
            result = { ok: false, error: 'You do not have permission to override this task assignment.' };
            return state;
          }
          const target = state.users.find(user => user.id === assignedTo && user.role === 'Staff' && !isHodUser(user, state.rolePermissions));
          if (target?.id === task.secondaryAssigneeId && task.secondaryAssigneeId) {
            result = { ok: false, error: 'Choose a primary assignee different from the second assignee.' };
            return state;
          }
          const project = task.projectId ? state.projects.find(item => item.id === task.projectId) : undefined;
          if (!target || !eligibleTaskStaff(task.department, project, state.users, state.rolePermissions).some(user => user.id === target.id)) {
            result = { ok: false, error: 'Choose active Staff in this department.' };
            return state;
          }
          if (['Waiting Approval', 'Approved', 'Completed', 'Cancelled'].includes(task.status) || task.isCompleted) {
            result = { ok: false, error: 'Return this work for revision before reassigning it.' };
            return state;
          }
          const now = new Date().toISOString();
          const updatedTask = recordTaskWorkTransition(task, {
            ...task,
            assignedTo: target.id,
            assignmentState: 'assigned_staff',
            assignedBy: currentUser.id,
            assignedAt: now,
            assignmentOverride: { actorId: currentUser.id, reason: trimmedReason, createdAt: now },
            status: 'Pending',
            clientApprovalStatus: 'Pending',
            updatedAt: now,
          }, currentUser.id, now);
          const newTasks = state.tasks.map(item => item.id === taskId
            ? { ...updatedTask, completionPercentage: getTaskProgress(updatedTask, state.users) }
            : item);
          const notices: AppNotification[] = [];
          appendNotification(notices, {
            targetUserId: target.id,
            title: 'Task Assigned To You',
            message: `"${task.title}" was assigned to you by ${currentUser.name}.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'task',
          });
          queueActionFeedback(currentUser.id, `task:${taskId}:assignee-override`, msg('task.assignedTo', { name: target.name }), saved => saved.tasks.some(item => item.id === taskId && item.assignedTo === target.id));
          result = { ok: true };
          return {
            tasks: newTasks,
            notifications: [...notices, ...(state.notifications || [])],
            ...deriveServiceProgress(newTasks, state.deliverables, state.serviceCycles),
          };
        });
        return result;
      },

      updateTaskAttachment: (taskId, attachmentLink, attachmentName) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to update the task attachment.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        const task = state.tasks.find(t => t.id === taskId);
        if (!task || !canEditTask(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          result = { ok: false, error: 'You do not have permission to edit this task.' };
          return state;
        }

        // Validate that the attachment link is a safe http(s) URL
        const trimmedLink = attachmentLink.trim();
        const validatedLink = trimmedLink ? safeHttpsUrl(trimmedLink) : null;
        if (trimmedLink && !validatedLink) {
          result = { ok: false, error: 'Enter a valid https:// link for the attachment.' };
          return state;
        }

        const transitionError = taskTransitionError(state.currentUser, task, { ...task, attachmentLink: validatedLink || undefined, attachmentName: attachmentName?.trim().slice(0, 200) || undefined }, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
        if (transitionError) { result = { ok: false, error: transitionError }; return state; }
        queueActionFeedback(state.currentUser!.id, `task:${taskId}:attachment`, msg('task.attachmentUpdated'), saved => saved.tasks.some(item => item.id === taskId && (item.attachmentLink || '') === (validatedLink || '') && (item.attachmentName || '') === (attachmentName?.trim().slice(0, 200) || '')));

        result = { ok: true };
        const tasks = state.tasks.map(task =>
            task.id === taskId
              ? recordTaskWorkTransition(task, {
                  ...task,
                  attachmentLink: validatedLink || undefined,
                  attachmentName: attachmentName?.trim().slice(0, 200) || undefined,
                  updatedAt: new Date().toISOString()
                }, state.currentUser!.id)
              : task
          );
        return deriveServiceProgress(tasks, state.deliverables, state.serviceCycles);
        });
        return result;
      },

      updateTaskDueDate: (taskId, newDueDate, reason) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to update the due date.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        const task = state.tasks.find(t => t.id === taskId);
        if (!task || !canEditTask(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          result = { ok: false, error: 'You do not have permission to edit this task.' };
          return state;
        }
        if (!canChangeTaskDates(state.currentUser, state.rolePermissions)) {
          result = { ok: false, error: STAFF_DATE_CHANGE_MESSAGE };
          return state;
        }
        const nextDueDate = normalizeOptionalIsoDate(newDueDate);

        if (nextDueDate && !isValidIsoDate(nextDueDate)) {
          useToastStore.getState().addToast(msg('task.dueDateRequired'), 'warning');
          result = { ok: false, error: 'Enter a valid due date.' };
          return state;
        }

        if (nextDueDate && isValidIsoDate(task.startDate) && new Date(nextDueDate) < new Date(task.startDate)) {
          useToastStore.getState().addToast(msg('task.dueDateOrder'), 'warning');
          result = { ok: false, error: 'The due date cannot be earlier than the start date.' };
          return state;
        }

        queueActionFeedback(state.currentUser!.id, `task:${taskId}:dates`, msg('feedback.datesSaved'), saved => saved.tasks.some(item => item.id === taskId && (item.dueDate || '') === (nextDueDate || '')));

        result = { ok: true };
        const actor = state.currentUser!;
        const movedTask = { ...task, dueDate: nextDueDate, dateChange: nextDateChange(task, nextDueDate, reason, actor.id, new Date().toISOString()) };
        // A Staff member's date move is announced like an edit in the task editor.
        const staffNotices: AppNotification[] = [];
        if (actor.role === 'Staff' && !actor.isSuperAdmin && !isHodUser(actor, state.rolePermissions) && (task.dueDate || '') !== (nextDueDate || '')
          && shouldSendDateNotice(taskId, actor.id)) {
          const recipients = withoutBossOversightNotice([...new Set([
            ...resolveTaskUpdateRecipientIds(state.users, movedTask, state.clients, state.projects, state.rolePermissions),
            ...getTaskAssigneeIds(movedTask),
          ].filter((id): id is string => Boolean(id)))], state.users, taskInvolvedIds(movedTask, state.projects));
          staffNotices.push(...taskUpdateNotifications(recipients, {
            title: 'Task Dates Updated',
            message: dateChangeNoticeMessage(task.title, actor.name, movedTask.dateChange?.reason),
            route: { page: 'tasks', entityId: taskId },
            iconType: 'status',
            category: 'deadline',
            importance: 'action',
          }, actor.id));
        }
        return {
          tasks: state.tasks.map(t =>
            t.id === taskId ? recordTaskWorkTransition(t, { ...t, dueDate: nextDueDate, dateChange: movedTask.dateChange, extensionRequest: withoutStaleExtension(t, nextDueDate), dueReminderSent: false, updatedAt: new Date().toISOString() }, actor.id) : t
          ),
          ...(staffNotices.length ? { notifications: [...staffNotices, ...state.notifications] } : {}),
        };
        });
        return result;
      },

      attachTaskOutput: async (taskId, attachment) => {
        const session = captureWorkspaceSession();
        const actions = await import('./taskReviewActions');
        if (!isWorkspaceSessionCurrent(session)) return { ok: false, error: 'Your session changed. Sign in again.' };
        return actions.attachTaskOutput(get(), set, pendingMutationMessage, taskId, attachment);
      },
      setTaskReviewConfig: async (taskId, config) => {
        const session = captureWorkspaceSession();
        if (get().backend.mode === 'supabase' && config.requiresInternalApproval !== undefined) {
          const capability = await loadSecureBackendCapabilities();
          if (!capability.compatible || !capability.capabilities.optionalTaskApproval) return { ok: false, error: BACKEND_UPGRADE_REQUIRED_MESSAGE };
        }
        const actions = await import('./taskReviewActions');
        if (!isWorkspaceSessionCurrent(session)) return { ok: false, error: 'Your session changed. Sign in again.' };
        return actions.setTaskReviewConfig(get(), set, pendingMutationMessage, taskUpdateNotifications, taskId, config);
      },

      updateTask: (taskId, data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        if (!currentUser || !task || !canEditTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          return { ok: false, error: 'You do not have permission to edit this task.' };
        }

        const requestedCreatorId = (data as Partial<Task>).createdBy;
        if (requestedCreatorId !== undefined && requestedCreatorId !== task.createdBy) {
          return { ok: false, error: 'Task ownership cannot be changed.' };
        }
        const workflowKeys = ['reviewEvidence', 'reviewAccess', 'reviewDecision', 'reviewCover', 'accountableLeadId', 'requiresInternalApproval', 'approvalMode', 'outputAttachments', 'workflowStepKind', 'workflowStepId', 'workflowStepOrder', 'workflowStepRequired', 'workflowTemplateId', 'workflowTemplateRevision', 'generatedFromDeliverable', 'predecessorTaskIds', 'workflowOutputVersion', 'workflowDependenciesReady', 'internalReview'];
        if (workflowKeys.some(key => Object.prototype.hasOwnProperty.call(data, key))) return { ok: false, error: 'Workflow identity and review records cannot be edited directly.' };
        if (isWorkflowTask(task) && (['deliverableId', 'serviceCycleId', 'clientId', 'department', 'visibility'] as const).some(key => data[key] !== undefined && data[key] !== task[key])) return { ok: false, error: 'Workflow identity and review records cannot be edited directly.' };

        const canAssignOthers = canAssignTasksToOthers(currentUser, state.rolePermissions, task, { users: state.users, clients: state.clients, projects: state.projects });
        if (isHodUser(currentUser, state.rolePermissions)) {
          const requested = data as Record<string, unknown>;
          const restrictedFieldChanged = HOD_RESTRICTED_TASK_FIELDS.some(field => (
            Object.prototype.hasOwnProperty.call(requested, field)
            && JSON.stringify(requested[field] ?? null) !== JSON.stringify((task as unknown as Record<string, unknown>)[field] ?? null)
          ));
          if (restrictedFieldChanged) {
            return { ok: false, error: 'HODs can edit task execution details, but not project, company, service, or department ownership.' };
          }
        }
        const nextAssigneeId = data.assignedTo ?? task.assignedTo;
        const nextSecondaryAssigneeId = data.secondaryAssigneeId === undefined
          ? task.secondaryAssigneeId
          : data.secondaryAssigneeId?.trim() || null;
        const secondaryChanged = (nextSecondaryAssigneeId || null) !== (task.secondaryAssigneeId || null);
        if (secondaryChanged && (currentUser.role !== 'Project Manager' || !canAssignOthers || isTaskAssignmentLocked(task))) {
          return { ok: false, error: 'Only the responsible project manager can change the second assignee before review.' };
        }
        if (nextSecondaryAssigneeId && (nextAssigneeId !== task.assignedTo || secondaryChanged)
          && (!nextAssigneeId || nextAssigneeId === nextSecondaryAssigneeId)) {
          return { ok: false, error: 'Choose a primary assignee different from the second assignee.' };
        }
        if (secondaryChanged && nextSecondaryAssigneeId
          && !eligibleHodDelegationStaff(state.users, state.rolePermissions).some(user => user.id === nextSecondaryAssigneeId)) {
          return { ok: false, error: 'Choose active internal Staff with a login.' };
        }
        if (!canAssignOthers && nextAssigneeId !== task.assignedTo) {
          return { ok: false, error: 'You do not have permission to reassign this task.' };
        }

        const nextDepartment = data.department ?? task.department;
        if (!canAssignOthers && nextDepartment !== task.department) {
          return { ok: false, error: 'You do not have permission to change the task department.' };
        }
        if (canAssignOthers && nextDepartment !== task.department && ['Staff', 'HOD'].includes(currentUser.role) && !isBossKoo(currentUser) && !isMemberInDepartment(currentUser, nextDepartment)) {
          return { ok: false, error: 'You can only manage tasks within your departments.' };
        }
        const requestedClientName = data.clientName !== undefined ? data.clientName.trim() : task.clientName;
        if (!canAssignOthers && requestedClientName.toLowerCase() !== task.clientName.toLowerCase()) {
          return { ok: false, error: 'You do not have permission to change the client.' };
        }
        const requestedServiceType = data.serviceType !== undefined ? data.serviceType.trim() : task.serviceType;
        if (!canAssignOthers && requestedServiceType.toLowerCase() !== task.serviceType.toLowerCase()) {
          return { ok: false, error: 'You do not have permission to change the service.' };
        }

        const assignee = nextAssigneeId ? state.users.find(user => user.id === nextAssigneeId && user.role !== 'Client') : undefined;
        if (nextAssigneeId && !assignee) return { ok: false, error: 'Choose a valid internal assignee.' };
        const assignmentChanged = nextAssigneeId !== task.assignedTo || nextDepartment !== task.department;
        const hodDelegation = isHodUser(currentUser, state.rolePermissions);
        if (assignmentChanged && hodDelegation && task.assignedTo !== currentUser.id && task.responsibleHodId !== currentUser.id) {
          return { ok: false, error: 'You can only delegate tasks you own.' };
        }
        if (assignmentChanged && hodDelegation && (!assignee || !eligibleHodDelegationStaff(state.users, state.rolePermissions).some(user => user.id === assignee.id))) {
          return { ok: false, error: 'Choose active internal Staff with a login.' };
        }
        if (assignmentChanged && assignee && (assignee.hasLogin === false || (currentUser.role !== 'Project Manager' && !hodDelegation && !isEligibleTaskAssignee(assignee, nextDepartment)))) {
          return { ok: false, error: `${assignee.name} is not in the ${nextDepartment} department.` };
        }
        const nextProjectForAssignment = (data.projectId ?? task.projectId)
          ? state.projects.find(item => item.id === (data.projectId ?? task.projectId))
          : undefined;
        const nextEligibleHods = eligibleTaskHods(nextDepartment, nextProjectForAssignment, state.users, state.rolePermissions);
        const currentResponsibleHodId = (hodDelegation && assignmentChanged ? currentUser.id : task.responsibleHodId)
          || (task.assignedTo && isHodUser(state.users.find(user => user.id === task.assignedTo), state.rolePermissions) ? task.assignedTo : undefined)
          || (assignmentChanged && isHodUser(currentUser, state.rolePermissions) && isMemberInDepartment(currentUser, task.department) ? currentUser.id : undefined);
        const nextResponsibleHodId = !assignmentChanged ? task.responsibleHodId
          : currentUser.role === 'Project Manager' ? undefined
          : assignee && isHodUser(assignee, state.rolePermissions) ? assignee.id : currentResponsibleHodId;
        const shouldPersistAssignmentRouting = Boolean(task.assignmentState || task.responsibleHodId || nextResponsibleHodId);
        if (assignmentChanged && !hodDelegation && nextResponsibleHodId && !nextEligibleHods.some(user => user.id === nextResponsibleHodId)) {
          return { ok: false, error: 'Choose an HOD assigned to this project and department.' };
        }
        if (assignmentChanged && assignee && assignee.role === 'Staff' && !isHodUser(assignee, state.rolePermissions)
          && isHodUser(currentUser, state.rolePermissions)
          && !eligibleHodDelegationStaff(state.users, state.rolePermissions).some(user => user.id === assignee.id)) {
          return { ok: false, error: 'Choose active internal Staff with a login.' };
        }
        if (assignmentChanged) {
          // Submitted, approved, finished or cancelled work cannot change hands,
          // matching updateTaskAssignee.
          if (['Waiting Approval', 'Approved', 'Completed', 'Cancelled'].includes(task.status) || task.isCompleted) {
            return { ok: false, error: 'Return this work for revision before reassigning it.' };
          }
          // Retain the compatibility validation hook for existing callers.
          const stageError = taskAssignmentStageError(currentUser, { department: nextDepartment }, nextAssigneeId, state.users, state.rolePermissions);
          if (stageError) return { ok: false, error: stageError };
        }

        const hasProjectInput = Object.prototype.hasOwnProperty.call(data, 'projectId');
        if (!canAssignOthers && (
          (hasProjectInput && data.projectId !== task.projectId)
          || (data.projectName !== undefined && data.projectName !== task.projectName)
          || (data.clientId !== undefined && data.clientId !== task.clientId)
        )) return { ok: false, error: 'You do not have permission to move this task.' };
        const requestedProjectId = hasProjectInput ? data.projectId?.trim() || undefined : task.projectId;
        const project = requestedProjectId
          ? state.projects.find(item => item.id === requestedProjectId)
          : undefined;

        if (requestedProjectId && requestedProjectId !== task.projectId && !project) {
          return { ok: false, error: 'Selected company or project was not found.' };
        }

        if (requestedProjectId) {
          const assignableProjectIds = new Set(
            getAssignableProjects(currentUser, state.projects, state.tasks, state.rolePermissions, state.users, { clients: state.clients, projects: state.projects }).map(item => item.id)
          );
          // Only a move needs link rights; keeping the task's own project is
          // not a new link (an HOD edits work a PM placed in the PM's project).
          if (requestedProjectId !== task.projectId && !assignableProjectIds.has(requestedProjectId)) {
            return { ok: false, error: 'You can only link tasks to projects you can access.' };
          }
          if (data.milestoneId && !(project?.milestones || []).some(milestone => milestone.id === data.milestoneId)) {
            return { ok: false, error: 'Choose a milestone from the selected project.' };
          }
        } else if (data.milestoneId) {
          return { ok: false, error: 'Choose a project before linking a milestone.' };
        }

        const title = data.title !== undefined ? data.title.trim() : task.title;
        const clientName = project
          ? project.clientName
          : data.clientName !== undefined
            ? data.clientName.trim()
            : task.clientName;
        const companyChanged = normalizeClientKey(clientName) !== normalizeClientKey(task.clientName)
          || requestedProjectId !== task.projectId;
        const clientId = data.clientId ?? (companyChanged
          ? project?.clientId || state.clients.find(client => normalizeClientKey(client.clientName) === normalizeClientKey(clientName))?.id
          : task.clientId);
        if (companyChanged || clientId !== task.clientId) {
          const companyError = taskCompanyScopeError(state, clientName, clientId);
          if (companyError) return { ok: false, error: companyError };
          if (project?.clientId && clientId !== project.clientId) return { ok: false, error: 'Choose a company from the Companies database.' };
          if (isWorkflowTask(task) && clientId !== task.clientId) return { ok: false, error: 'Workflow identity and review records cannot be edited directly.' };
        }
        // Ordinary-task link changes must satisfy the same rules as
        // linkTaskToDeliverable instead of bypassing the explicit validator.
        if (!isWorkflowTask(task) && data.deliverableId) {
          const nextCycleId = data.serviceCycleId ?? task.serviceCycleId;
          const deliverableError = deliverableLinkError(
            { id: taskId, clientId, deliverableId: data.deliverableId, serviceCycleId: nextCycleId },
            state.deliverables.find(item => item.id === data.deliverableId),
            state.deliverables,
          );
          if (deliverableError) return { ok: false, error: deliverableError };
        }
        if (!isWorkflowTask(task) && data.visibility !== undefined && data.visibility !== task.visibility
          && (task.status !== 'Pending' || task.isCompleted)) return { ok: false, error: 'Task visibility cannot change after work has started.' };
        const serviceType = data.serviceType !== undefined ? data.serviceType.trim() : task.serviceType;
        const startDate = data.startDate !== undefined ? normalizeRequiredStartDate(data.startDate) : normalizeRequiredStartDate(task.startDate);
        const dueDate = data.dueDate !== undefined ? normalizeOptionalIsoDate(data.dueDate) : task.dueDate;
        const postingDate = data.postingDate !== undefined ? normalizeOptionalIsoDate(data.postingDate) || undefined : task.postingDate;
        // An empty choice clears the size; anything else must be S, M or L.
        const effort: TaskEffort | undefined = data.effort !== undefined ? (data.effort === '' ? undefined : data.effort) : task.effort;
        if (effort !== undefined && !TASK_EFFORTS.includes(effort)) return { ok: false, error: 'Choose a valid effort size.' };
        // Sizing is a planning decision for the PM or HOD, and the server's Staff path rejects it.
        if (effort !== task.effort && currentUser.role !== 'Project Manager' && !isBossKoo(currentUser) && !isHodUser(currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only a Project Manager or HOD can set the effort size.' };
        }
        const status = data.status !== undefined
          ? resolveTaskStatus(data.status, state.taskStatuses)
          : task.status;

        if (!title) return { ok: false, error: 'Task title is required.' };
        if (!clientName) return { ok: false, error: 'Company name is required.' };
        if (!serviceType) return { ok: false, error: 'Service type is required.' };
        if (!isValidIsoDate(startDate) || (dueDate && !isValidIsoDate(dueDate))) {
          return { ok: false, error: 'Start date must be valid. Due date must be valid when provided.' };
        }
        if (startDate && dueDate && new Date(dueDate) < new Date(startDate)) {
          return { ok: false, error: 'Due date cannot be earlier than the start date.' };
        }
        if ((startDate !== normalizeRequiredStartDate(task.startDate) || (dueDate || '') !== (task.dueDate || '')) && !canChangeTaskDates(currentUser, state.rolePermissions)) {
          return { ok: false, error: STAFF_DATE_CHANGE_MESSAGE };
        }
        if (postingDate && !isValidIsoDate(postingDate)) return { ok: false, error: 'Posting date must be valid when provided.' };
        if (data.status !== undefined && !status) return { ok: false, error: 'Choose a valid task status.' };
        if (data.priority !== undefined && !allowedPriorities.has(data.priority)) {
          return { ok: false, error: 'Choose a valid priority.' };
        }

        const safeFacebookPage = data.facebookPage !== undefined
          ? (data.facebookPage.trim() ? safeHttpsUrl(data.facebookPage) : undefined)
          : task.facebookPage;
        const safeWebsite = data.website !== undefined
          ? (data.website.trim() ? safeHttpsUrl(data.website) : undefined)
          : task.website;
        const safeAttachmentLink = data.attachmentLink !== undefined
          ? (data.attachmentLink.trim() ? safeHttpsUrl(data.attachmentLink) : undefined)
          : task.attachmentLink;

        if ((data.facebookPage?.trim() && !safeFacebookPage) || (data.website?.trim() && !safeWebsite) || (data.attachmentLink?.trim() && !safeAttachmentLink)) {
          return { ok: false, error: 'Links must be valid HTTPS URLs.' };
        }

        const statusChanged = data.status !== undefined && status !== task.status;
        const wasCompleted = isTaskCompleted(task);
        const isCompleted = statusChanged ? status === 'Completed' : task.isCompleted;
        const isReadyForClientReview = status === 'Completed' || status === 'Waiting Approval';
        const now = new Date().toISOString();
        let updatedTask: Task = {
          ...task,
          ...data,
          projectId: requestedProjectId,
          projectName: requestedProjectId !== task.projectId
            ? project?.projectName
            : data.projectName !== undefined
              ? data.projectName.trim() || undefined
              : task.projectName,
          clientName,
          clientId,
          serviceType,
          title,
          description: data.description !== undefined ? data.description.trim() : task.description,
          customerDetails: data.customerDetails !== undefined ? data.customerDetails.trim() : task.customerDetails,
          facebookPage: safeFacebookPage || undefined,
          website: safeWebsite || undefined,
          assignedTo: nextAssigneeId,
          secondaryAssigneeId: secondaryChanged ? nextSecondaryAssigneeId : task.secondaryAssigneeId,
          responsibleHodId: nextResponsibleHodId,
          assignmentState: currentUser.role === 'Project Manager' && assignmentChanged ? undefined : shouldPersistAssignmentRouting
            ? resolveTaskAssignmentState(nextAssigneeId, nextResponsibleHodId, assignee)
            : task.assignmentState,
          assignedBy: assignmentChanged ? currentUser.id : task.assignedBy,
          assignedAt: assignmentChanged && !isHodUser(currentUser, state.rolePermissions) ? now : task.assignedAt,
          startDate,
          dueDate,
          dateChange: nextDateChange(task, dueDate, data.dateChangeReason, currentUser.id, now),
          extensionRequest: withoutStaleExtension(task, dueDate),
          postingDate,
          effort,
          status,
          isCompleted,
          completedAt: statusChanged
            ? resolveTaskCompletedAt(task, isCompleted, now)
            : task.completedAt,
          completionPercentage: statusChanged && isReadyForClientReview
            ? 100
            : data.completionPercentage !== undefined
              ? Math.max(0, Math.min(statusChanged && wasCompleted ? 90 : 100, Number(data.completionPercentage) || 0))
              : statusChanged && (wasCompleted || task.completionPercentage === 100)
                ? 90
                : task.completionPercentage,
          clientApprovalStatus: statusChanged
            ? isReadyForClientReview
              ? isCompleted
                ? task.visibility !== 'internal' ? (task.clientApprovalStatus === 'Approved' ? 'Approved' : task.clientApprovalStatus === 'Rejected' ? 'Rejected' : 'Pending') : (status !== task.status ? 'Approved' : task.clientApprovalStatus)
                : 'Pending'
              : task.clientApprovalStatus === 'Approved' || wasCompleted
                ? 'Pending'
                : task.clientApprovalStatus
            : task.clientApprovalStatus,
          attachmentLink: safeAttachmentLink || undefined,
          attachmentName: data.attachmentName !== undefined ? data.attachmentName.trim() || undefined : task.attachmentName,
          notes: data.notes !== undefined ? data.notes.trim() || undefined : task.notes,
          updatedAt: now,
        };

        if (assignmentChanged && !['Completed', 'Cancelled'].includes(task.status) && (data.status === undefined || data.status === task.status)) {
          updatedTask.status = 'Pending'; updatedTask.clientApprovalStatus = 'Pending';
        }
        if (['In Progress', 'Revision'].includes(updatedTask.status) && ['Waiting Approval', 'Approved', 'Completed'].includes(task.status)) {
          updatedTask.clientApprovalStatus = 'Rejected'; updatedTask.revisionCount = task.revisionCount + 1;
        }
        if (state.backend.mode === 'local' && updatedTask.status === 'Waiting Approval' && task.status !== updatedTask.status && !getDepartmentReviewers(state.users, { ...updatedTask, workState: { ...updatedTask.workState, reviewRequestedBy: currentUser.id } }, state.rolePermissions, { clients: state.clients, projects: state.projects }).length) return { ok: false, error: TASK_HOD_REQUIRED };
        const transitionError = taskTransitionError(currentUser, task, updatedTask, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
        if (transitionError) return { ok: false, error: transitionError };
        updatedTask = recordTaskWorkTransition(task, updatedTask, currentUser.id, now);
        updatedTask.completionPercentage = getTaskProgress(updatedTask, state.users);
        const workflowError = workflowTransitionError(task, updatedTask, currentUser, state.tasks, state.serviceCycles, state.deliverables, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
        if (workflowError) return { ok: false, error: workflowError };
        if (state.backend.mode === 'local') delete updatedTask.reviewOverrideReason;
        // A department change invalidates any review configuration scoped to the
        // previous department (accountable lead / temporary cover).
        if (nextDepartment !== task.department) {
          updatedTask.accountableLeadId = undefined;
          updatedTask.reviewCover = undefined;
        }

        const notifications: AppNotification[] = [];
        if (state.backend.mode === 'local') notifications.push(...localHodReviewNotifications(
          state.users, state.rolePermissions, task, updatedTask, currentUser.id, { clients: state.clients, projects: state.projects },
        ));
        const datesChanged = task.startDate !== updatedTask.startDate || task.dueDate !== updatedTask.dueDate || (task.postingDate || '') !== (updatedTask.postingDate || '');
        const instructionsChanged = ['title', 'description', 'notes', 'priority'].some(field => (
          JSON.stringify(task[field as keyof Task] ?? null) !== JSON.stringify(updatedTask[field as keyof Task] ?? null)
        ));
        if (datesChanged || instructionsChanged) {
          // Boss Koo oversees every task from the dashboard; routine edits only
          // reach Boss Koo on work they are personally part of.
          const accountableRecipients = withoutBossOversightNotice([...new Set([
            ...resolveTaskUpdateRecipientIds(state.users, updatedTask, state.clients, state.projects, state.rolePermissions),
            ...getTaskAssigneeIds(updatedTask),
          ].filter((id): id is string => Boolean(id)))], state.users, taskInvolvedIds(updatedTask, state.projects));
          if (datesChanged && shouldSendDateNotice(taskId, currentUser.id)) notifications.push(...taskUpdateNotifications(accountableRecipients, {
            title: 'Task Dates Updated',
            message: dateChangeNoticeMessage(updatedTask.title, currentUser.name, updatedTask.dateChange?.reason),
            route: { page: 'tasks', entityId: taskId },
            iconType: 'status',
            category: 'deadline',
            importance: 'action',
          }, currentUser.id));
          if (instructionsChanged && !statusChanged && task.status !== 'Waiting Approval') notifications.push(...taskUpdateNotifications(accountableRecipients, {
            title: 'Task Instructions Updated',
            message: `The brief or execution details for "${updatedTask.title}" were updated by ${currentUser.name}.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'task',
            category: 'feedback',
            importance: 'action',
          }, currentUser.id));
        }
        if (task.status !== updatedTask.status && updatedTask.status === 'Approved') notifications.push(...taskUpdateNotifications(
          withoutRoutineBossNotice(
            resolveTaskUpdateRecipientIds(state.users, updatedTask, state.clients, state.projects, state.rolePermissions),
            state.users, task.status, updatedTask.status, taskInvolvedIds(updatedTask, state.projects),
          ), {
            title: 'Task Status Updated', message: `"${updatedTask.title}" was approved by ${currentUser.name}.`,
            route: { page: 'tasks', entityId: taskId }, iconType: 'status',
          }, currentUser.id,
        ));
        const previousAssignees = getTaskAssigneeIds(task);
        for (const assigneeId of getTaskAssigneeIds(updatedTask).filter(id => !previousAssignees.includes(id))) {
          appendNotification(notifications, {
            targetUserId: assigneeId,
            title: 'Task Assigned To You',
            message: `"${updatedTask.title}" has been assigned to you by ${currentUser.name}.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'task'
          });
        }
        if (statusChanged && shouldNotifyClientForTask(updatedTask, status)) {
          appendNotification(notifications, {
            targetClient: updatedTask.clientName,
            title: status === 'Completed' ? 'Task Completed' : 'Task Ready for Approval',
            message: `"${updatedTask.title}" is ready for client review.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'success',
          });
        }

        set(current => {
          const tasks = current.tasks.map(item => item.id === taskId ? updatedTask : item);
          return {
            tasks,
            notifications: [...notifications, ...(current.notifications || [])],
            ...deriveServiceProgress(tasks, current.deliverables, current.serviceCycles),
          };
        });

        queueActionFeedback(currentUser!.id, `task:${taskId}:details`, msg('task.updated', { title: updatedTask.title }), saved => saved.tasks.some(item => item.id === taskId && Object.keys(data).every(key => JSON.stringify(item[key as keyof Task] ?? '') === JSON.stringify(updatedTask[key as keyof Task] ?? ''))));
        return { ok: true };
      },

      deleteTask: (taskId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const task = state.tasks.find(item => item.id === taskId);
        if (!currentUser || !task || !canDeleteTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          return { ok: false, error: 'You do not have permission to delete this task.' };
        }

        const serverGeneratesStaffDeleteNotification = shouldUseSecureSupabase() && ['Staff', 'HOD'].includes(currentUser.role);
        const notifications = serverGeneratesStaffDeleteNotification
          ? []
          : taskUpdateNotifications(
              resolveTaskUpdateRecipientIds(state.users, task, state.clients, state.projects, state.rolePermissions),
              {
                title: 'Task Deleted',
                message: `${currentUser.name} deleted "${task.title}".`,
                route: { page: 'tasks', entityId: taskId },
                iconType: 'alert',
              },
              currentUser.id,
            );

        set(current => {
          const tasks = current.tasks.filter(item => item.id !== taskId);
          const now = new Date().toISOString();
          const deliverables = current.deliverables.map(item => {
            const removedFromLinks = item.taskIds.includes(taskId);
            const clearsPrimary = item.primaryTaskId === taskId;
            if (!removedFromLinks && !clearsPrimary) return item;
            return {
              ...item,
              taskIds: removedFromLinks ? item.taskIds.filter(id => id !== taskId) : item.taskIds,
              primaryTaskId: clearsPrimary ? undefined : item.primaryTaskId,
              updatedAt: now,
            };
          });
          return {
            tasks,
            notifications: [
              ...notifications,
              ...(current.notifications || []).filter(item => item.route?.entityId !== taskId),
            ],
            ...deriveServiceProgress(tasks, deliverables, current.serviceCycles),
          };
        });
        return { ok: true };
      },

      reviewClientApproval: (taskId, status, note, rating) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to review this task.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        if (status !== 'Approved' && status !== 'Rejected') {
          result = { ok: false, error: 'Choose an approval decision.' };
          return state;
        }
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        if (!currentUser || !task || !canReviewTaskAsClient(currentUser, task, state.rolePermissions)) {
          result = { ok: false, error: 'You do not have permission to review this task.' };
          return state;
        }

        if (rating) {
          const stars = Math.trunc(Number(rating.stars));
          if (status !== 'Approved' || !(stars >= 1 && stars <= 5)) {
            result = { ok: false, error: 'Choose a rating from 1 to 5 when approving.' };
            return state;
          }
        }
        const reviewNote = note?.trim() || '';
        if ([...reviewNote].length > 2000 || (status === 'Rejected' && !reviewNote)) {
          result = { ok: false, error: reviewNote ? 'Decision notes must be 2,000 characters or less.' : 'Tell the team what needs to change before sending the request.' };
          return state;
        }
        const now = new Date().toISOString();
        const event: TaskApprovalEvent = {
          id: nowId('A'),
          userId: currentUser.id,
          status,
          note: reviewNote || undefined,
          createdAt: now,
        };

        const newTasks = state.tasks.map(t => {
          if (t.id !== taskId) return t;

          const preserveCompletion = status === 'Approved' && (t.status === 'Completed' || t.isCompleted);
          const nextStatus: TaskStatus = preserveCompletion ? 'Completed' : status === 'Approved' ? 'Approved' : 'In Progress';
          // Record the decision through the canonical transition helper so review
          // metadata (reviewRequestedBy/acceptedBy/blocker) and history stay in
          // step with every other status change. The client's decision is stored
          // in approvalHistory; the internal reviewDecision is preserved because
          // recordTaskWorkTransition would otherwise stamp the client as reviewer.
          const transitioned = recordTaskWorkTransition(t, {
            ...t,
            clientApprovalStatus: status,
            status: nextStatus,
            reviewDecision: status === 'Approved' ? t.reviewDecision : undefined,
            isCompleted: preserveCompletion,
            completedAt: preserveCompletion ? t.completedAt : undefined,
            revisionCount: status === 'Rejected' ? t.revisionCount + 1 : t.revisionCount,
            approvalHistory: [...(t.approvalHistory || []), event],
            updatedAt: now,
          }, currentUser.id, now);
          return {
            ...transitioned,
            reviewDecision: status === 'Approved' ? t.reviewDecision : undefined,
            completionPercentage: preserveCompletion ? 100 : status === 'Approved' ? 80 : getTaskProgress(transitioned, state.users),
            ...(rating && status === 'Approved' ? {
              clientRating: {
                stars: Math.trunc(Number(rating.stars)) as 1 | 2 | 3 | 4 | 5,
                comment: rating.comment?.trim().slice(0, 500) || undefined,
                ratedBy: currentUser.id,
                ratedAt: now,
              },
            } : {}),
          };
        });

        const notifications: AppNotification[] = [];
        if (!shouldUseSecureSupabase()) {
          const recipients = new Set([
            ...resolveTaskUpdateRecipientIds(state.users, task, state.clients, state.projects, state.rolePermissions),
            task.assignedTo,
          ]);
          notifications.push(...taskUpdateNotifications(
            [...recipients],
            {
              title: status === 'Approved' ? 'Client Approved Task' : 'Client Requested Revision',
              message: `${currentUser.name} ${status === 'Approved' ? 'approved' : 'rejected'} "${task.title}"${reviewNote ? `: ${reviewNote}` : '.'}`,
              route: { page: 'tasks', entityId: taskId },
              iconType: status === 'Approved' ? 'success' : 'alert',
            },
            currentUser.id,
          ));
          // A one or two star rating needs a person to follow up, like the hosted workspace does.
          const ratedStars = rating ? Math.trunc(Number(rating.stars)) : undefined;
          if (status === 'Approved' && isLowClientRating(ratedStars)) {
            notifications.push(...taskUpdateNotifications(
              [...recipients].filter((id): id is string => Boolean(id)),
              {
                title: 'Low Client Rating',
                message: `"${task.title}" was approved by ${task.clientName || currentUser.name} and rated ${ratedStars}/5.`,
                route: { page: 'tasks', entityId: taskId },
                iconType: 'alert',
                category: 'feedback',
                importance: 'action',
              },
              currentUser.id,
            ));
          }
        }


        result = { ok: true };
        return {
          tasks: newTasks,
          notifications: [...notifications, ...(state.notifications || [])],
          // Hosted clients receive projected tasks; the server derives progress
          // from the complete task chain. Local workspaces derive it here.
          ...(currentUser.role === 'Client' && shouldUseSecureSupabase() ? {} : deriveServiceProgress(newTasks, state.deliverables, state.serviceCycles)),
        };
        });
        return result;
      },

      recordClientApproval: (taskId, note) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to record the client’s approval.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        const scope = { users: state.users, clients: state.clients, projects: state.projects };
        if (!currentUser || !task || !canRecordClientApproval(currentUser, task, state.rolePermissions, scope)) {
          result = { ok: false, error: 'Only the project manager can record the client’s approval for this work.' };
          return state;
        }
        const reviewNote = note.trim();
        if (!reviewNote) {
          result = { ok: false, error: 'Say how the client approved, for example by phone or message.' };
          return state;
        }
        if ([...reviewNote].length > 2000) {
          result = { ok: false, error: 'Decision notes must be 2,000 characters or less.' };
          return state;
        }
        const now = new Date().toISOString();
        const event: TaskApprovalEvent = {
          id: nowId('A'),
          userId: currentUser.id,
          status: 'Approved',
          note: reviewNote,
          createdAt: now,
          recordedForClient: true,
        };
        // The server accepts a team-recorded client approval only together with
        // final completion, so approved work is completed in the same save.
        const newTasks = state.tasks.map(t => {
          if (t.id !== taskId) return t;
          const wasCompleted = t.status === 'Completed' || t.isCompleted;
          const transitioned = recordTaskWorkTransition(t, {
            ...t,
            clientApprovalStatus: 'Approved',
            status: 'Completed',
            isCompleted: true,
            completedAt: wasCompleted ? t.completedAt || now : now,
            approvalHistory: [...(t.approvalHistory || []), event],
            updatedAt: now,
          }, currentUser.id, now);
          return { ...transitioned, reviewDecision: t.reviewDecision, completionPercentage: 100 };
        });
        const recipients = getTaskAssigneeIds(task).filter((id): id is string => Boolean(id) && id !== currentUser.id);
        const notifications: AppNotification[] = [...taskUpdateNotifications(recipients, {
          title: 'Client Approved Task',
          message: `${currentUser.name} recorded ${task.clientName || 'the client'}’s approval of "${task.title}".`,
          route: { page: 'tasks', entityId: taskId },
          iconType: 'success',
          category: 'review',
          importance: 'informational',
        }, currentUser.id)];
        result = { ok: true };
        return {
          tasks: newTasks,
          notifications: [...notifications, ...(state.notifications || [])],
          ...deriveServiceProgress(newTasks, state.deliverables, state.serviceCycles),
        };
        });
        return result;
      },

      requestRevision: (taskId, note) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to request a revision.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        const scope = { users: state.users, clients: state.clients, projects: state.projects };
        if (!currentUser || !task || !canRequestTaskRevision(currentUser, task, state.rolePermissions, scope) || !canEditTask(currentUser, task, state.rolePermissions, scope)) {
          result = { ok: false, error: 'You do not have permission to request a revision.' };
          return state;
        }
        // A revision may only withdraw work that was actually submitted for review.
        // Without this guard an unguarded call could revive a Cancelled task or push
        // a never-reviewed task into revision and corrupt its client acceptance.
        if (!['Waiting Approval', 'Approved', 'Completed'].includes(task.status)) {
          result = { ok: false, error: 'Request a revision only after work has been submitted for review.' };
          return state;
        }
        if (!task.assignedTo?.trim()) {
          result = { ok: false, error: 'Assign a responsible person before requesting a revision.' };
          return state;
        }

        const revisionComment: TaskComment | null = note?.trim()
          ? {
              id: nowId('C'),
              userId: currentUser.id,
              text: `Revision requested: ${note.trim()}`,
              createdAt: new Date().toISOString(),
              // An internal review note for the assignee, never shown to the client.
              visibility: 'internal',
            }
          : null;

        const now = new Date().toISOString();
        const newTasks = state.tasks.map(t => {
          if (t.id !== taskId) return t;

          const updated = recordTaskWorkTransition(t, {
            ...t,
            revisionCount: t.revisionCount + 1,
            clientApprovalStatus: 'Rejected' as ClientApprovalStatus,
            status: 'In Progress' as TaskStatus,
            isCompleted: false,
            completedAt: undefined,
            reviewDecision: undefined,
            reviewOverrideReason: undefined,
            comments: revisionComment ? [...(t.comments || []), revisionComment] : t.comments,
            updatedAt: now,
          }, currentUser.id, now);
          return { ...updated, completionPercentage: getTaskProgress(updated, state.users) };
        });

        queueActionFeedback(currentUser.id, `task:${taskId}:revision`, msg('task.revisionRequested'), saved => saved.tasks.some(item => item.id === taskId && item.revisionCount === task.revisionCount + 1 && item.status === 'In Progress'));

        const revisionNotification = makeNotification({
          targetUserId: task.assignedTo,
          title: 'Revision Requested',
          message: `${currentUser.name} requested a revision on "${task.title}".`,
          route: { page: 'tasks', entityId: taskId },
          iconType: 'alert'
        });

        result = { ok: true };
        return {
          tasks: newTasks,
          notifications: [
            ...(revisionNotification ? [revisionNotification] : []),
            ...(state.notifications || [])
          ],
          ...deriveServiceProgress(newTasks, state.deliverables, state.serviceCycles),
        };
        });
        return result;
      },

      addTask: (taskData) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          return '';
        }
        const currentUser = state.currentUser;
        if (!currentUser || !canCreateManualTasks(currentUser, state.rolePermissions)) return '';
        if (taskData.createdBy !== undefined && taskData.createdBy !== currentUser.id) return '';
        if (['Staff', 'HOD'].includes(currentUser.role) && !isMemberInDepartment(currentUser, taskData.department)) return '';
        const project = taskData.projectId
          ? state.projects.find(item => item.id === taskData.projectId)
          : undefined;
        if (taskData.projectId && !project) return '';
        const resolvedAssigneeId = taskData.assignedTo;
        const secondaryAssigneeId = taskData.secondaryAssigneeId?.trim() || undefined;
        if (secondaryAssigneeId && (currentUser.role !== 'Project Manager' || !resolvedAssigneeId
          || secondaryAssigneeId === resolvedAssigneeId || isTaskAssignmentLocked({ status: taskData.status, isCompleted: false })
          || !eligibleHodDelegationStaff(state.users, state.rolePermissions).some(user => user.id === secondaryAssigneeId))) return '';
        const resolvedResponsibleHodId = currentUser.role === 'Project Manager' ? undefined : taskData.responsibleHodId;
        const resolvedAssignmentState = currentUser.role === 'Project Manager' ? undefined : taskData.assignmentState;
        const assignee = resolvedAssigneeId ? state.users.find(user => user.id === resolvedAssigneeId && user.role !== 'Client') : undefined;
        if (resolvedAssigneeId && !assignee) return '';
        if (assignee && !canAssignTasksToOthers(currentUser, state.rolePermissions, undefined, { users: state.users, clients: state.clients, projects: state.projects }) && assignee.id !== currentUser.id) return '';
        if (assignee && (assignee.hasLogin === false || (currentUser.role !== 'Project Manager' && !isEligibleTaskAssignee(assignee, taskData.department)))) return '';
        // Retain compatibility for tasks inserted directly into review.
        const stageError = taskAssignmentStageError(currentUser, taskData, resolvedAssigneeId, state.users, state.rolePermissions, { allowDirectStaff: resolveTaskStatus(taskData.status, state.taskStatuses) === 'Waiting Approval' });
        if (stageError) { useToastStore.getState().addToast(stageError, 'warning'); return ''; }

        if (taskData.projectId) {
          if (isClosedProject(project)) return '';
          if (taskData.milestoneId && !(project.milestones || []).some(milestone => milestone.id === taskData.milestoneId)) return '';
          const assignableProjectIds = new Set(
            getAssignableProjects(currentUser, state.projects, state.tasks, state.rolePermissions, state.users, { clients: state.clients, projects: state.projects }).map(item => item.id)
          );
          if (!assignableProjectIds.has(taskData.projectId)) return '';
        }
        // Deliverable links are validated for every role, not only Staff/HOD.
        // Otherwise a Project Manager could attach work to another portfolio's
        // deliverable and mutate its derived status.
        if (taskData.deliverableId) {
          const serviceDeliverable = state.deliverables.find(item => item.id === taskData.deliverableId);
          const deliverableClientId = project?.clientId || taskData.clientId;
          if (deliverableLinkError(
            { id: '', clientId: deliverableClientId, deliverableId: taskData.deliverableId, serviceCycleId: taskData.serviceCycleId },
            serviceDeliverable,
            state.deliverables,
          )) return '';
          if (!canOpenServiceClient(currentUser, serviceDeliverable!.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, serviceDeliverable!.clientId)) return '';
        }

        const title = taskData.title.trim();
        const clientName = project ? project.clientName : taskData.clientName.trim();
        const clientId = project?.clientId || taskData.clientId || state.clients.find(client => normalizeClientKey(client.clientName) === normalizeClientKey(clientName))?.id;
        if (taskCompanyScopeError(state, clientName, taskData.clientId || clientId)) return '';
        if (project?.clientId && taskData.clientId && project.clientId !== taskData.clientId) return '';
        const serviceType = taskData.serviceType.trim();
        const startDate = normalizeRequiredStartDate(taskData.startDate);
        const dueDate = normalizeOptionalIsoDate(taskData.dueDate);
        const status = resolveTaskStatus(taskData.status, state.taskStatuses);

        if (!title || !clientName || !serviceType) return '';
        if (!allowedDepartments.has(taskData.department) || taskData.department === 'Client') return '';
        if (!allowedPriorities.has(taskData.priority)) return '';
        if (!status) return '';
        if (!isValidIsoDate(startDate) || (dueDate && !isValidIsoDate(dueDate))) return '';
        if (startDate && dueDate && new Date(dueDate) < new Date(startDate)) return '';

        if (state.backend.mode === 'local' && status === 'Waiting Approval' && !getDepartmentReviewers(state.users, taskData, state.rolePermissions, { clients: state.clients, projects: state.projects }).length) { useToastStore.getState().addToast(TASK_HOD_REQUIRED, 'warning'); return ''; }
        const taskId = nowId('T');
        const transitionError = taskTransitionError(currentUser, undefined, { ...taskData, assignedTo: resolvedAssigneeId || '', status, isCompleted: status === 'Completed' }, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
        if (transitionError) { useToastStore.getState().addToast(transitionError, 'warning'); return ''; }
        set((state) => {
          if (!canCreateManualTasks(state.currentUser, state.rolePermissions)) return state;

          const now = new Date().toISOString();
          const isCompleted = status === 'Completed';
          const newTask: Task = {
            ...taskData,
            brief: currentUser.role === 'Project Manager' ? sanitizeNewTaskBrief(taskData.brief, currentUser.id, now) : undefined,
            id: taskId,
            createdBy: currentUser.id,
            assignedTo: resolvedAssigneeId || '',
            secondaryAssigneeId,
            responsibleHodId: resolvedResponsibleHodId,
            // Route state belongs to the PM -> HOD -> Staff flow. Work a member
            // creates for themselves or their team carries no HOD route.
            assignmentState: resolvedAssignmentState
              || (resolvedResponsibleHodId ? resolveTaskAssignmentState(resolvedAssigneeId, resolvedResponsibleHodId, assignee) : undefined),
            assignedBy: currentUser.id,
            assignedAt: now,
            clientId,
            title,
            clientName,
            projectName: project ? project.projectName : taskData.projectName,
            serviceType,
            startDate,
            dueDate,
            status,
            isCompleted,
            completedAt: isCompleted ? now : undefined,
            revisionCount: 0,
            clientApprovalStatus: 'Pending',
            visibility: taskData.visibility || 'client-visible',
            requiresInternalApproval: getEffectiveTaskApprovalMode(taskData, state.projects) !== 'none',
            dueReminderSent: false,
            approvalHistory: [],
            workHistory: [],
            workState: status === 'Waiting Approval' ? { reviewRequestedBy: currentUser.id, reviewRequestedAt: now } : {},
            updatedAt: now,
          };
          newTask.completionPercentage = getTaskProgress(newTask, state.users);

          const tasks = [...state.tasks, newTask];
          const deliverables = taskData.deliverableId
              ? state.deliverables.map(item => item.id === taskData.deliverableId
                ? { ...item, taskIds: Array.from(new Set([...item.taskIds, taskId])), updatedAt: now }
                : item)
              : state.deliverables;
          return {
            tasks,
            ...deriveServiceProgress(tasks, deliverables, state.serviceCycles),
            notifications: [
              ...(state.backend.mode === 'local' ? localHodReviewNotifications(state.users, state.rolePermissions, undefined, newTask, currentUser.id, { clients: state.clients, projects: state.projects }) : []),
              ...(['Staff', 'HOD'].includes(currentUser.role)
                ? taskUpdateNotifications(
                    resolveTaskUpdateRecipientIds(state.users, newTask, state.clients, state.projects, state.rolePermissions)
                      .filter(id => id !== taskData.assignedTo),
                    {
                      title: 'Task Created by Staff',
                      message: `${currentUser.name} created a new task: "${title}".`,
                      route: { page: 'tasks', entityId: taskId },
                      iconType: 'task',
                    },
                    currentUser.id,
                  )
                : []),
              ...getTaskAssigneeIds(newTask).flatMap(assigneeId => {
                const notification = makeNotification({
                  targetUserId: assigneeId,
                  title: 'New Task Assigned',
                  message: `You have been assigned a new task: "${title}".`,
                  route: { page: 'tasks', entityId: taskId },
                  iconType: 'task'
                });
                return notification ? [notification] : [];
              }),
              ...(state.notifications || [])
            ]
          };
        });

        queueActionFeedback(currentUser!.id, `task:${taskId}:create`, msg('task.created', { title: taskData.title }), saved => saved.tasks.some(item => item.id === taskId && item.title === title && item.assignedTo === (resolvedAssigneeId || '')));
        return taskId;
      },

      addProject: (projectData) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          return '';
        }
        const currentUser = state.currentUser;
        if (!currentUser || !canManageProjects(currentUser, state.rolePermissions)) return '';

        const clientName = projectData.clientName.trim();
        const projectName = projectData.projectName.trim();
        const services = Array.from(new Map(
          projectData.services.map(service => [service.trim().toLowerCase(), service.trim()])
        ).values()).filter(Boolean);
        const startDate = projectData.startDate || getTodayInputDate();
        const deadline = projectData.deadline?.trim() || '';

        if (!clientName || !projectName || services.length === 0) return '';
        if (!isValidIsoDate(startDate)) return '';
        if (deadline && (!isValidIsoDate(deadline) || new Date(deadline) < new Date(startDate))) return '';
        if (!projectData.clientId) return '';
        const client = state.clients.find(item => item.id === projectData.clientId && !item.discovered);
        const visibleClientKeys = new Set(getVisibleClientNames(currentUser, state.tasks, state.projects, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects }).map(normalizeClientKey));
        if (!client || normalizeClientKey(client.clientName) !== normalizeClientKey(clientName) || (!canViewAllClients(currentUser, state.rolePermissions) && !visibleClientKeys.has(normalizeClientKey(clientName)))) return '';
        if (state.projects.some(item => {
          const sameClient = projectData.clientId && item.clientId
            ? item.clientId === projectData.clientId
            : normalizeClientKey(item.clientName) === normalizeClientKey(clientName);
          return sameClient && normalizeClientKey(item.projectName) === normalizeClientKey(projectName);
        })) return '';

        const newProject: Project = {
          ...projectData,
          clientName,
          projectName,
          services,
          startDate,
          deadline,
          projectManagerIds: isBossKoo(currentUser)
            ? Array.from(new Set((projectData.projectManagerIds || []).filter(id => state.users.some(user => user.id === id && user.role === 'Project Manager' && !isBossKoo(user)))))
            : currentUser.role === 'Project Manager' ? [currentUser.id] : [],
          hodMemberIds: Array.from(new Set((projectData.hodMemberIds || []).filter(id => state.users.some(user => user.id === id && isHodUser(user, state.rolePermissions))))),
          staffMemberIds: Array.from(new Set((projectData.staffMemberIds || []).filter(id => state.users.some(user => user.id === id && user.role === 'Staff' && !isHodUser(user, state.rolePermissions))))),
          memberResponsibilities: Object.fromEntries(Object.entries(projectData.memberResponsibilities || {})
            .filter(([id, responsibility]) => state.users.some(user => user.id === id) && typeof responsibility === 'string' && responsibility.trim())
            .map(([id, responsibility]) => [id, responsibility.trim().slice(0, 160)])),
          status: projectData.status || 'Active',
          defaultApprovalMode: projectData.defaultApprovalMode,
          includedRevisions: normalizeIncludedRevisions(projectData.includedRevisions),
          requireClearClosureChecklist: Boolean(projectData.requireClearClosureChecklist),
          milestones: projectData.milestones || [],
          createdBy: currentUser.id,
          id: nowId('P'),
          updatedAt: new Date().toISOString(),
        };
        markIntendedChange('project', newProject.id, projectName);
        set((state) => ({ projects: [...state.projects, newProject] }));
        useToastStore.getState().addToast(msg('project.created', { name: projectName }), 'success');
        return newProject.id;
      },

      updateProject: (projectId, data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const project = state.projects.find(item => item.id === projectId);
        if (!currentUser || !project || !canEditProject(currentUser, project, state.rolePermissions)) {
          return { ok: false, error: 'You do not have permission to edit this project.' };
        }
        const actorIsProjectHod = isHodUser(currentUser, state.rolePermissions)
          && isProjectAssignedToUser(currentUser, project, state.rolePermissions);
        if (data.projectManagerIds !== undefined && !isBossKoo(currentUser)) {
          return { ok: false, error: 'Only Boss Koo can change Project Manager assignments.' };
        }
        if (data.hodMemberIds !== undefined && !isBossKoo(currentUser) && currentUser.role !== 'Project Manager') {
          return { ok: false, error: 'Only Boss Koo or a Project Manager can change HOD project membership.' };
        }
        if ((data.staffMemberIds !== undefined || data.memberResponsibilities !== undefined)
          && !isBossKoo(currentUser) && currentUser.role !== 'Project Manager' && !actorIsProjectHod) {
          return { ok: false, error: 'Only Boss Koo or an assigned Project Manager can change project team membership.' };
        }
        if (actorIsProjectHod && !isBossKoo(currentUser) && currentUser.role !== 'Project Manager'
          && project.createdBy !== currentUser.id) {
          const nextClientId = data.clientId !== undefined ? data.clientId || undefined : project.clientId;
          const nextClientName = data.clientName !== undefined ? data.clientName.trim() : project.clientName;
          if (nextClientId !== project.clientId
            || normalizeClientKey(nextClientName) !== normalizeClientKey(project.clientName)) {
            return { ok: false, error: 'HODs can update project work, but not the company link.' };
          }
        }

        const clientName = data.clientName !== undefined ? data.clientName.trim() : project.clientName;
        const projectName = data.projectName !== undefined ? data.projectName.trim() : project.projectName;
        const services = data.services !== undefined
          ? Array.from(new Map(data.services.map(service => [service.trim().toLowerCase(), service.trim()])).values()).filter(Boolean)
          : project.services;
        const startDate = data.startDate || project.startDate || getTodayInputDate();
        const deadline = data.deadline !== undefined ? data.deadline.trim() : project.deadline;

        if (!clientName) return { ok: false, error: 'Company or brand name is required.' };
        if (!projectName) return { ok: false, error: 'Project name is required.' };
        if (services.length === 0) return { ok: false, error: 'Select or add at least one service.' };
        if (!isValidIsoDate(startDate)) return { ok: false, error: 'Start date must be a valid date.' };
        if (deadline && (!isValidIsoDate(deadline) || new Date(deadline) < new Date(startDate))) {
          return { ok: false, error: 'Deadline cannot be earlier than the start date.' };
        }
        const nextClientId = data.clientId !== undefined ? data.clientId : project.clientId;
        if (nextClientId) {
          const client = state.clients.find(item => item.id === nextClientId && !item.discovered);
          const clientUnchanged = nextClientId === project.clientId
            && normalizeClientKey(clientName) === normalizeClientKey(project.clientName);
          const visibleClientKeys = new Set(getVisibleClientNames(currentUser, state.tasks, state.projects, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects }).map(normalizeClientKey));
          if (!(actorIsProjectHod && clientUnchanged)
            && (!client || normalizeClientKey(client.clientName) !== normalizeClientKey(clientName) || (!canViewAllClients(currentUser, state.rolePermissions) && !visibleClientKeys.has(normalizeClientKey(clientName))))) {
            return { ok: false, error: 'You can only link this project to a company you can access.' };
          }
        }
        if (state.projects.some(item => {
          if (item.id === projectId) return false;
          const sameClient = nextClientId && item.clientId
            ? item.clientId === nextClientId
            : normalizeClientKey(item.clientName) === normalizeClientKey(clientName);
          return sameClient && normalizeClientKey(item.projectName) === normalizeClientKey(projectName);
        })) {
          return { ok: false, error: 'A project with that name already exists for this company.' };
        }

        const updatedProject: Project = {
          ...project,
          clientId: nextClientId,
          clientName,
          projectName,
          services,
          startDate,
          deadline,
          ...(data.projectManagerIds === undefined ? {} : {
            projectManagerIds: Array.from(new Set(data.projectManagerIds.filter(id => state.users.some(user => user.id === id && user.role === 'Project Manager' && !isBossKoo(user))))),
          }),
          ...(data.hodMemberIds === undefined ? {} : {
            hodMemberIds: Array.from(new Set(data.hodMemberIds.filter(id => state.users.some(user => user.id === id && isHodUser(user, state.rolePermissions))))),
          }),
          ...(data.staffMemberIds === undefined ? {} : {
            staffMemberIds: Array.from(new Set(data.staffMemberIds.filter(id => state.users.some(user => user.id === id && user.role === 'Staff' && !isHodUser(user, state.rolePermissions))))),
          }),
          ...(data.memberResponsibilities === undefined ? {} : {
            memberResponsibilities: Object.fromEntries(Object.entries(data.memberResponsibilities)
              .filter(([id, responsibility]) => state.users.some(user => user.id === id) && typeof responsibility === 'string' && responsibility.trim())
              .map(([id, responsibility]) => [id, responsibility.trim().slice(0, 160)])),
          }),
          ...(data.defaultApprovalMode === undefined ? {} : { defaultApprovalMode: data.defaultApprovalMode }),
          ...(!('includedRevisions' in data) ? {} : { includedRevisions: normalizeIncludedRevisions(data.includedRevisions) }),
          ...(data.requireClearClosureChecklist === undefined ? {} : { requireClearClosureChecklist: Boolean(data.requireClearClosureChecklist) }),
          updatedAt: new Date().toISOString(),
        };

        const identityChanged = clientName !== project.clientName || projectName !== project.projectName || updatedProject.clientId !== project.clientId;
        const linkedTasks = state.tasks.filter(task => task.projectId === projectId);
        // Task creator access does not grant Staff/HOD project-identity
        // control. Renaming a company/project rewrites every linked task, so
        // only a Project Manager/Boss or a member whose linked tasks are all
        // assigned to them may perform that broader mutation.
        const canRewriteLinkedTaskIdentity = isBossKoo(currentUser)
          || currentUser.role === 'Project Manager'
          || actorIsProjectHod
          || linkedTasks.every(task => task.assignedTo === currentUser.id);
        if (identityChanged && !canRewriteLinkedTaskIdentity) {
          return {
            ok: false,
            error: 'Only a Project Manager or Boss Koo can edit this project while it contains tasks assigned to other staff.',
          };
        }

        const now = new Date().toISOString();

        markIntendedChange('project', projectId, updatedProject.projectName);
        set(current => ({
          projects: current.projects.map(item => item.id === projectId ? updatedProject : item),
          tasks: identityChanged
            ? current.tasks.map(task => task.projectId === projectId
              ? { ...task, clientId: updatedProject.clientId, clientName, projectName, updatedAt: now }
              : task
            )
            : current.tasks,
        }));
        useToastStore.getState().addToast(msg('project.updated', { name: projectName }), 'success');
        return { ok: true };
      },

      setProjectStatus: (projectId, status, confirmWarnings = false) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const project = state.projects.find(item => item.id === projectId);
        if (!actor || !project || !canManageProjectLifecycle(actor, project)) {
          return { ok: false, error: 'Only an assigned Project Manager or Boss Koo can change the project status.' };
        }
        const currentStatus = project.status || 'Active';
        const valid = currentStatus === status
          || (currentStatus === 'Active' && status === 'Completed')
          || (currentStatus === 'Completed' && ['Active', 'Closed'].includes(status))
          || (currentStatus === 'Closed' && status === 'Active');
        if (!valid) return { ok: false, error: `Move the project through Active, Completed, and Closed in order.` };
        if (currentStatus === status) return { ok: true };
        const now = new Date().toISOString();
        const warnings = getProjectClosureWarnings(project, state.tasks, new Date(now));
        if (status === 'Closed' && hasProjectClosureWarnings(warnings) && project.requireClearClosureChecklist) {
          return { ok: false, error: 'Resolve the configured closure checklist before closing this project.' };
        }
        if (status === 'Closed' && hasProjectClosureWarnings(warnings) && !confirmWarnings) {
          return { ok: false, error: 'Confirm closure with the outstanding checklist warnings.' };
        }
        const updated: Project = {
          ...project,
          status,
          ...(status === 'Completed' ? { completedAt: now, completedBy: actor.id } : {}),
          ...(status === 'Closed' ? {
            closedAt: now,
            closedBy: actor.id,
            closureWarningsAcknowledged: hasProjectClosureWarnings(warnings),
            closureWarningSnapshot: { ...warnings, confirmedAt: now },
          } : {}),
          ...(currentStatus === 'Closed' && status === 'Active' ? {
            reopenedAt: now,
            reopenedBy: actor.id,
            closedAt: undefined,
            closedBy: undefined,
          } : {}),
          updatedAt: now,
        };
        set(current => ({ projects: current.projects.map(item => item.id === projectId ? updated : item) }));
        return { ok: true };
      },

      saveProjectMilestone: (projectId, input) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const project = state.projects.find(item => item.id === projectId);
        if (!actor || !project || !canEditProject(actor, project, state.rolePermissions)) return { ok: false, error: 'You cannot manage milestones for this project.' };
        if (isClosedProject(project)) return { ok: false, error: 'Reopen the project before changing milestones.' };
        const name = input.name.trim();
        if (!name) return { ok: false, error: 'Milestone name is required.' };
        if (!isValidIsoDate(input.targetDate)) return { ok: false, error: 'Choose a valid milestone target date.' };
        if (input.responsiblePersonId && !state.users.some(user => user.id === input.responsiblePersonId)) return { ok: false, error: 'Choose a valid responsible person.' };
        const now = new Date().toISOString();
        const id = input.id || makeMilestoneId();
        const existing = (project.milestones || []).find(item => item.id === id);
        const milestone: ProjectMilestone = {
          id,
          name: name.slice(0, 160),
          description: input.description?.trim().slice(0, 2000) || undefined,
          targetDate: input.targetDate,
          responsiblePersonId: input.responsiblePersonId || undefined,
          status: input.status,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        };
        set(current => ({ projects: current.projects.map(item => item.id === projectId ? {
          ...item,
          milestones: existing
            ? (item.milestones || []).map(value => value.id === id ? milestone : value)
            : [...(item.milestones || []), milestone],
          updatedAt: now,
        } : item) }));
        return { ok: true, id };
      },

      deleteProjectMilestone: (projectId, milestoneId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const project = state.projects.find(item => item.id === projectId);
        if (!actor || !project || !canEditProject(actor, project, state.rolePermissions)) return { ok: false, error: 'You cannot manage milestones for this project.' };
        if (isClosedProject(project)) return { ok: false, error: 'Reopen the project before changing milestones.' };
        if (state.tasks.some(task => task.projectId === projectId && task.milestoneId === milestoneId)) return { ok: false, error: 'Unlink related tasks before deleting this milestone.' };
        set(current => ({ projects: current.projects.map(item => item.id === projectId
          ? { ...item, milestones: (item.milestones || []).filter(milestone => milestone.id !== milestoneId), updatedAt: new Date().toISOString() }
          : item) }));
        return { ok: true };
      },

      deleteProject: (projectId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const project = state.projects.find(item => item.id === projectId);
        if (!currentUser || !project || !canDeleteProject(currentUser, project, state.rolePermissions)) {
          return { ok: false, error: 'You do not have permission to delete this project.' };
        }
        const blocker = projectDeletionBlocker(currentUser, project, state.tasks, isHodUser(currentUser, state.rolePermissions));
        if (blocker) return { ok: false, error: blocker };

        markIntendedChange('project', projectId, project.projectName);
        set(current => ({
          projects: current.projects.filter(item => item.id !== projectId),
          tasks: current.tasks.map(task => task.projectId === projectId
            ? { ...task, projectId: undefined, projectName: undefined, updatedAt: new Date().toISOString() }
            : task
          ),
        }));
        return { ok: true };
      },

      createClientProfile: (data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        if (!canCreateClientProfiles(currentUser, state.rolePermissions)) {
          return { ok: false, error: 'You need permission to add companies.' };
        }

        const name = data.clientName.trim();
        if (!name) return { ok: false, error: 'Company name is required.' };
        if (name.length > 240) return { ok: false, error: 'Company name must be 240 characters or less.' };
        if (state.clients.some(client => !client.discovered && normalizeClientKey(client.clientName) === normalizeClientKey(name))) {
          return { ok: false, error: 'This company already exists in the Companies database.' };
        }
        if (data.email?.trim() && !profileEmailPattern.test(data.email.trim())) {
          return { ok: false, error: 'Enter a valid email address.' };
        }
        if (data.phone?.trim() && !PHONE_PATTERN.test(data.phone.trim())) {
          return { ok: false, error: 'Enter a valid phone number.' };
        }
        const website = data.website?.trim() ? safeHttpsUrl(data.website) : undefined;
        const facebookPage = data.facebookPage?.trim() ? safeHttpsUrl(data.facebookPage) : undefined;
        if (data.website?.trim() && !website) return { ok: false, error: 'Website must be a valid HTTPS URL.' };
        if (data.facebookPage?.trim() && !facebookPage) return { ok: false, error: 'Facebook page must be a valid HTTPS URL.' };
        const clientSince = data.clientSince?.trim() || undefined;
        if (clientSince && !isValidIsoDate(clientSince)) return { ok: false, error: 'Choose a valid client since date.' };

        const now = new Date().toISOString();
        const client: ClientProfile = {
          id: nowId('CL'),
          clientName: name,
          createdBy: currentUser.id,
          clientSince,
          contactPerson: cleanProfileText(data.contactPerson, 160),
          email: cleanProfileText(data.email, 320),
          phone: cleanProfileText(data.phone, 80),
          address: cleanProfileText(data.address, 1000),
          website,
          facebookPage,
          notes: cleanProfileText(data.notes, 5000),
          createdAt: now,
          updatedAt: now,
        };
        set(current => ({ clients: [...current.clients, client] }));
        queueActionFeedback(currentUser.id, `company:${client.id}:create`, msg('client.companyAdded', { name }), saved => saved.clients.some(item => item.id === client.id && item.clientName === name));
        return { ok: true, id: client.id };
      },

      upsertClientProfile: (clientName, data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        if (!canEditClientProfile(currentUser, clientName, state.tasks, state.rolePermissions, state.clients)) {
          return { ok: false, error: 'You need Manage assigned clients permission and a direct task assignment to edit this client.' };
        }

        const name = clientName.trim();
        if (!name) return { ok: false, error: 'Company name is required.' };
        if (name.length > 240) return { ok: false, error: 'Company name must be 240 characters or less.' };

        const website = data.website?.trim() ? safeHttpsUrl(data.website) : undefined;
        const facebookPage = data.facebookPage?.trim() ? safeHttpsUrl(data.facebookPage) : undefined;
        if (data.website?.trim() && !website) return { ok: false, error: 'Website must be a valid HTTPS URL.' };
        if (data.facebookPage?.trim() && !facebookPage) return { ok: false, error: 'Facebook page must be a valid HTTPS URL.' };

        const existing = state.clients.find(client => normalizeClientKey(client.clientName) === normalizeClientKey(name));
        const clientSince = data.clientSince !== undefined ? (data.clientSince.trim() || undefined) : existing?.clientSince;
        if (clientSince && !isValidIsoDate(clientSince)) return { ok: false, error: 'Choose a valid client since date.' };
        const now = new Date().toISOString();
        const profile: ClientProfile = {
          id: existing?.id || nowId('CL'),
          clientName: existing?.clientName || name,
          createdBy: existing?.createdBy || currentUser?.id,
          clientSince,
          contactPerson: cleanProfileText(data.contactPerson, 160),
          email: cleanProfileText(data.email, 320),
          phone: cleanProfileText(data.phone, 80),
          address: cleanProfileText(data.address, 1000),
          website,
          facebookPage,
          notes: cleanProfileText(data.notes, 5000),
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        };

        markIntendedChange('client', profile.id, profile.clientName);
        set((current) => ({
          clients: existing
            ? current.clients.map(client => client.id === existing.id ? profile : client)
            : [...current.clients, profile],
        }));

        return { ok: true, id: profile.id };
      },

      renameClient: (oldClientName, newClientName) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const oldName = oldClientName.trim();
        const nextName = newClientName.trim();
        const oldKey = normalizeClientKey(oldName);
        const nextKey = normalizeClientKey(nextName);

        if (!oldName) return { ok: false, error: 'Choose a company to rename.' };
        if (!nextName) return { ok: false, error: 'New company name is required.' };
        if (nextName.length > 240) return { ok: false, error: 'Company name must be 240 characters or less.' };
        if (oldKey === nextKey) return { ok: false, error: 'New company name must be different.' };
        if (!canRenameClient(currentUser, oldName, state.clients)) {
          return { ok: false, error: 'Only Project Managers can rename their own companies.' };
        }

        const duplicateExists = [
          ...state.clients.map(client => client.clientName),
          ...state.tasks.map(task => task.clientName),
          ...state.projects.map(project => project.clientName),
          ...state.users.filter(user => user.role === 'Client').map(user => user.companyName || ''),
        ].some(name => normalizeClientKey(name) === nextKey);
        if (duplicateExists) {
          return { ok: false, error: 'Another company already uses that name.' };
        }

        const hasOldClient = [
          ...state.clients.map(client => client.clientName),
          ...state.tasks.map(task => task.clientName),
          ...state.projects.map(project => project.clientName),
          ...state.users.filter(user => user.role === 'Client').map(user => user.companyName || ''),
        ].some(name => normalizeClientKey(name) === oldKey);
        if (!hasOldClient) return { ok: false, error: 'Company was not found.' };

        const now = new Date().toISOString();
        const renamedProjectIds = new Set(
          state.projects
            .filter(project => normalizeClientKey(project.clientName) === oldKey)
            .map(project => project.id)
        );

        state.clients.filter(client => normalizeClientKey(client.clientName) === oldKey).forEach(client => markIntendedChange('client', client.id, client.clientName));
        set((current) => ({
          clients: current.clients.map(client => (
            normalizeClientKey(client.clientName) === oldKey
              ? { ...client, clientName: nextName, updatedAt: now }
              : client
          )),
          tasks: current.tasks.map(task => {
            const matchesClient = normalizeClientKey(task.clientName) === oldKey;
            const matchesRenamedProject = Boolean(task.projectId && renamedProjectIds.has(task.projectId));
            if (!matchesClient && !matchesRenamedProject) return task;
            const legacyProjectName = normalizeClientKey(task.projectName) === oldKey;

            return {
              ...task,
              clientName: nextName,
              projectName: matchesRenamedProject && legacyProjectName
                ? nextName
                : task.projectName,
              updatedAt: now,
            };
          }),
          projects: current.projects.map(project => (
            normalizeClientKey(project.clientName) === oldKey
              ? { ...project, clientName: nextName, projectName: normalizeClientKey(project.projectName) === oldKey ? nextName : project.projectName, updatedAt: now }
              : project
          )),
          users: current.users.map(user => (
            user.role === 'Client' && normalizeClientKey(user.companyName) === oldKey
              ? { ...user, companyName: nextName, updatedAt: now }
              : user
          )),
          currentUser: current.currentUser?.role === 'Client' && normalizeClientKey(current.currentUser.companyName) === oldKey
            ? { ...current.currentUser, companyName: nextName, updatedAt: now }
            : current.currentUser,
          notifications: current.notifications.map(notification => (
            normalizeClientKey(notification.targetClient) === oldKey
              ? { ...notification, targetClient: nextName }
              : notification
          )),
          clientPlans: current.clientPlans.map(item => item.clientId && normalizeClientKey(item.clientName) === oldKey ? { ...item, clientName: nextName, updatedAt: now } : item),
          serviceCycles: current.serviceCycles.map(item => normalizeClientKey(item.clientName) === oldKey ? { ...item, clientName: nextName, updatedAt: now } : item),
          deliverables: current.deliverables.map(item => normalizeClientKey(item.clientName) === oldKey ? { ...item, clientName: nextName, updatedAt: now } : item),
          cycleComments: current.cycleComments.map(item => normalizeClientKey(item.clientName) === oldKey ? { ...item, clientName: nextName, updatedAt: now } : item),
        }));

        return { ok: true };
      },

      assignClientOwner: (clientId, ownerId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const client = state.clients.find(item => item.id === clientId);
        if (!canCreateUsers(currentUser, state.rolePermissions)) {
          if (!client || !canHandOverClientProfile(currentUser, client)) {
            return { ok: false, error: 'Only Boss Koo or the company owner can change its owner.' };
          }
          // An owning Project Manager can only pass the company to another Project Manager.
          if (!isClientHandoverTarget(state.users.find(user => user.id === ownerId), client.createdBy)) {
            return { ok: false, error: 'Choose another Project Manager as the new owner.' };
          }
        }
        if (!client) return { ok: false, error: 'Company not found.' };
        const nextOwner = ownerId || undefined;
        if (nextOwner) {
          const owner = state.users.find(user => user.id === nextOwner);
          if (!owner || (owner.role !== 'Project Manager' && !isHodUser(owner, state.rolePermissions))) {
            return { ok: false, error: 'Choose a Project Manager or HOD as the owner.' };
          }
        }
        if ((client.createdBy || undefined) === nextOwner) return { ok: true };
        const now = new Date().toISOString();
        const previousOwner = client.createdBy;
        // A company's projects follow its owner: the previous owner's seat as Project
        // Manager passes to the new owner, so the new owner sees the projects too.
        // Other Project Managers on the project keep their seats.
        // Only another Project Manager can hold the seat; an HOD owner leaves the projects as they are.
        const seatReceiver = nextOwner ? state.users.find(user => user.id === nextOwner) : undefined;
        const handsSeat = (project: Project) => Boolean(seatReceiver && isClientHandoverTarget(seatReceiver, previousOwner) && previousOwner)
          && (project.clientId ? project.clientId === clientId : normalizeClientKey(project.clientName) === normalizeClientKey(client.clientName))
          && Boolean(project.projectManagerIds?.includes(previousOwner as string));
        markIntendedChange('client', clientId, client.clientName);
        state.projects.filter(handsSeat).forEach(project => markIntendedChange('project', project.id, project.projectName));
        set(current => ({
          clients: current.clients.map(item => item.id === clientId
            ? { ...item, createdBy: nextOwner, updatedAt: now }
            : item),
          projects: current.projects.map(project => handsSeat(project)
            ? {
              ...project,
              projectManagerIds: Array.from(new Set((project.projectManagerIds || []).map(id => id === previousOwner ? nextOwner as string : id))),
              updatedAt: now,
            }
            : project),
        }));
        return { ok: true };
      },

      deleteClientProfile: (clientId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const client = state.clients.find(c => c.id === clientId);
        if (!client) return { ok: false, error: 'Company not found.' };
        if (!canDeleteClientProfile(currentUser, client.clientName, state.clients, state.rolePermissions, state.tasks, clientId)) {
          return { ok: false, error: 'You need permission to delete this company.' };
        }

        const clientKey = normalizeClientKey(client.clientName);
        // Matching by name must never widen a delete: a row that carries a
        // different clientId belongs to another company even if the name matches
        // (duplicate company names are allowed). Only fall back to the name for
        // legacy rows that have no clientId at all.
        const belongsToClient = (item: { clientId?: string; clientName?: string }) => (
          item.clientId ? item.clientId === clientId
            : Boolean(item.clientName) && normalizeClientKey(item.clientName) === clientKey
        );
        // A Client portal account points at this company. Removing the company
        // without clearing the account leaves a ghost login bound to a company
        // that no longer exists.
        const removedClientUserIds = new Set(
          state.users.filter(user => user.role === 'Client' && normalizeClientKey(user.companyName) === clientKey).map(user => user.id)
        );

        markIntendedChange('client', clientId, client.clientName);
        set(current => ({
          clients: current.clients.filter(c => c.id !== clientId),
          deletedClientIds: Array.from(new Set([...(current.deletedClientIds || []), clientId])),
          users: current.users.filter(user => !removedClientUserIds.has(user.id)),
          deletedUserIds: Array.from(new Set([...(current.deletedUserIds || []), ...removedClientUserIds])),
          projects: current.projects.filter(item => !belongsToClient(item)),
          tasks: current.tasks.filter(item => !belongsToClient(item)),
          notifications: current.notifications.filter(item => normalizeClientKey(item.targetClient) !== clientKey
            && !(Boolean(item.targetUserId) && removedClientUserIds.has(item.targetUserId as string))),
          clientPlans: current.clientPlans.filter(item => item.clientId !== clientId),
          serviceCycles: current.serviceCycles.filter(item => item.clientId !== clientId),
          deliverables: current.deliverables.filter(item => item.clientId !== clientId),
          cycleComments: current.cycleComments.filter(item => item.clientId !== clientId),
          servicePricingSnapshots: current.servicePricingSnapshots.filter(item => item.clientId !== clientId),
        }));

        return { ok: true };
      },

      saveServicePackage: (data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canManageServiceCatalog(state.currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Project Managers or Boss Koo can manage service packages.' };
        }
        const name = data.name.trim().slice(0, 160);
        if (!name) return { ok: false, error: 'Package name is required.' };
        const serviceItems = data.serviceItems.map(item => ({
          ...item,
          id: item.id || nowId('SI'),
          name: item.name.trim().slice(0, 160),
          platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
          unit: item.unit.trim().slice(0, 80) || 'item',
          quantity: Math.max(1, Math.trunc(item.quantity)),
          unitPriceMinor: Math.max(0, Math.trunc(item.unitPriceMinor)),
          description: cleanProfileText(item.description, 2000),
          workflow: item.workflow ? {
            ...item.workflow,
            steps: item.workflow.steps.map(step => ({ ...step })).sort((left, right) => left.order - right.order),
          } : undefined,
        })).filter(item => item.name);
        if (serviceItems.length === 0) return { ok: false, error: 'Add at least one service item.' };
        if (serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'A package can generate at most 400 deliverables per cycle.' };
        const existing = data.id ? state.servicePackages.find(item => item.id === data.id) : undefined;
        if (data.id && !existing) return { ok: false, error: 'Package not found.' };
        const now = new Date().toISOString();
        const item: ServicePackage = {
          id: existing?.id || nowId('PKG'),
          name,
          description: cleanProfileText(data.description, 2000),
          revision: existing ? existing.revision + 1 : 1,
          currency: 'MYR',
          serviceItems,
          discountType: data.discountType,
          discountValue: Math.max(0, Math.trunc(data.discountValue)),
          taxRateBps: Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps))),
          isActive: data.isActive,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        };
        set(current => ({
          servicePackages: existing
            ? current.servicePackages.map(pkg => pkg.id === existing.id ? item : pkg)
            : [...current.servicePackages, item],
        }));
        return { ok: true, id: item.id };
      },

      saveWorkflowTemplate: (data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canManageTaskTemplates(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot manage task workflow templates.' };
        const name = data.name.trim().slice(0, 160);
        if (!name) return { ok: false, error: 'Template name is required.' };
        const steps = data.steps
          .map((step, index) => ({
            ...step,
            id: step.id || nowId('WFS'),
            order: index + 1,
            title: step.title.trim().slice(0, 160),
            description: cleanProfileText(step.description, 2000),
            dueOffsetDays: step.dueOffsetDays === undefined ? undefined : Math.max(0, Math.min(365, Math.trunc(step.dueOffsetDays))),
            clientVisible: Boolean(step.clientVisible),
            required: step.required !== false,
          }))
          .filter(step => step.title)
          .slice(0, 50);
        if (!steps.length) return { ok: false, error: 'Add at least one workflow step.' };
        if (steps.some(step => !allowedDepartments.has(step.department))) return { ok: false, error: 'Every workflow step needs a valid department.' };
        const existing = data.id ? state.serviceWorkflowTemplates.find(item => item.id === data.id) : undefined;
        if (data.id && !existing) return { ok: false, error: 'Workflow template not found.' };
        const now = new Date().toISOString();
        const item: ServiceWorkflowTemplate = {
          id: existing?.id || nowId('SWT'),
          name,
          description: cleanProfileText(data.description, 2000),
          serviceTypes: data.serviceTypes.map(value => value.trim()).filter(Boolean).slice(0, 30),
          revision: existing ? existing.revision + 1 : 1,
          isActive: data.isActive,
          steps,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        };
        set(current => ({
          serviceWorkflowTemplates: existing
            ? current.serviceWorkflowTemplates.map(template => template.id === existing.id ? item : template)
            : [...current.serviceWorkflowTemplates, item],
        }));
        return { ok: true, id: item.id };
      },

      deleteServicePackage: (id) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canManageServiceCatalog(state.currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Project Managers or Boss Koo can manage service packages.' };
        }
        const existing = state.servicePackages.find(item => item.id === id);
        if (!existing) return { ok: false, error: 'Package not found.' };
        set(current => ({
          servicePackages: current.servicePackages.filter(item => item.id !== id),
        }));
        return { ok: true };
      },

      deleteWorkflowTemplate: (id) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canManageTaskTemplates(state.currentUser, state.rolePermissions)) {
          return { ok: false, error: 'You cannot manage task workflow templates.' };
        }
        const existing = state.serviceWorkflowTemplates.find(item => item.id === id);
        if (!existing) return { ok: false, error: 'Workflow template not found.' };
        const frozenWorkflows = [
          ...state.servicePackages.flatMap(pkg => pkg.serviceItems.map(item => item.workflow)),
          ...state.clientPlans.flatMap(plan => plan.serviceItems.map(item => item.workflow)),
          ...state.serviceCycles.flatMap(cycle => cycle.serviceItems.map(item => item.workflow)),
        ];
        const referenced = frozenWorkflows.some(workflow => workflow?.templateId === id);
        if (referenced) {
          return { ok: false, error: 'This workflow is frozen into existing packages or plans. Deactivate it instead of deleting.' };
        }
        set(current => ({
          serviceWorkflowTemplates: current.serviceWorkflowTemplates.filter(item => item.id !== id),
        }));
        return { ok: true };
      },

      createClientWithPlan: (data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot create client plans.' };
        const clientName = data.clientName.trim().slice(0, 240);
        if (!clientName) return { ok: false, error: 'Company name is required.' };
        if (state.clients.some(client => !client.discovered && normalizeClientKey(client.clientName) === normalizeClientKey(clientName))) {
          return { ok: false, error: 'This company already exists. Open its workspace to add a plan.' };
        }
        const serviceItems = data.serviceItems.map(item => ({
          ...item,
          id: item.id || nowId('SI'),
          name: item.name.trim().slice(0, 160),
          platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
          unit: item.unit.trim().slice(0, 80) || 'item',
          quantity: Math.max(1, Math.trunc(item.quantity)),
          unitPriceMinor: Math.max(0, Math.trunc(item.unitPriceMinor)),
          description: cleanProfileText(item.description, 2000),
          workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
        })).filter(item => item.name);
        if (!serviceItems.length) return { ok: false, error: 'Add at least one service item.' };
        if (serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'A plan can generate at most 400 deliverables per cycle.' };
        if (!isValidIsoDate(data.startDate)) return { ok: false, error: 'Choose a valid service start date.' };
        const now = new Date().toISOString();
        const clientId = nowId('CL');
        const planId = nowId('PLN');
        const client: ClientProfile = {
          id: clientId,
          clientName,
          createdBy: actor?.id,
          contactPerson: cleanProfileText(data.contactPerson, 160),
          email: cleanProfileText(data.email, 320),
          phone: cleanProfileText(data.phone, 80),
          address: cleanProfileText(data.address, 1000),
          website: data.website?.trim() ? safeHttpsUrl(data.website) || undefined : undefined,
          facebookPage: data.facebookPage?.trim() ? safeHttpsUrl(data.facebookPage) || undefined : undefined,
          notes: cleanProfileText(data.notes, 5000),
          createdAt: now,
          updatedAt: now,
        };
        const plan: ClientServicePlan = {
          id: planId,
          clientId,
          clientName,
          name: data.planName.trim().slice(0, 160) || `${clientName} Service Plan`,
          origin: data.origin,
          sourcePackageId: data.sourcePackageId,
          sourcePackageRevision: data.sourcePackageRevision,
          revision: 1,
          status: 'Draft',
          currency: 'MYR',
          serviceItems,
          discountType: data.discountType,
          discountValue: Math.max(0, Math.trunc(data.discountValue)),
          taxRateBps: Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps))),
          startDate: data.startDate,
          billingDay: Math.min(31, Math.max(1, Math.trunc(data.billingDay))),
          contractEndDate: data.contractEndDate && isValidIsoDate(data.contractEndDate) ? data.contractEndDate : undefined,
          createdBy: actor.id,
          createdAt: now,
          updatedAt: now,
        };
        const pricing = makePricingSnapshot({
          id: nowId('PRICE'), clientId, parentType: 'client_plan', parentId: planId, items: serviceItems,
          discountType: plan.discountType, discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
        });
        markIntendedChange('client', client.id, client.clientName);
        set(current => ({
          clients: [...current.clients, client],
          clientPlans: [...current.clientPlans, plan],
          servicePricingSnapshots: [...current.servicePricingSnapshots, pricing],
        }));
        useToastStore.getState().addToast(msg('plan.draftCreated', { name: clientName }), 'success');
        return { ok: true, clientId, planId };
      },

      createClientPlan: (clientId, data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot create client plans.' };
        const client = state.clients.find(item => item.id === clientId);
        if (!client) return { ok: false, error: 'Choose an existing company before creating a plan.' };
        if (!isServiceClientInScope(state, client.id)) return { ok: false, error: serviceClientScopeError };

        const serviceItems = data.serviceItems.map(item => ({
          ...item,
          id: item.id || nowId('SI'),
          name: item.name.trim().slice(0, 160),
          platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
          unit: item.unit.trim().slice(0, 80) || 'item',
          quantity: Math.max(1, Math.trunc(item.quantity)),
          unitPriceMinor: Math.max(0, Math.trunc(item.unitPriceMinor)),
          description: cleanProfileText(item.description, 2000),
          workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
        })).filter(item => item.name);
        if (!serviceItems.length) return { ok: false, error: 'Add at least one service item.' };
        if (serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'A plan can generate at most 400 deliverables per cycle.' };
        if (!isValidIsoDate(data.startDate)) return { ok: false, error: 'Choose a valid service start date.' };

        const now = new Date().toISOString();
        const planId = nowId('PLN');
        const plan: ClientServicePlan = {
          id: planId,
          clientId,
          clientName: client.clientName,
          name: data.planName.trim().slice(0, 160) || `${client.clientName} Service Plan`,
          origin: data.origin,
          sourcePackageId: data.sourcePackageId,
          sourcePackageRevision: data.sourcePackageRevision,
          revision: 1,
          status: 'Draft',
          currency: 'MYR',
          serviceItems,
          discountType: data.discountType,
          discountValue: Math.max(0, Math.trunc(data.discountValue)),
          taxRateBps: Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps))),
          startDate: data.startDate,
          billingDay: Math.min(31, Math.max(1, Math.trunc(data.billingDay))),
          contractEndDate: data.contractEndDate && isValidIsoDate(data.contractEndDate) ? data.contractEndDate : undefined,
          createdBy: actor.id,
          createdAt: now,
          updatedAt: now,
        };
        const pricing = makePricingSnapshot({
          id: nowId('PRICE'), clientId, parentType: 'client_plan', parentId: planId, items: serviceItems,
          discountType: plan.discountType, discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
        });
        set(current => ({
          clientPlans: [...current.clientPlans, plan],
          servicePricingSnapshots: [...current.servicePricingSnapshots, pricing],
        }));
        useToastStore.getState().addToast(msg('plan.createdForClient', { name: client.clientName }), 'success');
        return { ok: true, planId };
      },

      recordServiceCyclePayment: (cycleId, amountMinor, paymentDate) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const cycle = state.serviceCycles.find(item => item.id === cycleId);
        if (!actor || actor.role === 'Client' || !cycle || !canManageServiceCycles(actor, state.rolePermissions) || !canViewServicePrices(actor, state.rolePermissions) || !isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: 'You cannot record payments for this client.' };
        if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return { ok: false, error: 'Enter a positive amount in MYR.' };
        if (!isValidIsoDate(paymentDate) || paymentDate > getBillingToday()) return { ok: false, error: 'Choose a payment date that is not in the future.' };
        const summary = cyclePaymentSummary(cycle, state.servicePricingSnapshots, state.serviceCyclePayments);
        if (amountMinor > summary.remaining) return { ok: false, error: 'The amount exceeds the remaining balance.' };
        const id = nowId('PAY');
        set({ serviceCyclePayments: [...state.serviceCyclePayments, { id, cycleId, clientId: cycle.clientId, amountMinor, paymentDate, createdBy: actor.id, createdAt: new Date().toISOString() }] });
        return { ok: true, id };
      },
      voidServiceCyclePayment: (paymentId, reason) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const receipt = state.serviceCyclePayments.find(item => item.id === paymentId);
        if (!actor || actor.role === 'Client' || !receipt || !canManageServiceCycles(actor, state.rolePermissions) || !canViewServicePrices(actor, state.rolePermissions) || !isServiceClientInScope(state, receipt.clientId)) return { ok: false, error: 'You cannot record payments for this client.' };
        if (receipt.voidedAt) return { ok: false, error: 'This receipt has already been voided.' };
        if (!reason.trim()) return { ok: false, error: 'Enter a reason for voiding this receipt.' };
        set({ serviceCyclePayments: state.serviceCyclePayments.map(item => item.id === paymentId ? { ...item, voidedAt: new Date().toISOString(), voidedBy: actor.id, voidReason: reason.trim().slice(0, 1000) } : item) });
        return { ok: true };
      },
      createClientPlanRevision: (planId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canManageClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot revise client plans.' };
        const source = state.clientPlans.find(item => item.id === planId);
        if (!source || !['Active', 'Paused', 'Ended'].includes(source.status)) return { ok: false, error: 'Only a running, paused or ended plan can be renewed.' };
        if (!isServiceClientInScope(state, source.clientId)) return { ok: false, error: serviceClientScopeError };
        const pending = state.clientPlans.find(item => item.supersedesPlanId === source.id && item.status === 'Draft');
        if (pending) return { ok: true, planId: pending.id };
        const now = new Date().toISOString();
        const nextPlanId = nowId('PLN');
        const revision = Math.max(0, ...state.clientPlans.filter(item => item.clientId === source.clientId).map(item => item.revision)) + 1;
        const latestCycle = state.serviceCycles
          .filter(cycle => cycle.clientId === source.clientId && cycle.planId === source.id)
          .sort((left, right) => right.periodStart.localeCompare(left.periodStart))[0];
        const effectiveFromCycleStart = source.nextCycleStart
          || (latestCycle ? nextBillingDate(latestCycle.periodStart, source.billingDay) : undefined)
          || nextBillingDate(getBillingToday(), source.billingDay);
        const nextPlan: ClientServicePlan = {
          ...source,
          id: nextPlanId,
          version: undefined,
          revision,
          status: 'Draft',
          supersedesPlanId: source.id,
          effectiveFromCycleStart,
          revisionScheduleStatus: 'draft',
          startDate: effectiveFromCycleStart,
          nextCycleStart: undefined,
          localDateActivity: undefined,
          serviceItems: source.serviceItems.map(item => ({
            ...item,
            platforms: [...item.platforms],
            workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
          })),
          createdBy: state.currentUser!.id,
          createdAt: now,
          updatedAt: now,
        };
        const sourcePricing = state.servicePricingSnapshots.find(item => item.parentId === source.id);
        const pricing = makePricingSnapshot({
          id: nowId('PRICE'), clientId: source.clientId, parentType: 'client_plan', parentId: nextPlanId,
          items: nextPlan.serviceItems, discountType: sourcePricing?.discountType || source.discountType,
          discountValue: sourcePricing?.discountValue ?? source.discountValue,
          taxRateBps: sourcePricing?.taxRateBps ?? source.taxRateBps, now,
        });
        set(current => ({
          clientPlans: [...current.clientPlans, nextPlan],
          servicePricingSnapshots: canViewServicePrices(state.currentUser, state.rolePermissions) ? [...current.servicePricingSnapshots, pricing] : current.servicePricingSnapshots,
        }));
        return { ok: true, planId: nextPlanId };
      },

      scheduleClientPlanRevision: (planId, effectiveDate, expectedVersion) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!canManageClientPlans(state.currentUser, state.rolePermissions) || !plan || !isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        if (plan.status !== 'Draft' || !plan.supersedesPlanId) return { ok: false, error: 'Only a draft revision can be scheduled.' };
        if (expectedVersion !== undefined && plan.version !== expectedVersion) return { ok: false, error: 'This revision changed elsewhere. Review the saved revision before saving.' };
        const source = state.clientPlans.find(item => item.id === plan.supersedesPlanId && item.clientId === plan.clientId);
        if (!source || source.status !== 'Active') return { ok: false, error: 'Resume the active plan before scheduling a revision.' };
        // The chosen start date counts only while it is still a valid boundary; a
        // date that has passed rolls forward to the next one (see resolveRevisionStart).
        const next = resolveRevisionStart(source, plan.startDate, getBillingToday(), earliestRevisionStart(source, state.serviceCycles, getBillingToday()));
        if (next !== effectiveDate) return { ok: false, error: 'The billing date changed. Refresh and review the next cycle before scheduling.' };
        const error = validateRevisionItems(plan.serviceItems);
        if (error) return { ok: false, error };
        set({ clientPlans: state.clientPlans.map(item => item.id === plan.id ? { ...item, revisionScheduleStatus: 'scheduled', startDate: next, effectiveFromCycleStart: next, updatedAt: new Date().toISOString() } : item) });
        return { ok: true };
      },

      returnClientPlanRevisionToDraft: (planId, expectedVersion) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!canManageClientPlans(state.currentUser, state.rolePermissions) || !plan || !isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        if (plan.status !== 'Draft' || !plan.supersedesPlanId) return { ok: false, error: 'This revision is already in use. Create a new revision for next month.' };
        if (expectedVersion !== undefined && plan.version !== expectedVersion) return { ok: false, error: 'This revision changed elsewhere. Review the saved revision before saving.' };
        set({ clientPlans: state.clientPlans.map(item => item.id === plan.id ? { ...item, revisionScheduleStatus: 'draft', updatedAt: new Date().toISOString() } : item) });
        return { ok: true };
      },

      updateDraftClientPlan: (planId, data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canManageClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot edit client plans.' };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!plan || plan.status !== 'Draft') return { ok: false, error: 'Only draft plans can be edited.' };
        if (plan.revisionScheduleStatus === 'scheduled') return { ok: false, error: 'Return this scheduled plan to draft before editing.' };
        const itemError = validateRevisionItems(data.serviceItems || plan.serviceItems);
        if (itemError) return { ok: false, error: itemError };
        if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        const mayEditPrices = canViewServicePrices(state.currentUser, state.rolePermissions);
        const serviceItems = (data.serviceItems || plan.serviceItems).map(item => ({
          ...item,
          name: item.name.trim().slice(0, 160),
          platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
          unit: item.unit.trim().slice(0, 80) || 'item',
          quantity: Math.max(1, Math.trunc(item.quantity)),
          unitPriceMinor: mayEditPrices ? Math.max(0, Math.trunc(item.unitPriceMinor))
            : plan.serviceItems.find(saved => saved.id === item.id)?.unitPriceMinor ?? 0,
          workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
        })).filter(item => item.name);
        if (!serviceItems.length || serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'Draft plans need 1–400 deliverable slots.' };
        const nextStartDate = data.startDate !== undefined
          ? (isValidIsoDate(data.startDate) ? data.startDate : plan.startDate)
          : plan.startDate;
        if (plan.supersedesPlanId && nextStartDate !== plan.startDate) {
          const revisionSource = state.clientPlans.find(item => item.id === plan.supersedesPlanId && item.clientId === plan.clientId);
          // Any date from the day after the running month began is allowed, with
          // no upper limit. Only dates before that would overlap earlier months.
          if (revisionSource?.status === 'Active' && !isLaterRevisionStart(revisionSource, nextStartDate, getBillingToday())
            && !isEarlyRevisionStart(revisionSource, nextStartDate, getBillingToday(), earliestRevisionStart(revisionSource, state.serviceCycles, getBillingToday()))) {
            return { ok: false, error: 'Start date is too early. Pick a date inside the current month or later.' };
          }
        }
        const nextBillingDay = data.billingDay !== undefined
          ? Math.min(31, Math.max(1, Math.trunc(data.billingDay)))
          : plan.billingDay;
        // Only change the contract end when the caller supplies the field; an
        // omitted key preserves the stored value. Callers clear it by passing ''.
        const nextContractEnd = data.contractEndDate !== undefined
          ? (data.contractEndDate && isValidIsoDate(data.contractEndDate) ? data.contractEndDate : undefined)
          : plan.contractEndDate;
        const contractStartDate = getPlanContractStartDate({ ...plan, startDate: nextStartDate }, state.clientPlans);
        if (nextContractEnd && nextContractEnd < contractStartDate) return { ok: false, error: 'Contract end date cannot be before the start date.' };
        const now = new Date().toISOString();
        const next: ClientServicePlan = {
          ...plan,
          ...data,
          name: data.name?.trim().slice(0, 160) || plan.name,
          serviceItems,
          startDate: nextStartDate,
          billingDay: nextBillingDay,
          discountType: mayEditPrices ? data.discountType ?? plan.discountType : plan.discountType,
          discountValue: mayEditPrices ? Math.max(0, Math.trunc(data.discountValue ?? plan.discountValue)) : plan.discountValue,
          taxRateBps: mayEditPrices ? Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps ?? plan.taxRateBps))) : plan.taxRateBps,
          contractEndDate: nextContractEnd,
          updatedAt: now,
        };
        const pricing = makePricingSnapshot({
          id: state.servicePricingSnapshots.find(item => item.parentId === plan.id)?.id || nowId('PRICE'),
          clientId: plan.clientId, parentType: 'client_plan', parentId: plan.id, items: serviceItems,
          discountType: next.discountType, discountValue: next.discountValue, taxRateBps: next.taxRateBps, now,
        });
        set(current => ({
          clientPlans: current.clientPlans.map(item => item.id === plan.id ? recordLocalPlanDateActivity(state, plan, next) : item),
          servicePricingSnapshots: !canViewServicePrices(state.currentUser, state.rolePermissions) ? current.servicePricingSnapshots : current.servicePricingSnapshots.some(item => item.parentId === plan.id)
            ? current.servicePricingSnapshots.map(item => item.parentId === plan.id ? { ...pricing, createdAt: item.createdAt } : item)
            : [...current.servicePricingSnapshots, pricing],
        }));
        return { ok: true };
      },

      updateActivePlanDates: (planId, data) => {
        const state = get();
        if (!canManageClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot edit client plans.' };
        return applyActivePlanDates(planId, data);
      },

      changeClientPlanDates: async (planId, data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canEditClientPlanDates(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_DATES_ROLE_MESSAGE };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!plan) return { ok: false, error: 'Plan not found.' };
        if (plan.status === 'Draft') return { ok: false, error: 'Edit the dates on the draft plan.' };
        // Check the dates locally first, without keeping the change.
        const checked = applyActivePlanDates(planId, data, { dryRun: true });
        if (!checked.ok) return checked;
        if (!shouldUseSecureSupabase()) return applyActivePlanDates(planId, data);
        // Leaving out the contract end keeps the current one, as the local path does.
        const result = await updateSecureClientPlanDates(planId, {
          ...data,
          contractEndDate: 'contractEndDate' in data ? data.contractEndDate : plan.contractEndDate,
        });
        if (!result.ok) return result;
        await get().pullBackendNow({ force: true, silent: true });
        return { ok: true };
      },

      updateServiceMonthDates: async (cycleId, periodStart, periodEnd) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canEditPlanMonths(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_MONTHS_ROLE_MESSAGE };
        const checked = checkServiceMonthDates(state, cycleId, periodStart, periodEnd);
        if (!checked.ok) return checked;
        if (isMonthEditLocked(checked.cycle, getBillingToday(), canEditPastMonths(state.currentUser, state.rolePermissions))) return { ok: false, error: MONTH_EDIT_LOCKED_MESSAGE };
        if (shouldUseSecureSupabase()) {
          const result = await updateSecureServiceMonthDates(cycleId, periodStart, periodEnd);
          if (!result.ok) return result;
          await get().pullBackendNow({ force: true, silent: true });
          return { ok: true };
        }
        const now = new Date().toISOString();
        set(current => realignNextMonth({
          ...current,
          serviceCycles: current.serviceCycles.map(item => item.id === cycleId ? { ...item, periodStart, periodEnd, updatedAt: now } : item),
        }, checked.cycle.planId));
        return { ok: true };
      },

      removeServiceMonth: async (cycleId, moveToCycleId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canEditPlanMonths(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_MONTHS_ROLE_MESSAGE };
        const cycle = state.serviceCycles.find(item => item.id === cycleId);
        if (!cycle) return { ok: false, error: 'Cycle not found.' };
        if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
        if (cycle.status === 'Cancelled') return { ok: false, error: 'This month has been removed.' };
        if (isMonthEditLocked(cycle, getBillingToday(), canEditPastMonths(state.currentUser, state.rolePermissions))) return { ok: false, error: MONTH_EDIT_LOCKED_MESSAGE };
        if (state.serviceCyclePayments.some(payment => payment.cycleId === cycleId && !payment.voidedAt)) {
          return { ok: false, error: 'This month has a payment recorded. Void the payment before removing the month.' };
        }
        const lineage = planLineage(state.clientPlans, cycle.planId);
        const target = moveToCycleId ? state.serviceCycles.find(item => item.id === moveToCycleId) : undefined;
        if (moveToCycleId && (!target || target.id === cycleId || !lineage.has(target.planId) || target.status === 'Cancelled' || target.status === 'Completed')) {
          return { ok: false, error: 'Choose an open month of this plan to keep.' };
        }
        if (target && isMonthEditLocked(target, getBillingToday(), canEditPastMonths(state.currentUser, state.rolePermissions))) {
          return { ok: false, error: MONTH_EDIT_LOCKED_MESSAGE };
        }
        const hasWork = state.deliverables.some(item => item.cycleId === cycleId)
          || state.cycleComments.some(item => item.cycleId === cycleId)
          || state.tasks.some(item => item.serviceCycleId === cycleId);
        if (!target && hasWork) return { ok: false, error: "Choose the month that keeps this month's deliveries and tasks." };
        if (shouldUseSecureSupabase()) {
          const result = await removeSecureServiceMonth(cycleId, target?.id);
          if (!result.ok) return result;
          await get().pullBackendNow({ force: true, silent: true });
          return { ok: true };
        }
        const now = new Date().toISOString();
        set(current => realignNextMonth({
          ...current,
          serviceCycles: current.serviceCycles.map(item => item.id === cycleId ? { ...item, status: 'Cancelled' as const, updatedAt: now } : item),
          deliverables: target ? current.deliverables.map(item => item.cycleId === cycleId ? { ...item, cycleId: target.id, updatedAt: now } : item) : current.deliverables,
          cycleComments: target ? current.cycleComments.map(item => item.cycleId === cycleId ? { ...item, cycleId: target.id, updatedAt: now } : item) : current.cycleComments,
          tasks: target ? current.tasks.map(item => item.serviceCycleId === cycleId ? { ...item, serviceCycleId: target.id, updatedAt: now } : item) : current.tasks,
        }, cycle.planId));
        return { ok: true };
      },

      editRunningPlan: async (planId, edit) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!plan) return { ok: false, error: 'Plan not found.' };
        if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        const now = new Date().toISOString();
        const checked = editRunningPlanState(state, planId, edit, getBillingToday(), now);
        if (!checked.ok) return checked;
        if (shouldUseSecureSupabase()) {
          const result = await editSecureRunningPlan(planId, edit);
          if (!result.ok) return result;
          await get().pullBackendNow({ force: true, silent: true });
          const month = result.data?.month;
          const nextPlan = result.data?.nextPlan;
          return { ok: true, outcome: {
            month: month === 'updated' || month === 'paid' ? month : 'none',
            monthId: typeof result.data?.monthId === 'string' ? result.data.monthId : undefined,
            nextPlan: nextPlan === 'updated' || nextPlan === 'kept' ? nextPlan : 'none',
          } };
        }
        set(checked.value.state);
        return { ok: true, outcome: checked.value.outcome };
      },

      deleteClientPlan: async (planId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!plan) return { ok: false, error: 'Plan not found.' };
        if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        const checked = deleteClientPlanState(state, planId);
        if (!checked.ok) return checked;
        if (shouldUseSecureSupabase()) {
          const result = await deleteSecureClientPlan(planId);
          if (!result.ok) return result;
          await get().pullBackendNow({ force: true, silent: true });
          return { ok: true };
        }
        set(checked.value);
        return { ok: true };
      },

      addMonthAddon: async (cycleId, item) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
        const cycle = state.serviceCycles.find(value => value.id === cycleId);
        if (!cycle) return { ok: false, error: 'Month not found.' };
        if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
        const addon = { ...item, id: item.id || `ADDON-${crypto.randomUUID().replace(/-/g, '')}`, oneOff: true };
        const checked = addMonthAddonState(state, cycleId, addon, new Date().toISOString());
        if (!checked.ok) return checked;
        if (shouldUseSecureSupabase()) {
          const result = await addSecureMonthAddon(cycleId, addon);
          if (!result.ok) return result;
          await get().pullBackendNow({ force: true, silent: true });
          return { ok: true };
        }
        set(checked.value);
        return { ok: true };
      },

      removeMonthAddon: async (cycleId, itemId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
        const cycle = state.serviceCycles.find(value => value.id === cycleId);
        if (!cycle) return { ok: false, error: 'Month not found.' };
        if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
        const checked = removeMonthAddonState(state, cycleId, itemId, new Date().toISOString());
        if (!checked.ok) return checked;
        if (shouldUseSecureSupabase()) {
          const result = await removeSecureMonthAddon(cycleId, itemId);
          if (!result.ok) return result;
          await get().pullBackendNow({ force: true, silent: true });
          return { ok: true };
        }
        set(checked.value);
        return { ok: true };
      },

      activateClientPlan: (planId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot activate client plans.' };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!plan) return { ok: false, error: 'Plan not found.' };
        if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        if (plan.status !== 'Draft' && plan.status !== 'Paused') return { ok: false, error: 'Only draft or paused plans can be activated.' };
        if (plan.status === 'Draft' && plan.supersedesPlanId) {
          const sourcePlan = state.clientPlans.find(item => item.id === plan.supersedesPlanId && item.clientId === plan.clientId);
          if (sourcePlan?.status !== 'Ended') return { ok: false, error: 'Review and schedule this revision for next month.' };
        }
        if (state.clientPlans.some(item => item.clientId === plan.clientId && item.id !== plan.id && item.status === 'Active')) {
          return { ok: false, error: 'This client already has a running plan.' };
        }
        const periodStart = plan.status === 'Paused' ? nextBillingDate(getBillingToday(), plan.billingDay) : plan.startDate;
        const existing = state.serviceCycles.find(cycle => cycle.planId === plan.id && cycle.periodStart === periodStart && cycle.status !== 'Cancelled');
        const records = existing ? null : makeCycleRecords(plan, periodStart, nowId);
        const now = new Date().toISOString();
        const cyclePricing = records ? makePricingSnapshot({
          id: nowId('PRICE'), clientId: plan.clientId, parentType: 'service_cycle', parentId: records.cycle.id,
          items: records.cycle.serviceItems, discountType: plan.discountType, discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
        }) : undefined;
        if (records && cyclePricing) records.cycle.pricingSnapshotId = cyclePricing.id;
        set(current => ({
          clientPlans: current.clientPlans.map(item => item.id === plan.id ? {
            ...item,
            status: 'Active',
            nextCycleStart: nextBillingDate(periodStart, item.billingDay),
            updatedAt: now,
          } : item),
          serviceCycles: records ? [...current.serviceCycles, records.cycle] : current.serviceCycles,
          deliverables: records ? [...current.deliverables, ...records.deliverables] : current.deliverables,
          servicePricingSnapshots: cyclePricing ? [...current.servicePricingSnapshots, cyclePricing] : current.servicePricingSnapshots,
        }));
        useToastStore.getState().addToast(msg('plan.activated', { name: plan.name }), 'success');
        return { ok: true, cycleId: existing?.id || records?.cycle.id };
      },

      generateDueLocalServiceCycles: () => {
        const state = get();
        // Shared workspaces use the database's scheduled, transactional generator.
        if (state.backend.mode !== 'local' || state.backend.isLoading || isWorkspaceMutationLocked(state)
          || !canManageClientPlans(state.currentUser, state.rolePermissions)) return;
        const today = getBillingToday();
        const now = new Date().toISOString();
        const plans = [...state.clientPlans];
        // A next-month plan that starts early ends the running month the day before.
        let existingCycles = state.serviceCycles;
        const cycles: ServiceCycle[] = [];
        const deliverables: Deliverable[] = [];
        const prices: ServicePricingSnapshot[] = [];
        let changed = false;
        for (const source of state.clientPlans.filter(plan => plan.status === 'Active' && isServiceClientInScope(state, plan.clientId))) {
          let plan = source;
          let start = plan.nextCycleStart || plan.startDate;
          if (!isValidIsoDate(start)) continue;
          const earliest = earliestRevisionStart(plan, existingCycles, today);
          const early = plans.filter(item => item.status === 'Draft' && item.revisionScheduleStatus === 'scheduled' && item.supersedesPlanId === plan.id
            && item.effectiveFromCycleStart && item.effectiveFromCycleStart <= today && isEarlyRevisionStart(plan, item.effectiveFromCycleStart, today, earliest))
            .sort((a, b) => b.revision - a.revision)[0];
          if (early) {
            const earlyStart = early.effectiveFromCycleStart!;
            const end = new Date(`${earlyStart}T00:00:00.000Z`); end.setUTCDate(end.getUTCDate() - 1);
            const periodEnd = end.toISOString().slice(0, 10);
            existingCycles = existingCycles.map(cycle => (cycle.planId === plan.id && cycle.periodStart < earlyStart && cycle.periodEnd >= earlyStart
              ? { ...cycle, periodEnd, updatedAt: now } : cycle));
            start = earlyStart;
            changed = true;
          }
          while (start <= today) {
            // A new month starts only from a next-month plan someone wrote and
            // scheduled; prices and scope may change, and some clients stop.
            // A plan scheduled for a later date skips the months before it.
            const revision = plans.filter(item => item.status === 'Draft' && item.revisionScheduleStatus === 'scheduled' && item.supersedesPlanId === plan.id
              && item.effectiveFromCycleStart && item.effectiveFromCycleStart <= today)
              .sort((a, b) => b.revision - a.revision)[0];
            if (!revision) break;
            if (revision.effectiveFromCycleStart! > start) start = revision.effectiveFromCycleStart!;
            plans[plans.findIndex(item => item.id === plan.id)] = { ...plan, status: 'Ended', updatedAt: now };
            plan = { ...revision, status: 'Active', updatedAt: now };
            if (!Number.isInteger(plan.billingDay) || plan.billingDay < 1 || plan.billingDay > 31) break;
            // Match the database uniqueness rule: one open month per client and start date.
            if (![...existingCycles, ...cycles].some(cycle => cycle.clientId === plan.clientId && cycle.periodStart === start && cycle.status !== 'Cancelled')) {
              const records = makeCycleRecords(plan, start, nowId, now);
              const price = makePricingSnapshot({
                id: nowId('PRICE'), clientId: plan.clientId, parentType: 'service_cycle', parentId: records.cycle.id,
                items: records.cycle.serviceItems, discountType: plan.discountType,
                discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
              });
              records.cycle.pricingSnapshotId = price.id;
              cycles.push(records.cycle); deliverables.push(...records.deliverables); prices.push(price);
            }
            start = nextBillingDate(start, plan.billingDay);
            plan = { ...plan, nextCycleStart: start, updatedAt: now };
            plans[plans.findIndex(item => item.id === plan.id)] = plan;
            changed = true;
          }
        }
        if (!changed) return;
        set({
          clientPlans: plans,
          serviceCycles: [...existingCycles, ...cycles],
          deliverables: [...state.deliverables, ...deliverables],
          servicePricingSnapshots: [...state.servicePricingSnapshots, ...prices],
        });
      },

      setClientPlanStatus: (planId, status) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot change plan status.' };
        const plan = state.clientPlans.find(item => item.id === planId);
        if (!plan) return { ok: false, error: 'Plan not found.' };
        if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
        if (status === 'Active') return { ok: false, error: 'Use Activate to start or resume this plan.' };
        if (plan.status === 'Ended') return { ok: false, error: 'Ended plans cannot be reopened.' };
        const hasStartedCycle = state.serviceCycles.some(cycle => cycle.planId === plan.id && cycle.status !== 'Draft');
        if (plan.status === 'Active' && status === 'Draft' && hasStartedCycle) {
          return { ok: false, error: 'A running plan with started months cannot go back to Draft.' };
        }
        set(current => ({ clientPlans: current.clientPlans.map(item => item.id === planId ? { ...item, status, updatedAt: new Date().toISOString() } : item) }));
        return { ok: true };
      },

      setServiceCycleStatus: (cycleId, status) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const cycle = state.serviceCycles.find(item => item.id === cycleId);
        const actor = state.currentUser;
        if (!cycle || !actor) return { ok: false, error: 'Cycle not found.' };
        if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
        if (!canManageServiceCycles(actor, state.rolePermissions)) return { ok: false, error: 'You do not have permission to manage service cycles.' };
        if (status === cycle.status) return { ok: true };
        if (!allowedServiceCycleTransitions[cycle.status].includes(status)) {
          return { ok: false, error: 'This month’s status can’t change that way.' };
        }
        if (status === 'Completed') {
          const cycleDeliverables = state.deliverables.filter(item => item.cycleId === cycle.id && item.clientId === cycle.clientId);
          const allDelivered = cycleDeliverables.length > 0 && cycleDeliverables.every(
            deliverable => resolveDeliverableStatus(deliverable, state.tasks, state.serviceCycles) === 'Delivered',
          );
          if (!allDelivered) return { ok: false, error: 'Complete every required delivery before closing this month.' };
        }
        const now = new Date().toISOString();
        set(current => ({ serviceCycles: current.serviceCycles.map(item => item.id === cycleId ? { ...item, status, publishedAt: status === 'Published' ? item.publishedAt || now : item.publishedAt, updatedAt: now } : item) }));
        return { ok: true };
      },

      remindClientReview: (taskId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const task = state.tasks.find(item => item.id === taskId);
        if (!actor || !task) return { ok: false, error: 'Task not found.' };
        if (!(isBossKoo(actor) || actor.role === 'Project Manager') || !canEditTask(actor, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          return { ok: false, error: 'You do not have permission to remind this client.' };
        }
        // The server accepts client notices only for a client-visible task of that client.
        if (!isAwaitingClientReview(task) || task.visibility !== 'client-visible') return { ok: false, error: 'This delivery is not waiting for the client.' };
        const last = lastClientReminderAt(taskId, state.notifications);
        if (last !== undefined && Date.now() - last < CLIENT_REMINDER_COOLDOWN_MS) return { ok: false, error: 'The client was already reminded today.' };
        const notification = makeNotification({
          targetClient: task.clientName,
          title: CLIENT_REMINDER_TITLE,
          message: `"${task.title}" is waiting for your review. Please approve it or ask for changes.`,
          route: { page: 'tasks', entityId: taskId },
          iconType: 'alert',
          category: 'review',
          importance: 'action',
        });
        if (!notification) return { ok: false, error: 'Unable to remind the client.' };
        set(current => ({ notifications: [...current.notifications, notification] }));
        return { ok: true };
      },

      updateDeliverableStatus: (deliverableId, status) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const deliverable = state.deliverables.find(item => item.id === deliverableId);
        const actor = state.currentUser;
        if (!deliverable || !actor) return { ok: false, error: 'Deliverable not found.' };
        if (!isServiceClientInScope(state, deliverable.clientId)) return { ok: false, error: serviceClientScopeError };
        const authorized = canManageServiceCycles(actor, state.rolePermissions) || (['Staff', 'HOD'].includes(actor.role) && state.tasks.some(task => (task.deliverableId === deliverable.id || deliverable.taskIds.includes(task.id)) && task.assignedTo === actor.id));
        if (!authorized || (!canManageServiceCycles(actor, state.rolePermissions) && !canOpenServiceClient(actor, deliverable.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, deliverable.clientId))) return { ok: false, error: 'You do not have access to this deliverable.' };
        if (!canSetDeliverableStatus(deliverable, status, state.tasks, state.serviceCycles, state.backend.mode === 'supabase')) return { ok: false, error: 'Deliverable status must match the progress of its required tasks.' };
        set(current => {
          const now = new Date().toISOString();
          const deliverables = current.deliverables.map(item => item.id === deliverableId ? {
            ...item,
            status,
            deliveredAt: status === 'Delivered' ? item.deliveredAt || now : undefined,
            updatedAt: now,
          } : item);
          const derived = deriveServiceProgress(current.tasks, deliverables, current.serviceCycles);
          return derived;
        });
        return { ok: true };
      },

      correctDeliverableName: (deliverableId, title) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const deliverable = state.deliverables.find(item => item.id === deliverableId);
        const actor = state.currentUser;
        if (!deliverable || !actor) return { ok: false, error: 'Deliverable not found.' };
        if (actor.role === 'Client' || !canManageServiceCycles(actor, state.rolePermissions)) return { ok: false, error: "Only the Boss or the client's project manager can correct a published month." };
        if (!isServiceClientInScope(state, deliverable.clientId)) return { ok: false, error: serviceClientScopeError };
        const cycle = state.serviceCycles.find(item => item.id === deliverable.cycleId);
        if (!cycle || !['Published', 'Completed'].includes(cycle.status)) return { ok: false, error: 'Only deliverables in a published month are corrected here.' };
        const clean = title.trim().slice(0, 200);
        if (!clean) return { ok: false, error: 'Enter a name.' };
        if (clean === deliverable.title) return { ok: false, error: 'The name is unchanged.' };
        const now = new Date().toISOString();
        set(current => ({ deliverables: current.deliverables.map(item => item.id === deliverableId ? { ...item, title: clean, updatedAt: now } : item) }));
        return { ok: true, previousTitle: deliverable.title ?? '' };
      },

      unlinkInvalidTaskDelivery: (taskId) => {
        const state = get();
        const task = state.tasks.find(item => item.id === taskId);
        if (!task || !hasInvalidDeliveryLink(task, state.deliverables)) return { ok: false, error: 'Only invalid delivery links can be removed here.' };
        return get().linkTaskToDeliverable(taskId);
      },

      linkTaskToDeliverable: (taskId, cycleId, deliverableId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const task = state.tasks.find(item => item.id === taskId);
        if (!task || !canEditTask(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) return { ok: false, error: 'You cannot edit this task.' };
        if (!canLinkTaskDelivery(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) return { ok: false, error: 'Ask the project manager to link this task to a deliverable.' };
        if (isHodUser(state.currentUser, state.rolePermissions)
          && (cycleId !== task.serviceCycleId || deliverableId !== task.deliverableId)) {
          return { ok: false, error: 'HODs can edit task execution details, but not project, company, service, or department ownership.' };
        }
        if (isWorkflowTask(task) && (cycleId !== task.serviceCycleId || deliverableId !== task.deliverableId)) return { ok: false, error: 'Workflow identity and review records cannot be edited directly.' };
        const deliverable = deliverableId ? state.deliverables.find(item => item.id === deliverableId) : undefined;
        if (deliverableId && (!deliverable || deliverable.cycleId !== cycleId || deliverable.clientId !== task.clientId)) return { ok: false, error: 'The task and deliverable must belong to the same client and cycle.' };
        if (deliverable?.status === 'Delivered' && task.deliverableId !== deliverable.id && !deliverable.taskIds.includes(taskId)) return { ok: false, error: 'Reopen the delivery before adding task links.' };
        if (deliverableId && ((task.deliverableId && task.deliverableId !== deliverableId) || state.deliverables.some(item => item.id !== deliverableId && item.taskIds.includes(taskId)))) return { ok: false, error: 'This task is already linked to another deliverable.' };
        const now = new Date().toISOString();
        set(current => {
          const tasks = current.tasks.map(item => item.id === taskId ? { ...item, serviceCycleId: cycleId, deliverableId, updatedAt: now } : item);
          const deliverables = current.deliverables.map(item => {
            const isTarget = item.id === deliverableId;
            const wasLinked = item.taskIds.includes(taskId);
            if (!isTarget && !wasLinked) return item;
            return {
              ...item,
              taskIds: isTarget
                ? Array.from(new Set([...item.taskIds, taskId]))
                : item.taskIds.filter(id => id !== taskId),
              // Unlinking a task must not leave a dangling primary reference.
              primaryTaskId: !isTarget && item.primaryTaskId === taskId ? undefined : item.primaryTaskId,
              updatedAt: wasLinked || isTarget ? now : item.updatedAt,
            };
          });
          return { tasks, ...deriveServiceProgress(tasks, deliverables, current.serviceCycles) };
        });
        return { ok: true };
      },

      generateDeliverableTaskChain: (deliverableId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        if (!actor || !canManageServiceCycles(actor, state.rolePermissions)) return { ok: false, error: 'Only authorized operations staff can generate task chains.' };
        const deliverable = state.deliverables.find(item => item.id === deliverableId);
        if (!deliverable) return { ok: false, error: 'Deliverable not found.' };
        if (!isServiceClientInScope(state, deliverable.clientId)) return { ok: false, error: serviceClientScopeError };
        const cycle = state.serviceCycles.find(item => item.id === deliverable.cycleId);
        const serviceItem = cycle?.serviceItems.find(item => item.id === deliverable.serviceItemId);
        const workflow = serviceItem?.workflow;
        if (!cycle || !workflow?.steps.length) return { ok: false, error: 'This service item has no frozen task workflow.' };
        const existing = state.tasks.filter(task => task.deliverableId === deliverable.id && task.generatedFromDeliverable);
        if (existing.length) return { ok: true, taskIds: existing.sort((a, b) => (a.workflowStepOrder || 0) - (b.workflowStepOrder || 0)).map(task => task.id) };
        if (!canCreateTasks(actor, state.rolePermissions)) return { ok: false, error: 'You do not have permission to create tasks.' };
        if (deliverable.status === 'Delivered') return { ok: false, error: 'Reopen the delivery before adding task links.' };
        const generationId = nowId('WFG');
        const now = new Date().toISOString();
        const startDate = cycle.periodStart;
        const taskIds = workflow.steps.map(() => nowId('T'));
        const tasks: Task[] = workflow.steps.map((step, index) => ({
          id: taskIds[index],
          clientId: deliverable.clientId,
          serviceCycleId: cycle.id,
          deliverableId: deliverable.id,
          visibility: step.clientVisible ? 'client-visible' : 'internal',
          workflowTemplateId: workflow.templateId,
          workflowTemplateRevision: workflow.templateRevision,
          workflowStepId: step.id,
          workflowStepOrder: step.order,
          workflowStepRequired: step.required,
          workflowStepKind: step.kind,
          workflowOutputVersion: 1,
          predecessorTaskIds: index === 0 ? [] : [taskIds[index - 1]],
          generatedFromDeliverable: true,
          workflowGeneratedAt: now,
          clientName: deliverable.clientName,
          projectName: `${deliverable.clientName} service cycle`,
          serviceType: serviceItem.name,
          title: `${String(step.order).padStart(2, '0')}. ${step.title} — ${deliverable.title}`,
          description: step.description || `${step.title} for ${deliverable.title}`,
          department: step.department,
          assignedTo: '',
          createdBy: actor.id,
          startDate,
          dueDate: addDaysClamped(cycle.periodStart, step.dueOffsetDays, cycle.periodEnd),
          priority: 'Medium',
          status: 'Pending',
          completionPercentage: 0,
          isCompleted: false,
          revisionCount: 0,
          clientApprovalStatus: 'Pending',
          isRecurring: false,
          comments: [],
          approvalHistory: [],
          updatedAt: now,
        }));
        const nextDeliverables = state.deliverables.map(item => item.id === deliverable.id ? {
          ...item,
          taskIds: [...item.taskIds, ...taskIds],
          workflowGeneratedAt: now,
          workflowGenerationId: generationId,
          updatedAt: now,
        } : item);
        set({ tasks: [...state.tasks, ...tasks], ...deriveServiceProgress([...state.tasks, ...tasks], nextDeliverables, state.serviceCycles) });
        return { ok: true, taskIds };
      },

      carryForwardTaskToCycle: (taskId, targetCycleId, targetDeliverableId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const source = state.tasks.find(task => task.id === taskId);
        const targetCycle = state.serviceCycles.find(cycle => cycle.id === targetCycleId);
        if (!actor || !source || !targetCycle) return { ok: false, error: 'The source task or target cycle is no longer available.' };
        if (!canManageServiceCycles(actor, state.rolePermissions) || !canCreateTasks(actor, state.rolePermissions)) {
          return { ok: false, error: 'Only authorised internal users can carry work into a new cycle.' };
        }
        if (source.clientId !== targetCycle.clientId || !source.serviceCycleId) {
          return { ok: false, error: 'The source task and target cycle must belong to the same client.' };
        }
        if (!isServiceClientInScope(state, targetCycle.clientId)) return { ok: false, error: serviceClientScopeError };
        const sourceCycle = state.serviceCycles.find(cycle => cycle.id === source.serviceCycleId && cycle.clientId === source.clientId);
        if (!sourceCycle || targetCycle.periodStart <= sourceCycle.periodStart) {
          return { ok: false, error: 'Choose a later service cycle for carry-forward.' };
        }
        if (!isTaskOpen(source)) return { ok: false, error: 'Only unresolved tasks can be carried forward.' };
        if (targetCycle.status === 'Cancelled') return { ok: false, error: 'Cancelled cycles cannot receive carried work.' };
        const sourceDeliverable = source.deliverableId
          ? state.deliverables.find(item => item.id === source.deliverableId && item.clientId === source.clientId && item.cycleId === source.serviceCycleId)
          : undefined;
        const targetDeliverable = targetDeliverableId
          ? state.deliverables.find(item => item.id === targetDeliverableId && item.clientId === targetCycle.clientId && item.cycleId === targetCycle.id)
          : sourceDeliverable
            ? state.deliverables
              .filter(item => item.clientId === targetCycle.clientId && item.cycleId === targetCycle.id && item.serviceItemId === sourceDeliverable.serviceItemId)
              .sort((left, right) => left.sequence - right.sequence)[0]
            : undefined;
        if (targetDeliverableId && !targetDeliverable) return { ok: false, error: 'The target deliverable is not part of the selected cycle.' };
        const existing = state.tasks.find(task => task.carriedFromTaskId === source.id && task.serviceCycleId === targetCycle.id);
        if (existing) return { ok: true, taskId: existing.id };
        if (targetDeliverable?.status === 'Delivered') return { ok: false, error: 'Reopen the target delivery before carrying work into it.' };

        const now = new Date().toISOString();
        const safeIdPart = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
        const carriedId = `T-CARRY-${safeIdPart(source.id)}-${safeIdPart(targetCycle.id)}`;
        const assignee = state.users.find(user => user.id === source.assignedTo && user.role !== 'Client' && isEligibleTaskAssignee(user, source.department));
        const carried: Task = {
          ...source,
          id: carriedId,
          version: undefined,
          updatedAt: now,
          serviceCycleId: targetCycle.id,
          deliverableId: targetDeliverable?.id,
          startDate: targetCycle.periodStart,
          dueDate: targetCycle.periodEnd,
          assignedTo: assignee?.id || '',
          secondaryAssigneeId: actor.role === 'Project Manager' && assignee
            && eligibleHodDelegationStaff(state.users, state.rolePermissions).some(user => user.id === source.secondaryAssigneeId)
            ? source.secondaryAssigneeId
            : undefined,
          createdBy: actor.id,
          assignedBy: assignee ? actor.id : undefined,
          assignedAt: assignee ? now : undefined,
          status: 'Pending',
          completionPercentage: 0,
          isCompleted: false,
          completedAt: undefined,
          revisionCount: 0,
          clientApprovalStatus: 'Pending',
          isRecurring: false,
          dueReminderSent: false,
          attachmentLink: undefined,
          attachmentName: undefined,
          outputAttachments: [],
          reviewDecision: undefined,
          reviewOverrideReason: undefined,
          reviewEvidence: undefined,
          reviewAccess: undefined,
          internalReview: undefined,
          comments: [],
          approvalHistory: [],
          workState: {},
          workHistory: [],
          predecessorTaskIds: [],
          generatedFromDeliverable: false,
          workflowGeneratedAt: undefined,
          carriedFromTaskId: source.id,
          carriedFromCycleId: source.serviceCycleId,
          carriedForwardAt: now,
          notes: [source.notes, `Carried forward from ${sourceCycle.periodStart} – ${sourceCycle.periodEnd}.`].filter(Boolean).join('\n'),
        };
        const tasks = [...state.tasks, carried];
        const deliverables = targetDeliverable
          ? state.deliverables.map(item => item.id === targetDeliverable.id
            ? { ...item, taskIds: Array.from(new Set([...item.taskIds, carried.id])), updatedAt: now }
            : item)
          : state.deliverables;
        set({ tasks, ...deriveServiceProgress(tasks, deliverables, state.serviceCycles) });
        queueActionFeedback(actor.id, `task:${carried.id}:create`, msg('task.created', { title: carried.title }), saved => saved.tasks.some(item => item.id === carried.id && item.carriedFromTaskId === source.id));
        return { ok: true, taskId: carried.id };
      },

      addCycleComment: (cycleId, text, visibility) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const cycle = state.serviceCycles.find(item => item.id === cycleId);
        const actor = state.currentUser;
        if (!cycle || !actor || actor.role === 'Client') return { ok: false, error: 'You cannot comment on this cycle.' };
        if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
        const authorized = canManageServiceCycles(actor, state.rolePermissions)
          || (canOpenServiceClient(actor, cycle.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, cycle.clientId) && state.tasks.some(task => task.serviceCycleId === cycle.id && task.assignedTo === actor.id));
        const clean = text.trim().slice(0, 10_000);
        if (!authorized || !clean) return { ok: false, error: authorized ? 'Comment cannot be empty.' : 'You do not have access to this cycle.' };
        const now = new Date().toISOString();
        const item: CycleComment = { id: nowId('CC'), clientId: cycle.clientId, clientName: cycle.clientName, cycleId, userId: actor.id, text: clean, visibility, attachments: [], createdAt: now, updatedAt: now };
        set(current => ({ cycleComments: [...current.cycleComments, item] }));
        return { ok: true, id: item.id };
      },

      updateCycleComment: (commentId, text) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const actor = state.currentUser;
        const comment = state.cycleComments.find(item => item.id === commentId);
        if (!comment || !actor || actor.role === 'Client') return { ok: false, error: 'You cannot edit this activity.' };
        if (!isServiceClientInScope(state, comment.clientId)) return { ok: false, error: serviceClientScopeError };
        if (!canEditCycleComment(actor, comment, state.rolePermissions)) return { ok: false, error: 'Only the author or a service manager can edit this activity.' };
        const clean = text.trim().slice(0, 10_000);
        if (!clean) return { ok: false, error: 'Comment cannot be empty.' };
        if (clean === comment.text) return { ok: true };
        set(current => ({ cycleComments: current.cycleComments.map(item => item.id === commentId ? { ...item, text: clean, updatedAt: new Date().toISOString() } : item) }));
        return { ok: true };
      },

      addCycleCommentAttachment: (commentId, attachment) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const comment = state.cycleComments.find(item => item.id === commentId);
        if (!comment || comment.userId !== state.currentUser?.id) return { ok: false, error: 'You cannot attach a file to this comment.' };
        if (!isServiceClientInScope(state, comment.clientId)) return { ok: false, error: serviceClientScopeError };
        const authorized = canManageServiceCycles(state.currentUser, state.rolePermissions)
          || (canOpenServiceClient(state.currentUser, comment.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, comment.clientId)
            && state.tasks.some(task => task.serviceCycleId === comment.cycleId && task.assignedTo === state.currentUser?.id));
        if (!authorized) return { ok: false, error: 'You do not have access to this cycle.' };
        set(current => ({ cycleComments: current.cycleComments.map(item => item.id === commentId ? { ...item, attachments: [...item.attachments, attachment], updatedAt: new Date().toISOString() } : item) }));
        return { ok: true };
      },

      requestDeadlineExtension: (taskId, proposedDueDate, reason) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        const scope = { users: state.users, clients: state.clients, projects: state.projects };
        if (!currentUser || !task || !canMessageClient(currentUser, task) || !canEditTask(currentUser, task, state.rolePermissions, scope)) {
          return { ok: false, error: 'Only the project manager can ask the client for more time.' };
        }
        if (!hasClientAccount(state.users, task)) {
          return { ok: false, error: 'This company has no client account to answer the request. Agree the new date with the client and change it yourself.' };
        }
        const error = extensionRequestError(task, proposedDueDate, reason);
        if (error) return { ok: false, error };
        const now = new Date().toISOString();
        const extensionRequest = buildExtensionRequest(task, proposedDueDate, reason, currentUser.id, now);
        const newNotifs: AppNotification[] = [];
        appendNotification(newNotifs, {
          targetClient: task.clientName,
          title: 'New date requested',
          message: `The team asked to move "${task.title}" to ${proposedDueDate}.`,
          route: { page: 'tasks', entityId: taskId },
          iconType: 'alert',
          category: 'review',
          importance: 'action',
        });
        set({
          tasks: state.tasks.map(t => (t.id === taskId ? { ...t, extensionRequest, updatedAt: now } : t)),
          notifications: [...newNotifs, ...(state.notifications || [])],
        });
        return { ok: true };
      },

      withdrawDeadlineExtension: (taskId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        const scope = { users: state.users, clients: state.clients, projects: state.projects };
        if (!currentUser || !task || !canMessageClient(currentUser, task) || !canEditTask(currentUser, task, state.rolePermissions, scope)) {
          return { ok: false, error: 'Only the project manager can change this request.' };
        }
        if (!pendingExtension(task)) return { ok: false, error: 'There is no request waiting for the client.' };
        const now = new Date().toISOString();
        set({ tasks: state.tasks.map(t => (t.id === taskId ? { ...t, extensionRequest: undefined, updatedAt: now } : t)) });
        return { ok: true };
      },

      decideDeadlineExtension: async (taskId, accept) => {
        const state = get();
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        if (!currentUser || currentUser.role !== 'Client' || !task || !canCommentOnTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          return { ok: false, error: 'You cannot answer this request.' };
        }
        const request = pendingExtension(task);
        if (!request) return { ok: false, error: 'This request was already answered or withdrawn.' };
        if (shouldUseSecureSupabase()) {
          // Clients cannot edit tasks; the server checks and applies the answer.
          const result = await decideSecureDeadlineExtension(taskId, accept);
          if (!result.ok) return result;
          await get().pullBackendNow({ force: true, silent: true });
          return { ok: true };
        }
        const now = new Date().toISOString();
        const newNotifs: AppNotification[] = [];
        if (request.requestedBy) {
          appendNotification(newNotifs, {
            targetUserId: request.requestedBy,
            title: accept ? 'New date accepted' : 'New date declined',
            message: accept
              ? `${currentUser.name} accepted moving "${task.title}" to ${request.proposedDueDate}.`
              : `${currentUser.name} declined moving "${task.title}". It is still due ${task.dueDate}.`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'status',
          });
        }
        set({
          tasks: get().tasks.map(t => (t.id === taskId ? applyExtensionDecision(t, accept, now) : t)),
          notifications: [...newNotifs, ...(get().notifications || [])],
        });
        return { ok: true };
      },

      addComment: (taskId, text, options) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        const task = state.tasks.find(t => t.id === taskId);
        if (!currentUser || !task || !canCommentOnTask(currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
          return { ok: false, error: 'You do not have permission to comment on this task.' };
        }

        // Client feedback must match the server limit without losing text.
        if (currentUser.role === 'Client' && [...text.trim()].length > 2000) {
          return { ok: false, error: 'Feedback must be 2,000 characters or less.' };
        }
        const safeText = currentUser.role === 'Client' ? text.trim() : text.trim().slice(0, 2000);
        if (!safeText) return { ok: false, error: 'Comment cannot be empty.' };

        if (options?.audience === 'client' && !canMessageClient(currentUser, task)) {
          return { ok: false, error: 'Only the project manager can message the client on this task.' };
        }
        // A team member's comment on a client's task stays with the team
        // unless they chose to send it to the client.
        const toClient = currentUser.role === 'Client' || (options?.audience === 'client' && isClientFacingTask(task));
        const newComment: TaskComment = {
          id: nowId('C'),
          userId: currentUser.id,
          text: safeText,
          createdAt: new Date().toISOString(),
          ...(toClient ? {} : { visibility: 'internal' as const }),
        };

        const newTasks = state.tasks.map(t => {
          if (t.id === taskId) {
            return { ...t, comments: [...(t.comments || []), newComment], updatedAt: new Date().toISOString() };
          }
          return t;
        });

        const newNotifs: AppNotification[] = [];
        const serverGeneratesClientNotifications = shouldUseSecureSupabase() && currentUser.role === 'Client';
        if (!serverGeneratesClientNotifications) {
          newNotifs.push(...taskUpdateNotifications(
            resolveTaskUpdateRecipientIds(state.users, task, state.clients, state.projects, state.rolePermissions)
              .filter(id => id !== task.assignedTo),
            {
              title: currentUser.role === 'Client' ? 'Client Feedback' : 'New Comment',
              message: `${currentUser.name} commented on "${task.title}".`,
              route: { page: 'tasks', entityId: taskId },
              iconType: 'status',
            },
            currentUser.id,
          ));
        }

        if (!serverGeneratesClientNotifications && task.assignedTo && task.assignedTo !== currentUser.id) {
          appendNotification(newNotifs, {
            targetUserId: task.assignedTo,
            title: currentUser.role === 'Client' ? 'Client Feedback' : 'New Comment',
            message: `${currentUser.name} commented on your task "${task.title}".`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'status'
          });
        }

        // @mentions: tell each named teammate directly, once, unless this
        // comment already notifies them.
        if (currentUser.role !== 'Client') {
          const alreadyNotified = new Set(newNotifs.map(item => item.targetUserId).filter(Boolean));
          findMentionedUserIds(safeText, getMentionCandidates(state, task))
            .filter(id => !alreadyNotified.has(id))
            .forEach(targetUserId => appendNotification(newNotifs, {
              targetUserId,
              // The server accepts only known titles from Staff-role members
              // (HODs included), and a comment notice is one of them.
              title: currentUser.role === 'Staff' ? 'New Comment' : 'You were mentioned',
              message: `${currentUser.name} mentioned you on "${task.title}".`,
              route: { page: 'tasks', entityId: taskId },
              iconType: 'status',
            }));
        }

        if (currentUser.role !== 'Client' && toClient && task.clientName) {
          appendNotification(newNotifs, {
            targetClient: task.clientName,
            title: 'Team Update',
            message: `${currentUser.name} posted an update on "${task.title}".`,
            route: { page: 'tasks', entityId: taskId },
            iconType: 'status'
          });
        }

        set({
          tasks: newTasks,
          notifications: [...newNotifs, ...(state.notifications || [])]
        });
        if (currentUser.role !== 'Client') queueActionFeedback(currentUser.id, `task:${taskId}:comment:${newComment.id}`, msg('feedback.workUpdateAdded'), saved => saved.tasks.some(item => item.id === taskId && item.comments?.some(comment => comment.id === newComment.id)));
        return { ok: true, id: newComment.id };
      },

      sendDueDateReminders: () => set((state) => {
        if (isWorkspaceMutationLocked(state)) return state;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const newNotifs: AppNotification[] = [];
        const tasks = state.tasks.map(task => {
          if (
            task.isCompleted
            || task.status === 'Cancelled'
            || task.dueReminderSent
            || !canEditTask(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })
          ) return task;
          if (!task.dueDate || !isValidIsoDate(task.dueDate)) return task;
          const dueDate = new Date(`${task.dueDate}T00:00:00`);
          const isApproaching = dueDate.getTime() === today.getTime() || dueDate.getTime() === tomorrow.getTime();
          if (!isApproaching) return task;

          const when = dueDate.getTime() === today.getTime() ? 'today' : 'tomorrow';
          if (task.assignedTo) {
            appendNotification(newNotifs, {
              targetUserId: task.assignedTo,
              title: 'Task Deadline Approaching',
              message: `"${task.title}" is due ${when}.`,
              route: { page: 'tasks', entityId: task.id },
              iconType: 'alert'
            });
          }
          newNotifs.push(...taskUpdateNotifications(
            resolveTaskUpdateRecipientIds(state.users, task, state.clients, state.projects, state.rolePermissions)
              .filter(id => id !== task.assignedTo),
            {
              title: 'Task Deadline Approaching',
              message: `"${task.title}" for ${task.clientName} is due ${when}.`,
              route: { page: 'tasks', entityId: task.id },
              iconType: 'alert',
            },
            state.currentUser?.id,
          ));

          return { ...task, dueReminderSent: true };
        });

        if (newNotifs.length === 0) return state;

        return {
          tasks,
          notifications: [...newNotifs, ...(state.notifications || [])]
        };
      }),

      registerUser: async (data) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const name = data.name.trim().slice(0, 160);
        const email = data.email.trim().toLowerCase().slice(0, 320);
        const phone = data.phone.trim().slice(0, 80);
        const jobPosition = data.jobPosition.trim().slice(0, 160);

        if (!name || !email || !phone || !jobPosition || !profileEmailPattern.test(email)) {
          return { ok: false, error: 'Complete all fields with a valid email address.' };
        }
        if (!PHONE_PATTERN.test(phone)) {
          return { ok: false, error: 'Enter a valid phone number.' };
        }

        const state = get();
        const duplicatePending = (state.registrations || []).some(registration => (
          registration.status === 'Pending' && registration.email.toLowerCase() === email
        ));
        if (duplicatePending) {
          return { ok: false, error: 'This email already has a pending Staff registration.' };
        }
        const existingUser = state.users.some(user => (
          user.email?.toLowerCase() === email || user.name.toLowerCase() === name.toLowerCase()
        ));
        if (existingUser) {
          return { ok: false, error: 'An account with this name or email already exists.' };
        }

        if (shouldUseSecureSupabase()) {
          const password = data.password?.trim() || '';
          if (password.length < 12) {
            return { ok: false, error: 'Use a password with at least 12 characters.' };
          }
          const { data: signUpData, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
              data: {
                aitask_registration_source: 'staff_signup',
                name,
                phone,
                job_position: jobPosition,
              },
            },
          });
          if (error) return { ok: false, error: error.message };
          if (signUpData.session) await supabase.auth.signOut({ scope: 'local' });
          // When email confirmation is on, Supabase obfuscates an existing
          // email by returning a user with an empty identities array instead of
          // an error. Treat that as the duplicate it is.
          if (signUpData.user && (signUpData.user.identities?.length ?? 0) === 0) {
            return { ok: false, error: 'This email is already registered. Use the sign-in page instead.' };
          }
          if (!signUpData.user && !signUpData.session) {
            return { ok: false, error: 'This email is already registered. Use the sign-in page instead.' };
          }
          return { ok: true };
        }

        apply((current) => {
          const newReg: Registration = {
            name,
            email,
            phone,
            jobPosition,
            requestedRole: 'Staff',
            onboardingMode: 'self_signup',
            id: nowId('R'),
            status: 'Pending',
            createdAt: new Date().toISOString()
          };

          const superAdmins = current.users.filter(u => u.isSuperAdmin);
          const newNotifs = [...(current.notifications || [])];

          if (superAdmins.length > 0) {
            superAdmins.forEach(admin => {
              const notification = makeNotification({
                targetUserId: admin.id,
                title: 'New Registration',
                message: `${name} has registered and is waiting for your approval.`,
                route: { page: 'approvals' },
                iconType: 'status'
              });
              if (notification) newNotifs.unshift(notification);
            });
          }

          return {
            registrations: [...(current.registrations || []), newReg],
            notifications: newNotifs
          };
        });
        return { ok: true };
      },

      addUserBySuperAdmin: async (data) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        if (!currentUser || (!isBossKoo(currentUser) && currentUser.role !== 'Project Manager')) {
          return { ok: false, error: 'You do not have permission to add members.' };
        }
        const scopedPm = currentUser?.role === 'Project Manager' && !isBossKoo(currentUser);
        if (scopedPm && !['HOD', 'Staff'].includes(data.role)) return { ok: false, error: 'Project Managers can invite only HOD and Staff accounts.' };
        const projectIds = Array.from(new Set(data.projectIds || []));
        if (scopedPm) {
          if (!projectIds.length) return { ok: false, error: 'Choose at least one project for this member.' };
          if (projectIds.some(id => !state.projects.some(project => project.id === id && project.projectManagerIds?.includes(currentUser.id)))) {
            return { ok: false, error: 'You can assign members only to projects under your authority.' };
          }
        }

        const name = data.name.trim();
        const email = data.email?.trim();
        const initialPassword = data.password?.trim() || (shouldUseSecureSupabase() ? '' : DEFAULT_USER_PASSWORD);
        const sendInvitation = data.sendInvitation !== false;
        const companyName = data.role === 'Client' ? data.companyName?.trim() : undefined;
        const departments = normalizeMemberDepartments(data.role, data.departments, data.department);

        if (!name) return { ok: false, error: 'Member name is required.' };
        if (departments.length === 0 && data.role !== 'Project Manager') {
          return { ok: false, error: 'Choose at least one department.' };
        }
        if (initialPassword && initialPassword !== DEFAULT_USER_PASSWORD && initialPassword.length < 12) {
          return { ok: false, error: 'Custom initial passwords must be at least 12 characters.' };
        }
        if (data.role === 'Client' && !companyName) {
          return { ok: false, error: 'A company is required for Client users.' };
        }

        const selectedCustomRole = data.customRoleId
          ? get().rolePermissions.find(role => role.id === data.customRoleId)
          : undefined;
        if (data.customRoleId && !selectedCustomRole) {
          return { ok: false, error: 'Custom role was not found.' };
        }
        if (selectedCustomRole && selectedCustomRole.baseRole !== data.role) {
          return { ok: false, error: `This role can only be assigned to ${selectedCustomRole.baseRole} members.` };
        }

        const { onboardingRequestKey, pendingOnboardingCommand, retainOnboardingCommand, clearOnboardingCommand } = await import('../lib/onboardingCommand');
        const onboardingPayload = { name, email, role: data.role, departments, companyName, projectIds,
          customRoleId: data.customRoleId || null, workerType: ['Staff', 'HOD'].includes(data.role) ? data.workerType || 'employee' : 'employee',
          registrationId: data.registrationId || null, memberId: data.memberId || null, sendInvitation };
        const onboardingKey = shouldUseSecureSupabase() && currentUser.authUserId
          ? await onboardingRequestKey(currentUser.authUserId, onboardingPayload) : '';
        if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
        const duplicate = !scopedPm && !pendingOnboardingCommand(onboardingKey) && !data.memberId && !data.registrationId && get().users.some(user => (
          user.name.toLowerCase() === name.toLowerCase() ||
          (email && user.email?.toLowerCase() === email.toLowerCase())
        ));

        if (duplicate) {
          return { ok: false, error: 'A member with that name or email already exists.' };
        }

        const pendingRegistration = !data.registrationId && email
          ? get().registrations.find(registration => (
              registration.status === 'Pending' && registration.email.trim().toLowerCase() === email.toLowerCase()
            ))
          : undefined;
        if (pendingRegistration) {
          return {
            ok: false,
            error: 'This email already has a pending Staff signup. Approve it from Pending Registrations instead.',
          };
        }

        if (shouldUseSecureSupabase()) {
          if (!email || !profileEmailPattern.test(email)) {
            return { ok: false, error: 'A valid email is required for a secure invitation.' };
          }
          const registration = data.registrationId
            ? get().registrations.find(item => item.id === data.registrationId)
            : undefined;
          const needsTemporaryPassword = !sendInvitation && (
            !data.registrationId || registration?.onboardingMode === 'legacy_invite'
          );
          if (needsTemporaryPassword && initialPassword.length < 12) {
            return { ok: false, error: 'Temporary passwords must be at least 12 characters.' };
          }

          const { data: authData, error: authError } = await supabase.auth.getUser();
          if (authError || !authData.user) {
            return { ok: false, error: 'Your secure session has expired. Sign out, then sign in again.' };
          }
          if (!currentUser.authUserId || currentUser.authUserId !== authData.user.id) {
            await get().initializeBackend();
            return {
              ok: false,
              error: 'Your signed-in account changed. AiTask refreshed the session; please try again.',
            };
          }

          const { data: { session }, error: sessionError } = await supabase.auth.getSession();
          if (sessionError || !session?.access_token) {
            return { ok: false, error: 'Your secure session has expired. Sign out, then sign in again.' };
          }
          const { error } = await supabase.functions.invoke('invite-aitask-member', {
            headers: { Authorization: `Bearer ${session.access_token}` },
            body: {
              commandId: retainOnboardingCommand(onboardingKey),
              name,
              email,
              role: data.role,
              departments,
              department: getLegacyDepartmentMirror(data.role, departments),
              companyName,
              workerType: ['Staff', 'HOD'].includes(data.role) ? data.workerType || 'employee' : undefined,
              customRoleId: data.customRoleId,
              registrationId: data.registrationId,
              memberId: data.memberId,
              sendInvitation,
              password: needsTemporaryPassword ? initialPassword : undefined,
              projectIds,
            },
          });
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (error) return { ok: false, error: await getFunctionErrorMessage(error, 'Unable to send the invitation.') };
          clearOnboardingCommand(onboardingKey);
          if (!get().backend.hasLocalChanges && get().backend.pendingMutations === 0) {
            await get().pullBackendNow({ force: true });
          }
          return { ok: true };
        }

        const customRole = selectedCustomRole;

        const existingMember = scopedPm && email
          ? get().users.find(user => user.email?.toLowerCase() === email.toLowerCase())
          : undefined;
        if (existingMember) {
          apply(current => ({ projects: current.projects.map(project => projectIds.includes(project.id) ? {
            ...project,
            ...(data.role === 'HOD'
              ? { hodMemberIds: Array.from(new Set([...(project.hodMemberIds || []), existingMember.id])) }
              : { staffMemberIds: Array.from(new Set([...(project.staffMemberIds || []), existingMember.id])) }),
            updatedAt: new Date().toISOString(),
          } : project) }));
          return { ok: true };
        }

        const userId = nowId('U');
        try {
          await setLocalUserPassword(userId, initialPassword);
        } catch {
          return { ok: false, error: 'This browser could not save the member credential.' };
        }

        const newUser: User = {
          id: userId,
          name,
          email,
          role: data.role,
          departments,
          department: getLegacyDepartmentMirror(data.role, departments),
          mustResetPassword: true,
          companyName,
          workerType: ['Staff', 'HOD'].includes(data.role) ? data.workerType || 'employee' : undefined,
          isSuperAdmin: false,
          customRoleId: customRole?.id,
          customRoleName: customRole?.name,
          permissions: undefined,
          avatar: undefined,
          updatedAt: new Date().toISOString()
        };

        apply((state) => {
          const notification = makeNotification({
            targetUserId: currentUser.id,
            title: 'Member Added',
            message: `${currentUser.name} added ${name} as ${data.role}.`,
            route: { page: 'approvals' },
            iconType: 'success'
          });

          return {
          users: [...state.users, newUser],
          projects: state.projects.map(project => projectIds.includes(project.id) ? {
            ...project,
            ...(data.role === 'HOD'
              ? { hodMemberIds: Array.from(new Set([...(project.hodMemberIds || []), newUser.id])) }
              : { staffMemberIds: Array.from(new Set([...(project.staffMemberIds || []), newUser.id])) }),
            updatedAt: new Date().toISOString(),
          } : project),
          notifications: [
            ...(notification ? [notification] : []),
            ...(state.notifications || [])
          ]
          };
        });

        return { ok: true };
      },

      addCustomRole: (data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        if (!canCreateUsers(currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Boss Koo can create custom roles.' };
        }

        const name = data.name.trim();
        if (!name) return { ok: false, error: 'Role name is required.' };
        const permissions = sanitizeRolePermissions(data.permissions, data.baseRole, { departmentScoped: data.departmentScoped === true });
        const hasAnyPermission = permissions && Object.values(permissions).some(Boolean);
        if (!hasAnyPermission) return { ok: false, error: 'Choose at least one permission so members with this role keep workspace access.' };

        const duplicate = get().rolePermissions.some(role => role.name.toLowerCase() === name.toLowerCase());
        if (duplicate) return { ok: false, error: 'A role with this name already exists.' };

        const now = new Date().toISOString();
        const id = nowId('CR');
        const customRole: CustomRole = {
          ...data,
          permissions,
          id,
          name,
          description: data.description?.trim() || undefined,
          isProtected: false,
          isBuiltin: false,
          createdAt: now,
          updatedAt: now,
        };

        set((state) => ({
          rolePermissions: [...state.rolePermissions, customRole],
        }));

        return { ok: true, id };
      },

      updateCustomRole: (id, data) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        if (!canCreateUsers(currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Boss Koo can update custom roles.' };
        }

        const targetRole = get().rolePermissions.find(role => role.id === id);
        if (!targetRole) return { ok: false, error: 'Custom role was not found.' };
        const editingBuiltin = targetRole.isBuiltin;
        if (targetRole.isProtected && !editingBuiltin) return { ok: false, error: 'Protected roles cannot be changed.' };

        const nextName = editingBuiltin ? targetRole.name : data.name?.trim() || targetRole.name;
        const nextBaseRole = editingBuiltin ? targetRole.baseRole : data.baseRole || targetRole.baseRole;
        const nextDepartmentScoped = editingBuiltin ? nextBaseRole === 'HOD' : (data.departmentScoped ?? targetRole.departmentScoped);
        const duplicate = get().rolePermissions.some(role => role.id !== id && role.name.toLowerCase() === nextName.toLowerCase());
        if (duplicate) return { ok: false, error: 'A role with this name already exists.' };
        const nextPermissions = sanitizeRolePermissions(data.permissions ?? targetRole.permissions, nextBaseRole, { departmentScoped: nextDepartmentScoped === true });
        if (!Object.values(nextPermissions).some(Boolean)) {
          return { ok: false, error: 'Choose at least one permission so members with this role keep workspace access.' };
        }

        set((state) => {
          const nextRoles = state.rolePermissions.map(role => (
            role.id === id
              ? {
                  ...role,
                  ...data,
                  permissions: nextPermissions,
                  name: nextName,
                  baseRole: nextBaseRole,
                  departmentScoped: nextDepartmentScoped,
                  isProtected: editingBuiltin ? false : role.isProtected,
                  isBuiltin: editingBuiltin ? true : role.isBuiltin,
                  description: data.description !== undefined ? (data.description.trim() || undefined) : role.description,
                  updatedAt: new Date().toISOString(),
                }
              : role
          ));

          return {
            rolePermissions: nextRoles,
            users: state.users.map(user => (
              user.customRoleId === id
                ? { ...user, customRoleName: nextName }
                : user
            )),
          };
        });

        return { ok: true };
      },

      deleteCustomRole: (id) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        if (!canCreateUsers(currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Boss Koo can delete custom roles.' };
        }

        const targetRole = get().rolePermissions.find(role => role.id === id);
        if (!targetRole) return { ok: false, error: 'Custom role was not found.' };
        if (targetRole.isProtected || targetRole.isBuiltin || isHodRole(targetRole)) return { ok: false, error: 'Built-in roles cannot be deleted.' };

        set((state) => ({
          rolePermissions: state.rolePermissions.filter(role => role.id !== id),
          deletedRoleIds: Array.from(new Set([...(state.deletedRoleIds || []), id])),
          users: state.users.map(user => (
            user.customRoleId === id
              ? { ...user, customRoleId: undefined, customRoleName: undefined, permissions: undefined }
              : user
          )),
        }));

        return { ok: true };
      },

      assignCustomRoleToUser: (userId, customRoleId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        const currentUser = state.currentUser;
        if (!canCreateUsers(currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Boss Koo can assign custom roles.' };
        }

        const targetUser = get().users.find(user => user.id === userId);
        if (!targetUser) return { ok: false, error: 'User account was not found.' };
        if (isBossKoo(targetUser)) return { ok: false, error: 'Boss Koo keeps permanent super admin permissions.' };

        const customRole = customRoleId
          ? get().rolePermissions.find(role => role.id === customRoleId)
          : undefined;

        if (customRoleId && !customRole) return { ok: false, error: 'Custom role was not found.' };
        if (customRole?.isBuiltin) return { ok: false, error: 'Built-in roles are assigned through the member base role.' };
        if (customRole && customRole.baseRole !== targetUser.role) {
          return { ok: false, error: `This role can only be assigned to ${customRole.baseRole} members.` };
        }

        set((state) => ({
          users: state.users.map(user => (
            user.id === userId
              ? {
                  ...user,
                  customRoleId: customRole?.id,
                  customRoleName: customRole?.name,
                  permissions: undefined,
                  updatedAt: new Date().toISOString(),
                }
              : user
          )),
        }));

        return { ok: true };
      },

      changeMemberRole: async (userId, role, options = {}) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canCreateUsers(state.currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Boss Koo can change member roles.' };
        }

        const targetUser = state.users.find(user => user.id === userId);
        if (!targetUser) return { ok: false, error: 'User account was not found.' };
        if (isBossKoo(targetUser)) return { ok: false, error: 'Boss Koo keeps permanent super admin permissions.' };

        let customRole: CustomRole | undefined;
        if (options.customRoleId) {
          customRole = state.rolePermissions.find(item => item.id === options.customRoleId);
          if (!customRole) return { ok: false, error: 'Custom role was not found.' };
          if (customRole.isBuiltin) return { ok: false, error: 'Built-in roles are assigned through the member base role.' };
          if (customRole.baseRole !== role) return { ok: false, error: `This role can only be assigned to ${customRole.baseRole} members.` };
        }
        if (role === 'Client' && !options.companyName?.trim()) {
          return { ok: false, error: 'Choose a company for this client account.' };
        }

        let departments: Department[];
        if (role === 'Client') departments = ['Client'];
        else if (role === 'Project Manager') departments = [];
        else if (options.departments?.length) departments = normalizeMemberDepartments(role, options.departments);
        else departments = normalizeMemberDepartments(role, targetUser.departments, targetUser.department);
        if (['Staff', 'HOD'].includes(role) && departments.length === 0) {
          return { ok: false, error: 'Choose at least one department for this member.' };
        }
        const companyName = role === 'Client' ? options.companyName!.trim() : undefined;
        const legacyDepartment = role === 'Client'
          ? 'Client'
          : role === 'Project Manager'
            ? 'Management'
            : getLegacyDepartmentMirror(role, departments);

        if (shouldUseSecureSupabase()) {
          const previousStatus = state.backend.status;
          apply(current => ({
            backend: {
              ...current.backend,
              status: 'saving',
              isSaving: true,
              error: undefined,
              message: 'Saving member role.',
            },
          }));
          const result = await saveSecureMemberRole(targetUser, {
            role,
            customRoleId: customRole?.id,
            companyName,
            departments,
          });
          if (result.ok === false) {
            const terminal = isTerminalMemberMutationError(result.code);
            const hasRetainedMutation = Boolean(getRetainedSecureMemberMutation());
            apply(current => ({
              backend: {
                ...current.backend,
                status: terminal
                  ? previousStatus
                  : result.code === 'CONFLICT'
                    ? 'conflict'
                    : result.code === 'OFFLINE'
                      ? 'offline'
                      : 'retry_required',
                isSaving: false,
                pendingMutations: hasRetainedMutation
                  ? Math.max(1, current.backend.pendingMutations)
                  : current.backend.pendingMutations,
                error: terminal ? undefined : result.error,
                conflict: result.conflict,
                message: terminal ? current.backend.message : result.error,
              },
            }));
            return { ok: false, code: result.code, error: result.error };
          }

          const updatedAt = result.data.member?.updated_at || new Date().toISOString();
          const version = Number(result.data.member?.version) || Math.max(1, Number(targetUser.version) || 1) + 1;
          isApplyingRemoteSnapshot = true;
          apply(current => ({
            users: current.users.map(user => user.id === userId
              ? {
                  ...user,
                  role,
                  customRoleId: customRole?.id,
                  customRoleName: customRole?.name,
                  companyName,
                  departments,
                  department: legacyDepartment,
                  permissions: undefined,
                  version,
                  updatedAt,
                }
              : user),
            backend: {
              ...current.backend,
              status: 'live',
              isSaving: false,
              hasRemoteUpdate: false,
              hasLocalChanges: false,
              pendingMutations: 0,
              pendingCommandType: undefined,
              workspaceVersion: result.workspaceVersion,
              remoteVersion: result.workspaceVersion,
              lastSavedAt: updatedAt,
              lastSyncedAt: updatedAt,
              error: undefined,
              conflict: undefined,
              message: 'Saved.',
            },
          }));
          isApplyingRemoteSnapshot = false;
          return { ok: true };
        }

        apply(current => ({
          users: current.users.map(user => user.id === userId
            ? {
                ...user,
                role,
                customRoleId: customRole?.id,
                customRoleName: customRole?.name,
                companyName,
                departments,
                department: legacyDepartment,
                permissions: undefined,
                updatedAt: new Date().toISOString(),
              }
            : user),
        }));
        return { ok: true };
      },

      updateMemberDepartments: async (userId, requestedDepartments) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canCreateUsers(state.currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Boss Koo can manage member departments.' };
        }

        const targetUser = state.users.find(user => user.id === userId);
        if (!targetUser) return { ok: false, error: 'User account was not found.' };
        if (targetUser.role === 'Client') {
          return { ok: false, error: 'Client accounts remain assigned only to Client.' };
        }

        const departments = normalizeMemberDepartments(targetUser.role, requestedDepartments);
        if (departments.length === 0 && targetUser.role !== 'Project Manager') {
          return { ok: false, error: 'Choose at least one department.' };
        }
        const currentDepartments = normalizeMemberDepartments(
          targetUser.role,
          targetUser.departments,
          targetUser.department,
        );
        if (
          departments.length === currentDepartments.length
          && departments.every((department, index) => department === currentDepartments[index])
        ) {
          return { ok: true };
        }

        if (shouldUseSecureSupabase()) {
          const previousStatus = state.backend.status;
          apply(current => ({
            backend: {
              ...current.backend,
              status: 'saving',
              isSaving: true,
              error: undefined,
              message: 'Saving member departments.',
            },
          }));
          const result = await saveSecureMemberDepartments(targetUser, departments);
          if (result.ok === false) {
            const terminal = isTerminalMemberMutationError(result.code);
            const hasRetainedMutation = Boolean(getRetainedSecureMemberMutation());
            apply(current => ({
              backend: {
                ...current.backend,
                status: terminal
                  ? previousStatus
                  : result.code === 'CONFLICT'
                    ? 'conflict'
                    : result.code === 'OFFLINE'
                      ? 'offline'
                      : 'retry_required',
                isSaving: false,
                pendingMutations: hasRetainedMutation
                  ? Math.max(1, current.backend.pendingMutations)
                  : current.backend.pendingMutations,
                error: terminal ? undefined : result.error,
                conflict: result.conflict,
                message: terminal ? current.backend.message : result.error,
              },
            }));
            return { ok: false, code: result.code, error: result.error };
          }

          const updatedAt = result.data.member?.updated_at || new Date().toISOString();
          const version = Number(result.data.member?.version) || Math.max(1, Number(targetUser.version) || 1) + 1;
          isApplyingRemoteSnapshot = true;
          apply(current => ({
            users: current.users.map(user => user.id === userId
              ? {
                  ...user,
                  departments,
                  department: getLegacyDepartmentMirror(user.role, departments),
                  version,
                  updatedAt,
                }
              : user),
            backend: {
              ...current.backend,
              status: 'live',
              isSaving: false,
              hasRemoteUpdate: false,
              hasLocalChanges: false,
              pendingMutations: 0,
              pendingCommandType: undefined,
              workspaceVersion: result.workspaceVersion,
              remoteVersion: result.workspaceVersion,
              lastSavedAt: updatedAt,
              lastSyncedAt: updatedAt,
              error: undefined,
              conflict: undefined,
              message: 'Saved.',
            },
          }));
          isApplyingRemoteSnapshot = false;
          return { ok: true };
        }

        apply(current => ({
          users: current.users.map(user => user.id === userId
            ? {
                ...user,
                departments,
                department: getLegacyDepartmentMirror(user.role, departments),
                updatedAt: new Date().toISOString(),
              }
            : user),
        }));
        return { ok: true };
      },

      updateMemberPermissions: async (userId, requestedPermissions) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canCreateUsers(state.currentUser, state.rolePermissions)) {
          return { ok: false, error: 'Only Boss Koo can manage Staff and HOD permissions.' };
        }

        const targetUser = state.users.find(user => user.id === userId);
        if (!targetUser) return { ok: false, error: 'User account was not found.' };
        if (!['Staff', 'HOD'].includes(targetUser.role) || isBossKoo(targetUser)) {
          return { ok: false, error: 'Only Staff and HOD permissions can be customized.' };
        }

        const permissions = requestedPermissions
          ? sanitizeRolePermissions(requestedPermissions, targetUser.role, { departmentScoped: isDepartmentScopedUser(targetUser, state.rolePermissions) })
          : undefined;
        if (permissions && !Object.values(permissions).some(Boolean)) {
          return { ok: false, error: 'Choose at least one permission or reset to role defaults.' };
        }

        if (shouldUseSecureSupabase()) {
          const previousStatus = state.backend.status;
          apply(current => ({
            backend: {
              ...current.backend,
              status: 'saving',
              isSaving: true,
              error: undefined,
              message: 'Saving member permissions.',
            },
          }));
          const result = await saveSecureMemberPermissions(targetUser, permissions || null);
          if (result.ok === false) {
            const terminal = isTerminalMemberMutationError(result.code);
            const hasRetainedMutation = Boolean(getRetainedSecureMemberMutation());
            apply(current => ({
              backend: {
                ...current.backend,
                status: terminal
                  ? previousStatus
                  : result.code === 'CONFLICT'
                    ? 'conflict'
                    : result.code === 'OFFLINE'
                      ? 'offline'
                      : 'retry_required',
                isSaving: false,
                pendingMutations: hasRetainedMutation
                  ? Math.max(1, current.backend.pendingMutations)
                  : current.backend.pendingMutations,
                error: terminal ? undefined : result.error,
                conflict: result.conflict,
                message: result.error,
              },
            }));
            return { ok: false, code: result.code, error: result.error };
          }

          const updatedAt = result.data.member?.updated_at || new Date().toISOString();
          const version = Number(result.data.member?.version) || Math.max(1, Number(targetUser.version) || 1) + 1;
          isApplyingRemoteSnapshot = true;
          apply(current => ({
            users: current.users.map(user => user.id === userId
              ? { ...user, permissions, version, updatedAt }
              : user),
            backend: {
              ...current.backend,
              status: 'live',
              isSaving: false,
              hasRemoteUpdate: false,
              hasLocalChanges: false,
              pendingMutations: 0,
              pendingCommandType: undefined,
              workspaceVersion: result.workspaceVersion,
              remoteVersion: result.workspaceVersion,
              lastSavedAt: updatedAt,
              lastSyncedAt: updatedAt,
              error: undefined,
              conflict: undefined,
              message: 'Saved.',
            },
          }));
          isApplyingRemoteSnapshot = false;
          return { ok: true };
        }

        apply(current => ({
          users: current.users.map(user => user.id === userId
            ? { ...user, permissions, updatedAt: new Date().toISOString() }
            : user),
        }));
        return { ok: true };
      },

      approveRegistration: (id, role, departmentsInput, companyName, customRoleId) => {
        const state = get();
        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
        if (!canApproveRegistrations(state.currentUser, state.rolePermissions)) return { ok: false, error: 'Only Boss Koo can approve registrations.' };

        const reg = state.registrations.find(r => r.id === id);
        if (!reg) return { ok: false, error: 'Registration not found.' };
        if (reg.status !== 'Pending') return { ok: false, error: 'This registration has already been reviewed.' };
        const selectedCustomRole = customRoleId
          ? state.rolePermissions.find(item => item.id === customRoleId)
          : undefined;
        if (customRoleId && !selectedCustomRole) return { ok: false, error: 'Custom role was not found.' };
        if (selectedCustomRole && selectedCustomRole.baseRole !== role) {
          return { ok: false, error: `This role can only be assigned to ${selectedCustomRole.baseRole} members.` };
        }
        if (shouldUseSecureSupabase()) {
          set(current => ({
            registrations: current.registrations.map(r => r.id === id ? { ...r, status: 'Approved' } : r),
          }));
          return { ok: true };
        }
        const customRole = selectedCustomRole;
        const departments = normalizeMemberDepartments(role, departmentsInput);
        if (departments.length === 0 && role !== 'Project Manager') return { ok: false, error: 'Choose at least one department before approving this member.' };

        const duplicate = state.users.some(user => (
          user.name.toLowerCase() === reg.name.toLowerCase() ||
          (reg.email && user.email?.toLowerCase() === reg.email.toLowerCase())
        ));
        if (duplicate) return { ok: false, error: 'A member with this name or email already exists. Review the registration before approving.' };

        const userId = nowId('U');
        const newUser: User = {
          id: userId,
          name: reg.name,
          email: reg.email,
          phone: reg.phone,
          jobPosition: reg.jobPosition,
          mustResetPassword: true,
          role,
          departments,
          department: getLegacyDepartmentMirror(role, departments),
          companyName,
          customRoleId: customRole?.id,
          customRoleName: customRole?.name,
          avatar: undefined,
          updatedAt: new Date().toISOString()
        };

        void setLocalUserPassword(userId, DEFAULT_USER_PASSWORD).catch(() => undefined);

        set(current => ({
          registrations: current.registrations.map(r => r.id === id ? { ...r, status: 'Approved' } : r),
          users: [...current.users, newUser]
        }));
        return { ok: true };
      },

      rejectRegistration: (id) => {
        let result: MutationActionResult = { ok: false, error: 'Unable to reject this registration.' };
        set((state) => {
        if (isWorkspaceMutationLocked(state)) {
          useToastStore.getState().addToast(pendingMutationMessage, 'warning');
          result = { ok: false, error: pendingMutationMessage };
          return state;
        }
        if (!canApproveRegistrations(state.currentUser, state.rolePermissions)) {
          result = { ok: false, error: 'Only Boss Koo can reject registrations.' };
          return state;
        }
        const registration = state.registrations.find(item => item.id === id);
        if (!registration) {
          result = { ok: false, error: 'Registration not found.' };
          return state;
        }
        if (registration.status !== 'Pending') {
          result = { ok: false, error: 'This registration has already been reviewed.' };
          return state;
        }
        result = { ok: true };
        return {
          registrations: state.registrations.map(r => r.id === id ? { ...r, status: 'Rejected' } : r)
        };
        });
        return result;
      },

      requestMemberDeactivation: async (userId) => {
        const state = get();
        const actor = state.currentUser;
        const target = state.users.find(user => user.id === userId);
        if (!actor || actor.role !== 'Project Manager' || isBossKoo(actor)) return { ok: false, error: 'Project Manager access is required.' };
        if (!target || !['HOD', 'Staff'].includes(target.role) || target.isSuperAdmin) return { ok: false, error: 'This account is not eligible for a deactivation request.' };
        const actorProjects = state.projects.filter(project => project.projectManagerIds?.includes(actor.id));
        if (!actorProjects.some(project => project.hodMemberIds?.includes(userId) || project.staffMemberIds?.includes(userId))) {
          return { ok: false, error: 'This member is outside your assigned project scope.' };
        }
        if (shouldUseSecureSupabase()) {
          const { data: { session }, error: sessionError } = await supabase.auth.getSession();
          if (sessionError || !session?.access_token) return { ok: false, error: 'Your secure session has expired. Sign out, then sign in again.' };
          const { error } = await supabase.functions.invoke('invite-aitask-member', {
            headers: { Authorization: `Bearer ${session.access_token}` },
            body: { action: 'request_member_deactivation', memberId: userId, commandId: crypto.randomUUID() },
          });
          if (error) return { ok: false, error: await getFunctionErrorMessage(error, 'Unable to request account deactivation.') };
          return { ok: true };
        }
        set(current => ({ notifications: [...current.notifications, ...current.users.filter(isBossKoo).map(boss => makeNotification({
          targetUserId: boss.id,
          title: 'Account Deactivation Requested',
          message: `${actor.name} requested deactivation of ${target.name}. Review all project memberships before acting.`,
          route: { page: 'approvals', entityId: target.id },
          iconType: 'alert',
        }))] }));
        return { ok: true };
      },

      deleteUser: async (userId) => {
        const sessionToken = captureWorkspaceSession();
        const apply: typeof set = (patch) => { if (isWorkspaceSessionCurrent(sessionToken)) set(patch); };

        const state = get();
        const targetUser = state.users.find(user => user.id === userId);

        if (!canDeleteUser(state.currentUser, targetUser, state.rolePermissions)) {
          const error = !targetUser
            ? 'User account was not found.'
            : targetUser.id === state.currentUser?.id
              ? 'You cannot delete your own account.'
              : isBossKoo(targetUser)
                ? 'Protected super admin accounts cannot be deleted.'
                : 'Only Boss Koo can delete members.';

          return { ok: false, error };
        }

        if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };

        if (shouldUseSecureSupabase()) {
          const { data: { session }, error: sessionError } = await supabase.auth.getSession();
          if (sessionError || !session?.access_token) {
            return { ok: false, error: 'Your secure session has expired. Sign out, then sign in again.' };
          }
          const { error } = await supabase.functions.invoke('invite-aitask-member', {
            headers: { Authorization: `Bearer ${session.access_token}` },
            body: { action: 'delete_member', memberId: userId },
          });
          if (!isWorkspaceSessionCurrent(sessionToken)) return { ok: false, error: 'Your session changed. Sign in again.' };
          if (error) return { ok: false, error: await getFunctionErrorMessage(error, 'Unable to delete the member account.') };
          try {
            clearLocalUserPassword(userId);
          } catch {
            /* credential storage unavailable */
          }
          if (!get().backend.hasLocalChanges && get().backend.pendingMutations === 0) {
            await get().pullBackendNow({ force: true, silent: true });
          }
          return { ok: true };
        }

        apply((current) => {
          const notification = makeNotification({
            targetUserId: state.currentUser?.id,
            title: 'Member Removed',
            message: `${state.currentUser?.name || 'Super admin'} removed ${targetUser?.name}. ${state.tasks.some(task => task.assignedTo === userId) ? 'Their assigned tasks are now unassigned.' : ''}`,
            route: { page: 'approvals' },
            iconType: 'alert'
          });

          return {
          users: current.users.filter(user => user.id !== userId),
          deletedUserIds: Array.from(new Set([...(current.deletedUserIds || []), userId])),
          tasks: current.tasks.map(task => getTaskAssigneeIds(task).includes(userId)
            ? {
                ...task,
                assignedTo: task.assignedTo === userId ? '' : task.assignedTo,
                secondaryAssigneeId: task.secondaryAssigneeId === userId ? undefined : task.secondaryAssigneeId,
                updatedAt: new Date().toISOString(),
              }
            : task
          ),
          notifications: [
            ...(notification ? [notification] : []),
            ...(current.notifications || []).filter(notification => notification.targetUserId !== userId)
          ],
          };
        });
        try {
          clearLocalUserPassword(userId);
        } catch {
          /* credential storage unavailable */
        }

        return { ok: true };
      },

      _forceSyncMockData: () => {
        if (!(import.meta.env.DEV || import.meta.env.VITE_AITASK_BACKEND === 'local')) return;
        if (!shouldShowDemoLogin() || get().backend.mode === 'supabase' || shouldUseSecureSupabase()) return;

        set((state) => {
          // Keep local development seeds compatible without touching hosted workspaces.
          const usersWithProtectedOwner = state.users
            .filter(user => !retiredDemoUserIdSet.has(user.id))
            .map(user => {
              const isBoss = user.id === 'u-boss' || user.name === 'Boss Koo';
              const normalizedUser = normalizeUserAccount(user);

              return {
                ...normalizedUser,
                ...(isBoss ? { isSuperAdmin: true } : {}),
              };
            });

          const newUsers = mockUsers
            .filter(mu => !usersWithProtectedOwner.some(su => su.id === mu.id))
            .map(user => normalizeUserAccount(user));
          const newProjects = mockProjects.filter(mp => !state.projects.some(sp => sp.id === mp.id));
          const retiredTaskIds = new Set(state.tasks
            .filter(task => retiredDemoUserIdSet.has(task.assignedTo) || retiredDemoUserIdSet.has(task.createdBy))
            .map(task => task.id));
          const tasksWithoutLegacyDemo = state.tasks.filter(task => (
            !legacyDemoTaskIdSet.has(task.id) && !retiredTaskIds.has(task.id)
          ));
          const notificationsWithoutRetiredDemo = state.notifications.filter(notification => (
            !notification.targetUserId || !retiredDemoUserIdSet.has(notification.targetUserId)
          ) && (
            !notification.route.entityId || !retiredTaskIds.has(notification.route.entityId)
          ));
          const newTasks = mockTasks.filter(mt => !tasksWithoutLegacyDemo.some(st => st.id === mt.id));
          const nextUsers = [...usersWithProtectedOwner, ...newUsers];
          const normalizedUsersChanged = usersWithProtectedOwner.some(user => {
            const previous = state.users.find(item => item.id === user.id);
            if (!previous) return true;
            return Boolean(previous.password) ||
              previous.mustResetPassword !== user.mustResetPassword ||
              previous.isSuperAdmin !== user.isSuperAdmin;
          });

          if (
            !normalizedUsersChanged &&
            newUsers.length === 0 &&
            newProjects.length === 0 &&
            newTasks.length === 0 &&
            usersWithProtectedOwner.length === state.users.length &&
            tasksWithoutLegacyDemo.length === state.tasks.length &&
            notificationsWithoutRetiredDemo.length === state.notifications.length
          ) {
            return state;
          }

          return {
            users: nextUsers,
            currentUser: getCurrentUserFromSnapshot(state.currentUser, nextUsers),
            projects: [...state.projects, ...newProjects],
            tasks: [...tasksWithoutLegacyDemo, ...newTasks],
            notifications: notificationsWithoutRetiredDemo,
          };
        });

        // The service walkthrough is intentionally limited to an explicitly local browser
        // workspace. It never creates a pending mutation or reaches a Supabase command.
        if (!(import.meta.env.DEV || import.meta.env.VITE_AITASK_BACKEND === 'local')
          || !isLocalServiceDemoEnabled() || hasLocalServiceData(get()) || getLocalServiceDemoVersion() === LOCAL_SERVICE_DEMO_VERSION) return;

        const fixture = createLocalServiceDemoFixture();
        const demoUserIds = new Set(fixture.users.map(user => user.id));
        set((state) => {
          const users = [
            ...state.users.filter(user => !demoUserIds.has(user.id)),
            ...fixture.users.map(user => normalizeUserAccount(user)),
          ];
          return {
            users,
            currentUser: getCurrentUserFromSnapshot(state.currentUser, users),
            clients: [...state.clients, ...fixture.clients],
            tasks: [...state.tasks, ...fixture.tasks],
            servicePackages: [...state.servicePackages, ...fixture.servicePackages],
            clientPlans: [...state.clientPlans, ...fixture.clientPlans],
            serviceCycles: [...state.serviceCycles, ...fixture.serviceCycles],
            deliverables: [...state.deliverables, ...fixture.deliverables],
            cycleComments: [...state.cycleComments, ...fixture.cycleComments],
            serviceWorkflowTemplates: [
              ...state.serviceWorkflowTemplates,
              ...fixture.serviceWorkflowTemplates.filter(template => !state.serviceWorkflowTemplates.some(item => item.id === template.id)),
            ],
            servicePricingSnapshots: [...state.servicePricingSnapshots, ...fixture.servicePricingSnapshots],
          };
        });
        setLocalServiceDemoVersion();
      },

      resetLocalServiceDemo: () => {
        if (!(import.meta.env.DEV || import.meta.env.VITE_AITASK_BACKEND === 'local')) return { ok: false, error: 'The sample workspace is available only in an explicit local browser session.' };
        const state = get();
        if (!isLocalServiceDemoEnabled() || state.backend.mode !== 'local' || shouldUseSecureSupabase()) {
          return { ok: false, error: 'The sample workspace is available only in an explicit local browser session.' };
        }
        if (!state.currentUser || state.currentUser.role !== 'Project Manager') {
          return { ok: false, error: 'Only a Project Manager or Boss Koo can reset the sample workspace.' };
        }

        const fixture = createLocalServiceDemoFixture();
        const demoUserIds = new Set(fixture.users.map(user => user.id));
        set((current) => {
          const users = [
            ...current.users.filter(user => !demoUserIds.has(user.id)),
            ...fixture.users.map(user => normalizeUserAccount(user)),
          ];
          return {
            users,
            currentUser: getCurrentUserFromSnapshot(current.currentUser, users),
            clients: replaceLocalServiceDemoRecords(current.clients, fixture.clients),
            tasks: replaceLocalServiceDemoRecords(current.tasks, fixture.tasks),
            servicePackages: replaceLocalServiceDemoRecords(current.servicePackages, fixture.servicePackages),
            clientPlans: replaceLocalServiceDemoRecords(current.clientPlans, fixture.clientPlans),
            serviceCycles: replaceLocalServiceDemoRecords(current.serviceCycles, fixture.serviceCycles),
            deliverables: replaceLocalServiceDemoRecords(current.deliverables, fixture.deliverables),
            cycleComments: replaceLocalServiceDemoRecords(current.cycleComments, fixture.cycleComments),
            serviceWorkflowTemplates: [
              ...current.serviceWorkflowTemplates,
              ...fixture.serviceWorkflowTemplates.filter(template => !current.serviceWorkflowTemplates.some(item => item.id === template.id)),
            ],
            servicePricingSnapshots: replaceLocalServiceDemoRecords(current.servicePricingSnapshots, fixture.servicePricingSnapshots),
          };
        });
        setLocalServiceDemoVersion();
        return { ok: true };
      },

      addTaskStatus: (status) => {
        if (isWorkspaceMutationLocked(get())) return { ok: false, error: pendingMutationMessage };
        if (!isBossKoo(get().currentUser)) return { ok: false, error: 'Only Boss Koo can manage task statuses.' };
        const trimmed = status.trim();
        if (!trimmed) {
          return { ok: false, error: 'Status name cannot be empty.' };
        }
        if (trimmed.length > 50) {
          return { ok: false, error: 'Status name must be 50 characters or less.' };
        }
        const exists = get().taskStatuses.some(
          (s) => s.toLowerCase() === trimmed.toLowerCase()
        );
        if (exists) {
          return { ok: false, error: 'A status with this name already exists.' };
        }
        set((state) => ({
          taskStatuses: [...state.taskStatuses, trimmed],
          deletedTaskStatuses: (state.deletedTaskStatuses || []).filter(s => s.toLowerCase() !== trimmed.toLowerCase())
        }));
        return { ok: true };
      },

      deleteTaskStatus: (status) => {
        if (isWorkspaceMutationLocked(get())) return { ok: false, error: pendingMutationMessage };
        if (!isBossKoo(get().currentUser)) return { ok: false, error: 'Only Boss Koo can manage task statuses.' };
        const DEFAULTS = ['Pending', 'In Progress', 'Waiting Approval', 'Completed', 'Cancelled'];
        if (DEFAULTS.some(d => d.toLowerCase() === status.toLowerCase())) {
          return { ok: false, error: 'Cannot delete default system status.' };
        }
        const inUse = get().tasks.some(task => task.status.toLowerCase() === status.toLowerCase());
        if (inUse) {
          return { ok: false, error: 'Cannot delete status because it is currently assigned to tasks.' };
        }
        set((state) => ({
          taskStatuses: state.taskStatuses.filter(s => s.toLowerCase() !== status.toLowerCase()),
          deletedTaskStatuses: Array.from(new Set([...(state.deletedTaskStatuses || []), status.toLowerCase()]))
        }));
        return { ok: true };
      }
    });
    },
    {
      name: PERSIST_KEY,
      version: 5,
      storage: createJSONStorage(() => safeStorageAdapter),
      merge: mergePersistedWorkspace,
      migrate: (persistedState, version) => {
        if (shouldUseSupabase()) return {};
        const saved = persistedState as StoreState;
        return version < 5 ? { ...saved, clientPlans: migrateLegacyPlanSchedules(saved.clientPlans || []) } : saved;
      },
      onRehydrateStorage: () => (_state, error) => {
        if (error) {
          safeStorageAdapter.removeItem(PERSIST_KEY);
          useToastStore.getState().addToast(msg('errors.workspaceReset'), 'error');
        }
      },
      partialize: (state) => {
        if (shouldUseSupabase()) return {};

        return {
          // Local-only development keeps its browser workspace; Supabase mode persists nothing here.
          currentUser: state.currentUser
            ? stripPassword(state.currentUser as User & { password?: string })
            : null,
          tasks: state.tasks,
          projects: state.projects,
          clients: state.clients,
          users: state.users.map(user => stripPassword(user as User & { password?: string })),
          registrations: state.registrations.map(r => stripPassword(r)),
          notifications: state.notifications,
          rolePermissions: state.rolePermissions,
          taskStatuses: state.taskStatuses,
          deletedUserIds: state.deletedUserIds || [],
          deletedRoleIds: state.deletedRoleIds || [],
          deletedTaskStatuses: state.deletedTaskStatuses || [],
          deletedClientIds: state.deletedClientIds || [],
          servicePackages: state.servicePackages,
          clientPlans: state.clientPlans,
          serviceCycles: state.serviceCycles,
          serviceCyclePayments: state.serviceCyclePayments,
          deliverables: state.deliverables,
          cycleComments: state.cycleComments,
          serviceWorkflowTemplates: state.serviceWorkflowTemplates,
          servicePricingSnapshots: state.servicePricingSnapshots,
        };
      },
    }
  )
);

let backendAutoSyncStarted = false;
let backendAutoSyncCleanup: (() => void) | null = null;
export const startBackendAutoSync = () => {
  if (backendAutoSyncStarted || !useStore.getState().currentUser || typeof window === 'undefined') return;
  backendAutoSyncStarted = true;
  let accessRealtimeCleanup: (() => void) | null = null;
  let accessRealtimeKey: string | null = null;
  let workspaceRealtimeCleanup: (() => void) | null = null;
  let workspaceRealtimeKey: string | null = null;
  let taskRealtimeCleanup: (() => void) | null = null;
  let taskRealtimeKey: string | null = null;
  let notificationRealtimeCleanup: (() => void) | null = null;
  let notificationRealtimeKey: string | null = null;
  let localStorageSyncCleanup: (() => void) | null = null;
  let realtimeRetryTimer: number | null = null;
  let realtimeRetryAttempt = 0;
  let lastRealtimeFailureToastAt = 0;
  const accessRefresh = createAccessRefreshCoordinator(
    () => {
      const state = useStore.getState();
      return {
        hasCurrentUser: Boolean(state.currentUser),
        isPulling: state.backend.isPulling,
        isSaving: state.backend.isSaving,
        hasPendingChange: isPullBlockedByPendingChange(state),
      };
    },
    () => useStore.getState().pullBackendNow({ force: true, silent: true }),
  );
  const reportRealtimeFailure = () => {
    const now = Date.now();
    if (now - lastRealtimeFailureToastAt > 30_000) {
      lastRealtimeFailureToastAt = now;
      useToastStore.getState().addToast(msg('errors.realtimeUnavailable'), 'warning');
    }
    // Realtime is an invalidation accelerator, not the source of truth. Pull
    // immediately after a channel failure so a missed event does not wait for
    // the fifteen-second safety poll.
    accessRefresh.request();
    if (realtimeRetryTimer === null) {
      const delay = Math.min(30_000, 1_000 * (2 ** realtimeRetryAttempt));
      realtimeRetryAttempt = Math.min(realtimeRetryAttempt + 1, 5);
      realtimeRetryTimer = window.setTimeout(() => {
        realtimeRetryTimer = null;
        if (!useStore.getState().currentUser || !shouldUseSecureSupabase()) return;
        accessRealtimeKey = null;
        workspaceRealtimeKey = null;
        taskRealtimeKey = null;
        notificationRealtimeKey = null;
        syncAccessRealtime();
        syncWorkspaceRealtime();
        syncTaskRealtime();
        syncNotificationRealtime();
        accessRefresh.request();
      }, delay);
    }
  };

  const syncAccessRealtime = () => {
    const currentUser = useStore.getState().currentUser;
    const authUserId = currentUser?.authUserId;
    const builtinRoleId = currentUser ? getBuiltinRoleId(currentUser.role) : undefined;
    const key = authUserId ? `${authUserId}:${currentUser?.customRoleId || ''}:${builtinRoleId || ''}` : null;
    if (key === accessRealtimeKey) return;
    accessRefresh.reset();
    accessRealtimeCleanup?.();
    accessRealtimeCleanup = null;
    accessRealtimeKey = key;
    if (!shouldUseSecureSupabase() || !authUserId) return;
    accessRealtimeCleanup = subscribeToCurrentMemberAccessChanges(
      authUserId,
      currentUser?.customRoleId,
      builtinRoleId,
      accessRefresh.request,
      reportRealtimeFailure,
    );
  };

  const syncWorkspaceRealtime = () => {
    const currentUser = useStore.getState().currentUser;
    const key = shouldUseSecureSupabase() && currentUser ? SECURE_WORKSPACE_ID : null;
    if (key === workspaceRealtimeKey) return;
    workspaceRealtimeCleanup?.();
    workspaceRealtimeCleanup = null;
    workspaceRealtimeKey = key;
    if (!key) return;
    workspaceRealtimeCleanup = subscribeToWorkspaceRevisionChanges(key, accessRefresh.request, reportRealtimeFailure);
  };

  const syncTaskRealtime = () => {
    const currentUser = useStore.getState().currentUser;
    const key = shouldUseSecureSupabase() && currentUser ? SECURE_WORKSPACE_ID : null;
    if (key === taskRealtimeKey) return;
    taskRealtimeCleanup?.();
    taskRealtimeCleanup = null;
    taskRealtimeKey = key;
    if (!key) return;
    taskRealtimeCleanup = subscribeToWorkspaceTaskChanges(key, accessRefresh.request, reportRealtimeFailure);
  };

  const syncNotificationRealtime = () => {
    const currentUser = useStore.getState().currentUser;
    const key = shouldUseSecureSupabase() && currentUser ? SECURE_WORKSPACE_ID : null;
    if (key === notificationRealtimeKey) return;
    notificationRealtimeCleanup?.();
    notificationRealtimeCleanup = null;
    notificationRealtimeKey = key;
    if (!key) return;
    notificationRealtimeCleanup = subscribeToWorkspaceNotificationChanges(
      key,
      accessRefresh.request,
      reportRealtimeFailure,
    );
  };

  // Local mode is intentionally browser-only, but two open tabs should still
  // see a saved task without requiring a manual reload. The storage event is
  // emitted by the browser in every other tab after Zustand persists the
  // workspace; secure Supabase mode does not persist workspace rows here.
  if (!shouldUseSupabase()) {
    const handleLocalStorage = (event: StorageEvent) => {
      if (event.key !== PERSIST_KEY || !event.newValue || (event.storageArea && event.storageArea !== window.localStorage)) return;
      const state = useStore.getState();
      if (!state.currentUser || isSyncBusy(state)) return;
      void useStore.persist.rehydrate();
    };
    window.addEventListener('storage', handleLocalStorage);
    localStorageSyncCleanup = () => window.removeEventListener('storage', handleLocalStorage);
  }

  // A role, permission, department, or custom-role change can invalidate a
  // pending command that was built under the previous access level. When that
  // happens, discard the stale pending work and reload the canonical workspace
  // so the member can retry cleanly instead of hitting a permanent
  // "You do not have permission to make this change." denial.
  const accessSignature = (user: User | null | undefined) => (
    user
      ? JSON.stringify({
        role: user.role,
        super: Boolean(user.isSuperAdmin),
        customRoleId: user.customRoleId || '',
        departments: user.departments || [],
        permissions: user.permissions || {},
      })
      : null
  );

  const discardPendingForAccessChange = () => {
    const state = useStore.getState();
    const hasPending = state.backend.hasLocalChanges
      || (state.backend.pendingMutations || 0) > 0
      || Boolean(getRetainedSecureCommand())
      || Boolean(getRetainedSecureMemberMutation());
    if (!hasPending) return;
    void state.discardMutation({ confirm: false });
    useToastStore.getState().addToast(
      msg('errors.accessChanged'),
      'warning',
    );
  };

  syncAccessRealtime();
  syncWorkspaceRealtime();
  syncTaskRealtime();
  syncNotificationRealtime();
  const unsubscribeAccessRealtime = useStore.subscribe((state, previousState) => {
    if (
      state.currentUser?.authUserId !== previousState.currentUser?.authUserId
      || state.currentUser?.customRoleId !== previousState.currentUser?.customRoleId
      || state.currentUser?.role !== previousState.currentUser?.role
    ) syncAccessRealtime();

    if (state.currentUser?.authUserId !== previousState.currentUser?.authUserId) {
      syncWorkspaceRealtime();
      syncTaskRealtime();
      syncNotificationRealtime();
    }

    const previousSignature = accessSignature(previousState.currentUser);
    const nextSignature = accessSignature(state.currentUser);
    if (previousSignature && nextSignature && previousSignature !== nextSignature) {
      discardPendingForAccessChange();
    }
  });

  const unsubscribeBackendState = useStore.subscribe((state, previousState) => {
    accessRefresh.onStateChange();

    if (!shouldUseSupabase() || state.backend.isLoading || state.backend.isPulling || isApplyingRemoteSnapshot || isApplyingNotificationRead) return;

    const workspaceChanged =
      state.users !== previousState.users ||
      state.clients !== previousState.clients ||
      state.projects !== previousState.projects ||
      state.tasks !== previousState.tasks ||
      state.notifications !== previousState.notifications ||
      state.registrations !== previousState.registrations ||
      state.rolePermissions !== previousState.rolePermissions ||
      state.taskStatuses !== previousState.taskStatuses ||
      state.deletedUserIds !== previousState.deletedUserIds ||
      state.deletedRoleIds !== previousState.deletedRoleIds ||
      state.deletedTaskStatuses !== previousState.deletedTaskStatuses ||
      state.deletedClientIds !== previousState.deletedClientIds;

    const serviceWorkspaceChanged =
      state.servicePackages !== previousState.servicePackages ||
      state.clientPlans !== previousState.clientPlans ||
      state.serviceCycles !== previousState.serviceCycles ||
      state.serviceCyclePayments !== previousState.serviceCyclePayments ||
      state.deliverables !== previousState.deliverables ||
      state.cycleComments !== previousState.cycleComments;

    const serviceMetadataChanged =
      state.serviceWorkflowTemplates !== previousState.serviceWorkflowTemplates ||
      state.servicePricingSnapshots !== previousState.servicePricingSnapshots;

    if (!workspaceChanged && !serviceWorkspaceChanged && !serviceMetadataChanged) return;

    if (state.backend.upgradeRequired === true) {
      isApplyingRemoteSnapshot = true;
      useStore.setState({
        users: previousState.users,
        clients: previousState.clients,
        projects: previousState.projects,
        tasks: previousState.tasks,
        notifications: previousState.notifications,
        registrations: previousState.registrations,
        rolePermissions: previousState.rolePermissions,
        taskStatuses: previousState.taskStatuses,
        deletedUserIds: previousState.deletedUserIds,
        deletedRoleIds: previousState.deletedRoleIds,
        deletedTaskStatuses: previousState.deletedTaskStatuses,
        deletedClientIds: previousState.deletedClientIds,
        servicePackages: previousState.servicePackages,
        clientPlans: previousState.clientPlans,
        serviceCycles: previousState.serviceCycles,
        serviceCyclePayments: previousState.serviceCyclePayments,
        deliverables: previousState.deliverables,
        cycleComments: previousState.cycleComments,
        serviceWorkflowTemplates: previousState.serviceWorkflowTemplates,
        servicePricingSnapshots: previousState.servicePricingSnapshots,
        backend: {
          ...state.backend,
          hasLocalChanges: state.backend.hasLocalChanges,
          pendingMutations: state.backend.pendingMutations,
          error: BACKEND_UPGRADE_REQUIRED_MESSAGE,
          message: BACKEND_UPGRADE_REQUIRED_MESSAGE,
        },
      });
      isApplyingRemoteSnapshot = false;
      useToastStore.getState().addToast(BACKEND_UPGRADE_REQUIRED_MESSAGE, 'warning');
      return;
    }

    if (!state.backend.hasLocalChanges) {
      useStore.setState((current) => ({
        backend: {
          ...current.backend,
          status: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'saving',
          hasLocalChanges: true,
          pendingMutations: 1,
          message: current.backend.hasRemoteUpdate
            ? current.backend.message
            : typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'Offline. This change has not been saved.'
              : 'Saving change.',
        }
      }));
    }

    if (shouldUseSecureSupabase()) return;
    if (state.backend.hasRemoteUpdate || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    queueMicrotask(() => void useStore.getState().syncBackendNow());
  });

  const pullLatest = () => {
    if (!shouldUseSupabase() || document.visibilityState !== 'visible') return;
    const state = useStore.getState();
    if (shouldUseSecureSupabase() && !state.currentUser) return;
    if (isSyncBusy(state) || isPullBlockedByPendingChange(state)) return;
    void state.pullBackendNow({ silent: true });
  };

  const handleOffline = () => {
    useStore.setState((state) => {
      if (state.backend.upgradeRequired === true) return state;
      return {
        backend: {
          ...state.backend,
          status: 'offline',
          message: state.backend.hasLocalChanges
            ? 'Offline. A local change is waiting for your retry.'
            : 'Offline. Live sync will resume when you reconnect.',
        },
      };
    });
  };
  const handleOnline = () => {
    useStore.setState((state) => {
      if (state.backend.upgradeRequired === true) return state;
      return {
        backend: {
          ...state.backend,
          status: state.backend.hasLocalChanges ? 'retry_required' : 'loading',
          message: state.backend.hasLocalChanges
            ? 'Back online. Review and retry the pending change.'
            : 'Back online. Checking the latest workspace.',
        },
      };
    });
    if (shouldUseSecureSupabase()) {
      if (realtimeRetryTimer !== null) {
        window.clearTimeout(realtimeRetryTimer);
        realtimeRetryTimer = null;
      }
      realtimeRetryAttempt = 0;
      accessRealtimeKey = null;
      workspaceRealtimeKey = null;
      taskRealtimeKey = null;
      notificationRealtimeKey = null;
      syncAccessRealtime();
      syncWorkspaceRealtime();
      syncTaskRealtime();
      syncNotificationRealtime();
    }
    const state = useStore.getState();
    // A change that was waiting while offline is resent once automatically;
    // the server deduplicates it by command id. Only if that fails does the
    // user see the retry controls.
    if (shouldUseSecureSupabase() && state.currentUser && getRetainedSecureCommand()) {
      void state.retryPendingSave().finally(() => { void useStore.getState().pullBackendNow({ silent: true }); });
      return;
    }
    if (!shouldUseSecureSupabase() || state.currentUser) {
      void state.pullBackendNow({ silent: true });
    }
  };

  const pullInterval = window.setInterval(pullLatest, 15000);
  window.addEventListener('focus', pullLatest);
  document.addEventListener('visibilitychange', pullLatest);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('online', handleOnline);

  backendAutoSyncCleanup = () => {
    unsubscribeAccessRealtime();
    unsubscribeBackendState();
    accessRealtimeCleanup?.();
    accessRealtimeCleanup = null;
    accessRealtimeKey = null;
    workspaceRealtimeCleanup?.();
    workspaceRealtimeCleanup = null;
    workspaceRealtimeKey = null;
    taskRealtimeCleanup?.();
    taskRealtimeCleanup = null;
    taskRealtimeKey = null;
    notificationRealtimeCleanup?.();
    notificationRealtimeCleanup = null;
    notificationRealtimeKey = null;
    accessRefresh.reset();
    localStorageSyncCleanup?.();
    localStorageSyncCleanup = null;
    if (realtimeRetryTimer !== null) {
      window.clearTimeout(realtimeRetryTimer);
      realtimeRetryTimer = null;
    }
    realtimeRetryAttempt = 0;
    window.clearInterval(pullInterval);
    window.removeEventListener('focus', pullLatest);
    document.removeEventListener('visibilitychange', pullLatest);
    window.removeEventListener('offline', handleOffline);
    window.removeEventListener('online', handleOnline);
    backendAutoSyncStarted = false;
  };
};

export const stopBackendAutoSync = () => {
  backendAutoSyncCleanup?.();
};

useStore.subscribe((state, previous) => {
  if (previous.currentUser && (state.currentUser?.id !== previous.currentUser.id || state.currentUser?.authUserId !== previous.currentUser.authUserId)) {
    clearRecoveredDrafts(previous.currentUser.authUserId || previous.currentUser.id);
    clearTaskSaveMarks();
    invalidateWorkspaceSession();
  }
});

export const clearWorkspaceSession = (options: { discardPending?: boolean } = {}) => {
  // Signing out must not leave a password-setup link mode active for the tab.
  clearPasswordSetupMode();
  const actor = useStore.getState().currentUser;
  if (actor) clearRecoveredDrafts(actor.authUserId || actor.id);
  if (options.discardPending) { discardSecureWorkspaceCommand(); discardRetainedSecureMemberMutation(); }
  invalidateWorkspaceSession();
  stopBackendAutoSync();
  useStore.setState(state => ({
    currentUser: null,
    ...(shouldUseSupabase() ? {
      taskStatuses: [], users: [], clients: [], projects: [], tasks: [], notifications: [], registrations: [], rolePermissions: [],
      clientPlans: [], serviceCycles: [], serviceCyclePayments: [], deliverables: [], cycleComments: [], servicePackages: [],
      serviceWorkflowTemplates: [], servicePricingSnapshots: [], notificationUnreadCount: 0,
      deletedUserIds: [], deletedRoleIds: [], deletedTaskStatuses: [], deletedClientIds: [],
    } : {}),
    isCreateTaskModalOpen: false,
    backend: { ...state.backend, startupUnreachable: false, isLoading: false, isSaving: false, isPulling: false, isRestoring: false, hasLocalChanges: false, hasRemoteUpdate: false, pendingMutations: 0, pendingCommandType: undefined, conflict: undefined, status: shouldUseSupabase() ? 'live' : 'local' },
  }));
};

// A bounded, local report contains timings/outcomes only, never workspace data.
let diagnosticSaveStart: number | null = null;
useStore.subscribe((state, previous) => {
  if (state.backend.isSaving && !previous.backend.isSaving) diagnosticSaveStart = performance.now();
  if (!state.backend.isSaving && previous.backend.isSaving && diagnosticSaveStart !== null) {
    recordDiagnostic('save', performance.now() - diagnosticSaveStart, state.backend.hasLocalChanges ? 'failed' : 'ok'); diagnosticSaveStart = null;
  }
  if (state.backend.status === 'conflict' && previous.backend.status !== 'conflict') recordDiagnostic('conflict', 0, 'failed');
});
