import { AppNotification, ClientProfile, CustomRole, CycleComment, Project, Role, RolePermissionKey, RolePermissions, Task, User } from '../types';
import { isAwaitingClientReview } from './clientPortal';
import { getMemberDepartments, isMemberInDepartment, normalizeDepartment } from './departments';
import { isClosedProject } from './projectManagement';
import { isSecondaryTaskAssignee, isTaskAssignee } from './taskAssignees';

export type DashboardPersona = 'boss' | 'projectManager' | 'operation' | 'account' | 'production' | 'client';

/**
 * Optional membership context for scoped-role visibility. Project Managers
 * need explicit project membership for linked work; Boss Koo is never scoped.
 */
export type VisibilityScope = {
  users?: readonly User[];
  clients?: ClientProfile[];
  projects?: Project[];
};

export type TaskAccess = {
  canView: boolean;
  canEdit: boolean;
  canComment: boolean;
  canDelete: boolean;
  canAssign: boolean;
};

const ownedClientIds = (user: User, scope: VisibilityScope) => new Set(
  (scope.clients || [])
    .filter(client => client.createdBy === user.id && Boolean(client.id))
    .map(client => client.id)
);

// Legacy records without a canonical client id keep matching by name. Records
// that carry an id always match on that id, so a duplicate company name can
// never widen a Project Manager's portfolio onto another owner's company.
const ownedClientKeys = (user: User, scope: VisibilityScope) => new Set(
  (scope.clients || [])
    .filter(client => client.createdBy === user.id)
    .map(client => getClientKey(client.clientName))
    .filter(Boolean)
);

const matchesOwnedClient = (user: User, task: Task, scope: VisibilityScope) => (
  task.clientId
    ? ownedClientIds(user, scope).has(task.clientId)
    : ownedClientKeys(user, scope).has(getClientKey(task.clientName))
);

const isHodScopedUser = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  Boolean(user?.role === 'HOD' || (user?.role === 'Staff' && (
    user.customRoleId === 'builtin-hod'
    || Boolean(user.customRoleId && customRoles.some(role => role.id === user.customRoleId && role.isBuiltin && role.baseRole === 'HOD'))
  )))
);

const ownedProjectIds = (user: User, scope: VisibilityScope, customRoles: CustomRole[] = []) => new Set(
  (scope.projects || [])
    .filter(project => isProjectAssignedToUser(user, project, customRoles))
    .map(project => project.id)
);

/**
 * Project managers are scoped by project assignment, not company ownership.
 * A missing membership array is treated as a legacy record whose creator was
 * its original PM; an explicit empty array means that no PM is assigned.
 */
export const isProjectAssignedToUser = (user: User | null | undefined, project: Project, customRoles: CustomRole[] = []) => {
  if (!user) return false;
  if (isBossKoo(user)) return true;
  if (user.role === 'Project Manager' && !isBossKoo(user)) {
    return project.projectManagerIds !== undefined
      ? project.projectManagerIds.includes(user.id)
      : project.createdBy === user.id;
  }
  if (isHodScopedUser(user, customRoles)) {
    return project.hodMemberIds !== undefined
      ? project.hodMemberIds.includes(user.id)
      : project.createdBy === user.id;
  }
  return false;
};

const isProjectInHodScope = (user: User, projectId: string, scope: VisibilityScope, customRoles: CustomRole[] = []) => {
  const project = scope.projects?.find(item => item.id === projectId);
  return Boolean(project && isProjectAssignedToUser(user, project, customRoles));
};

export const isTaskInOwnedPortfolio = (user: User, task: Task, scope: VisibilityScope, customRoles: CustomRole[] = []) => {
  if (task.projectId) return ownedProjectIds(user, scope, customRoles).has(task.projectId);
  return matchesOwnedClient(user, task, scope);
};

/**
 * Client keys available to a Project Manager through an assigned project, or
 * a newly created company that has no project yet. This keeps company-level
 * service cards from surfacing a company attached only to another PM's work.
 */
export const getOwnedPortfolioClientKeys = (user: User, scope: VisibilityScope = {}) => {
  const keys = new Set<string>();
  const projects = scope.projects || [];
  if (user.role === 'Project Manager') {
    projects
      .filter(project => isProjectAssignedToUser(user, project))
      .forEach(project => keys.add(project.clientName.trim().toLowerCase()));
    (scope.clients || [])
      .filter(client => client.createdBy === user.id
        && !projects.some(project => getClientKey(project.clientName) === getClientKey(client.clientName)))
      .forEach(client => keys.add(client.clientName.trim().toLowerCase()));
    return keys;
  }
  (scope.clients || [])
    .filter(client => client.createdBy === user.id)
    .forEach(client => keys.add(client.clientName.trim().toLowerCase()));
  projects
    .filter(project => project.createdBy === user.id)
    .forEach(project => keys.add(project.clientName.trim().toLowerCase()));
  return keys;
};

export type AppPath = '/' | '/tasks' | '/manage' | '/calendar' | '/clients' | '/projects' | '/reports' | '/approvals' | '/settings';

export const appNavigation: { label: string; path: AppPath }[] = [
  { label: 'Dashboard', path: '/' },
  { label: 'Manage work', path: '/manage' },
  { label: 'Calendar', path: '/calendar' },
  { label: 'Delivery tracker', path: '/clients' },
  { label: 'Companies', path: '/projects' },
  { label: 'Reports', path: '/reports' },
  { label: 'Approvals', path: '/approvals' },
];

export const permissionLabels: Record<RolePermissionKey, string> = {
  viewDashboard: 'Dashboard access',
  viewTasks: 'Tasks access',
  viewCalendar: 'Calendar access',
  viewProjects: 'Companies access',
  viewDeliveryTracker: 'Task tracker access',
  viewAllTasks: 'View all tasks',
  viewAllClients: 'View all clients',
  manageAssignedClients: 'Manage assigned clients',
  viewReports: 'Reports access',
  viewApprovals: 'Approvals access',
  viewSettings: 'Settings access',
  createTasks: 'Create tasks',
  editTasks: 'Edit every task (Boss Koo only)',
  manageCreatedTasks: 'Manage tasks I create',
  createProjects: 'Create companies',
  createClients: 'Add companies',
  deleteClients: 'Delete companies',
  manageUsers: 'Manage users',
  approveRegistrations: 'Approve registrations',
  deleteUsers: 'Delete users',
  clientReview: 'Client review actions',
  manageServiceCatalog: 'Manage service packages',
  manageTaskTemplates: 'Manage task workflow templates',
  manageClientPlans: 'Manage client service plans',
  manageServiceCycles: 'Manage months and deliverables',
  viewAllServiceClients: 'View all service clients',
  viewAssignedServiceClients: 'View assigned service clients',
  viewServicePrices: 'View internal service prices',
  recordPayments: 'Record and void payments',
  verifyPayments: 'Verify invoices and approve credits',
  viewProductionReports: 'View production reports',
};

export const permissionGroups: { title: string; keys: RolePermissionKey[] }[] = [
  { title: 'Page Access', keys: ['viewDashboard', 'viewTasks', 'viewCalendar', 'viewProjects', 'viewDeliveryTracker', 'viewReports', 'viewSettings'] },
  { title: 'Task Access', keys: ['viewAllTasks', 'createTasks', 'manageCreatedTasks'] },
  { title: 'Client Access', keys: ['viewAllClients', 'manageAssignedClients', 'createClients', 'deleteClients', 'viewAllServiceClients', 'viewAssignedServiceClients', 'viewServicePrices'] },
  { title: 'Service Management', keys: ['manageServiceCatalog', 'manageTaskTemplates', 'manageClientPlans', 'manageServiceCycles', 'recordPayments', 'verifyPayments'] },
  { title: 'Workflow Actions', keys: ['createProjects', 'clientReview'] },
];

const makePermissions = (enabled: RolePermissionKey[]): RolePermissions => {
  const keys = Object.keys(permissionLabels) as RolePermissionKey[];
  return keys.reduce((permissions, key) => ({
    ...permissions,
    [key]: enabled.includes(key),
  }), {} as RolePermissions);
};

export const allPermissions: RolePermissions = makePermissions(Object.keys(permissionLabels) as RolePermissionKey[]);
export const nonSuperAdminOnlyPermissionKeys: RolePermissionKey[] = [
  'editTasks',
  'manageUsers',
  'approveRegistrations',
  'deleteUsers',
  'viewProductionReports',
  'viewApprovals',
];

// HOD is editable, but its department scope and operational boundary are
// invariants. These permissions must never turn an HOD into a workspace-wide
// or service-administration role.
export const hodRestrictedPermissionKeys: RolePermissionKey[] = [
  'viewAllTasks',
  'viewAllClients',
  'viewApprovals',
  'createProjects',
  'manageServiceCatalog',
  'manageTaskTemplates',
  'manageClientPlans',
  'manageServiceCycles',
  'viewAllServiceClients',
  'viewServicePrices',
  'recordPayments',
  'verifyPayments',
];

// Project Managers are always portfolio-scoped: the scoped visibility helpers
// ignore these keys for PM, so never present them as granted. `viewAllServiceClients`,
// `viewAssignedServiceClients`, and `manageAssignedClients` are also inert for a PM
// (their service access derives from ownership/visible work), so they must not be
// offered as if they changed PM behaviour.
export const projectManagerRestrictedPermissionKeys: RolePermissionKey[] = [
  'viewAllTasks',
  'viewAllClients',
  'viewAllServiceClients',
  'viewAssignedServiceClients',
  'manageAssignedClients',
];

// A department-scoped custom role (a Staff-based lead) is limited to its own
// departments, so workspace-wide visibility must never be granted to it — it
// would silently defeat the scoping the role opted into.
export const departmentScopedRestrictedPermissionKeys: RolePermissionKey[] = [
  'viewAllTasks',
  'viewAllClients',
];

export const getGrantablePermissionGroups = (baseRole: Role, options: { departmentScoped?: boolean } = {}) => {
  const restricted = new Set<RolePermissionKey>([
    ...nonSuperAdminOnlyPermissionKeys,
    ...(baseRole === 'Staff' ? ['createTasks' as const] : []),
    ...(baseRole === 'HOD' ? hodRestrictedPermissionKeys : []),
    ...(baseRole === 'Project Manager' ? projectManagerRestrictedPermissionKeys : []),
    ...(baseRole === 'Staff' && options.departmentScoped === true ? departmentScopedRestrictedPermissionKeys : []),
  ]);
  return permissionGroups
    .map(group => ({ ...group, keys: group.keys.filter(key => !restricted.has(key)) }))
    .filter(group => group.keys.length > 0);
};

export const sanitizeNonSuperAdminPermissions = (permissions: RolePermissions): RolePermissions => {
  const sanitized = { ...permissions };
  nonSuperAdminOnlyPermissionKeys.forEach(key => {
    sanitized[key] = false;
  });
  return sanitized;
};

export const sanitizeRolePermissions = (permissions: RolePermissions, baseRole: Role, options: { departmentScoped?: boolean } = {}): RolePermissions => {
  const sanitized = sanitizeNonSuperAdminPermissions(permissions);
  const restricted = baseRole === 'HOD'
    ? hodRestrictedPermissionKeys
    : baseRole === 'Project Manager'
      ? projectManagerRestrictedPermissionKeys
      : baseRole === 'Staff' && options.departmentScoped === true
        ? departmentScopedRestrictedPermissionKeys
        : [];
  restricted.forEach(key => {
    sanitized[key] = false;
  });
  if (baseRole === 'Staff') sanitized.createTasks = false;
  return sanitized;
};

// Per-role defaults. Project Managers are scoped to the
// companies/projects/clients they own, so their defaults intentionally omit
// viewAllTasks/viewAllClients and any per-member override of those keys is
// ignored by the scoped visibility functions; Boss Koo always sees everything.
export const defaultRolePermissions: Record<Role, RolePermissions> = {
  'Project Manager': makePermissions([
    'viewDashboard',
    'viewTasks',
    'viewCalendar',
    'viewProjects',
    'viewDeliveryTracker',
    'viewReports',
    'viewSettings',
    'createTasks',
    'manageCreatedTasks',
    'createProjects',
    'createClients',
    'deleteClients',
    'manageServiceCatalog',
    'manageTaskTemplates',
    'manageClientPlans',
    'manageServiceCycles',
    'viewServicePrices',
  ]),
  HOD: makePermissions([
    'viewDashboard',
    'viewTasks',
    'viewCalendar',
    'viewProjects',
    'viewDeliveryTracker',
    'viewReports',
    'viewSettings',
    'createTasks',
    'manageCreatedTasks',
    'createClients',
    'deleteClients',
    'viewAssignedServiceClients',
  ]),
  Staff: makePermissions([
    'viewDashboard',
    'viewTasks',
    'viewCalendar',
    'viewProjects',
    'viewDeliveryTracker',
    'viewReports',
    'viewSettings',
    'viewAssignedServiceClients',
  ]),
  Client: makePermissions([
    'viewDashboard',
    'viewTasks',
    'viewCalendar',
    'viewProjects',
    'viewDeliveryTracker',
    'viewReports',
    'viewSettings',
    'clientReview',
  ]),
};

const routePermission: Record<AppPath, RolePermissionKey> = {
  '/': 'viewDashboard',
  '/tasks': 'viewTasks',
  '/manage': 'viewTasks',
  '/calendar': 'viewCalendar',
  '/clients': 'viewDeliveryTracker',
  '/projects': 'viewProjects',
  '/reports': 'viewReports',
  '/approvals': 'viewApprovals',
  '/settings': 'viewSettings',
};

export const isBossKoo = (user: User | null | undefined) => Boolean(user?.isSuperAdmin);
export const BUILTIN_HOD_ROLE_ID = 'builtin-hod';

// Every base role has one editable built-in template that supplies that role's
// default permissions. Boss Koo edits the template from Approvals; members on
// the base role inherit it unless they hold a custom role or member overrides.
export const BUILTIN_ROLE_IDS: Record<Role, string> = {
  'Project Manager': 'builtin-project-manager',
  HOD: BUILTIN_HOD_ROLE_ID,
  Staff: 'builtin-staff',
  Client: 'builtin-client',
};

export const getBuiltinRoleId = (role: Role) => BUILTIN_ROLE_IDS[role];

export const getDashboardPersona = (user: User | null | undefined): DashboardPersona => {
  if (isBossKoo(user)) return 'boss';
  if (user?.role === 'Project Manager') return 'projectManager';
  if (user?.role === 'Client') return 'client';
  const departments = getMemberDepartments(user);
  if (departments.includes('Operation')) return 'operation';
  if (departments.includes('Account & Finance')) return 'account';
  return 'production';
};

export const getEffectivePermissions = (
  user: User | null | undefined,
  customRoles: CustomRole[] = []
): RolePermissions => {
  if (!user) return makePermissions([]);
  if (isBossKoo(user)) return allPermissions;

  const customRole = user.customRoleId
    ? customRoles.find(role => role.id === user.customRoleId)
    : undefined;
  const effectiveBaseRole = user.role === 'Staff' && user.customRoleId === BUILTIN_HOD_ROLE_ID ? 'HOD' : user.role;
  const builtinRole = customRoles.find(role => role.isBuiltin && role.baseRole === effectiveBaseRole);

  const directPermissions = user.permissions && Object.keys(user.permissions).length > 0
    ? user.permissions
    : undefined;
  // A per-member override layers on top of the member's custom role so a saved
  // override never silently revokes the role's own grants. Without a custom
  // role it remains the complete effective set, matching the server.
  const source = directPermissions
    ? (customRole ? { ...customRole.permissions, ...directPermissions } : { ...(builtinRole?.permissions || defaultRolePermissions[effectiveBaseRole]), ...directPermissions })
    : (customRole?.permissions || builtinRole?.permissions || defaultRolePermissions[effectiveBaseRole]);
  const permissions = makePermissions(
    (Object.keys(permissionLabels) as RolePermissionKey[]).filter(key => (
      source[key] === true
      || (key === 'viewDeliveryTracker' && source.viewDeliveryTracker === undefined && source.viewProjects === true)
    ))
  );
  return sanitizeRolePermissions(permissions, effectiveBaseRole, { departmentScoped: customRole?.departmentScoped === true });
};

export const isHodRole = (role: CustomRole | null | undefined) => Boolean(role?.isBuiltin && role.baseRole === 'HOD');
export const isHodUser = (user: User | null | undefined, customRoles: CustomRole[] = []) => isHodScopedUser(user, customRoles);
/**
 * True when an internal member's effective role is limited to their own
 * departments — either the built-in HOD role or a custom role that opted into
 * department scoping. Super admins and non-Staff roles are never scoped.
 */
export const isDepartmentScopedUser = (user: User | null | undefined, customRoles: CustomRole[] = []) => {
  if (!user || isBossKoo(user)) return false;
  if (user.role === 'HOD') return true;
  if (user.role !== 'Staff') return false;
  const customRole = user.customRoleId ? customRoles.find(role => role.id === user.customRoleId) : undefined;
  return user.customRoleId === BUILTIN_HOD_ROLE_ID || isHodRole(customRole) || customRole?.departmentScoped === true;
};
export const getAssignableCustomRoles = (userRole: Role, customRoles: CustomRole[] = []) => (
  customRoles.filter(role => role.baseRole === userRole)
);

export const getRoleDisplayName = (role: Role | null | undefined) => {
  if (!role) return '';
  return role;
};

export const getEffectiveRoleName = (user: User | null | undefined, customRoles: CustomRole[] = []) => {
  if (!user) return 'Unknown';
  if (isBossKoo(user)) return 'Boss Koo';
  const customRole = user.customRoleId
    ? customRoles.find(role => role.id === user.customRoleId)
    : undefined;
  return user.customRoleName || customRole?.name || getRoleDisplayName(user.role);
};

export const hasPermission = (
  user: User | null | undefined,
  permission: RolePermissionKey,
  customRoles: CustomRole[] = []
) => getEffectivePermissions(user, customRoles)[permission];

export const canManageUsers = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'manageUsers', customRoles);
export const canCreateUsers = (user: User | null | undefined, customRoles: CustomRole[] = []) => {
  void customRoles;
  return isBossKoo(user);
};
export const canApproveRegistrations = (user: User | null | undefined, customRoles: CustomRole[] = []) => {
  void customRoles;
  return isBossKoo(user);
};
export const canDeleteUser = (actor: User | null | undefined, target: User | null | undefined, customRoles: CustomRole[] = []) => {
  void customRoles;
  return Boolean(actor && target && isBossKoo(actor) && actor.id !== target.id && !isBossKoo(target));
};
export const canCreateTasks = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'createTasks', customRoles);

/**
 * Global "New task" entry points (header buttons, sidebar, command palette,
 * the N shortcut, calendar day clicks). Boss Koo and Project Managers have the
 * global entry (Project Managers asked for it, 16 Nov 2026); the form limits a
 * Project Manager to the projects they manage. Department Heads and Staff open
 * tasks from inside a project or deliverable so company and project never need
 * picking from a long list (team feedback, 9 Nov 2026).
 */
export const canCreateTasksFromAnywhere = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  (isBossKoo(user) || user?.role === 'Project Manager') && canCreateTasks(user, customRoles)
);
/**
 * Hand-written tasks (the Create task form). Staff never create tasks, even
 * with the createTasks permission (decision C1, 9 Nov 2026); they still run
 * service workflows, which generate their own tasks.
 */
export const canCreateManualTasks = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  Boolean(user) && user!.role !== 'Staff' && canCreateTasks(user, customRoles)
);
export const canViewAllTasks = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  hasPermission(user, 'viewAllTasks', customRoles) || hasPermission(user, 'editTasks', customRoles)
);
export const canManageTasks = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  hasPermission(user, 'createTasks', customRoles)
  || hasPermission(user, 'manageCreatedTasks', customRoles)
  || hasPermission(user, 'editTasks', customRoles)
);
export const canManageProjects = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'createProjects', customRoles);
export const canManageServiceCatalog = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'manageServiceCatalog', customRoles);
export const canManageTaskTemplates = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'manageTaskTemplates', customRoles);
export const canManageClientPlans = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'manageClientPlans', customRoles);
export const canManageServiceCycles = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'manageServiceCycles', customRoles);
/**
 * Plan dates (start date, billing day, contract end) are corrected by the PM,
 * or by an HOD for a company they work on. The server checks the company.
 */
export const canEditClientPlanDates = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  canManageClientPlans(user, customRoles) || (Boolean(user) && user!.role !== 'Client' && isHodUser(user, customRoles))
);
export const PLAN_DATES_ROLE_MESSAGE = 'Only a Project Manager or HOD can change plan dates.';
/** Months in Plan History (dates, removal) are corrected by the same people as plan dates. */
export const canEditPlanMonths = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  canEditClientPlanDates(user, customRoles) || (Boolean(user) && user!.role !== 'Client' && canManageServiceCycles(user, customRoles))
);
export const PLAN_MONTHS_ROLE_MESSAGE = 'Only a Project Manager or HOD can change months in Plan History.';
/** A PM (with prices) edits running plans, adds add-ons and deletes plans; the server checks the company. */
export const canEditClientPlans = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  Boolean(user) && user!.role !== 'Client' && canManageClientPlans(user, customRoles) && canViewServicePrices(user, customRoles)
);
/** Project Managers and super admins can change a past month after its 7-day edit window. */
export const canEditPastMonths = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  Boolean(user?.isSuperAdmin) || canEditClientPlans(user, customRoles)
);
export const PLAN_EDIT_ROLE_MESSAGE = 'Only a Project Manager can change plans and add-ons.';
/**
 * Who may change an activity's text. Managers (for example the PM) may edit any
 * entry in their scope; an author may edit their own unless they are plain Staff,
 * whom the database restricts to adding files on their own entries.
 */
export const canEditCycleComment = (user: User | null | undefined, comment: Pick<CycleComment, 'userId'>, customRoles: CustomRole[] = []) => Boolean(
  user && user.role !== 'Client'
  && (canManageServiceCycles(user, customRoles) || (user.role !== 'Staff' && comment.userId === user.id)),
);
export const canViewServicePrices = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'viewServicePrices', customRoles);
export const canRecordPayments = (user: User | null | undefined, roles: CustomRole[] = []) =>
  !!user && user.role !== 'Client' && canViewServicePrices(user, roles)
  && (canManageServiceCycles(user, roles) || hasPermission(user, 'recordPayments', roles));
export const canVerifyPayments = (user: User | null | undefined, roles: CustomRole[] = []) =>
  !!user && user.role !== 'Client' && canViewServicePrices(user, roles) && hasPermission(user, 'verifyPayments', roles);
export const canViewProductionReports = (user: User | null | undefined, customRoles: CustomRole[] = []) => hasPermission(user, 'viewProductionReports', customRoles);
export const canOpenServiceClient = (
  user: User | null | undefined,
  clientName: string,
  tasks: Task[] = [],
  customRoles: CustomRole[] = [],
  profiles: ClientProfile[] = [],
  projects: Project[] = [],
  clientId?: string,
) => {
  if (!user) return false;
  const clientKey = getClientKey(clientName);
  const exactClientId = clientId?.trim();
  const matchesClient = (item: { clientId?: string; clientName: string }) => (
    exactClientId
      ? (item.clientId ? item.clientId === exactClientId : getClientKey(item.clientName) === clientKey)
      : getClientKey(item.clientName) === clientKey
  );
  if (user.role === 'Client') return getClientKey(user.companyName) === clientKey;
  if (isBossKoo(user)) return true;
  if (user.role === 'Project Manager') {
    if (!clientKey && !exactClientId) return false;
    const clientProjects = projects.filter(matchesClient);
    if (clientProjects.length > 0) {
      return getVisibleProjects(user, clientProjects, tasks, customRoles, { clients: profiles, projects })
        .some(project => matchesClient(project));
    }
    const ownsProjectlessProfile = profiles.some(profile => profile.createdBy === user.id
      && (exactClientId ? profile.id === exactClientId : getClientKey(profile.clientName) === clientKey));
    if (ownsProjectlessProfile) return true;
    return getVisibleTasks(user, tasks, customRoles, { clients: profiles, projects })
      .some(matchesClient);
  }
  if (hasPermission(user, 'viewAllServiceClients', customRoles)) return true;
  if (!['Staff', 'HOD'].includes(user.role) || !hasPermission(user, 'viewAssignedServiceClients', customRoles)) return false;
  return Boolean(clientKey || exactClientId) && tasks.some(task => isTaskAssignee(task, user.id) && matchesClient(task));
};
export const canManageClientProfiles = (
  user: User | null | undefined,
  clientName?: string,
  profiles: ClientProfile[] = []
) => {
  if (!user) return false;
  if (isBossKoo(user)) return true;
  if (user.role !== 'Project Manager') return false;
  if (!clientName) return true;
  const profile = profiles.find(item => getClientKey(item.clientName) === getClientKey(clientName));
  return profile?.createdBy === user.id;
};
export const canCreateClientProfiles = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  Boolean(user) && (isBossKoo(user) || hasPermission(user, 'createClients', customRoles))
);
/** A Project Manager who owns a company may hand it to another Project Manager. */
export const canHandOverClientProfile = (user: User | null | undefined, profile: Pick<ClientProfile, 'createdBy'> | null | undefined) => (
  Boolean(user && profile) && user!.role === 'Project Manager' && !isBossKoo(user) && profile!.createdBy === user!.id
);
export const isClientHandoverTarget = (user: User | null | undefined, previousOwnerId?: string) => (
  Boolean(user) && user!.role === 'Project Manager' && !isBossKoo(user) && user!.id !== previousOwnerId
);
export const canDeleteClientProfiles = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  Boolean(user) && (isBossKoo(user) || hasPermission(user, 'deleteClients', customRoles))
);
export const canDeleteClientProfile = (
  user: User | null | undefined,
  clientName: string,
  profiles: ClientProfile[] = [],
  customRoles: CustomRole[] = [],
  tasks: Task[] = [],
  clientId?: string,
) => {
  // The capability is checked first so a revoked createClients/deleteClients
  // override is authoritative for every role, including a Project Manager.
  if (!canDeleteClientProfiles(user, customRoles)) return false;
  if (isBossKoo(user)) return true;
  if (user?.role === 'Project Manager') {
    // Prefer the exact record by id: a duplicate company name must never let a
    // manager authorize against their own profile and delete another's.
    const profile = clientId
      ? profiles.find(item => item.id === clientId)
      : profiles.find(item => getClientKey(item.clientName) === getClientKey(clientName));
    return profile?.createdBy === user.id;
  }
  // A company may only be deleted by someone who can also edit it. Otherwise a
  // role could permanently destroy a record (with its projects and tasks) that
  // it is not allowed to change.
  return canEditClientProfile(user, clientName, tasks, customRoles, profiles, clientId);
};
export const getClientKey = (value: string | null | undefined) => value?.trim().toLowerCase() || '';
export const canEditClientProfile = (
  user: User | null | undefined,
  clientName: string,
  tasks: Task[] = [],
  customRoles: CustomRole[] = [],
  profiles: ClientProfile[] = [],
  clientId?: string,
) => {
  if (isBossKoo(user)) return true;
  const clientKey = getClientKey(clientName);
  if (user?.role === 'Project Manager') {
    const profile = clientId
      ? profiles.find(item => item.id === clientId)
      : profiles.find(item => getClientKey(item.clientName) === clientKey);
    if (profile?.createdBy === user.id) return true;
    // Match the backend edit policy: a Project Manager may edit an existing
    // company when they created or are assigned to one of its tasks.
    return Boolean(clientKey) && tasks.some(task => (
      getClientKey(task.clientName) === clientKey && (task.createdBy === user.id || task.assignedTo === user.id)
    ));
  }
  if (!['Staff', 'HOD'].includes(user?.role || '')) return false;
  const profile = clientId
    ? profiles.find(item => item.id === clientId)
    : profiles.find(item => getClientKey(item.clientName) === clientKey);
  // A department lead may always maintain a company it created. Editing a
  // company the lead was merely assigned to still requires the delegated
  // manageAssignedClients capability.
  if (user?.role === 'HOD' && profile?.createdBy === user.id) return true;
  if (!hasPermission(user, 'manageAssignedClients', customRoles)) return false;
  return Boolean(clientKey) && tasks.some(task => (
    task.assignedTo === user.id && getClientKey(task.clientName) === clientKey
  ));
};
export const canViewAllClients = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  Boolean(user && user.role !== 'Client'
    && (isBossKoo(user) || (user.role !== 'Project Manager' && user.role !== 'HOD' && hasPermission(user, 'viewAllClients', customRoles))))
);
export const getVisibleClientNames = (
  user: User | null | undefined,
  tasks: Task[] = [],
  projects: Project[] = [],
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {}
) => {
  if (!user) return [];
  if (user.role === 'Client') return user.companyName ? [user.companyName] : [];

  const collectNames = (names: string[]) => Array.from(new Map(
    names
      .map(name => name.trim())
      .filter(Boolean)
      .map(name => [getClientKey(name), name])
  ).values()).sort((a, b) => a.localeCompare(b));

  if (canViewAllClients(user, customRoles)) {
    return collectNames([
      ...(scope.clients || []).map(client => client.clientName),
      ...tasks.map(task => task.clientName),
      ...projects.map(project => project.clientName),
    ]);
  }

  if (user.role === 'Project Manager') {
    return collectNames([
      ...(scope.clients || []).filter(client => client.createdBy === user.id).map(client => client.clientName),
      ...getVisibleTasks(user, tasks, customRoles, scope).map(task => task.clientName),
      ...getVisibleProjects(user, projects, tasks, customRoles, scope).map(project => project.clientName),
    ]);
  }

  if (!['Staff', 'HOD'].includes(user.role)) return [];

  // A Department Head works on whole projects, so the company of every project
  // they can open is visible even before they hold a task for it.
  const projectCompanyNames = isHodUser(user, customRoles)
    ? getVisibleProjects(user, projects, tasks, customRoles, scope).map(project => project.clientName)
    : [];
  return collectNames([
    ...getVisibleTasks(user, tasks, customRoles, scope).map(task => task.clientName),
    ...projectCompanyNames,
  ]);
};
export const canRenameClient = (
  user: User | null | undefined,
  clientName?: string,
  profiles: ClientProfile[] = []
) => canManageClientProfiles(user, clientName, profiles);
export const canAssignTasksToOthers = (
  user: User | null | undefined,
  customRoles: CustomRole[] = [],
  task?: Task,
  scope: VisibilityScope = {},
) => {
  if (task && isSecondaryTaskAssignee(task, user?.id) && user?.role === 'Staff') return false;
  if (user?.role === 'Project Manager' && task?.projectId
    && !ownedProjectIds(user, scope, customRoles).has(task.projectId)) return false;
  if (user && task && isHodUser(user, customRoles) && !isBossKoo(user)) {
    return (task.assignedTo === user.id || task.responsibleHodId === user.id)
      && hasPermission(user, 'manageCreatedTasks', customRoles);
  }
  if (isHodUser(user, customRoles) && task?.projectId
    && !isProjectInHodScope(user, task.projectId, scope, customRoles)) return false;
  if (task && user && isDepartmentScopedUser(user, customRoles)
    && !isBossKoo(user) && !isMemberInDepartment(user, task.department)) return false;
  return (
  isBossKoo(user)
  || (!isHodUser(user, customRoles) && hasPermission(user, 'editTasks', customRoles))
  || (user?.role === 'Project Manager' && Boolean(task)
    && (task?.assignedTo === user.id || (!task?.assignedTo && task?.assignedBy === user.id) || task?.createdBy === user.id || isTaskInOwnedPortfolio(user, task as Task, scope)))
  || (isHodUser(user, customRoles)
    && Boolean(task)
    && hasPermission(user, 'manageCreatedTasks', customRoles)
    && isMemberInDepartment(user, task.department))
  || (isDepartmentScopedUser(user, customRoles)
    && Boolean(task)
    && task?.assignedTo === user?.id
    && hasPermission(user, 'manageCreatedTasks', customRoles))
  || (hasPermission(user, 'manageCreatedTasks', customRoles) && (!task || task.createdBy === user?.id))
  );
};

export const canViewTask = (
  user: User | null | undefined,
  task: Task,
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {},
) => {
  if (!user) return false;
  if (user.role === 'Client') {
    return getClientKey(task.clientName) === getClientKey(user.companyName) && task.visibility !== 'internal';
  }
  if (isBossKoo(user)) return true;
  if (user.role === 'Staff' && isSecondaryTaskAssignee(task, user.id) && !isHodUser(user, customRoles)) return true;
  if (task.assignedTo === user.id || (isHodUser(user, customRoles) && task.responsibleHodId === user.id)) return true;
  if (user.role === 'Project Manager') {
    if (task.projectId) return ownedProjectIds(user, scope, customRoles).has(task.projectId);
    return task.assignedTo === user.id
      || (!task.assignedTo && task.assignedBy === user.id)
      || task.createdBy === user.id
      || matchesOwnedClient(user, task, scope);
  }
  if (user.role !== 'HOD' && canViewAllTasks(user, customRoles)) return true;
  if (['Staff', 'HOD'].includes(user.role)) {
    if (isHodUser(user, customRoles) && task.projectId && !isProjectInHodScope(user, task.projectId, scope, customRoles)) return false;
    return task.assignedTo === user.id
      || task.createdBy === user.id
      || (isDepartmentScopedUser(user, customRoles) && isMemberInDepartment(user, task.department));
  }
  return false;
};

/**
 * Delivery links follow the database rule: linking also records the task on
 * the deliverable, which Staff and HODs may change only with the Edit tasks
 * permission. Project managers link their portfolio's work.
 */
export const canLinkTaskDelivery = (
  user: User | null | undefined,
  task: Task,
  customRoles: CustomRole[] = [],
  scope: Parameters<typeof canEditTask>[3] = {},
) => canEditTask(user, task, customRoles, scope)
  && (user?.role === 'Project Manager' || hasPermission(user, 'editTasks', customRoles));

export const canEditTask = (
  user: User | null | undefined,
  task: Task,
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {}
) => {
  if (!user) return false;
  if (task.projectId && isClosedProject(scope.projects?.find(project => project.id === task.projectId))) return false;
  if (user.role === 'Staff' && isSecondaryTaskAssignee(task, user.id) && !isHodUser(user, customRoles)) return true;
  if ((task.assignedTo === user.id && user.role !== 'Client') || (isHodUser(user, customRoles) && task.responsibleHodId === user.id)) return true;
  if (user.role === 'Project Manager' && task.projectId
    && !ownedProjectIds(user, scope, customRoles).has(task.projectId)) return false;
  if (isHodUser(user, customRoles) && task.projectId && !isProjectInHodScope(user, task.projectId, scope, customRoles)) return false;
  return isBossKoo(user)
    || (user.role !== 'HOD' && hasPermission(user, 'editTasks', customRoles))
    || (['Staff', 'HOD', 'Project Manager'].includes(user.role) && task.assignedTo === user.id)
    || (['Staff', 'HOD', 'Project Manager'].includes(user.role) && task.createdBy === user.id)
    || (user.role === 'Project Manager' && !task.projectId && !task.assignedTo && task.assignedBy === user.id)
    || (user.role === 'Project Manager' && isTaskInOwnedPortfolio(user, task, scope, customRoles))
    || (isDepartmentScopedUser(user, customRoles) && isMemberInDepartment(user, task.department));
};
// Department oversight permits routine edits, but destructive actions require
// the same ownership/assignment and management authority as delegation.
export const canDeleteTask = (
  user: User | null | undefined,
  task: Task,
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {},
) => canEditTask(user, task, customRoles, scope)
  && !(user?.role === 'Staff' && isSecondaryTaskAssignee(task, user.id))
  && !(task.generatedFromDeliverable || task.workflowStepId)
  // A Project Manager needs an ownership or portfolio relationship to destroy
  // work. A transient delegation assignment only grants routine editing.
  && (user?.role !== 'Project Manager' || isBossKoo(user)
    || task.createdBy === user.id
    || isTaskInOwnedPortfolio(user, task, scope))
  && (user?.role !== 'Staff' || isBossKoo(user) || isHodUser(user, customRoles)
    || (!['Waiting Approval', 'Approved', 'Completed'].includes(task.status) && !task.isCompleted))
  && (isBossKoo(user) || !isDepartmentScopedUser(user, customRoles)
    // HOD oversight grants delegation, but it must not silently become
    // destructive authority over every task in the department. Keep deletion
    // tied to the same ownership/assignment boundary used before oversight
    // delegation was broadened.
    || (isMemberInDepartment(user, task.department)
      && hasPermission(user, 'manageCreatedTasks', customRoles)
      && (task.assignedTo === user?.id || task.createdBy === user?.id)));
export const isProjectParticipant = (user: User | null | undefined, project: Project, tasks: Task[] = []) => {
  if (!user) return false;
  return tasks.some(task => (
    task.projectId === project.id &&
    task.assignedTo === user.id
  ));
};
export const canEditProject = (
  user: User | null | undefined,
  project: Project,
  customRoles: CustomRole[] = []
) => {
  if (!user) return false;
  return isBossKoo(user)
    || (user.role === 'Project Manager' && isProjectAssignedToUser(user, project, customRoles))
    || (user.role !== 'Project Manager' && project.createdBy === user.id)
    || (isHodUser(user, customRoles) && isProjectAssignedToUser(user, project, customRoles));
};
export const canDeleteProject = (
  user: User | null | undefined,
  project: Project,
  customRoles: CustomRole[] = []
) => {
  if (!user) return false;
  return isBossKoo(user)
    || (user.role === 'Project Manager' && isProjectAssignedToUser(user, project, customRoles))
    || (user.role !== 'Project Manager' && project.createdBy === user.id);
};
export const canReviewTaskAsClient = (user: User | null | undefined, task: Task, customRoles: CustomRole[] = []) => (
  user?.role === 'Client' &&
  task.visibility !== 'internal' &&
  hasPermission(user, 'clientReview', customRoles) &&
  getClientKey(user.companyName) === getClientKey(task.clientName) &&
  isAwaitingClientReview(task)
);
/**
 * Every internal role may move a task's start and due date on work they can
 * edit (client feedback, 9 Dec 2026). A Staff member's change is announced to
 * the people accountable for the task.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const canChangeTaskDates = (user: User | null | undefined, _customRoles: CustomRole[] = []) => (
  Boolean(user && user.role !== 'Client')
);
export const STAFF_DATE_CHANGE_MESSAGE = 'Only the team can change task dates.';
/**
 * Clients may approve outside the app (a call, a message). The PM who manages
 * the work, or Boss Koo, records that approval for them; the server only lets
 * a Project Manager or Boss Koo set it, and only on work they can edit.
 */
export const canRecordClientApproval = (user: User | null | undefined, task: Task, customRoles: CustomRole[] = [], scope: VisibilityScope = {}) => (
  Boolean(user && (user.role === 'Project Manager' || user.isSuperAdmin))
  && Boolean((task.clientName || '').trim())
  && isAwaitingClientReview(task)
  && canEditTask(user, task, customRoles, scope)
);
export const canCommentOnTask = (user: User | null | undefined, task: Task, customRoles: CustomRole[] = [], scope: VisibilityScope = {}) => (
  canEditTask(user, task, customRoles, scope) ||
  (
    user?.role === 'Client' &&
    task.visibility !== 'internal' &&
    Boolean(user.companyName) &&
    getClientKey(user.companyName) === getClientKey(task.clientName) &&
    hasPermission(user, 'clientReview', customRoles)
  )
);

export const getTaskAccess = (
  user: User | null | undefined,
  task: Task,
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {},
): TaskAccess => {
  const canView = canViewTask(user, task, customRoles, scope);
  const canEdit = canView && canEditTask(user, task, customRoles, scope);
  const canComment = canView && canCommentOnTask(user, task, customRoles, scope);
  const canDelete = canView && canDeleteTask(user, task, customRoles, scope);
  const canAssign = canEdit && canAssignTasksToOthers(user, customRoles, task, scope);
  return { canView, canEdit, canComment, canDelete, canAssign };
};

export const canAccessPath = (user: User | null | undefined, path: string, customRoles: CustomRole[] = []) => {
  if (!user) return false;
  const firstSegment = path.split('?')[0].replace(/^\/+/, '').split('/')[0];
  const route = (firstSegment ? `/${firstSegment}` : '/') as AppPath;

  // The agency's company directory shows staff names; clients use /clients.
  if (route === '/projects' && user.role === 'Client') return false;
  if (route === '/approvals' && user.role === 'Project Manager') return true;
  // Manage work is for people who manage others' work: Boss, Project Managers and department leads.
  if (route === '/manage' && !(isBossKoo(user) || user.role === 'Project Manager' || isDepartmentScopedUser(user, customRoles))) return false;

  // Clients is the merged task workspace. Preserve access for custom roles
  // that were granted the former Tasks page but not the tracker page.
  if (route === '/clients') {
    return hasPermission(user, 'viewDeliveryTracker', customRoles)
      || hasPermission(user, 'viewTasks', customRoles);
  }
  const permission = routePermission[route];
  return permission ? hasPermission(user, permission, customRoles) : false;
};

export const getCompaniesDashboardAction = (
  user: User | null | undefined,
  customRoles: CustomRole[] = [],
) => {
  if (!user || user.role === 'Client' || !canAccessPath(user, '/projects', customRoles)) return null;
  const canCreateProfile = canCreateClientProfiles(user, customRoles);
  const canManagePlans = canManageClientPlans(user, customRoles);
  if (canCreateProfile && canManagePlans) return 'Add company or plan';
  if (canCreateProfile) return 'Add company';
  if (canManagePlans) return 'Manage client plans';
  return 'View companies';
};

export const getVisibleNavigation = (user: User | null | undefined, customRoles: CustomRole[] = []) => (
  appNavigation.filter(item => canAccessPath(user, item.path, customRoles))
);

// The notification centre is intentionally unguarded (it hosts the fallback
// "Go to workspace" target for every authenticated account). Falling back to
// it — instead of '/' — prevents a zero-permission role from being bounced
// between AccessDenied and a RoleRoute-denied dashboard indefinitely.
/**
 * A Project Manager's home is Manage work (`/manage`); the separate PM
 * dashboard is hidden because it repeated the same tasks, and the Portfolio
 * list (`/tasks`) stays one click away. Boss Koo keeps the agency operations
 * dashboard.
 */
export const isPortfolioHomeUser = (user: User | null | undefined) => (
  user?.role === 'Project Manager' && !isBossKoo(user)
);

export const getDefaultAccessiblePath = (
  user: User | null | undefined,
  customRoles: CustomRole[] = []
): AppPath | '/notifications' => {
  if (isPortfolioHomeUser(user)) {
    if (canAccessPath(user, '/manage', customRoles)) return '/manage';
    if (canAccessPath(user, '/tasks', customRoles)) return '/tasks';
  }
  const firstPage = getVisibleNavigation(user, customRoles)[0];
  if (firstPage) return firstPage.path;
  return canAccessPath(user, '/settings', customRoles) ? '/settings' : '/notifications';
};

export const getVisibleTasks = (
  user: User | null | undefined,
  tasks: Task[],
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {}
) => {
  if (!user) return [];
  // Project Manager visibility is evaluated for every task on the dashboard,
  // task list, and delivery tracker. The generic predicate is intentionally
  // safe for one-off checks, but rebuilding portfolio/client Sets inside that
  // predicate turns a large task list into an avoidable O(tasks × projects)
  // operation. Build the same authorization inputs once for this collection
  // operation; the rules remain identical to canViewTask below.
  if (user.role === 'Project Manager' && !isBossKoo(user)) {
    const ownedProjects = new Set(
      (scope.projects || [])
        .filter(project => isProjectAssignedToUser(user, project, customRoles))
        .map(project => project.id),
    );
    const ownedClientIds = new Set(
      (scope.clients || [])
        .filter(client => client.createdBy === user.id && Boolean(client.id))
        .map(client => client.id),
    );
    const ownedClientKeys = new Set(
      (scope.clients || [])
        .filter(client => client.createdBy === user.id)
        .map(client => getClientKey(client.clientName))
        .filter(Boolean),
    );
    return tasks.filter(task => {
      if (task.assignedTo === user.id) return true;
      if (task.projectId) return ownedProjects.has(task.projectId);
      return task.assignedTo === user.id
        || (!task.assignedTo && task.assignedBy === user.id)
        || task.createdBy === user.id
        || (task.clientId ? ownedClientIds.has(task.clientId) : ownedClientKeys.has(getClientKey(task.clientName)));
    });
  }
  if (isHodScopedUser(user, customRoles)) {
    // Department-scoped visibility is evaluated for every task on the
    // dashboard, task list, delivery tracker, and reports. Precompute project
    // membership and department membership once instead of resolving them
    // inside the per-task predicate.
    const hodProjectIds = new Set(
      (scope.projects || [])
        .filter(project => isProjectAssignedToUser(user, project, customRoles))
        .map(project => project.id),
    );
    const departments = new Set(getMemberDepartments(user));
    return tasks.filter(task => {
      // Work assigned to the HOD stays visible even outside project
      // membership, exactly as canViewTask allows.
      if (task.assignedTo === user.id || task.responsibleHodId === user.id) return true;
      if (task.projectId && !hodProjectIds.has(task.projectId)) return false;
      const department = normalizeDepartment(task.department) || task.department;
      return task.createdBy === user.id
        || (departments.size > 0 && departments.has(department));
    });
  }
  return tasks.filter(task => canViewTask(user, task, customRoles, scope));
};

export const getVisibleProjects = (
  user: User | null | undefined,
  projects: Project[],
  tasks: Task[] = [],
  customRoles: CustomRole[] = [],
  scope: VisibilityScope = {}
) => {
  if (!user) return [];
  if (user.role === 'Client') return projects.filter(project => getClientKey(project.clientName) === getClientKey(user.companyName));
  if (isBossKoo(user)) return projects;
  if (user.role === 'Project Manager') {
    return projects.filter(project => isProjectAssignedToUser(user, project));
  }
  const visibleProjectIds = new Set(
    getVisibleTasks(user, tasks, customRoles, scope)
      .map(task => task.projectId)
      .filter((id): id is string => Boolean(id))
  );
  if (['Staff', 'HOD'].includes(user.role)) {
    // A task opens its project, for an HOD outside the project's HOD list too.
    return projects.filter(project => isHodUser(user, customRoles) && project.hodMemberIds !== undefined
      ? project.hodMemberIds.includes(user.id) || visibleProjectIds.has(project.id)
      : project.staffMemberIds?.includes(user.id) || project.createdBy === user.id || visibleProjectIds.has(project.id));
  }
  return [];
};

export const getAssignableProjects = (
  user: User | null | undefined,
  projects: Project[],
  tasks: Task[] = [],
  customRoles: CustomRole[] = [],
  users: User[] = [],
  scope: VisibilityScope = {},
) => {
  if (!user) return [];
  const activeProjects = projects.filter(project => !isClosedProject(project));
  if (!['Staff', 'HOD'].includes(user.role)) return getVisibleProjects(user, activeProjects, tasks, customRoles, scope);
  return activeProjects.filter(project => canLinkTaskToProject(user, project, tasks, customRoles, users));
};

/**
 * Task-to-project links are more restrictive than project listing: a Staff
 * member may use their own project (even before its first task), a project
 * already connected to work they can see, or a legacy/Boss-curated project
 * when they may create tasks. This keeps another Staff/HOD member's empty
 * project, and another Project Manager's project, out of the task form.
 */
export const canLinkTaskToProject = (
  user: User | null | undefined,
  project: Project,
  tasks: Task[] = [],
  customRoles: CustomRole[] = [],
  users: User[] = [],
  scope: VisibilityScope = {},
) => {
  if (!user || user.role === 'Client') return false;
  if (isBossKoo(user)) return true;
  if (user.role === 'Project Manager') return getVisibleProjects(user, [project], tasks, customRoles, scope).length > 0;
  if (!['Staff', 'HOD'].includes(user.role)) return false;
  if (isHodUser(user, customRoles) && project.hodMemberIds?.includes(user.id)) return true;
  if (project.createdBy === user.id) return true;

  const linkedTasks = tasks.filter(task => task.projectId === project.id);
  const hasVisibleProjectTask = getVisibleTasks(user, linkedTasks, customRoles, scope).length > 0;
  if (hasVisibleProjectTask) return true;

  // Curated project availability is independent of whether it already has
  // work. Department membership alone never grants a plain Staff member access.
  if (!canCreateTasks(user, customRoles)) return false;

  if (!project.createdBy) return true;
  const creator = users.find(member => member.id === project.createdBy);
  return Boolean(creator && isBossKoo(creator));
};

export const isNotificationVisible = (user: User | null | undefined, notification: AppNotification) => {
  if (!user) return false;
  if (notification.visibleToCurrentUser) return true;
  if (notification.targetUserId && notification.targetUserId === user.id) return true;
  // Supabase RLS note: Boss Koo maps to super_admin, but must still receive admin-scoped operational notices.
  if (notification.targetRole === 'Project Manager' && isBossKoo(user)) return true;
  if (user.role !== 'Client' && notification.targetRole && notification.targetRole === user.role) return true;
  if (notification.targetClient && user.role === 'Client' && getClientKey(notification.targetClient) === getClientKey(user.companyName)) return true;
  return false;
};

export const isNotificationReadByUser = (user: User | null | undefined, notification: AppNotification) => {
  if (user && notification.unreadByUserIds?.includes(user.id)) return false;
  if (!user) return Boolean(notification.isRead);
  if (notification.readByUserIds !== undefined) return notification.readByUserIds.includes(user.id);
  return Boolean(notification.isRead);
};

export const getUnreadNotifications = (
  user: User | null | undefined,
  notifications: AppNotification[] = []
) => notifications.filter(notification => (
  isNotificationVisible(user, notification) && !isNotificationReadByUser(user, notification)
));
