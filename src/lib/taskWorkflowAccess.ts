import type { CustomRole, Department, Project, Task, User } from '../types';
import { canAssignTasksToOthers, canEditTask, isBossKoo, isHodUser, isTaskInOwnedPortfolio, type VisibilityScope } from './access';
import { isEligibleTaskAssignee, isMemberInDepartment } from './departments';
import { getEffectiveTaskApprovalMode } from './projectManagement';
import { isSecondaryTaskAssignee, isTaskAssignee } from './taskAssignees';

export const TASK_ASSIGNMENT_LOCKED_STATUSES = ['Waiting Approval', 'Approved', 'Completed', 'Cancelled'] as const;
export type TaskAssignmentLockedStatus = typeof TASK_ASSIGNMENT_LOCKED_STATUSES[number];

export const isTaskAssignmentLocked = (task: Pick<Task, 'status' | 'isCompleted'>) => task.isCompleted
  || TASK_ASSIGNMENT_LOCKED_STATUSES.includes(task.status as TaskAssignmentLockedStatus);

export const isIndependentTaskReviewer = (user: User, task: Partial<Task>) => !isTaskAssignee(task, user.id) && user.id !== task.workState?.reviewRequestedBy;
export const canBeTaskReviewLead = (user: User, task: Task, roles: CustomRole[] = [], scope: VisibilityScope = {}) => user.hasLogin !== false
  && ((isHodUser(user, roles) && isMemberInDepartment(user, task.department) && canEditTask(user, task, roles, scope)) || user.role === 'Project Manager' && canEditTask(user, task, roles, scope));
const isResponsibleProjectManager = (user: User | null | undefined, task: Task, scope: VisibilityScope) => Boolean(user && (isBossKoo(user) || user.role === 'Project Manager'
  && (task.projectId
    ? isTaskInOwnedPortfolio(user, task, scope)
    : task.createdBy === user.id || task.assignedTo === user.id || !task.assignedTo && task.assignedBy === user.id || isTaskInOwnedPortfolio(user, task, scope))));
export const canManageTaskReview = (user: User | null | undefined, task: Task, roles: CustomRole[] = [], scope: VisibilityScope = {}) => Boolean(user && isResponsibleProjectManager(user, task, scope) && canEditTask(user, task, roles, scope));
export const canReviewTaskInternally = (user: User | null | undefined, task: Task, roles: CustomRole[] = [], scope: VisibilityScope = {}) => {
  if (!user || user.hasLogin === false || isSecondaryTaskAssignee(task, user.id)) return false;
  const approvalMode = getEffectiveTaskApprovalMode(task, scope.projects || []);
  if (approvalMode === 'none') return false;
  // Boss Koo must stay independent or provide an explicit self-approval reason.
  if (isBossKoo(user)) return isIndependentTaskReviewer(user, task);
  // Prefer the actor-bound server decision when a hosted context is present.
  if (task.reviewAccess && (!task.reviewAccess.expiresAt || Date.parse(task.reviewAccess.expiresAt) > Date.now())) return task.reviewAccess.actorId === user.id && task.reviewAccess.canApprove;
  // The responsible PM is the project-scoped authority above the HOD lane,
  // including when the PM requested or was assigned the review.
  if (user.role === 'Project Manager' && canManageTaskReview(user, task, roles, scope)) return true;
  if (approvalMode === 'pm') return false;
  if (!isIndependentTaskReviewer(user, task)) return false;
  const cover = task.reviewCover && Date.parse(task.reviewCover.expiresAt) > Date.now() ? task.reviewCover : undefined;
  if (cover && scope.users?.some(member => member.id === cover.reviewerId && canBeTaskReviewLead(member, task, roles, scope) && isIndependentTaskReviewer(member, task))) return user.id === cover.reviewerId;
  return canEditTask(user, task, roles, scope)
    && (isHodUser(user, roles) && isMemberInDepartment(user, task.department)
      || Boolean(scope.users && getDepartmentReviewers(scope.users, task, roles, scope).some(reviewer => reviewer.id === user.id)));
};

export const canRequestTaskRevision = (user: User | null | undefined, task: Task, roles: CustomRole[] = [], scope: VisibilityScope = {}) => Boolean(user
  && (isResponsibleProjectManager(user, task, scope) || canReviewTaskInternally(user, task, roles, scope)));

const getTaskApprovalMode = (task: Partial<Task>, scope: VisibilityScope = {}) => getEffectiveTaskApprovalMode(
  task as Pick<Task, 'approvalMode' | 'requiresInternalApproval' | 'projectId'>,
  scope.projects || [],
);
const canSkipInternalApproval = (task: Partial<Task> | undefined, scope: VisibilityScope = {}) => Boolean(
  task?.status === 'Waiting Approval'
  && task.workflowStepKind !== 'internal_review'
  && getTaskApprovalMode(task, scope) === 'none'
);

/** Work that needs no review is finished by the internal member doing it. */
const canAssigneeCompleteNoApproval = (
  user: User | null | undefined,
  task: Partial<Task> | undefined,
  scope: VisibilityScope = {},
) => Boolean(
  user && ['Staff', 'HOD', 'Project Manager'].includes(user.role)
  && task?.status === 'In Progress'
  && task.assignedTo === user.id
  && getTaskApprovalMode(task || {}, scope) === 'none'
  && task?.workflowStepKind !== 'internal_review',
);

/** A PM assigned to a task in another PM's project confirms it once approved. */
const isAssignedProjectManager = (user: User | null | undefined, task: Partial<Task> | undefined) => (
  user?.role === 'Project Manager' && Boolean(task) && task?.assignedTo === user.id
);

export const canCompleteWithoutInternalApproval = (task: Partial<Task> | undefined, scope: VisibilityScope = {}) => canSkipInternalApproval(task, scope);

export const taskTransitionError = (user: User | null | undefined, before: Task | undefined, after: Pick<Task, 'status' | 'isCompleted' | 'department'> & Partial<Task>, roles: CustomRole[] = [], scope: VisibilityScope = {}) => {
  const protectedOutput = before?.status === 'Approved' ? ['title', 'description', 'notes', 'attachmentLink', 'attachmentName', 'outputAttachments'] as const
    : before?.status === 'Completed' ? ['title', 'description', 'attachmentLink', 'attachmentName', 'outputAttachments'] as const : [];
  if (before && ['Approved', 'Completed'].includes(after.status) && protectedOutput.some(field => Object.prototype.hasOwnProperty.call(after, field) && JSON.stringify(before[field] || '') !== JSON.stringify(after[field] || ''))) return 'Ask the HOD or project manager to return approved work for revision.';
  if (before && before.status !== after.status && ['Approved', 'Completed'].includes(after.status)
    && ['assignedTo', 'department'].some(field => Object.prototype.hasOwnProperty.call(after, field) && before[field as 'assignedTo' | 'department'] !== after[field as 'assignedTo' | 'department'])) return 'Reassign work before submitting it for review.';
  if (before?.status === after.status && before.isCompleted === after.isCompleted) return undefined;
  const ordinaryStaff = user?.role === 'Staff' && !isHodUser(user, roles);
  if (before && ordinaryStaff && isSecondaryTaskAssignee(before, user?.id)
    && !(after.status === 'In Progress' && ['Pending', 'Revision'].includes(before.status))) {
    return 'The primary assignee handles review and completion.';
  }
  if (before && before.status !== after.status && after.status === 'In Progress'
    && ['Pending', 'Revision'].includes(before.status) && ordinaryStaff && !isTaskAssignee(before, user?.id)) {
    return 'Only the assigned staff member can start this task.';
  }
  // Matches the database stage guard: Staff send work for review from In Progress.
  if (before && before.status !== after.status && after.status === 'Waiting Approval'
    && ordinaryStaff && before.status !== 'In Progress') {
    return 'Start the task before sending it for review.';
  }
  if (before && before.status !== after.status && after.status === 'Waiting Approval'
    && before.workflowStepKind !== 'internal_review'
    && getTaskApprovalMode(before, scope) === 'none') {
    return 'This task does not require internal approval. Complete the task instead.';
  }
  if (before && before.status !== after.status && after.status === 'Waiting Approval'
    && !isBossKoo(user) && before.assignedTo !== user?.id
    && !isResponsibleProjectManager(user, before, scope)) {
    return 'Only the assigned executor can submit this task for review.';
  }
  const override = Boolean(user && isBossKoo(user) && after.reviewOverrideReason?.trim() && after.reviewOverrideReason.trim().length <= 2000);
  // HODs and covers handle the department lane; the responsible PM can also
  // approve within their portfolio. Boss Koo's self-approval needs a reason.
  if (after.status === 'Approved' && (!before || before.status !== 'Waiting Approval'
    || (!canReviewTaskInternally(user, before, roles, scope) && !override
      && !(before.workflowStepKind !== 'internal_review'
        && getTaskApprovalMode(before, scope) === 'none'
        && isResponsibleProjectManager(user, before, scope))))) return 'Only an authorized project manager, department reviewer, or Boss Koo can approve submitted work.';
  // Client review and PM finalization are independent. The responsible PM may
  // complete client-visible work at 100%; customer acceptance remains available
  // as a separate, audited decision and does not have to happen first.
  if ((after.status === 'Completed' || after.isCompleted) && !isBossKoo(user)
    && !canAssigneeCompleteNoApproval(user, before, scope)
    && (user?.role !== 'Project Manager' || !before
      || !(isResponsibleProjectManager(user, before, scope) || isAssignedProjectManager(user, before))
      || (before.status !== 'Approved' && !canCompleteWithoutInternalApproval(before, scope)))) return 'Only a project manager can confirm completion after internal approval.';
  const confirmsOwnApprovedWork = before?.status === 'Approved' && after.status === 'Completed' && isAssignedProjectManager(user, before);
  if (before && ['Waiting Approval', 'Approved', 'Completed'].includes(before.status) && !confirmsOwnApprovedWork && !canRequestTaskRevision(user, before, roles, scope)) return 'Ask the HOD or project manager to return approved work for revision.';
  if (before && after.status === 'Revision' && !canRequestTaskRevision(user, before, roles, scope)) return 'Ask the HOD or project manager to return approved work for revision.';
  return undefined;
};

export const getTaskStatusOptions = (user: User | null | undefined, task: Task, statuses: readonly string[], roles: CustomRole[] = [], scope: VisibilityScope = {}) => [...new Set([...statuses, 'Approved', 'Completed', task.status].map(status => status.toLowerCase() === 'approved' ? 'Approved' : status.toLowerCase() === 'completed' ? 'Completed' : status))]
  .filter(status => status === task.status || !taskTransitionError(user, task, { status, isCompleted: status === 'Completed', department: task.department }, roles, scope));

// Task access still applies at every store/database mutation boundary.
export const canApproveTaskInternally = (user: User | null | undefined, task: Task, roles: CustomRole[] = [], scope: Parameters<typeof canEditTask>[3] = {}) =>
  task.status === 'Waiting Approval' && canReviewTaskInternally(user, task, roles, scope) && canEditTask(user, task, roles, scope);

export const getTaskAssignmentUnavailableReason = (
  user: User | null | undefined,
  task: Pick<Task, 'status' | 'isCompleted' | 'department'> & Partial<Task>,
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {},
) => {
  if (task.status === 'Waiting Approval') return 'This task is waiting for approval. Assignment changes are unavailable at this stage.';
  if (task.status === 'Approved') return 'This task has been approved and can no longer be reassigned.';
  if (task.status === 'Completed' || task.isCompleted) return 'This task has been completed and can no longer be reassigned.';
  if (task.status === 'Cancelled') return 'This task has been cancelled and can no longer be reassigned.';
  if (!canAssignTasksToOthers(user, customRoles, task as Task, scope)) return 'Your current role does not have permission to perform this action.';
  return undefined;
};

export const TASK_HOD_REQUIRED = 'No reviewer is configured for this task. Ask your project manager to configure a reviewer before submitting.';
export const TASK_HOD_ASSIGNMENT_REQUIRED = 'Assign this task to the department HOD first. The HOD then delegates it to staff.';

/** True when the task's department has at least one active HOD to delegate through. */
export const departmentHasHod = (department: Department | undefined, users: readonly User[], roles: CustomRole[] = []) =>
  Boolean(department) && users.some(user => user.hasLogin !== false && isHodUser(user, roles) && isMemberInDepartment(user, department!));

/**
 * Resolves HODs who may receive a new task handoff. Project-linked tasks use
 * the project's explicit HOD membership; projectless tasks retain the
 * workspace department fallback used by legacy tasks.
 */
export const eligibleTaskHods = (
  department: Department | undefined,
  project: Project | undefined,
  users: readonly User[],
  roles: CustomRole[] = [],
) => {
  if (!department) return [];
  const projectHodIds = project?.hodMemberIds;
  return users
    .filter(user => user.hasLogin !== false && isHodUser(user, roles) && isMemberInDepartment(user, department))
    .filter(user => !project || projectHodIds === undefined || projectHodIds.includes(user.id))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
};

export const resolveTaskAssignmentState = (
  assignedTo: string | undefined,
  responsibleHodId: string | undefined,
  assignedUser?: User,
): Task['assignmentState'] => {
  if (!assignedTo && !responsibleHodId) return 'needs_hod';
  if (assignedTo && responsibleHodId && assignedTo === responsibleHodId) return 'pending_hod';
  if (assignedTo && assignedUser && !isHodUser(assignedUser)) return 'assigned_staff';
  // A legacy or non-PM task may already have an owner without having gone
  // through the HOD-first route. Keep its routing fields omitted so the
  // server can preserve that historical assignment rather than falsely
  // labelling it as an unassigned `needs_hod` task.
  return responsibleHodId ? 'pending_hod' : undefined;
};

/** HOD delegation targets: account ban status is enforced by the server. */
export const isEligibleHodDelegationTarget = (user: User, roles: CustomRole[] = []) => {
  const customRole = user.customRoleId ? roles.find(role => role.id === user.customRoleId) : undefined;
  return user.hasLogin !== false
    && user.hodDelegationEligible !== false
    && user.role === 'Staff'
    && !isHodUser(user, roles)
    && customRole?.baseRole !== 'HOD'
    && !user.directoryOnly;
};

export const eligibleHodDelegationStaff = (users: readonly User[], roles: CustomRole[] = []) =>
  users.filter(user => isEligibleHodDelegationTarget(user, roles))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));

/** Active Staff eligible within the department. */
export const eligibleTaskStaff = (
  department: Department | undefined,
  _project: Project | undefined,
  users: readonly User[],
  roles: CustomRole[] = [],
) => {
  if (!department) return [];
  return users
    .filter(user => user.hasLogin !== false && user.role === 'Staff' && !isHodUser(user, roles))
    .filter(user => isEligibleTaskAssignee(user, department))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
};

/**
 * Compatibility hook for older callers. PM assignment no longer requires
 * an HOD handoff; eligibility is enforced by the picker and mutation guards.
 */
export const taskAssignmentStageError = (
  actor: User | null | undefined,
  task: Pick<Task, 'department'> | undefined,
  nextAssigneeId: string | undefined,
  users: readonly User[],
  roles: CustomRole[] = [],
  options: { allowDirectStaff?: boolean } = {},
): string | undefined => {
  // Assignment eligibility is checked by the actor-specific picker and server.
  void actor; void task; void nextAssigneeId; void users; void roles; void options;
  return undefined;
};

/**
 * Only active internal members of the selected department are offered.
 */
export const assignableTaskAssignees = (
  actor: User | null | undefined,
  department: Department | undefined,
  users: readonly User[],
  roles: CustomRole[] = [],
  options: { allowDirectStaff?: boolean; task?: Pick<Task, 'assignedTo' | 'responsibleHodId'> } = {},
): User[] => {
  if (!department) return [];
  if (actor && options.task && isHodUser(actor, roles) && (options.task.assignedTo === actor.id || options.task.responsibleHodId === actor.id)) return eligibleHodDelegationStaff(users, roles);
  return users.filter(user => user.hasLogin !== false
    && isMemberInDepartment(user, department)
    && isEligibleTaskAssignee(user, department)
    && !taskAssignmentStageError(actor, { department }, user.id, users, roles, options));
};
export const getDepartmentReviewers = (users: readonly User[], task: Pick<Task, 'department'> & Partial<Task>, roles: CustomRole[] = [], scope: VisibilityScope = {}) => {
  const approvalMode = getEffectiveTaskApprovalMode(task, scope.projects || []);
  if (approvalMode === 'none') return [];
  const eligible = users.filter(user => user.hasLogin !== false && isIndependentTaskReviewer(user, task));
  const cover = task.reviewCover && Date.parse(task.reviewCover.expiresAt) > Date.now() ? eligible.find(user => user.id === task.reviewCover?.reviewerId && canBeTaskReviewLead(user, task as Task, roles, scope)) : undefined;
  const hods = eligible.filter(user => isHodUser(user, roles)
    && isMemberInDepartment(user, task.department)
    && canEditTask(user, task as Task, roles, scope));
  const pms = eligible.filter(user => user.role === 'Project Manager' && canEditTask(user, task as Task, roles, scope));
  const fallback = approvalMode === 'pm'
    ? (pms.length ? pms : users.filter(user => user.hasLogin !== false && isBossKoo(user)))
    : cover ? [cover] : hods.length ? hods : pms.length ? pms : users.filter(user => user.hasLogin !== false && isBossKoo(user));
  const responsiblePms = users.filter(user => user.hasLogin !== false && user.role === 'Project Manager'
    && !isSecondaryTaskAssignee(task, user.id)
    && canManageTaskReview(user, task as Task, roles, scope));
  return [...new Map([...fallback, ...responsiblePms].map(user => [user.id, user])).values()];
};

export type InternalReviewLane = 'none' | 'department' | 'projectManager';

const activeReviewCoverId = (task: Partial<Task>) => (
  task.reviewCover && Date.parse(task.reviewCover.expiresAt) > Date.now() ? task.reviewCover.reviewerId : undefined
);

/**
 * Which lane is expected to decide a submitted task. A responsible PM may still
 * approve work in the department lane (they sit above it), but that work is
 * not "waiting for the PM" until no department reviewer is available.
 */
export const getInternalReviewLane = (
  task: Task,
  users: readonly User[],
  roles: CustomRole[] = [],
  scope: VisibilityScope = {},
): InternalReviewLane => {
  const mode = getTaskApprovalMode(task, scope);
  if (mode === 'none') return 'none';
  if (mode === 'pm') return 'projectManager';
  const coverId = activeReviewCoverId(task);
  if (coverId && users.some(user => user.id === coverId && canBeTaskReviewLead(user, task, roles, scope) && isIndependentTaskReviewer(user, task))) {
    return 'department';
  }
  const hasDepartmentReviewer = users.some(user => user.hasLogin !== false
    && isHodUser(user, roles)
    && isMemberInDepartment(user, task.department)
    && isIndependentTaskReviewer(user, task));
  return hasDepartmentReviewer ? 'department' : 'projectManager';
};

/**
 * True only when a submitted task is waiting for this user's own decision:
 * they are authorized to approve it and it sits in their review lane. Role
 * names alone never decide this; the same permission checks guard the store
 * and database transitions.
 */
export const isAwaitingMyInternalReview = (
  user: User | null | undefined,
  task: Task,
  users: readonly User[],
  roles: CustomRole[] = [],
  scope: VisibilityScope = {},
) => {
  if (!user || task.isCompleted || task.status !== 'Waiting Approval') return false;
  if (!canApproveTaskInternally(user, task, roles, scope)) return false;
  if (isBossKoo(user) || user.role !== 'Project Manager') return true;
  const coverId = activeReviewCoverId(task);
  if (coverId) return coverId === user.id;
  return getInternalReviewLane(task, users, roles, scope) === 'projectManager';
};

/**
 * Submitted or approved work that the responsible PM can now complete: either
 * approved by a reviewer, or waiting on a task that does not require approval.
 */
export const isReadyForMyCompletion = (
  user: User | null | undefined,
  task: Task,
  roles: CustomRole[] = [],
  scope: VisibilityScope = {},
) => Boolean(user && !task.isCompleted
  && (task.status === 'Approved' || canCompleteWithoutInternalApproval(task, scope))
  && (isBossKoo(user) || (user.role === 'Project Manager' && canManageTaskReview(user, task, roles, scope))));

export const formatTaskAssigneeName = (user: User, roles: CustomRole[] = [], hodLabel = 'HOD') =>
  isHodUser(user, roles) ? `${user.name} (${hodLabel})` : user.name;

/**
 * Team feedback F4 (9 Nov 2026). A task can sit in `pending_hod` while the
 * HOD works on it themself (for example, no Staff exist in the department).
 * Such a task is not waiting to be assigned: it is handled by the HOD.
 */
export const isHandledByHod = (task: Pick<Task, 'assignmentState' | 'assignedTo' | 'responsibleHodId' | 'status' | 'isCompleted'>) => (
  task.assignmentState === 'pending_hod'
  && Boolean(task.assignedTo)
  && (!task.responsibleHodId || task.assignedTo === task.responsibleHodId)
  && (task.isCompleted || task.status !== 'Pending')
);

/** Open work an HOD still has to hand to Staff (or start themself). */
export const isAwaitingHodAssignment = (task: Pick<Task, 'assignmentState' | 'assignedTo' | 'responsibleHodId' | 'status' | 'isCompleted'>) => (
  task.assignmentState === 'pending_hod' && !task.isCompleted && !['Completed', 'Cancelled'].includes(task.status) && !isHandledByHod(task)
);

/** A project with no HOD members: the PM assigns its tasks directly. */
export const projectHasNoHod = (project: Pick<Project, 'hodMemberIds'> | undefined) => (
  Boolean(project) && (project?.hodMemberIds?.length ?? 0) === 0
);

export const getAssignmentStateLabel = (
  task: Pick<Task, 'assignmentState' | 'assignedTo' | 'responsibleHodId' | 'status' | 'isCompleted'>,
  project?: Pick<Project, 'hodMemberIds'>,
) => {
  if (task.assignmentState === 'assigned_staff') return 'Assigned to Staff';
  if (!task.responsibleHodId && projectHasNoHod(project)) return 'PM assigns directly';
  if (task.assignmentState === 'pending_hod') return isHandledByHod(task) ? 'Handled by HOD' : 'Pending HOD Assignment';
  return 'Awaiting HOD';
};
