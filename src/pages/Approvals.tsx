import '../lib/pageCopy';
import '../lib/actionFeedbackCopy';
import SystemMessage from '../components/SystemMessage';
import React, { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { useShallow } from 'zustand/react/shallow';
import { ArrowLeft, CheckCircle2, XCircle, UserPlus, Users, Trash2, AlertTriangle, ShieldCheck, Save, Pencil, Search, X, Clock3, UserCheck, History, ChevronRight } from 'lucide-react';
import { CustomRole, Department, Role, Registration, RolePermissionKey, RolePermissions, User } from '../types';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, Button, IconButton, MetricCard, PageHeader, SegmentedTabs } from '../components/ui';
import { cardBase, fieldLabel, inputBase, pageShell } from '../components/uiTokens';
import { cn } from '../lib/utils';
import { formatLocalizedDate } from '../lib/i18n';
import { useI18n } from '../components/I18nProvider';
import { canDeleteUser, defaultRolePermissions, getAssignableCustomRoles, getBuiltinRoleId, getEffectivePermissions, getEffectiveRoleName, getGrantablePermissionGroups, getRoleDisplayName, isBossKoo, isDepartmentScopedUser, permissionLabels } from '../lib/access';
import { DEFAULT_USER_PASSWORD } from '../lib/auth';
import { shouldUseSecureSupabase } from '../lib/supabaseClient';
import { getMemberDepartments, normalizeDepartment } from '../lib/departments';
import { getRetainedSecureMemberMutation } from '../lib/secureWorkspace';
import { msg } from '../lib/messages';
import { useToastStore } from '../store/useToastStore';
import ModalShell from '../components/ModalShell';
import ConfirmDialog from '../components/ConfirmDialog';
import DepartmentMultiSelect from '../components/DepartmentMultiSelect';
import { useImeSafeInput } from '../hooks/useImeSafeInput';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { useSaveAction } from '../hooks/useSaveAction';
import { rollbackUnchangedRows } from '../lib/actionRollback';
import { generateTemporaryPassword } from '../lib/temporaryPassword';
import { getLocalizedRole } from '../lib/localeLabels';
import UserAvatar from '../components/UserAvatar';

const ROLES: Role[] = ['Project Manager', 'HOD', 'Staff', 'Client'];

const BUILTIN_ROLE_DESCRIPTIONS: Record<Role, string> = {
  'Project Manager': 'Portfolio-scoped operational access. Account and role administration stays with Boss Koo.',
  HOD: 'Editable department lead role. Sees and edits work in their own departments.',
  Staff: 'Standard employee access to assigned work.',
  Client: 'Reviews and approves their company work.',
};
const APPROVAL_TABS = ['registrations', 'members', 'roles', 'history'] as const;
type ApprovalTab = typeof APPROVAL_TABS[number];

const approvalTabItems = [
  { id: 'registrations' as const, label: 'Registrations', compactLabel: 'Queue', icon: UserCheck },
  { id: 'members' as const, label: 'Members', compactLabel: 'Members', icon: Users },
  { id: 'roles' as const, label: 'Roles', compactLabel: 'Roles', icon: ShieldCheck },
  { id: 'history' as const, label: 'History', compactLabel: 'History', icon: History },
];

const isApprovalTab = (value: string | null): value is ApprovalTab => Boolean(value && APPROVAL_TABS.includes(value as ApprovalTab));

const clonePermissions = (permissions: RolePermissions): RolePermissions => ({ ...permissions });

type ConfirmationState = {
  title: string;
  description: string;
  confirmLabel: string;
  action: () => void | Promise<void>;
  tone?: 'danger' | 'primary';
};

type RegistrationReviewPanelProps = {
  registration: Registration;
  waitingDays: number;
  role: Role;
  departments: Department[];
  customRoleId: string;
  companyName: string;
  sendInvitation: boolean;
  temporaryPassword: string;
  secureAccounts: boolean;
  rolePermissions: CustomRole[];
  isSaving: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
  onRoleChange: (role: Role) => void;
  onDepartmentsChange: (departments: Department[]) => void;
  onCustomRoleChange: (customRoleId: string) => void;
  onCompanyNameChange: (companyName: string) => void;
  onInvitationChange: (sendInvitation: boolean) => void;
  onTemporaryPasswordChange: (password: string) => void;
  onGeneratePassword: () => void;
};

const RegistrationReviewPanel: React.FC<RegistrationReviewPanelProps> = ({
  registration,
  waitingDays,
  role,
  departments,
  customRoleId,
  companyName,
  sendInvitation,
  temporaryPassword,
  secureAccounts,
  rolePermissions,
  isSaving,
  error,
  onClose,
  onSubmit,
  onRoleChange,
  onDepartmentsChange,
  onCustomRoleChange,
  onCompanyNameChange,
  onInvitationChange,
  onTemporaryPasswordChange,
  onGeneratePassword,
}) => {
  const { locale, t } = useI18n();
  const descriptionId = `approval-review-description-${registration.id}`;
  const errorId = `approval-review-error-${registration.id}`;
  const roleNeedsDepartments = role === 'Staff' || role === 'HOD';

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line/80 bg-inset/50 px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold tracking-wide text-ink">{t('Registration review')}</p>
            <Badge tone="amber">{t('Pending')}</Badge>
            {waitingDays >= 7 && <Badge tone="red">{waitingDays}d {t('waiting')}</Badge>}
          </div>
          <h2 id={`approval-review-title-${registration.id}`} className="mt-2 truncate text-xl font-semibold tracking-tight text-ink sm:text-2xl">{registration.name}</h2>
          <p id={descriptionId} className="mt-1 text-sm leading-6 text-muted">{t('Review identity, requested access, and onboarding before approving this account.')}</p>
        </div>
        <IconButton label={t('approval.closeReview')} onClick={onClose} disabled={isSaving} className="shrink-0">
          <X className="h-5 w-5" aria-hidden="true" />
        </IconButton>
      </header>

      <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" aria-describedby={descriptionId}>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {error && (
            <div id={errorId} className="mb-5 rounded-control border border-red-200 bg-red-50 px-3 py-3 text-sm leading-6 text-red-800" role="alert" aria-live="assertive">
              <SystemMessage message={error} />
            </div>
          )}

          <section aria-labelledby={`applicant-details-${registration.id}`} className="rounded-panel border border-line/80 bg-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 id={`applicant-details-${registration.id}`} className="text-sm font-semibold text-ink">{t('approval.applicantDetails')}</h3>
              <span className="text-xs text-muted">{t({ id: 'approval.applied', values: { date: formatLocalizedDate(new Date(registration.createdAt), locale) } })}</span>
            </div>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="min-w-0"><dt className="text-xs font-medium text-muted">{t('Email')}</dt><dd data-i18n-skip className="mt-1 break-words text-sm font-medium text-ink">{registration.email || t('approval.noEmail')}</dd></div>
              <div className="min-w-0"><dt className="text-xs font-medium text-muted">{t('Phone')}</dt><dd data-i18n-skip className="mt-1 break-words text-sm font-medium text-ink">{registration.phone || t('approval.noPhone')}</dd></div>
              <div className="min-w-0"><dt className="text-xs font-medium text-muted">{t('Requested position')}</dt><dd data-i18n-skip className="mt-1 break-words text-sm font-medium text-ink">{registration.jobPosition || t('approval.notSpecified')}</dd></div>
              <div className="min-w-0"><dt className="text-xs font-medium text-muted">{t('Onboarding')}</dt><dd className="mt-1 text-sm font-medium text-ink">{registration.onboardingMode === 'legacy_invite' ? t('approval.invitation') : t('approval.selfSignup')}</dd></div>
            </dl>
          </section>

          <section aria-labelledby={`access-details-${registration.id}`} className="mt-4 rounded-panel border border-line/80 bg-surface p-4 sm:p-5">
            <div>
              <h3 id={`access-details-${registration.id}`} className="text-sm font-semibold text-ink">{t('approval.accessAssignment')}</h3>
              <p className="mt-1 text-sm leading-6 text-muted">{t('approval.assignSmallestAccess')}</p>
            </div>

            <div className="mt-5 space-y-5">
              <div>
                <label htmlFor={`approval-role-${registration.id}`} className={fieldLabel}>{t('System role')}</label>
                <select
                  id={`approval-role-${registration.id}`}
                  className={cn(inputBase, 'px-3 py-2.5')}
                  value={role}
                  onChange={event => onRoleChange(event.target.value as Role)}
                  disabled={isSaving}
                >
                  {ROLES.map(option => <option key={option} value={option}>{t(option)}</option>)}
                </select>
                <p className="mt-1 text-xs leading-5 text-muted">{t('Requested role:')} <span data-i18n-skip className="font-medium text-ink">{registration.requestedRole}</span></p>
              </div>

              {role === 'Client' ? (
                <div>
                  <label htmlFor={`approval-company-${registration.id}`} className={fieldLabel}>{t('Company')}</label>
                  <input
                    id={`approval-company-${registration.id}`}
                    className={cn(inputBase, 'px-3 py-2.5')}
                    value={companyName}
                    onChange={event => onCompanyNameChange(event.target.value)}
                    placeholder={t('Choose or enter a company')}
                    disabled={isSaving}
                    aria-required="true"
                  />
                  <p className="mt-1 text-xs leading-5 text-muted">{t('The client account will only see work linked to this company.')}</p>
                </div>
              ) : (
                <DepartmentMultiSelect
                  value={departments}
                  onChange={onDepartmentsChange}
                  disabled={isSaving}
                  label={t(roleNeedsDepartments ? 'Departments' : 'Departments (optional)')}
                  description={t(roleNeedsDepartments ? 'Select every department this member can receive assignments from.' : 'Add departments when this Project Manager needs a narrower portfolio scope.')}
                />
              )}

              <div>
                <label htmlFor={`approval-custom-role-${registration.id}`} className={fieldLabel}>{t('Custom role')}</label>
                <select
                  id={`approval-custom-role-${registration.id}`}
                  className={cn(inputBase, 'px-3 py-2.5')}
                  value={customRoleId}
                  onChange={event => onCustomRoleChange(event.target.value)}
                  disabled={isSaving}
                >
                  <option value="">{t('Base role only')}</option>
                  {getAssignableCustomRoles(role, rolePermissions).filter(customRole => !customRole.isBuiltin).map(customRole => <option key={customRole.id} value={customRole.id}>{customRole.name}</option>)}
                </select>
                <p className="mt-1 text-xs leading-5 text-muted">{t('Custom roles are limited to the selected system role.')}</p>
              </div>
            </div>
          </section>

          {secureAccounts && (
            <section aria-labelledby={`onboarding-details-${registration.id}`} className="mt-4 rounded-panel border border-line/80 bg-inset/60 p-4 sm:p-5">
              <h3 id={`onboarding-details-${registration.id}`} className="text-sm font-semibold text-ink">{t('Onboarding')}</h3>
              <label className="mt-3 flex min-h-11 items-start gap-3 text-sm text-ink">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 rounded border-line text-accent focus:ring-accent/40"
                  checked={sendInvitation}
                  onChange={event => onInvitationChange(event.target.checked)}
                  disabled={isSaving}
                />
                <span>
                  <span className="block font-medium">{t(registration.onboardingMode === 'legacy_invite' ? 'Send email invitation' : 'Require verified email')}</span>
                  <span className="mt-1 block text-xs leading-5 text-muted">{t(sendInvitation ? 'Approval waits for email delivery or verification.' : 'Approve without SMTP using the member\'s existing password.')}</span>
                </span>
              </label>

              {registration.onboardingMode === 'legacy_invite' && !sendInvitation && (
                <div className="mt-4">
                  <label htmlFor={`approval-password-${registration.id}`} className={fieldLabel}>{t('Temporary password')}</label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id={`approval-password-${registration.id}`}
                      type="password"
                      autoComplete="new-password"
                      minLength={12}
                      className={cn(inputBase, 'px-3 py-2.5')}
                      value={temporaryPassword}
                      onChange={event => onTemporaryPasswordChange(event.target.value)}
                      disabled={isSaving}
                      required
                    />
                    <Button type="button" variant="secondary" className="shrink-0" onClick={onGeneratePassword} disabled={isSaving}>{t('Generate & copy')}</Button>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted">{t('Share it privately. AiTask does not store the password.')}</p>
                </div>
              )}

              {!sendInvitation && registration.onboardingMode !== 'legacy_invite' && (
                <div className="mt-4 rounded-control border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-900" role="note">
                  {t("Confirm the applicant's identity before approving. Without email verification, approval activates the password chosen during signup.")}
                </div>
              )}
            </section>
          )}
        </div>

        <footer className="modalFooter shrink-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSaving}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t('Back to queue')}</Button>
          <Button type="submit" disabled={isSaving}>{isSaving ? t('Saving…') : t('Confirm & approve')}<CheckCircle2 className="h-4 w-4" aria-hidden="true" /></Button>
        </footer>
      </form>
    </div>
  );
};

const Approvals: React.FC = () => {
  const { locale, t } = useI18n();
  const addMemberTitleId = React.useId();
  const deleteMemberTitleId = React.useId();
  const editDepartmentsTitleId = React.useId();
  const editPermissionsTitleId = React.useId();
  const confirmationTitleId = React.useId();
  const secureAccounts = shouldUseSecureSupabase();
  const {
    registrations,
    approveRegistration,
    rejectRegistration,
    currentUser,
    users,
    deleteUser,
    requestMemberDeactivation,
    addUserBySuperAdmin,
    updateMemberDepartments,
    updateMemberPermissions,
    rolePermissions,
    clients,
    projects,
    tasks,
    addCustomRole,
    updateCustomRole,
    deleteCustomRole,
    changeMemberRole,
    backend,
    commitPendingMutation,
    retryMutation,
  } = useStore(useShallow(state => ({
    registrations: state.registrations,
    approveRegistration: state.approveRegistration,
    rejectRegistration: state.rejectRegistration,
    currentUser: state.currentUser,
    users: state.users,
    deleteUser: state.deleteUser,
    requestMemberDeactivation: state.requestMemberDeactivation,
    addUserBySuperAdmin: state.addUserBySuperAdmin,
    updateMemberDepartments: state.updateMemberDepartments,
    updateMemberPermissions: state.updateMemberPermissions,
    rolePermissions: state.rolePermissions,
    clients: state.clients,
    projects: state.projects,
    tasks: state.tasks,
    addCustomRole: state.addCustomRole,
    updateCustomRole: state.updateCustomRole,
    deleteCustomRole: state.deleteCustomRole,
    changeMemberRole: state.changeMemberRole,
    backend: state.backend,
    commitPendingMutation: state.commitPendingMutation,
    retryMutation: state.retryMutation,
  })));
  const [selectedReg, setSelectedReg] = useState<Registration | null>(null);
  const [isMobileApprovalViewport, setIsMobileApprovalViewport] = useState(false);
  const [selectedBulkRegIds, setSelectedBulkRegIds] = useState<Set<string>>(new Set());
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = isApprovalTab(searchParams.get('tab')) ? searchParams.get('tab') as ApprovalTab : 'registrations';
  const registrationQueryId = searchParams.get('registrationId');
  const [registrationSearch, setRegistrationSearch] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const registrationSearchInput = useImeSafeInput(registrationSearch, setRegistrationSearch);
  const memberSearchInput = useImeSafeInput(memberSearch, setMemberSearch);
  const [memberRoleFilter, setMemberRoleFilter] = useState<'All' | Role>('All');
  // Staffing gaps link here with ?department=… so the Boss lands on that team.
  const memberDepartmentFilter = normalizeDepartment(searchParams.get('department'));
  
  const [role, setRole] = useState<Role>('Staff');
  const [approvalDepartments, setApprovalDepartments] = useState<Department[]>([]);
  const [companyName, setCompanyName] = useState('');
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [addUserError, setAddUserError] = useState('');
  const [sendNewUserInvitation, setSendNewUserInvitation] = useState(false);
  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: secureAccounts ? '' : DEFAULT_USER_PASSWORD,
    role: 'Staff' as Role,
    departments: [] as Department[],
    companyName: '',
    customRoleId: '',
    workerType: 'employee' as NonNullable<User['workerType']>,
    projectIds: [] as string[],
  });
  const [approvalCustomRoleId, setApprovalCustomRoleId] = useState('');
  const [sendApprovalInvitation, setSendApprovalInvitation] = useState(false);
  const [approvalTemporaryPassword, setApprovalTemporaryPassword] = useState('');
  const [roleEditorId, setRoleEditorId] = useState<string | null>(null);
  const [roleError, setRoleError] = useState('');
  const [pendingRoleSave, setPendingRoleSave] = useState(false);
  const [assignmentError, setAssignmentError] = useState('');
  const [actionError, setActionError] = useState('');
  const { busy: isActionSaving, run: runAction } = useSaveAction();
  const pendingRoleRecord = React.useRef<CustomRole | null>(null);
  const pendingNewMember = React.useRef<User | null>(null);
  const [memberDepartmentsId, setMemberDepartmentsId] = useState<string | null>(null);
  const [memberDepartments, setMemberDepartments] = useState<Department[]>([]);
  const [memberDepartmentsError, setMemberDepartmentsError] = useState('');
  const [memberPermissionsId, setMemberPermissionsId] = useState<string | null>(null);
  const [memberPermissionsCustom, setMemberPermissionsCustom] = useState(false);
  const [memberPermissions, setMemberPermissions] = useState<RolePermissions>(() => clonePermissions(defaultRolePermissions.Staff));
  const [memberPermissionsBefore, setMemberPermissionsBefore] = useState<RolePermissions>(() => clonePermissions(defaultRolePermissions.Staff));
  const [memberPermissionsError, setMemberPermissionsError] = useState('');
  const [roleCompanyUserId, setRoleCompanyUserId] = useState<string | null>(null);
  const [roleCompanyName, setRoleCompanyName] = useState('');
  const [roleDeptUserId, setRoleDeptUserId] = useState<string | null>(null);
  const [roleDeptPending, setRoleDeptPending] = useState<{ role: Role; customRoleId?: string } | null>(null);
  const [roleDeptValue, setRoleDeptValue] = useState<Department[]>([]);
  const superAdmin = isBossKoo(currentUser);
  const projectManager = currentUser?.role === 'Project Manager' && !superAdmin;
  const managedProjects = projects.filter(project => project.projectManagerIds?.includes(currentUser?.id || ''));
  const activeTab: ApprovalTab = projectManager ? 'members' : requestedTab;
  const editingBuiltinRole = Boolean(roleEditorId && rolePermissions.find(role => role.id === roleEditorId)?.isBuiltin);
  const [roleForm, setRoleForm] = useState({
    name: '',
    description: '',
    baseRole: 'Staff' as Role,
    departmentScoped: false,
    permissions: clonePermissions(defaultRolePermissions.Staff),
  });

  const roleBaseline = React.useRef(JSON.stringify(roleForm));
  const roleDirty = JSON.stringify(roleForm) !== roleBaseline.current;
  useUnsavedChanges(roleDirty || pendingRoleSave || isActionSaving);

  // Delete User Modal State
  const [userToDelete, setUserToDelete] = useState<string | null>(null);
  const [deleteUserError, setDeleteUserError] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationState | null>(null);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1023px)');
    const update = () => setIsMobileApprovalViewport(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    pendingRoleRecord.current = null;
    pendingNewMember.current = null;
    setPendingRoleSave(false); setRoleEditorId(null);
    const blankRole = { name: '', description: '', baseRole: 'Staff' as Role, departmentScoped: false, permissions: clonePermissions(defaultRolePermissions.Staff) };
    roleBaseline.current = JSON.stringify(blankRole); setRoleForm(blankRole);
    setRoleError(''); setActionError(''); setAssignmentError('');
    setSelectedReg(null); setSelectedBulkRegIds(new Set()); setConfirmation(null);
    setIsAddUserOpen(false); setAddUserError(''); setUserToDelete(null);
    setMemberDepartmentsId(null); setMemberPermissionsId(null); setRoleCompanyUserId(null); setRoleDeptUserId(null);
  }, [currentUser?.id]);

  const pendingDays = (reg: Registration) => {
    const created = new Date(reg.createdAt).getTime();
    return Math.max(0, Math.floor((Date.now() - created) / (1000 * 60 * 60 * 24)));
  };

  const pendingRegs = useMemo(
    () => (registrations || [])
      .filter(registration => registration.status === 'Pending')
      .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()),
    [registrations],
  );
  const historyRegs = useMemo(
    () => (registrations || [])
      .filter(registration => registration.status !== 'Pending')
      .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()),
    [registrations],
  );
  const filteredPendingRegs = useMemo(() => {
    const query = registrationSearchInput.value.trim().toLowerCase();
    if (!query) return pendingRegs;
    return pendingRegs.filter(registration => [
      registration.name,
      registration.email,
      registration.phone,
      registration.jobPosition,
      registration.requestedRole,
      registration.onboardingMode,
    ].some(value => value?.toLowerCase().includes(query)));
  }, [pendingRegs, registrationSearchInput.value]);
  const agedRegistrationCount = pendingRegs.filter(registration => pendingDays(registration) >= 7).length;
  const managedMemberIds = new Set(managedProjects.flatMap(project => [...(project.hodMemberIds || []), ...(project.staffMemberIds || [])]));
  // People working on a task in one of the manager's projects without being listed on
  // that project still belong on this list: they do the manager's work.
  const managedProjectIds = new Set(managedProjects.map(project => project.id));
  const taskAssigneeIds = new Set(tasks
    .filter(task => task.projectId && managedProjectIds.has(task.projectId) && task.assignedTo && !managedMemberIds.has(task.assignedTo))
    .map(task => task.assignedTo as string));
  const scopedUsers = projectManager
    ? users.filter(user => managedMemberIds.has(user.id) || (taskAssigneeIds.has(user.id) && ['HOD', 'Staff'].includes(user.role)))
    : users;
  const isTaskOnlyMember = (user: User) => projectManager && !managedMemberIds.has(user.id) && taskAssigneeIds.has(user.id);
  const activeMemberCount = scopedUsers.length;
  const memberPermissionsUser = memberPermissionsId
    ? users.find(user => user.id === memberPermissionsId)
    : undefined;
  const retainedMemberMutation = getRetainedSecureMemberMutation();
  const memberPermissionsDefault = memberPermissionsUser
    ? getEffectivePermissions({ ...memberPermissionsUser, permissions: undefined }, rolePermissions)
    : clonePermissions(defaultRolePermissions.Staff);
  const memberPermissionsPreview = memberPermissionsCustom ? memberPermissions : memberPermissionsDefault;
  // Mirror getEffectivePermissions: only the built-in HOD role resolves to the
  // HOD base role. A custom role based on HOD keeps its member's base role, so
  // the grantable set never hides permissions that would actually take effect.
  const memberPermissionsBaseRole = memberPermissionsUser?.role === 'Staff' && memberPermissionsUser.customRoleId === getBuiltinRoleId('HOD')
    ? 'HOD'
    : (memberPermissionsUser?.role || 'Staff');
  const memberPermissionGroups = getGrantablePermissionGroups(memberPermissionsBaseRole, { departmentScoped: isDepartmentScopedUser(memberPermissionsUser, rolePermissions) });
  const memberPermissionKeys = memberPermissionGroups.flatMap(group => group.keys);
  const addedMemberPermissions = memberPermissionKeys.filter(key => memberPermissionsPreview[key] && !memberPermissionsBefore[key]);
  const removedMemberPermissions = memberPermissionKeys.filter(key => !memberPermissionsPreview[key] && memberPermissionsBefore[key]);

  const updateApprovalQuery = (updates: { tab?: ApprovalTab; registrationId?: string | null }, replace = true) => {
    const next = new URLSearchParams(searchParams);
    if (updates.tab) next.set('tab', updates.tab);
    if (updates.registrationId === null) next.delete('registrationId');
    else if (updates.registrationId) next.set('registrationId', updates.registrationId);
    setSearchParams(next, { replace });
  };

  const closeApprovalReview = () => {
    if (isActionSaving) return;
    setSelectedReg(null);
    updateApprovalQuery({ registrationId: null });
  };

  const initializeApprovalFields = React.useCallback((reg: Registration) => {
    setRole(reg.requestedRole || 'Staff');
    const requestedDepartment = normalizeDepartment(reg.jobPosition);
    setApprovalDepartments(reg.requestedRole === 'Client'
      ? ['Client']
      : requestedDepartment && requestedDepartment !== 'Client' ? [requestedDepartment] : []);
    setApprovalCustomRoleId('');
    setSendApprovalInvitation(false);
    setApprovalTemporaryPassword('');
    setCompanyName('');
    setActionError('');
  }, []);

  useEffect(() => {
    // Optimistic approval removes the pending row before persistence finishes.
    if (isActionSaving) return;
    if (activeTab !== 'registrations' || !registrationQueryId) {
      setSelectedReg(null);
      return;
    }
    const registration = pendingRegs.find(item => item.id === registrationQueryId);
    if (registration) {
      if (selectedReg?.id !== registration.id) initializeApprovalFields(registration);
      setSelectedReg(current => current?.id === registration.id ? current : registration);
      return;
    }
    setSelectedReg(null);
    const next = new URLSearchParams(searchParams);
    next.delete('registrationId');
    setSearchParams(next, { replace: true });
  }, [activeTab, pendingRegs, registrationQueryId, searchParams, setSearchParams, isActionSaving, selectedReg?.id, initializeApprovalFields]);

  const toggleBulkSelect = (id: string) => {
    setSelectedBulkRegIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const performBulkReject = async (registrationIds: string[]) => {
    const previousRegistrations = useStore.getState().registrations;
    for (const id of registrationIds) {
      const localResult = rejectRegistration(id);
      if (!localResult.ok) {
        useStore.setState({ registrations: previousRegistrations });
        setSelectedBulkRegIds(new Set());
        setActionError(String(t(localResult.error || 'The registration could not be rejected.')));
        return;
      }
    }
    const submitted = useStore.getState();
    const saved = await runAction(() => commitPendingMutation());
    if (!saved) return;
    setSelectedBulkRegIds(new Set());
    if (!saved.ok) {
      useStore.setState(state => ({ registrations: rollbackUnchangedRows(state.registrations, previousRegistrations, submitted.registrations) }));
      setActionError(saved.error || 'The rejection was rolled back. Use Retry my changes to confirm it.');
    }
  };

  const handleBulkReject = () => {
    if (selectedBulkRegIds.size === 0 || isActionSaving) return;
    const registrationIds = Array.from(selectedBulkRegIds);
    setConfirmation({
      title: 'Reject registrations',
      description: t(`Reject ${registrationIds.length} registrations? Those applicants will need to apply again.`),
      confirmLabel: 'Reject registrations',
      action: () => performBulkReject(registrationIds),
    });
  };

  const performBulkApprove = async (targets: Registration[]) => {
    const count = targets.length;
    setActionError('');
    const failures: Registration[] = [];
    const reportFailures = () => {
      const names = failures.slice(0, 3).map(reg => reg.name).join(', ');
      const done = count - failures.length;
      useToastStore.getState().addToast(
        done > 0
          ? msg('approval.bulkApproveFailed', { approved: done, failed: failures.length, names })
          : msg('approval.bulkApproveNone', { names }),
        'error',
      );
      setActionError(`Unable to approve: ${names}${failures.length > 3 ? '…' : ''}. Try them again one at a time.`);
    };
    if (secureAccounts) {
      const actorId = useStore.getState().currentUser?.id;
      const saved = await runAction(async isCurrent => {
        for (const reg of targets) {
          if (!isCurrent() || useStore.getState().currentUser?.id !== actorId) return { ok: false, error: 'Your session changed. Sign in again.' };
          const requestedDepartment = normalizeDepartment(reg.jobPosition);
          const departments = requestedDepartment && requestedDepartment !== 'Client' ? [requestedDepartment] : [];
          if (departments.length === 0) { failures.push(reg); continue; }
          const result = await addUserBySuperAdmin({ name: reg.name, email: reg.email, role: 'Staff', departments, registrationId: reg.id, sendInvitation: false });
          if (!result.ok) failures.push(reg);
        }
        return { ok: true, error: undefined };
      });
      if (!saved) return;
      if (!saved.ok) { setActionError(saved.error || 'Unable to approve this member.'); return; }
      setSelectedBulkRegIds(new Set(failures.map(reg => reg.id)));
      if (failures.length > 0) { reportFailures(); return; }
      useToastStore.getState().addToast(msg('approval.registrationApproved', { count }), 'success');
      return;
    }

    const previousRegistrations = useStore.getState().registrations;
    const previousUsers = useStore.getState().users;
    targets.forEach(reg => {
      const requestedDepartment = normalizeDepartment(reg.jobPosition);
      if (!requestedDepartment || requestedDepartment === 'Client') {
        failures.push(reg);
        return;
      }
      const result = approveRegistration(reg.id, 'Staff', [requestedDepartment], undefined, undefined);
      if (!result.ok) failures.push(reg);
    });
    const submitted = useStore.getState();
    const saved = failures.length < count ? await runAction(() => commitPendingMutation()) : { ok: true };
    if (!saved) return;
    if (!saved.ok) {
      useStore.setState(state => ({ registrations: rollbackUnchangedRows(state.registrations, previousRegistrations, submitted.registrations), users: rollbackUnchangedRows(state.users, previousUsers, submitted.users) }));
      setActionError(saved.error || 'The approvals were rolled back. Use Retry my changes to confirm them.');
      return;
    }
    setSelectedBulkRegIds(new Set(failures.map(reg => reg.id)));
    if (failures.length > 0) {
      reportFailures();
    } else {
      useToastStore.getState().addToast(msg('approval.registrationApproved', { count }), 'success');
    }
  };

  const handleBulkApprove = () => {
    if (selectedBulkRegIds.size === 0 || isActionSaving) return;
    const targets = pendingRegs.filter(reg => selectedBulkRegIds.has(reg.id));
    setConfirmation({
      title: 'Approve registrations',
      description: t(`Approve ${targets.length} registrations as Staff with their requested departments?`),
      confirmLabel: 'Approve registrations',
      tone: 'primary',
      action: () => performBulkApprove(targets),
    });
  };

  const handleOpenApproval = (reg: Registration) => {
    if (isActionSaving) return;
    setSelectedReg(reg);
    updateApprovalQuery({ tab: 'registrations', registrationId: reg.id });
    initializeApprovalFields(reg);
  };

  const handleTabChange = (tab: ApprovalTab) => {
    if (isActionSaving) return;
    if (tab !== 'registrations') {
      setSelectedReg(null);
      updateApprovalQuery({ tab, registrationId: null });
      return;
    }
    updateApprovalQuery({ tab });
  };

  const handleApprovalRoleChange = (nextRole: Role) => {
    setRole(nextRole);
    setApprovalCustomRoleId('');
    setCompanyName('');
    setActionError('');
    if (nextRole === 'Client') setApprovalDepartments(['Client']);
    else if (nextRole === 'Project Manager') setApprovalDepartments([]);
    else {
      const requestedDepartment = selectedReg ? normalizeDepartment(selectedReg.jobPosition) : null;
      setApprovalDepartments(requestedDepartment && requestedDepartment !== 'Client' ? [requestedDepartment] : []);
    }
  };

  const generateApprovalPassword = () => {
    const generated = generateTemporaryPassword();
    setApprovalTemporaryPassword(generated);
    void navigator.clipboard?.writeText(generated).catch(() => undefined);
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReg || isActionSaving) return;
    setActionError('');
    const departments = role === 'Client' ? ['Client' as Department] : approvalDepartments;
    if (role === 'Client' && !companyName.trim()) {
      setActionError('Choose a company before approving this member.');
      return;
    }
    if (!['Project Manager', 'Client'].includes(role) && departments.length === 0) {
      setActionError('Choose at least one department before approving this member.');
      return;
    }
    if (secureAccounts) {
      const inviteResult = await runAction(() => addUserBySuperAdmin({
        name: selectedReg.name,
        email: selectedReg.email,
        role,
        departments,
        companyName: role === 'Client' ? companyName : undefined,
        customRoleId: approvalCustomRoleId || undefined,
        registrationId: selectedReg.id,
        sendInvitation: sendApprovalInvitation,
        password: selectedReg.onboardingMode === 'legacy_invite' && !sendApprovalInvitation
          ? approvalTemporaryPassword
          : undefined,
      }));
      if (!inviteResult) return;
      if (!inviteResult.ok) {
        setActionError(inviteResult.error || 'Unable to approve this member.');
        return;
      }
      closeApprovalReview();
      setRole('Staff');
      setApprovalDepartments([]);
      setCompanyName('');
      setApprovalCustomRoleId('');
      setSendApprovalInvitation(false);
      setApprovalTemporaryPassword('');
      return;
    }
    const registrationsBefore = registrations;
    const usersBefore = users;
    const approved = approveRegistration(selectedReg.id, role, departments, role === 'Client' ? companyName : undefined, approvalCustomRoleId || undefined);
    if (!approved.ok) {
      setActionError(approved.error || 'Unable to approve this member.');
      return;
    }
    const submitted = useStore.getState();
    const saved = await runAction(() => commitPendingMutation(), result => {
      if (!result.ok) useStore.setState(state => ({
        registrations: rollbackUnchangedRows(state.registrations, registrationsBefore, submitted.registrations),
        users: rollbackUnchangedRows(state.users, usersBefore, submitted.users),
      }));
    });
    if (!saved) return;
    if (!saved.ok) {
      setActionError(saved.error || 'The approval is waiting to be saved. Use Retry my changes to continue.');
      return;
    }
    closeApprovalReview();
    setRole('Staff');
    setApprovalDepartments([]);
    setCompanyName('');
    setApprovalCustomRoleId('');
    setSendApprovalInvitation(false);
    setApprovalTemporaryPassword('');
  };

  const resetNewUser = () => {
    setNewUser({
      name: '',
      email: '',
      role: 'Staff',
      departments: [],
      companyName: '',
      customRoleId: '',
      workerType: 'employee',
      password: secureAccounts ? '' : DEFAULT_USER_PASSWORD,
      projectIds: [],
    });
    setSendNewUserInvitation(false);
    setAddUserError('');
  };

  const resetRoleForm = (baseRole: Role = 'Staff') => {
    setRoleEditorId(null);
    const blankRole = { name: '', description: '', baseRole, departmentScoped: baseRole === 'HOD', permissions: clonePermissions(defaultRolePermissions[baseRole]) };
    roleBaseline.current = JSON.stringify(blankRole);
    setRoleForm(blankRole);
    setRoleError('');
  };

  const handleRoleBaseChange = (baseRole: Role) => {
    setRoleForm({
      ...roleForm,
      baseRole,
      permissions: clonePermissions(defaultRolePermissions[baseRole]),
    });
  };

  const togglePermission = (key: RolePermissionKey) => {
    setRoleForm({
      ...roleForm,
      permissions: {
        ...roleForm.permissions,
        [key]: !roleForm.permissions[key],
      },
    });
  };

  const confirmRoleRecord = () => {
    const submitted = pendingRoleRecord.current;
    const latest = useStore.getState().rolePermissions.find(role => role.id === submitted?.id);
    pendingRoleRecord.current = null;
    setPendingRoleSave(false);
    if (!submitted || !latest || ['name', 'description', 'baseRole', 'departmentScoped', 'permissions'].some(key => JSON.stringify(latest[key as keyof CustomRole]) !== JSON.stringify(submitted[key as keyof CustomRole]))) {
      setRoleError(t('The pending role is no longer available. Review your draft before saving again.'));
      return false;
    }
    return true;
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isActionSaving || backend.isSaving) return;
    setRoleError('');

    if (pendingRoleSave) {
      const saved = await runAction(() => secureAccounts ? retryMutation() : commitPendingMutation());
      if (!saved) return;
      if (!saved.ok) {
        setRoleError(saved.error || 'The role is waiting to be saved. Use Retry my changes to continue.');
        return;
      }
      if (!confirmRoleRecord()) return;
      setPendingRoleSave(false);
      resetRoleForm(roleForm.baseRole);
      return;
    }

    const payload = {
      name: roleForm.name,
      description: roleForm.description || undefined,
      baseRole: roleForm.baseRole,
      departmentScoped: roleForm.baseRole === 'HOD' ? true : roleForm.baseRole === 'Staff' ? roleForm.departmentScoped : false,
      permissions: roleForm.permissions,
    };

    const hasAnyPermission = Object.values(roleForm.permissions).some(Boolean);
    if (!hasAnyPermission) {
      setRoleError('Choose at least one permission so members with this role keep workspace access.');
      return;
    }

    const result = roleEditorId
      ? updateCustomRole(roleEditorId, payload)
      : addCustomRole(payload);

    if (!result.ok) {
      setRoleError(result.error || 'Unable to save role.');
      return;
    }

    pendingRoleRecord.current = useStore.getState().rolePermissions.find(role => role.id === (roleEditorId || ('id' in result ? result.id : undefined))) || null;
    setPendingRoleSave(true);
    const saved = await runAction(() => commitPendingMutation());
    if (!saved) return;
    if (!saved.ok) {
      setPendingRoleSave(true);
      setRoleError(saved.error || 'The role is waiting to be saved. Use Retry my changes to continue.');
      return;
    }

    if (!confirmRoleRecord()) return;
    resetRoleForm(roleForm.baseRole);
  };

  const handleEditRole = (customRoleId: string) => {
    if (isActionSaving || pendingRoleSave) return;
    if (roleDirty && !window.confirm(t('Discard unsaved changes?'))) return;
    const targetRole = rolePermissions.find(customRole => customRole.id === customRoleId);
    if (!targetRole) return;

    setRoleEditorId(targetRole.id);
    const draft = { name: targetRole.name, description: targetRole.description || '', baseRole: targetRole.baseRole, departmentScoped: targetRole.departmentScoped === true, permissions: clonePermissions(targetRole.permissions) };
    roleBaseline.current = JSON.stringify(draft);
    setRoleForm(draft);
    setRoleError('');
  };

  const performDeleteRole = async (customRoleId: string) => {
    const targetRole = useStore.getState().rolePermissions.find(customRole => customRole.id === customRoleId);
    if (!targetRole) return;
    const previousRoles = useStore.getState().rolePermissions;
    const previousUsers = useStore.getState().users;
    const previousDeletedRoleIds = useStore.getState().deletedRoleIds || [];
    const result = deleteCustomRole(customRoleId);
    if (!result.ok) {
      setRoleError(result.error || 'Unable to delete role.');
      return;
    }

    const submitted = useStore.getState();
    const saved = await runAction(() => commitPendingMutation());
    if (!saved) return;
    if (!saved.ok) {
      useStore.setState(state => ({ rolePermissions: rollbackUnchangedRows(state.rolePermissions, previousRoles, submitted.rolePermissions), users: rollbackUnchangedRows(state.users, previousUsers, submitted.users), deletedRoleIds: state.deletedRoleIds === submitted.deletedRoleIds ? previousDeletedRoleIds : state.deletedRoleIds }));
      setRoleError(saved.error || 'The role deletion was rolled back. Use Retry my changes to confirm it.');
      return;
    }

    if (roleEditorId === customRoleId) resetRoleForm();
  };

  const handleDeleteRole = (customRoleId: string) => {
    const targetRole = useStore.getState().rolePermissions.find(customRole => customRole.id === customRoleId);
    if (!targetRole) return;
    const affectedMembers = useStore.getState().users.filter(user => user.customRoleId === customRoleId).length;
    setConfirmation({
      title: 'Delete custom role',
      description: t(`Delete "${targetRole.name}"?${affectedMembers > 0 ? ` ${affectedMembers} member${affectedMembers === 1 ? '' : 's'} will revert to their base role.` : ''}`),
      confirmLabel: 'Delete role',
      action: () => performDeleteRole(customRoleId),
    });
  };

  const roleSelectValue = (user: User) => {
    if (user.customRoleId) return `custom:${user.customRoleId}`;
    return user.role === 'Project Manager' ? 'role:project-manager' : `role:${user.role.toLowerCase()}`;
  };

  const handleChangeRole = async (user: User, value: string) => {
    if (!superAdmin) return;
    setAssignmentError('');
    if (value === 'role:client') {
      setRoleCompanyUserId(user.id);
      setRoleCompanyName('');
      return;
    }
    let nextRole: Role = 'Staff';
    let customRoleId: string | undefined;
    if (value.startsWith('custom:')) {
      const customRole = rolePermissions.find(item => item.id === value.slice('custom:'.length));
      if (!customRole) return;
      nextRole = customRole.baseRole;
      customRoleId = customRole.id;
    } else if (value === 'role:hod') {
      nextRole = 'HOD';
    } else if (value === 'role:project-manager') {
      nextRole = 'Project Manager';
    }

    if (['Staff', 'HOD'].includes(nextRole) && getMemberDepartments(user).length === 0) {
      setRoleCompanyUserId(null);
      setRoleDeptUserId(user.id);
      setRoleDeptPending({ role: nextRole, customRoleId });
      setRoleDeptValue([]);
      return;
    }
    // A role decides what the member can see and approve, so a slip of the
    // dropdown must not change it on its own.
    const nextRoleName = customRoleId
      ? rolePermissions.find(item => item.id === customRoleId)?.name || t(getRoleDisplayName(nextRole))
      : t(getRoleDisplayName(nextRole));
    setConfirmation({
      title: 'Change role',
      description: t('ui.changeMemberRole', { name: user.name, from: t(getEffectiveRoleName(user, rolePermissions)), to: nextRoleName }),
      confirmLabel: 'Change role',
      tone: 'primary',
      action: async () => { await applyRoleChange(user, nextRole, customRoleId); },
    });
  };

  const applyRoleChange = async (
    user: User,
    nextRole: Role,
    customRoleId?: string,
    departments?: Department[],
  ) => {
    const result = await runAction(() => changeMemberRole(user.id, nextRole, { customRoleId, departments }));
    if (!result) return false;
    if (!result.ok) {
      setAssignmentError(result.error || 'Unable to change role.');
      return false;
    }
    setRoleDeptUserId(null);
    setRoleDeptPending(null);
    setRoleDeptValue([]);
    return true;
  };

  const handleConfirmRoleDepartments = async (user: User) => {
    setAssignmentError('');
    if (!roleDeptPending || roleDeptValue.length === 0) {
      setAssignmentError('Choose at least one department for this member.');
      return;
    }
    await applyRoleChange(user, roleDeptPending.role, roleDeptPending.customRoleId, roleDeptValue);
  };

  const handleConfirmClientCompany = async (user: User) => {
    setAssignmentError('');
    if (!roleCompanyName.trim()) {
      setAssignmentError('Choose a company for this client account.');
      return;
    }
    const result = await runAction(() => changeMemberRole(user.id, 'Client', { companyName: roleCompanyName.trim() }));
    if (!result) return;
    if (!result.ok) {
      setAssignmentError(result.error || 'Unable to change role.');
      return;
    }
    setRoleCompanyUserId(null);
    setRoleCompanyName('');
  };

  const handleEditDepartments = (userId: string) => {
    const user = users.find(item => item.id === userId);
    if (!user || user.role === 'Client') return;
    setMemberDepartmentsId(user.id);
    setMemberDepartments(getMemberDepartments(user));
    setMemberDepartmentsError('');
  };

  const handleSaveDepartments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberDepartmentsId) return;
    setMemberDepartmentsError('');
    const member = users.find(user => user.id === memberDepartmentsId);
    if (member && member.role !== 'Project Manager' && memberDepartments.length === 0) {
      setMemberDepartmentsError('Choose at least one department.');
      return;
    }
    const result = await runAction(() => updateMemberDepartments(memberDepartmentsId, memberDepartments));
    if (!result) return;
    if (!result.ok) {
      setMemberDepartmentsError(result.error || 'Unable to update departments.');
      return;
    }
    setMemberDepartmentsId(null);
    setMemberDepartments([]);
  };

  const handleEditPermissions = (userId: string) => {
    const user = users.find(item => item.id === userId);
    if (!user || !['Staff', 'HOD'].includes(user.role) || isBossKoo(user)) return;
    const hasDirectPermissions = Boolean(user.permissions && Object.keys(user.permissions).length > 0);
    setMemberPermissionsId(user.id);
    setMemberPermissionsCustom(hasDirectPermissions);
    const effectivePermissions = clonePermissions(getEffectivePermissions(user, rolePermissions));
    setMemberPermissionsBefore(effectivePermissions);
    setMemberPermissions(effectivePermissions);
    setMemberPermissionsError('');
  };

  const toggleMemberPermission = (key: RolePermissionKey) => {
    setMemberPermissions(current => ({ ...current, [key]: !current[key] }));
  };

  const handleSaveMemberPermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberPermissionsId) return;
    setMemberPermissionsError('');
    const result = await runAction(() => updateMemberPermissions(
      memberPermissionsId,
      memberPermissionsCustom ? memberPermissions : undefined,
    ));
    if (!result) return;
    if (!result.ok) {
      setMemberPermissionsError(result.error || 'Unable to update member permissions.');
      return;
    }
    setMemberPermissionsId(null);
  };

  const handleRetryMemberMutation = async (kind: 'departments' | 'permissions', memberId: string) => {
    if (
      !retainedMemberMutation
      || retainedMemberMutation.kind !== kind
      || retainedMemberMutation.memberId !== memberId
      || isActionSaving
    ) return;
    if (kind === 'departments') setMemberDepartmentsError('');
    else setMemberPermissionsError('');
    const result = await runAction(() => retryMutation());
    if (!result) return;
    if (!result.ok) {
      if (kind === 'departments') setMemberDepartmentsError(result.error || 'Unable to retry the department change.');
      else setMemberPermissionsError(result.error || 'Unable to retry the permission change.');
      return;
    }
    if (kind === 'departments') {
      setMemberDepartmentsId(null);
      setMemberDepartments([]);
    } else {
      setMemberPermissionsId(null);
    }
  };

  const performRejectRegistration = async (registrationId: string) => {
    const previousRegistrations = useStore.getState().registrations;
    const localResult = rejectRegistration(registrationId);
    if (!localResult.ok) {
      useStore.setState({ registrations: previousRegistrations });
      setActionError(String(t(localResult.error || 'The registration could not be rejected.')));
      return;
    }
    const submitted = useStore.getState();
    const saved = await runAction(() => commitPendingMutation());
    if (!saved) return;
    if (!saved.ok) {
      useStore.setState(state => ({ registrations: rollbackUnchangedRows(state.registrations, previousRegistrations, submitted.registrations) }));
      setActionError(saved.error || 'The rejection was rolled back. Use Retry my changes to confirm it.');
    }
  };

  const handleRejectRegistration = (reg: Registration) => {
    if (isActionSaving) return;
    setConfirmation({
      title: 'Reject registration',
      description: t(`Reject ${reg.name}'s registration? They will need to apply again.`),
      confirmLabel: 'Reject registration',
      action: () => performRejectRegistration(reg.id),
    });
  };

  const visibleMembers = scopedUsers.filter(user => {
    const normalizedSearch = memberSearchInput.value.trim().toLowerCase();
    const matchesSearch = !normalizedSearch || user.name.toLowerCase().includes(normalizedSearch) || (user.email || '').toLowerCase().includes(normalizedSearch);
    const matchesRole = memberRoleFilter === 'All' || user.role === memberRoleFilter;
    const matchesDepartment = !memberDepartmentFilter || getMemberDepartments(user).includes(memberDepartmentFilter);
    return matchesSearch && matchesRole && matchesDepartment;
  });
  const departmentRegistrations = memberDepartmentFilter
    ? pendingRegs.filter(registration => normalizeDepartment(registration.jobPosition) === memberDepartmentFilter)
    : [];
  const clearMemberDepartmentFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('department');
    setSearchParams(next, { replace: true });
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isActionSaving) return;
    setAddUserError('');
    if (projectManager && newUser.projectIds.length === 0) {
      setAddUserError('Select at least one project for this member.');
      return;
    }
    const previousIds = new Set(useStore.getState().users.map(user => user.id));
    const result = await runAction(async isCurrent => {
      if (!pendingNewMember.current) {
        const created = await addUserBySuperAdmin({
          name: newUser.name, email: newUser.email || undefined, password: newUser.password,
          role: newUser.role, departments: newUser.role === 'Client' ? ['Client'] : newUser.departments,
          companyName: newUser.role === 'Client' ? newUser.companyName : undefined,
          customRoleId: newUser.customRoleId || undefined,
          workerType: ['Staff', 'HOD'].includes(newUser.role) ? newUser.workerType : undefined,
          sendInvitation: sendNewUserInvitation,
          projectIds: newUser.projectIds,
        });
        if (!isCurrent() || !created.ok || secureAccounts) return created;
        pendingNewMember.current = useStore.getState().users.find(user => !previousIds.has(user.id)
          && user.name === newUser.name.trim() && (user.email || '').toLowerCase() === newUser.email.trim().toLowerCase()) || null;
      }
      return commitPendingMutation();
    });
    if (!result) return;
    if (!result.ok) { setAddUserError(result.error || 'The member is waiting to be saved.'); return; }
    const submittedMember = pendingNewMember.current;
    const latestMember = useStore.getState().users.find(user => user.id === submittedMember?.id);
    if (!secureAccounts && (!submittedMember || !latestMember || ['name', 'email', 'role', 'companyName', 'customRoleId', 'workerType', 'departments'].some(key => JSON.stringify(latestMember[key as keyof User]) !== JSON.stringify(submittedMember[key as keyof User])))) {
      pendingNewMember.current = null;
      setAddUserError(t('The pending member is no longer available. Review your draft before saving again.'));
      return;
    }
    pendingNewMember.current = null;
    resetNewUser();
    setIsAddUserOpen(false);
  };

  const handleDeleteUser = async () => {
    if (!userToDelete) return;

    const previous = useStore.getState();
    const result = await runAction(() => deleteUser(userToDelete));
    if (!result) return;
    if (!result.ok) {
      setDeleteUserError(result.error || 'Unable to delete this user.');
      return;
    }

    const submitted = useStore.getState();
    const saved = secureAccounts ? { ok: true } : await runAction(() => commitPendingMutation());
    if (!saved) return;
    if (!saved.ok) {
      useStore.setState(state => ({
        users: rollbackUnchangedRows(state.users, previous.users, submitted.users),
        notifications: rollbackUnchangedRows(state.notifications, previous.notifications, submitted.notifications),
        deletedUserIds: state.deletedUserIds === submitted.deletedUserIds ? previous.deletedUserIds : state.deletedUserIds,
      }));
      setDeleteUserError(saved.error || 'The member deletion was rolled back. Use Retry my changes to confirm it.');
      return;
    }

    setDeleteUserError('');
    setUserToDelete(null);
  };

  const handleRequestDeactivation = async (user: User) => {
    const result = await runAction(() => requestMemberDeactivation(user.id));
    if (!result) return;
    if (!result.ok) {
      setAssignmentError(result.error || 'Unable to request account deactivation.');
      return;
    }
    setAssignmentError('');
    useToastStore.getState().addToast(t('Deactivation request sent to Boss Koo.'), 'success');
  };

  if (!superAdmin && !projectManager) {
    return (
      <div className={pageShell}>
        <PageHeader
          title={t('Approvals — Boss Koo only')}
          description={t('Registration approvals, member management, and role controls are restricted to the Boss Koo account.')}
        />
        <section className="mt-6 rounded-panel border border-amber-200 bg-amber-50 p-6 text-amber-950" role="alert" aria-labelledby="approvals-access-denied-title">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <h2 id="approvals-access-denied-title" className="font-semibold">{t('Access denied')}</h2>
              <p className="mt-1 text-sm leading-6">{t('Only Boss Koo can review registrations, change member roles, or edit role permissions.')}</p>
              <Link to="/tasks" className="mt-4 inline-flex min-h-11 items-center rounded-control bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">{t('Return to work')}</Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={pageShell}>
      <PageHeader
        title={projectManager && !superAdmin ? t('Team members') : t('Approvals')}
        description={projectManager && !superAdmin
          ? t('Invite HOD and Staff accounts and manage who works on your projects.')
          : t('Review access requests and manage workspace members, roles, and decisions.')}
        onboardingTarget="approvals-overview"
        action={(superAdmin || projectManager) ? (
          <Button onClick={() => setIsAddUserOpen(true)} disabled={isActionSaving || backend.isSaving}>
            <UserPlus className="w-4 h-4" />
            {t('Add Member')}
          </Button>
        ) : undefined}
      />

      {actionError && (
        <div className="rounded-panel border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700" role="alert" aria-live="assertive">
          <SystemMessage message={actionError} />
        </div>
      )}

      {superAdmin && <section aria-label={t('Approval overview')} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard title={t('Pending registrations')} value={pendingRegs.length} icon={UserCheck} tone="blue" footer={t('Awaiting review')} />
        <MetricCard title={t('Aging 7+ days')} value={agedRegistrationCount} icon={Clock3} tone={agedRegistrationCount > 0 ? 'red' : 'emerald'} footer={agedRegistrationCount > 0 ? t('Prioritize these requests') : t('Queue is current')} />
        <MetricCard title={t('Active members')} value={activeMemberCount} icon={Users} tone="purple" footer={t('Workspace accounts')} />
        <MetricCard title={t('Recent decisions')} value={historyRegs.length} icon={History} tone="slate" footer={t('Approved or rejected')} />
      </section>}

      {projectManager && <section className="rounded-panel border border-line bg-surface p-5"><h2 className="font-semibold text-ink">{t('Manage team')}</h2><p className="mt-1 text-sm leading-6 text-muted">{t('Invite HOD and Staff accounts, then assign them only to projects under your authority. Shared accounts keep their other project memberships.')}</p><div className="mt-3 flex flex-wrap gap-2">{managedProjects.map(project => <Badge key={project.id} tone="slate"><span data-i18n-skip>{project.projectName}</span></Badge>)}</div></section>}

      <SegmentedTabs
        items={(superAdmin ? approvalTabItems : approvalTabItems.filter(item => item.id === 'members')).map(item => ({
          ...item,
          label: t(item.label),
          compactLabel: t(item.compactLabel),
          count: item.id === 'registrations' ? pendingRegs.length : item.id === 'members' ? activeMemberCount : item.id === 'history' ? historyRegs.length : undefined,
        }))}
        value={activeTab}
        onChange={handleTabChange}
        label={t('Approval workspace sections')}
        idPrefix="approval-sections"
        variant="underline"
      />

      {/* Pending Approvals */}
      {activeTab === 'registrations' && <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(18rem,26rem)_minmax(0,1fr)]">
      <div className={`${cardBase} min-w-0 overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/80 px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center text-muted">
              <UserPlus className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-ink sm:text-lg">{t('Pending registrations')}</h2>
              <p className="mt-0.5 text-xs text-muted">{pendingRegs.length} {t('awaiting review')}</p>
            </div>
          </div>
          {superAdmin && filteredPendingRegs.length > 0 && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-line text-accent focus:ring-accent/40"
                checked={selectedBulkRegIds.size === filteredPendingRegs.length && filteredPendingRegs.length > 0}
                onChange={() => setSelectedBulkRegIds(current => current.size === filteredPendingRegs.length ? new Set() : new Set(filteredPendingRegs.map(reg => reg.id)))}
              />
              {t('Select all')}
            </label>
          )}
        </div>

        <div className="border-b border-line/80 bg-inset/60 p-3 sm:p-4">
          <label htmlFor="registration-search" className="sr-only">{t('Search registrations')}</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input
              id="registration-search"
              type="search"
              {...registrationSearchInput.inputProps}
              placeholder={t('Search name, email, phone, or position')}
              className={cn(inputBase, 'pl-9 pr-10')}
            />
            {registrationSearchInput.value && (
              <IconButton
                label={t('Clear registration search')}
                className="absolute right-1 top-1/2 h-9 w-9 -translate-y-1/2"
                onClick={() => registrationSearchInput.commit('')}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            )}
          </div>
          <p className="mt-2 text-xs text-muted">{t('Oldest requests appear first so aging access requests stay visible.')}</p>
        </div>

        {selectedBulkRegIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-accent/20 bg-accent-soft/60 px-4 py-3 sm:px-5">
            <p className="text-sm font-semibold text-accent">
              {selectedBulkRegIds.size} {t('selected')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="primary"
                onClick={() => void handleBulkApprove()}
                disabled={isActionSaving}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t('Approve selected')}
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={() => void handleBulkReject()}
                disabled={isActionSaving}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" /> {t('Reject selected')}
              </Button>
            </div>
          </div>
        )}
        
        {filteredPendingRegs.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <UserCheck className="mx-auto h-7 w-7 text-muted/60" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-ink">{t(pendingRegs.length === 0 ? 'No pending registrations' : 'No registrations match this search')}</p>
            <p className="mt-1 text-sm text-muted">{t(pendingRegs.length === 0 ? 'New access requests will appear here.' : 'Try a different name, email, phone number, or position.')}</p>
            {pendingRegs.length > 0 && <Button type="button" variant="secondary" className="mt-4" onClick={() => setRegistrationSearch('')}>{t('Clear search')}</Button>}
          </div>
        ) : (
          <>
          {/* Mobile cards */}
          <div className="divide-y divide-line/70 sm:hidden">
            {filteredPendingRegs.map(reg => {
              const days = pendingDays(reg);
              return (
              <article
                key={reg.id}
                tabIndex={0}
                aria-label={t('Review registration')}
                onClick={() => handleOpenApproval(reg)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    handleOpenApproval(reg);
                  }
                }}
                className="cursor-pointer p-4 transition-colors hover:bg-inset/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2">
                    {superAdmin && (
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        checked={selectedBulkRegIds.has(reg.id)}
                        onChange={() => toggleBulkSelect(reg.id)}
                        onClick={event => event.stopPropagation()}
                        aria-label={t('Select registration')}
                      />
                    )}
                    <div className="min-w-0">
                      <p data-i18n-skip className="font-semibold text-slate-800">{reg.name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{t({ id: 'approval.applied', values: { date: formatLocalizedDate(new Date(reg.createdAt), locale) } })}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {days >= 7 && (
                      <span className="rounded-md bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">{days}d</span>
                    )}
                    <span className="inline-flex px-2 py-1 rounded-md text-xs font-bold tracking-wide bg-accent-soft text-accent">
                      {reg.requestedRole || t('Staff')}
                    </span>
                  </div>
                </div>
                <p data-i18n-skip className="mt-2 text-sm text-slate-600">{reg.email}</p>
                <p data-i18n-skip className="mt-0.5 text-sm text-slate-500">{reg.phone}{reg.jobPosition ? ` · ${reg.jobPosition}` : ''}</p>
                <div className="mt-3 flex gap-2">
                  {superAdmin ? (
                    <>
                      <button
                        onClick={event => { event.stopPropagation(); handleOpenApproval(reg); }}
                        disabled={isActionSaving || backend.isSaving}
                        className="flex min-h-11 flex-1 items-center justify-center rounded-control border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4 mr-1.5" /> {t('Approve')}
                      </button>
                      <button
                        onClick={event => { event.stopPropagation(); handleRejectRegistration(reg); }}
                        disabled={isActionSaving || backend.isSaving}
                        className="flex min-h-11 flex-1 items-center justify-center rounded-control border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4 mr-1.5" /> {t('Reject')}
                      </button>
                    </>
                  ) : (
                    <span className="text-xs font-medium text-muted">{t('Boss Koo approval required')}</span>
                  )}
                </div>
              </article>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-inset/70 text-xs tracking-wide text-muted">
                  <th className="w-10 border-b border-line px-4 py-4">
                    <span className="sr-only">{t('Select')}</span>
                  </th>
                  <th className="border-b border-line px-6 py-4 font-semibold">{t('Name')}</th>
                  <th className="border-b border-line px-6 py-4 font-semibold">{t('Contact')}</th>
                  <th className="border-b border-line px-6 py-4 font-semibold">{t('Requested access')}</th>
                  <th className="border-b border-line px-6 py-4 text-right font-semibold">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {filteredPendingRegs.map(reg => {
                  const days = pendingDays(reg);
                  return (
                  <tr
                    key={reg.id}
                    tabIndex={0}
                    aria-label={t('Review registration')}
                    onClick={() => handleOpenApproval(reg)}
                    onKeyDown={event => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleOpenApproval(reg);
                      }
                    }}
                    className="cursor-pointer hover:bg-inset/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
                  >
                    <td className="px-4 py-4">
                      {superAdmin ? (
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          checked={selectedBulkRegIds.has(reg.id)}
                          onChange={() => toggleBulkSelect(reg.id)}
                          onClick={event => event.stopPropagation()}
                          aria-label={t('Select registration')}
                        />
                      ) : null}
                    </td>
                    <td className="px-6 py-4">
                      <div data-i18n-skip className="font-semibold text-slate-800">{reg.name}</div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                        {t({ id: 'approval.appliedColon', values: { date: formatLocalizedDate(new Date(reg.createdAt), locale) } })}
                        {days >= 7 && (
                        <span className="rounded-md bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-700">{days}d {t('pending')}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-sm">
                      <div data-i18n-skip>{reg.email}</div>
                      <div data-i18n-skip className="text-slate-500 mt-0.5">{reg.phone}</div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex px-2 py-1 rounded-md text-xs font-bold tracking-wide bg-accent-soft text-accent">
                          {reg.requestedRole || t('Staff')}
                        </span>
                        <span className="text-sm font-medium text-slate-600">
                          ({reg.jobPosition})
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right space-x-2">
                      {superAdmin ? (
                        <>
                          <button
                            onClick={event => { event.stopPropagation(); handleOpenApproval(reg); }}
                            disabled={isActionSaving || backend.isSaving}
                            className="inline-flex min-h-11 items-center rounded-control border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4 mr-1.5" /> {t('Approve')}
                          </button>
                          <button
                            onClick={event => { event.stopPropagation(); handleRejectRegistration(reg); }}
                            disabled={isActionSaving || backend.isSaving}
                            className="inline-flex min-h-11 items-center rounded-control border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <XCircle className="w-4 h-4 mr-1.5" /> {t('Reject')}
                          </button>
                        </>
                      ) : (
                        <span className="text-xs font-medium text-muted">{t('Boss Koo approval required')}</span>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {selectedReg && !isMobileApprovalViewport ? (
        <section className="hidden min-h-0 min-w-0 flex-col overflow-hidden rounded-panel bg-surface ring-1 ring-line/80 shadow-sm lg:sticky lg:top-6 lg:flex lg:h-[calc(100dvh-29rem)] lg:max-h-[calc(100dvh-29rem)]" aria-labelledby={`approval-review-title-${selectedReg.id}`}>
          <RegistrationReviewPanel
            registration={selectedReg}
            waitingDays={pendingDays(selectedReg)}
            role={role}
            departments={approvalDepartments}
            customRoleId={approvalCustomRoleId}
            companyName={companyName}
            sendInvitation={sendApprovalInvitation}
            temporaryPassword={approvalTemporaryPassword}
            secureAccounts={secureAccounts}
            rolePermissions={rolePermissions}
            isSaving={isActionSaving || backend.isSaving}
            error={actionError}
            onClose={closeApprovalReview}
            onSubmit={handleApprove}
            onRoleChange={handleApprovalRoleChange}
            onDepartmentsChange={setApprovalDepartments}
            onCustomRoleChange={setApprovalCustomRoleId}
            onCompanyNameChange={setCompanyName}
            onInvitationChange={setSendApprovalInvitation}
            onTemporaryPasswordChange={setApprovalTemporaryPassword}
            onGeneratePassword={generateApprovalPassword}
          />
        </section>
      ) : (
        <aside className="hidden min-h-[26rem] items-center justify-center rounded-panel border border-dashed border-line bg-inset/30 p-8 text-center lg:flex">
          <div className="max-w-sm">
            <ChevronRight className="mx-auto h-8 w-8 text-accent/60" aria-hidden="true" />
            <h2 className="mt-4 text-base font-semibold text-ink">{t('Select a registration to review')}</h2>
            <p className="mt-2 text-sm leading-6 text-muted">{t('Choose an applicant from the queue to inspect their request and assign access.')}</p>
          </div>
        </aside>
      )}
      </div>}

      {/* Roles & Permissions */}
      {activeTab === 'roles' && <div className={`${cardBase} overflow-hidden`}>
        <div className="px-6 py-5 border-b border-slate-100 flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-blue-600" />
          <div>
            <h2 className="text-lg font-semibold text-slate-800">{t('Roles & Permissions')}</h2>
            <p className="text-sm text-slate-500">{t('Manage Project Manager, HOD, Staff, and Client access. Boss Koo powers and HOD scope stay protected.')}</p>
          </div>
        </div>

        {!superAdmin && (
          <div className="border-b border-slate-100 bg-amber-50 px-6 py-3 text-sm text-amber-800" role="status">
            {t('Only Boss Koo can manage roles and members. The controls below are read-only for your account.')}
          </div>
        )}
        <fieldset disabled={!superAdmin || isActionSaving || backend.isSaving} className="p-0 m-0 border-0 min-w-0">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-0">
          <form onSubmit={handleSaveRole} className="p-6 border-b xl:border-b-0 xl:border-r border-slate-100 space-y-4">
            <fieldset disabled={pendingRoleSave} className="min-w-0 space-y-4 border-0 p-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t('Role Name')}</label>
                <input
                  className={cn(inputBase, 'px-3 py-2.5')}
                  value={roleForm.name}
                  onChange={e => setRoleForm({ ...roleForm, name: e.target.value })}
                  placeholder={t('e.g. Account Manager')}
                  maxLength={60}
                  disabled={editingBuiltinRole}
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{t('Base Role')}</label>
                <select
                  aria-label={t('Base Role')}
                  className={cn(inputBase, 'px-3 py-2.5')}
                  value={roleForm.baseRole}
                  onChange={e => handleRoleBaseChange(e.target.value as Role)}
                  disabled={editingBuiltinRole}
                >
                  {ROLES.map(r => <option key={r} value={r}>{t(getRoleDisplayName(r))}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">{t('Description')}</label>
              <input
                className={cn(inputBase, 'px-3 py-2.5')}
                value={roleForm.description}
                onChange={e => setRoleForm({ ...roleForm, description: e.target.value })}
                placeholder={t('Short internal note')}
                maxLength={200}
              />
            </div>

            <div className="space-y-4">
              {roleForm.baseRole === 'Staff' && !editingBuiltinRole && (
                <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={roleForm.departmentScoped}
                    onChange={() => setRoleForm({ ...roleForm, departmentScoped: !roleForm.departmentScoped })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    {t('Limit this role to its departments')}
                    <span className="mt-0.5 block text-xs text-slate-500">{t('Members only see and edit work in their own departments.')}</span>
                  </span>
                </label>
              )}
              {getGrantablePermissionGroups(roleForm.baseRole, { departmentScoped: roleForm.departmentScoped }).map(group => (
                <div key={group.title}>
                  <p className="text-xs font-semibold tracking-wide text-slate-400 mb-2">{t(group.title)}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {group.keys.map(key => (
                      <label key={key} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          checked={roleForm.permissions[key]}
                          onChange={() => togglePermission(key)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span>{t(permissionLabels[key])}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            </fieldset>
            {roleError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                <SystemMessage message={roleError} />
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-3">
              {roleEditorId && (
                <Button type="button" variant="secondary" onClick={() => { if (!roleDirty || window.confirm(t('Discard unsaved changes?'))) resetRoleForm(); }} disabled={pendingRoleSave}>
                  {t('Cancel Edit')}
                </Button>
              )}
              <Button type="submit">
                <Save className="w-4 h-4" />
                {isActionSaving ? t('Saving…') : pendingRoleSave ? t('Retry save') : roleEditorId ? t('Update Role') : t('Create Role')}
              </Button>
            </div>
          </form>

          <div className="p-6 space-y-3">
            <div>
              <p className="mb-2 text-xs font-semibold tracking-wide text-slate-400">{t('Default roles')}</p>
              <div className="space-y-2">
                {ROLES.map(role => {
                  const template = rolePermissions.find(item => item.isBuiltin && item.baseRole === role);
                  const templateId = template?.id || getBuiltinRoleId(role);
                  const permissions = template?.permissions || defaultRolePermissions[role];
                  return (
                    <div key={templateId} className="rounded-lg border border-slate-200 p-4">
                      <div className="flex items-center gap-2">
                        <h3 data-i18n-skip className="font-semibold text-slate-900">{t(getRoleDisplayName(role))}</h3>
                        <Badge tone="purple">{t('Editable default')}</Badge>
                        {superAdmin && <Button type="button" variant="secondary" className="ml-auto" disabled={pendingRoleSave} onClick={() => handleEditRole(templateId)}>{t('Edit permissions')}</Button>}
                      </div>
                      <p className="mt-1 text-sm text-slate-500">{t(BUILTIN_ROLE_DESCRIPTIONS[role])}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {Object.entries(permissions).filter(([, enabled]) => enabled).map(([key]) => (
                          <Badge key={key} tone="indigo">{t(permissionLabels[key as RolePermissionKey])}</Badge>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <p className="pt-2 text-xs font-semibold tracking-wide text-slate-400">{t('Custom roles')}</p>
            {rolePermissions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                {t('No custom roles yet. Create one to assign it to team members.')}
              </div>
            ) : rolePermissions.filter(customRole => !customRole.isBuiltin).map(customRole => (
              <div key={customRole.id} className="rounded-lg border border-slate-200 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 data-i18n-skip className="font-semibold text-slate-900">{customRole.name}</h3>
                      <Badge tone="slate">{t('Base:')} {t(getRoleDisplayName(customRole.baseRole))}</Badge>
                      {customRole.isProtected && <Badge tone="purple">{t('Protected')}</Badge>}
                    </div>
                    {customRole.description && <p className="mt-1 text-sm text-slate-500">{customRole.description}</p>}
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" variant="secondary" onClick={() => handleEditRole(customRole.id)} disabled={pendingRoleSave || customRole.isProtected}>{t('Edit permissions')}</Button>
                    <Button type="button" variant="danger" onClick={() => void handleDeleteRole(customRole.id)} disabled={pendingRoleSave || isActionSaving || customRole.isProtected}>{t('Delete')}</Button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {Object.entries(customRole.permissions)
                    .filter(([, enabled]) => enabled)
                    .map(([key]) => (
                      <Badge key={key} tone="indigo">{t(permissionLabels[key as RolePermissionKey])}</Badge>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        </fieldset>
      </div>
      }

      {/* History */}
      {activeTab === 'history' && (
        <div className={`${cardBase} overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/80 px-4 py-4 sm:px-5">
            <div>
              <h2 className="text-base font-semibold text-ink sm:text-lg">{t('Decision history')}</h2>
              <p className="mt-1 text-sm text-muted">{t('Review previously approved and rejected access requests.')}</p>
            </div>
            <Badge tone="slate">{historyRegs.length} {t('decisions')}</Badge>
          </div>
          {historyRegs.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <History className="mx-auto h-7 w-7 text-muted/60" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-ink">{t('No decisions yet')}</p>
              <p className="mt-1 text-sm text-muted">{t('Completed reviews will appear here.')}</p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-line/70 sm:hidden">
                {historyRegs.map(reg => (
                  <article key={reg.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p data-i18n-skip className="truncate font-semibold text-ink">{reg.name}</p>
                        <p data-i18n-skip className="mt-1 break-words text-xs text-muted">{reg.email}</p>
                      </div>
                      <Badge tone={reg.status === 'Approved' ? 'emerald' : 'red'}>{t(reg.status)}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                      <span>{reg.requestedRole}</span>
                      <span>{reg.jobPosition || t('Position not specified')}</span>
                      <span>{formatLocalizedDate(new Date(reg.createdAt), locale)}</span>
                    </div>
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full text-left text-sm">
                  <thead className="bg-inset/70 text-xs tracking-wide text-muted">
                    <tr><th className="px-5 py-3 font-semibold">{t('Applicant')}</th><th className="px-5 py-3 font-semibold">{t('Requested access')}</th><th className="px-5 py-3 font-semibold">{t('Decision')}</th><th className="px-5 py-3 font-semibold">{t('Date')}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {historyRegs.map(reg => (
                      <tr key={reg.id} className="hover:bg-inset/40">
                        <td data-i18n-skip className="px-5 py-4 font-medium text-ink"><span className="block">{reg.name}</span><span data-i18n-skip className="mt-1 block text-xs font-normal text-muted">{reg.email}</span></td>
                        <td className="px-5 py-4 text-muted">{reg.requestedRole} · {reg.jobPosition || t('Position not specified')}</td>
                        <td className="px-5 py-4"><Badge tone={reg.status === 'Approved' ? 'emerald' : 'red'}>{t(reg.status)}</Badge></td>
                        <td className="px-5 py-4 text-muted">{formatLocalizedDate(new Date(reg.createdAt), locale)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Active Users Management */}
      {activeTab === 'members' && <div className={`${cardBase} overflow-hidden`}>
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Users className="w-5 h-5 text-blue-600" />
            <h2 className="text-lg font-semibold text-slate-800">{t('Active System Users')}</h2>
          </div>
        </div>
        {assignmentError && (
          <div className="mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <SystemMessage message={assignmentError} />
          </div>
        )}
        <div className="flex flex-col gap-2 border-b border-line/80 bg-inset/60 px-4 py-3 sm:flex-row sm:px-5">
          <input
            type="search"
            {...memberSearchInput.inputProps}
            placeholder={t('Search members...')}
            aria-label={t('Search members...')}
            className={cn(inputBase, 'px-3 py-2 text-sm')}
          />
          <select
            value={memberRoleFilter}
            onChange={event => setMemberRoleFilter(event.target.value as 'All' | Role)}
            aria-label={t('Filter members by role')}
            className={cn(inputBase, 'px-3 py-2 text-sm')}
          >
            <option value="All">{t('All roles')}</option>
            {ROLES.map(role => <option key={role} value={role}>{t(role)}</option>)}
          </select>
        </div>
        {memberDepartmentFilter && <div className="flex flex-wrap items-center gap-2 border-b border-line/80 px-4 py-3 text-sm sm:px-5">
          <span className="text-muted">{t('Department')}:</span>
          <Badge tone="slate">{t(memberDepartmentFilter)}</Badge>
          <button type="button" onClick={clearMemberDepartmentFilter} className="inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline">
            <X className="h-3.5 w-3.5" aria-hidden="true" /> {t('Show all departments')}
          </button>
        </div>}
        {departmentRegistrations.length > 0 && <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100 sm:px-5">
          <span>{t(departmentRegistrations.length === 1 ? '{count} sign-up for {department} is waiting for approval.' : '{count} sign-ups for {department} are waiting for approval.', { count: departmentRegistrations.length, department: t(memberDepartmentFilter || '') })}</span>
          <Button variant="secondary" className="min-h-9 px-3 py-1.5" onClick={() => {
            if (departmentRegistrations.length === 1) handleOpenApproval(departmentRegistrations[0]);
            else { setRegistrationSearch(memberDepartmentFilter || ''); handleTabChange('registrations'); }
          }}>{t('Review sign-ups')}</Button>
        </div>}
        {visibleMembers.length === 0 && (
          <div className="px-6 py-12 text-center">
            <Users className="mx-auto h-7 w-7 text-muted/60" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-ink">{t('No members match these filters')}</p>
            <p className="mt-1 text-sm text-muted">{t('Try a different name, email, or role.')}</p>
          </div>
        )}
        <div className="divide-y divide-slate-100 sm:hidden">
          {visibleMembers.map(u => (
            <article key={u.id} className="space-y-4 p-4">
              <div className="flex items-start gap-3">
                <UserAvatar src={u.avatar} name={u.name} className="h-10 w-10 rounded-full border border-line" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span data-i18n-skip className="font-semibold text-slate-800">{u.name}</span>
                    {isBossKoo(u) && <Badge tone="purple"><span data-i18n-skip>Boss Koo</span></Badge>}
                    {isTaskOnlyMember(u) && <Badge tone="slate">{t('Assigned a task, not on the project')}</Badge>}
                  </div>
                  <p data-i18n-skip className="mt-1 truncate text-xs text-slate-500">{u.email || t('No email on file')}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={u.role === 'Project Manager' ? 'purple' : u.role === 'Client' ? 'amber' : 'blue'}>{t(getRoleDisplayName(u.role))}</Badge>
                {u.role === 'Client' ? (
                  <span data-i18n-skip className="text-sm font-medium text-slate-600">{u.companyName || t('No company')}</span>
                ) : getMemberDepartments(u).map(department => <Badge key={department} tone="slate">{t(department)}</Badge>)}
              </div>
              {isBossKoo(u) ? (
                <Badge tone="purple">{t('Protected Boss Koo account')}</Badge>
              ) : superAdmin ? (
                <div className="space-y-2">
                  <label className="sr-only" htmlFor={`mobile-role-${u.id}`}>{t('Role')}</label>
                  <select
                    id={`mobile-role-${u.id}`}
                    className={cn(inputBase, 'w-full px-3 py-2 text-sm')}
                    value={roleSelectValue(u)}
                    onChange={event => void handleChangeRole(u, event.target.value)}
                    disabled={isActionSaving}
                  >
                    <option value="role:project-manager">{t(getRoleDisplayName('Project Manager'))}</option>
                    <option value="role:hod">{t('HOD')}</option>
                    <option value="role:staff">{t('Staff')}</option>
                    <option value="role:client">{t('Client')}</option>
                    {rolePermissions.filter(customRole => !customRole.isBuiltin).map(customRole => (
                      <option key={customRole.id} data-i18n-skip value={`custom:${customRole.id}`}>{customRole.name}</option>
                    ))}
                  </select>
                  {roleCompanyUserId === u.id && (
                    <>
                      <label className="sr-only" htmlFor={`mobile-company-${u.id}`}>{t('Company')}</label>
                      <select
                        id={`mobile-company-${u.id}`}
                        className={cn(inputBase, 'w-full px-3 py-2 text-sm')}
                        value={roleCompanyName}
                        onChange={event => setRoleCompanyName(event.target.value)}
                        disabled={isActionSaving}
                      >
                        <option value="">{t('Choose a company…')}</option>
                        {clients.map(client => <option key={client.id} data-i18n-skip value={client.clientName}>{client.clientName}</option>)}
                      </select>
                      <Button type="button" className="w-full" onClick={() => void handleConfirmClientCompany(u)} disabled={isActionSaving || !roleCompanyName.trim()}>{t('Confirm company')}</Button>
                    </>
                  )}
                  {roleDeptUserId === u.id && (
                    <>
                      <DepartmentMultiSelect value={roleDeptValue} onChange={setRoleDeptValue} />
                      <Button type="button" className="w-full" onClick={() => void handleConfirmRoleDepartments(u)} disabled={isActionSaving || roleDeptValue.length === 0}>{t('Confirm departments')}</Button>
                    </>
                  )}
                </div>
              ) : (
                <Badge tone="slate" data-i18n-skip>{getLocalizedRole(getEffectiveRoleName(u, rolePermissions), locale)}</Badge>
              )}
              {!isBossKoo(u) && u.permissions && Object.keys(u.permissions).length > 0 && <Badge tone="indigo">{t('Custom access')}</Badge>}
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                {projectManager && ['HOD', 'Staff'].includes(u.role) && !isTaskOnlyMember(u) && (
                  <Button type="button" variant="secondary" onClick={() => void handleRequestDeactivation(u)} disabled={isActionSaving}>{t('Request deactivation')}</Button>
                )}
                {superAdmin && u.role !== 'Client' && !isBossKoo(u) && (
                  <Button type="button" variant="secondary" onClick={() => handleEditDepartments(u.id)} disabled={isActionSaving}>{t('Edit departments')}</Button>
                )}
                {superAdmin && ['Staff', 'HOD'].includes(u.role) && !isBossKoo(u) && (
                  <Button type="button" variant="secondary" onClick={() => handleEditPermissions(u.id)} disabled={isActionSaving}>{t('Manage access')}</Button>
                )}
                {canDeleteUser(currentUser, u, rolePermissions) ? (
                  <Button type="button" variant="danger" onClick={() => { setDeleteUserError(''); setUserToDelete(u.id); }}>{t('Remove')}</Button>
                ) : (
                  <span className="inline-flex min-h-11 items-center rounded-control bg-inset px-3 text-xs font-semibold text-muted">{isBossKoo(u) || u.id === currentUser?.id ? t('Protected account') : t('No access')}</span>
                )}
              </div>
            </article>
          ))}
        </div>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-inset text-muted text-xs tracking-wide">
                <th className="px-6 py-4 font-semibold border-b border-slate-200">{t('User')}</th>
                <th className="px-6 py-4 font-semibold border-b border-slate-200">{t('Role & Departments')}</th>
                <th className="px-6 py-4 font-semibold border-b border-slate-200">{t('Custom Role')}</th>
                <th className="px-6 py-4 font-semibold border-b border-slate-200">{t('Contact')}</th>
                <th className="px-6 py-4 font-semibold border-b border-slate-200 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleMembers.map(u => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <UserAvatar src={u.avatar} name={u.name} className="h-8 w-8 rounded-full border border-line" />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span data-i18n-skip className="font-semibold text-slate-800">{u.name}</span>
                          {isBossKoo(u) && <Badge tone="purple"><span data-i18n-skip>Boss Koo</span></Badge>}
                    {isTaskOnlyMember(u) && <Badge tone="slate">{t('Assigned a task, not on the project')}</Badge>}
                        </div>
                        {u.email && <div data-i18n-skip className="text-xs text-slate-500 mt-0.5">{u.email}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex px-2 py-1 rounded-md text-xs font-bold tracking-wide ${
                        u.role === 'Project Manager' ? 'bg-accent-soft text-accent' :
                        u.role === 'Client' ? 'bg-amber-100 text-amber-700' :
                        'bg-blue-100 text-blue-700'
                      }`}>
                        {t(getRoleDisplayName(u.role))}
                      </span>
                      {u.role === 'Client' ? (
                        <span data-i18n-skip className="text-sm font-medium text-slate-600">({u.companyName})</span>
                      ) : getMemberDepartments(u).map(department => (
                        <Badge key={department} tone="slate">{t(department)}</Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-6 py-4 min-w-[240px]">
                    {isBossKoo(u) ? (
                      <Badge tone="purple">{t('Protected Boss Koo account')}</Badge>
                    ) : superAdmin ? (
                      <div className="space-y-2">
                        <select
                          aria-label={t('Role')}
                          className={cn(inputBase, 'px-3 py-2 text-sm')}
                          value={roleSelectValue(u)}
                          onChange={e => void handleChangeRole(u, e.target.value)}
                          disabled={isActionSaving}
                        >
                          <option value="role:project-manager">{t(getRoleDisplayName('Project Manager'))}</option>
                          <option value="role:hod">{t('HOD')}</option>
                          <option value="role:staff">{t('Staff')}</option>
                          <option value="role:client">{t('Client')}</option>
                          {rolePermissions
                            .filter(customRole => !customRole.isBuiltin)
                            .map(customRole => (
                              <option key={customRole.id} data-i18n-skip value={`custom:${customRole.id}`}>{customRole.name}</option>
                            ))}
                        </select>
                        {roleCompanyUserId === u.id && (
                          <select
                            aria-label={t('Company')}
                            className={cn(inputBase, 'px-3 py-2 text-sm')}
                            value={roleCompanyName}
                            onChange={e => setRoleCompanyName(e.target.value)}
                            disabled={isActionSaving}
                          >
                            <option value="">{t('Choose a company…')}</option>
                            {clients.map(client => (
                              <option key={client.id} data-i18n-skip value={client.clientName}>{client.clientName}</option>
                            ))}
                          </select>
                        )}
                        {roleCompanyUserId === u.id && (
                          <button
                            type="button"
                            onClick={() => void handleConfirmClientCompany(u)}
                            disabled={isActionSaving || !roleCompanyName.trim()}
                            className="inline-flex items-center rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            {t('Confirm')}
                          </button>
                        )}
                        {roleDeptUserId === u.id && (
                          <>
                            <DepartmentMultiSelect value={roleDeptValue} onChange={setRoleDeptValue} />
                            <button
                              type="button"
                              onClick={() => void handleConfirmRoleDepartments(u)}
                              disabled={isActionSaving || roleDeptValue.length === 0}
                              className="inline-flex items-center rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              {t('Confirm')}
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <Badge tone="slate" data-i18n-skip>{getLocalizedRole(getEffectiveRoleName(u, rolePermissions), locale)}</Badge>
                    )}
                    {!isBossKoo(u) && u.permissions && Object.keys(u.permissions).length > 0 && <Badge className="mt-2" tone="indigo">{t('Custom access')}</Badge>}
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-500">
                    {u.email || t('No email on file')}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {projectManager && ['HOD', 'Staff'].includes(u.role) && !isTaskOnlyMember(u) && (
                        <Button type="button" variant="secondary" onClick={() => void handleRequestDeactivation(u)} disabled={isActionSaving}>{t('Request deactivation')}</Button>
                      )}
                      {superAdmin && u.role !== 'Client' && !isBossKoo(u) && (
                        <button
                          type="button"
                          onClick={() => handleEditDepartments(u.id)}
                          disabled={isActionSaving}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-control text-muted transition-colors hover:bg-accent-soft hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50"
                          title={t('Edit departments')}
                          aria-label={t('Edit departments')}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {superAdmin && ['Staff', 'HOD'].includes(u.role) && !isBossKoo(u) && (
                        <button
                          type="button"
                          onClick={() => handleEditPermissions(u.id)}
                          disabled={isActionSaving}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-control text-slate-500 transition-colors hover:bg-accent-soft hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50"
                          title={t('Manage permissions')}
                          aria-label={t('Manage permissions')}
                        >
                          <ShieldCheck className="h-4 w-4" />
                        </button>
                      )}
                      {canDeleteUser(currentUser, u, rolePermissions) ? (
                      <button 
                        onClick={() => {
                          setDeleteUserError('');
                          setUserToDelete(u.id);
                        }}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-control text-muted transition-colors hover:bg-red-50 hover:text-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40"
                        title={t('Remove User')}
                        aria-label={t('Remove User')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      ) : isBossKoo(u) || u.id === currentUser?.id ? (
                      <span className="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500">
                        {t('Protected account')}
                      </span>
                      ) : (
                      <span className="text-xs font-medium text-slate-400">{t('No access')}</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>}

      {memberDepartmentsId && (
        <ModalShell
          labelledBy={editDepartmentsTitleId}
          onClose={() => {
            if (isActionSaving) return;
            setMemberDepartmentsId(null);
            setMemberDepartmentsError('');
          }}
          panelClassName="max-w-lg "
        >
          <div className="border-b border-slate-100 bg-slate-50 px-6 py-4">
            <h2 id={editDepartmentsTitleId} className="text-lg font-semibold text-slate-950">
              {t('Edit departments')}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {t('Existing task assignments remain unchanged when a department is removed.')}
            </p>
          </div>
          <form onSubmit={handleSaveDepartments} className="space-y-5 p-6">
            <DepartmentMultiSelect value={memberDepartments} onChange={setMemberDepartments} disabled={isActionSaving} />
            {memberDepartmentsError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                <SystemMessage message={memberDepartmentsError} />
              </div>
            )}
            <div className="flex justify-end gap-3 pt-2">
              {retainedMemberMutation?.kind === 'departments' && retainedMemberMutation.memberId === memberDepartmentsId && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isActionSaving || backend.isSaving}
                  onClick={() => void handleRetryMemberMutation('departments', memberDepartmentsId)}
                >
                  {t('Retry saved change')}
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                disabled={isActionSaving}
                onClick={() => setMemberDepartmentsId(null)}
              >
                {t('Cancel')}
              </Button>
              <Button type="submit" disabled={isActionSaving || backend.isSaving}>
                {isActionSaving ? t('Saving...') : t('Save departments')}
              </Button>
            </div>
          </form>
        </ModalShell>
      )}

      {memberPermissionsUser && (
        <ModalShell
          labelledBy={editPermissionsTitleId}
          onClose={() => {
            if (isActionSaving) return;
            setMemberPermissionsId(null);
            setMemberPermissionsError('');
          }}
          panelClassName="max-w-3xl"
        >
          <div className="border-b border-slate-100 bg-slate-50 px-6 py-4">
            <h2 id={editPermissionsTitleId} className="text-lg font-semibold text-slate-950">
              {t('approval.manageAccessFor', { name: memberPermissionsUser.name })}
            </h2>
            <p className="mt-1 text-sm text-slate-500">{t('Assigned tasks remain editable and deletable. Protected Boss Koo permissions are never delegated.')}</p>
          </div>
          <form onSubmit={handleSaveMemberPermissions} className="space-y-5 p-6">
            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" disabled={isActionSaving} aria-pressed={!memberPermissionsCustom} onClick={() => setMemberPermissionsCustom(false)} className={cn('min-h-20 rounded-lg border p-4 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400', !memberPermissionsCustom ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50')}>
                <span className="block text-sm font-semibold text-slate-900">{t('approval.useRoleDefaults')}</span>
                <span className="mt-1 block text-xs leading-5 text-slate-500">{t('ui.followRolePermissions', { role: getLocalizedRole(getEffectiveRoleName({ ...memberPermissionsUser, permissions: undefined }, rolePermissions), locale) })}</span>
              </button>
              <button type="button" disabled={isActionSaving} aria-pressed={memberPermissionsCustom} onClick={() => setMemberPermissionsCustom(true)} className={cn('min-h-20 rounded-lg border p-4 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400', memberPermissionsCustom ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50')}>
                <span className="block text-sm font-semibold text-slate-900">{t('approval.customAccess')}</span>
                <span className="mt-1 block text-xs leading-5 text-slate-500">{t('Save a dedicated permission set for this member.')}</span>
              </button>
            </div>

            <section aria-labelledby="effective-access-preview" className="rounded-panel border border-accent/20 bg-accent-soft/50 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 id="effective-access-preview" className="text-sm font-semibold text-slate-900">{t('approval.effectivePreview')}</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    {t('ui.previewPermissions', { role: getLocalizedRole(getEffectiveRoleName({ ...memberPermissionsUser, permissions: undefined }, rolePermissions), locale) })}
                  </p>
                </div>
                <Badge tone="indigo">{memberPermissionKeys.filter(key => memberPermissionsPreview[key]).length} {t('enabled')}</Badge>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold tracking-wide text-emerald-700">{t('Added')}</p>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    {addedMemberPermissions.length > 0 ? addedMemberPermissions.map(key => t(permissionLabels[key])).join(', ') : t('No additions')}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold tracking-wide text-red-700">{t('Removed')}</p>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    {removedMemberPermissions.length > 0 ? removedMemberPermissions.map(key => t(permissionLabels[key])).join(', ') : t('No removals')}
                  </p>
                </div>
              </div>
            </section>

            <fieldset disabled={!memberPermissionsCustom || isActionSaving} className="space-y-4 disabled:opacity-55">
              <legend className="sr-only">{t('Member permissions')}</legend>
              {memberPermissionGroups.map(group => (
                <div key={group.title}>
                  <p className="mb-2 text-xs font-semibold tracking-wide text-slate-400">{t(group.title)}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {group.keys.map(key => (
                      <label key={key} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                        <input type="checkbox" checked={memberPermissions[key]} onChange={() => toggleMemberPermission(key)} className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
                        {t(permissionLabels[key])}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </fieldset>

            {memberPermissionsError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert"><SystemMessage message={memberPermissionsError} /></div>}
            <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4">
              {retainedMemberMutation?.kind === 'permissions' && retainedMemberMutation.memberId === memberPermissionsUser.id && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isActionSaving || backend.isSaving}
                  onClick={() => void handleRetryMemberMutation('permissions', memberPermissionsUser.id)}
                >
                  {t('Retry saved change')}
                </Button>
              )}
              <Button type="button" variant="secondary" disabled={isActionSaving} onClick={() => setMemberPermissionsId(null)}>{t('Cancel')}</Button>
              <Button type="submit" disabled={isActionSaving || backend.isSaving}>{isActionSaving ? t('Saving...') : memberPermissionsCustom ? t('Save custom access') : t('Reset to role defaults')}</Button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Add Member Modal */}
      {isAddUserOpen && (
        <ModalShell
          labelledBy={addMemberTitleId}
          onClose={() => {
            if (isActionSaving) return;
            if (!pendingNewMember.current) resetNewUser();
            setIsAddUserOpen(false);
          }}
          panelClassName="max-w-lg "
        >
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50">
              <h2 id={addMemberTitleId} className="text-lg font-semibold text-slate-950">{t('Add new member')}</h2>
              <p className="text-sm text-slate-500 mt-1">{t('Invite a new account. Existing Staff signups should be approved below.')}</p>
            </div>

            <form onSubmit={handleAddUser} className="p-6 space-y-4">
              <fieldset disabled={isActionSaving || Boolean(pendingNewMember.current)} className="min-w-0 border-0 p-0 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Full Name')}</label>
                  <input
                    aria-label={t('Full Name')}
                    className={cn(inputBase, 'px-3 py-2.5')}
                    value={newUser.name}
                    onChange={e => setNewUser({ ...newUser, name: e.target.value })}
                    maxLength={80}
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Email')}</label>
                  <input
                    type="email"
                    aria-label={t('Email')}
                    className={cn(inputBase, 'px-3 py-2.5')}
                    value={newUser.email}
                    onChange={e => setNewUser({ ...newUser, email: e.target.value })}
                    data-i18n-skip
                    placeholder="member@email.com"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('System Role')}</label>
                  <select
                    aria-label={t('System Role')}
                    className={cn(inputBase, 'px-3 py-2.5')}
                    value={newUser.role}
                    onChange={e => {
                      const nextRole = e.target.value as Role;
                      setNewUser({
                        ...newUser,
                        role: nextRole,
                        departments: nextRole === 'Client' ? ['Client'] : [],
                        customRoleId: '',
                      });
                    }}
                  >
                    {(projectManager ? ROLES.filter(roleOption => roleOption === 'HOD' || roleOption === 'Staff') : ROLES).map(r => <option key={r} value={r}>{t(getRoleDisplayName(r))}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Custom Role')}</label>
                  <select
                    aria-label={t('Custom Role')}
                    className={cn(inputBase, 'px-3 py-2.5')}
                    value={newUser.customRoleId}
                    onChange={e => setNewUser({ ...newUser, customRoleId: e.target.value })}
                  >
                    <option value="">{t('Base role only')}</option>
                    {getAssignableCustomRoles(newUser.role, rolePermissions).filter(customRole => !customRole.isBuiltin).map(customRole => <option key={customRole.id} data-i18n-skip value={customRole.id}>{customRole.name}</option>)}
                  </select>
                </div>
              </div>

              {newUser.role === 'Client' ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <p className="text-sm font-medium text-slate-700">{t('Department')}</p>
                  <p className="mt-0.5 text-sm text-slate-600">{t('Client')}</p>
                </div>
              ) : (
                <div className="space-y-4">
                  <DepartmentMultiSelect
                    value={newUser.departments}
                    onChange={departments => setNewUser({ ...newUser, departments })}
                  />
                  {['Staff', 'HOD'].includes(newUser.role) && <label className="block text-sm font-medium text-slate-700">{t('Worker type')}<select className={cn(inputBase, 'mt-1 px-3 py-2.5')} value={newUser.workerType} onChange={event => setNewUser({ ...newUser, workerType: event.target.value as NonNullable<User['workerType']> })}><option value="employee">{t('Employee')}</option><option value="supplier">{t('Supplier')}</option><option value="freelancer">{t('Freelancer')}</option></select></label>}
                </div>
              )}

              {newUser.role === 'Client' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Company')}</label>
                  <input
                    className={cn(inputBase, 'px-3 py-2.5')}
                    value={newUser.companyName}
                    onChange={e => setNewUser({ ...newUser, companyName: e.target.value })}
                    placeholder={t('e.g. UrbanEats')}
                    required
                  />
                </div>
              )}

              {projectManager && (
                <fieldset className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
                  <legend className="px-1 text-sm font-medium text-slate-700">{t('Project access')}</legend>
                  <p className="mb-3 text-xs leading-5 text-slate-500">{t('Choose the projects where this HOD or Staff member should work. Existing accounts keep memberships managed by other Project Managers.')}</p>
                  <div className="space-y-2">
                    {managedProjects.map(project => (
                      <label key={project.id} className="flex min-h-11 items-center gap-3 rounded-control border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          checked={newUser.projectIds.includes(project.id)}
                          onChange={event => setNewUser(current => ({
                            ...current,
                            projectIds: event.target.checked
                              ? [...current.projectIds, project.id]
                              : current.projectIds.filter(projectId => projectId !== project.id),
                          }))}
                        />
                        <span data-i18n-skip>{project.projectName}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {secureAccounts ? (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
                  <label className="flex items-start gap-3 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      checked={sendNewUserInvitation}
                      onChange={event => setSendNewUserInvitation(event.target.checked)}
                    />
                    <span>
                      <span className="block font-medium text-slate-900">{t('Send email invitation')}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">{t('Enable this after SMTP is configured.')}</span>
                    </span>
                  </label>
                  {!sendNewUserInvitation && (
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">{t('Temporary Password')}</label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        className={cn(inputBase, 'px-3 py-2.5')}
                        value={newUser.password}
                        onChange={event => setNewUser({ ...newUser, password: event.target.value })}
                        required
                      />
                      <p className="mt-1 text-xs text-slate-500">{t('At least 12 characters. The member must change it after login.')}</p>
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Default Password')}</label>
                  <input
                    type="text"
                    aria-label={t('Default Password')}
                    className={cn(inputBase, 'px-3 py-2.5')}
                    value={newUser.password}
                    onChange={e => setNewUser({ ...newUser, password: e.target.value })}
                    required
                  />
                  <p className="text-xs text-slate-500 mt-1">{t('The member signs in with this password first, then resets it in Settings.')}</p>
                </div>
              )}

              </fieldset>
              {addUserError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" aria-live="assertive">
                  <SystemMessage message={addUserError} />
                </div>
              )}

              <div className="pt-4 flex gap-3 justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    if (isActionSaving) return;
                    if (!pendingNewMember.current) resetNewUser();
                    setIsAddUserOpen(false);
                  }}
                >
                  {t('Cancel')}
                </Button>
                <Button type="submit" disabled={isActionSaving || backend.isSaving}>
                  {isActionSaving
                    ? sendNewUserInvitation ? t('Sending invitation...') : t('Creating account...')
                    : pendingNewMember.current ? t('Retry save') : t('Create member')}
                </Button>
              </div>
            </form>
        </ModalShell>
      )}

      {/* Mobile registration review sheet */}
      {selectedReg && isMobileApprovalViewport && (
        <ModalShell
          labelledBy={`approval-review-title-${selectedReg.id}`}
          describedBy={`approval-review-description-${selectedReg.id}`}
          onClose={closeApprovalReview}
          overlayClassName="items-end p-0 sm:items-center sm:p-4 lg:hidden"
          panelClassName="h-[100dvh] max-h-[100dvh] rounded-t-panel sm:h-auto sm:max-h-[90vh] sm:rounded-panel"
        >
          <RegistrationReviewPanel
            registration={selectedReg}
            waitingDays={pendingDays(selectedReg)}
            role={role}
            departments={approvalDepartments}
            customRoleId={approvalCustomRoleId}
            companyName={companyName}
            sendInvitation={sendApprovalInvitation}
            temporaryPassword={approvalTemporaryPassword}
            secureAccounts={secureAccounts}
            rolePermissions={rolePermissions}
            isSaving={isActionSaving || backend.isSaving}
            error={actionError}
            onClose={closeApprovalReview}
            onSubmit={handleApprove}
            onRoleChange={handleApprovalRoleChange}
            onDepartmentsChange={setApprovalDepartments}
            onCustomRoleChange={setApprovalCustomRoleId}
            onCompanyNameChange={setCompanyName}
            onInvitationChange={setSendApprovalInvitation}
            onTemporaryPasswordChange={setApprovalTemporaryPassword}
            onGeneratePassword={generateApprovalPassword}
          />
        </ModalShell>
      )}
      {/* Delete User Modal */}
      {userToDelete && (
        <ModalShell
          labelledBy={deleteMemberTitleId}
          onClose={() => setUserToDelete(null)}
          panelClassName="max-w-sm "
        >
            <div className="p-6 text-center">
              <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-4">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <h2 id={deleteMemberTitleId} className="mb-2 text-lg font-semibold text-slate-950">{t('Delete user account')}</h2>
              <p className="text-sm text-slate-500">
                {t('Are you sure you want to permanently delete this user? They will immediately lose access to the system, and their assigned tasks will become unassigned. This action cannot be undone.')}
              </p>
              {deleteUserError && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                  <SystemMessage message={deleteUserError} />
                </div>
              )}
            </div>
            <div className="px-6 py-4 bg-slate-50 flex gap-3 justify-center">
              <button 
                onClick={() => setUserToDelete(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors"
              >
                {t('Cancel')}
              </button>
              <button 
                onClick={() => void handleDeleteUser()}
                disabled={isActionSaving}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors"
              >
                {t('Delete user')}
              </button>
            </div>
        </ModalShell>
      )}
      {confirmation && (
        <ConfirmDialog
          labelledBy={confirmationTitleId}
          title={t(confirmation.title)}
          description={confirmation.description}
          confirmLabel={confirmation.confirmLabel}
          tone={confirmation.tone}
          busy={isActionSaving}
          onClose={() => setConfirmation(null)}
          onConfirm={async () => {
            await confirmation.action();
            setConfirmation(null);
          }}
        />
      )}
    </div>
  );
};

export default Approvals;
