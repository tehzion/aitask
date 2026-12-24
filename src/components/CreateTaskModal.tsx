import { Button } from './ui';
import { confirmDiscard } from '../lib/askConfirm';
import '../lib/pageCopy';
import { acknowledgeActionFeedback } from '../lib/actionFeedback';
import SystemMessage from './SystemMessage';
import { useSaveAction } from '../hooks/useSaveAction';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import DraftRecoveryNotice from './DraftRecoveryNotice';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import React, { useState } from 'react';
import { isPendingMutationResolution, useStore } from '../store';
import { useShallow } from 'zustand/react/shallow';
import { X, Plus, ChevronDown } from 'lucide-react';
import { Department, Priority, ServiceType, TaskApprovalMode, TaskVisibility } from '../types';
import CreateProjectModal from './CreateProjectModal';
import { useNavigate } from 'react-router-dom';
import { getServiceOptions, hasChoice } from '../lib/choiceOptions';
import { canAssignTasksToOthers, canCreateManualTasks, canManageProjects, isHodUser, canManageServiceCycles, getAssignableProjects, getVisibleClientNames, getVisibleTasks, isBossKoo } from '../lib/access';
import { safeHttpsUrl } from '../lib/security';
import { getTodayInputDate } from '../lib/utils';
import { getCurrentPublishedCycle, getLinkableDeliverables, suggestDeliverableForTask } from '../lib/deliveryLinks';
import { assignableDepartments, getMemberDepartments } from '../lib/departments';
import { formatTaskAssigneeName, assignableTaskAssignees, eligibleHodDelegationStaff } from '../lib/taskWorkflowAccess';
import BriefTemplateButton from './BriefTemplateButton';
import ModalShell from './ModalShell';
import BackendFreshness from './BackendFreshness';
import { fieldLabel, inputBase, modalFooter } from './uiTokens';
import { useI18n } from './I18nProvider';
import ContextualTutorialLink from './ContextualTutorialLink';
import '../lib/uxEnhancementCopy';
import { defaultDueDateForMonth, forgetCreateTaskChoice, readCreateTaskChoice, rememberCreateTaskChoice } from '../lib/createTaskDefaults';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

const PRIORITIES: Priority[] = ['Low', 'Medium', 'High', 'Urgent'];
const CUSTOM_SERVICE_VALUE = '__custom_service__';

const CreateTaskModal: React.FC<Props> = ({ isOpen, onClose }) => {
  const { t } = useI18n();
  const { users, clients, currentUser, addTask, projects, tasks, createTaskInitialDate, createTaskInitialAssignee, createTaskInitialClientId, createTaskInitialClientName, createTaskInitialServiceType, createTaskInitialCycleId, createTaskInitialDeliverableId, createTaskInitialProjectId, rolePermissions, retryPendingSave, discardMutation, backend, serviceCycles, deliverables } = useStore(useShallow(state => ({
    users: state.users,
    clients: state.clients,
    currentUser: state.currentUser,
    addTask: state.addTask,
    projects: state.projects,
    tasks: state.tasks,
    createTaskInitialDate: state.createTaskInitialDate,
    createTaskInitialAssignee: state.createTaskInitialAssignee,
    createTaskInitialClientId: state.createTaskInitialClientId,
    createTaskInitialClientName: state.createTaskInitialClientName,
    createTaskInitialServiceType: state.createTaskInitialServiceType,
    createTaskInitialCycleId: state.createTaskInitialCycleId,
    createTaskInitialDeliverableId: state.createTaskInitialDeliverableId,
    createTaskInitialProjectId: state.createTaskInitialProjectId,
    rolePermissions: state.rolePermissions,
    retryPendingSave: state.retryPendingSave,
    discardMutation: state.discardMutation,
    backend: state.backend,
    serviceCycles: state.serviceCycles,
    deliverables: state.deliverables,
  })));
  const navigate = useNavigate();
  const titleId = React.useId();
  const descriptionId = React.useId();
  const projectSelectId = React.useId();
  const taskTitleId = React.useId();
  const startDateInputId = React.useId();
  const dueDateInputId = React.useId();
  const clientSelectId = React.useId();
  const departmentId = React.useId();
  const assigneeId = React.useId();
  const attachmentLinkId = React.useId();
  const attachmentNameId = React.useId();
  const notesId = React.useId();
  const additionalDetailsRef = React.useRef<HTMLDetailsElement>(null);
  const briefId = React.useId();
  const facebookId = React.useId();
  const websiteId = React.useId();

  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [milestoneId, setMilestoneId] = useState('');
  // Team feedback F2: '' = suggest automatically, 'none' = not linked.
  const [deliverableChoice, setDeliverableChoice] = useState('');
  const [approvalMode, setApprovalMode] = useState<TaskApprovalMode>('inherit');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [clientName, setClientName] = useState('');
  const [customerDetails, setCustomerDetails] = useState('');
  const [briefLinks, setBriefLinks] = useState('');
  const [briefMust, setBriefMust] = useState('');
  const [briefAvoid, setBriefAvoid] = useState('');
  const briefIds = { links: React.useId(), must: React.useId(), avoid: React.useId() };
  const [facebookPage, setFacebookPage] = useState('');
  const [website, setWebsite] = useState('');
  const [department, setDepartment] = useState<Department | ''>('');
  const [assignedTo, setAssignedTo] = useState('');
  const [secondaryAssigneeId, setSecondaryAssigneeId] = useState('');
  /** What this opening pre-filled from the person's last task, shown so they can see and clear it. */
  const [rememberedFill, setRememberedFill] = useState<{ department: string; assignedTo: string } | null>(null);
  const [serviceType, setServiceType] = useState<ServiceType>('Design');
  const [isAddingCustomService, setIsAddingCustomService] = useState(false);
  const [customServiceInput, setCustomServiceInput] = useState('');
  const [customServiceError, setCustomServiceError] = useState('');
  const [formEdited, setFormEdited] = React.useState(false);
  React.useEffect(() => { if (!isOpen) setFormEdited(false); }, [isOpen]);
  const [priority, setPriority] = useState<Priority>('Medium');
  const [visibility, setVisibility] = useState<TaskVisibility>(() => (
    ['Staff', 'HOD'].includes(currentUser?.role || '') ? 'internal' : 'client-visible'
  ));
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const dueDateDefaulted = React.useRef(false);
  const [dueSameAsStart, setDueSameAsStart] = useState(false);
  const [attachmentLink, setAttachmentLink] = useState('');
  const [attachmentName, setAttachmentName] = useState('');
  const [notes, setNotes] = useState('');
  const [assignmentError, setAssignmentError] = useState('');
  const [formError, setFormError] = useState('');
  const { busy: isSubmitting, run: runTask } = useSaveAction(String(isOpen));
  const pendingTaskRecord = React.useRef<(typeof tasks)[number] | null>(null);
  const markPristine = useUnsavedChanges(isOpen && (formEdited || isSubmitting));
  const [pendingTaskId, setPendingTaskId] = useState('');
  const pendingResolution = isPendingMutationResolution(backend);

  const canCreateProjects = canManageProjects(currentUser, rolePermissions);
  const isStaffTaskCreator = currentUser?.role === 'Staff' || currentUser?.role === 'HOD';
  const canAssignOthers = canAssignTasksToOthers(currentUser, rolePermissions);
  const showSecondaryAssignee = currentUser?.role === 'Project Manager';
  const departmentChoices = React.useMemo(
    () => assignableDepartments(currentUser),
    [currentUser],
  );
  const assignableProjects = React.useMemo(
    () => getAssignableProjects(currentUser, projects, tasks, rolePermissions, users, { clients, projects }),
    [clients, currentUser, projects, rolePermissions, tasks, users]
  );
  const visibleTasksForChoices = React.useMemo(
    () => getVisibleTasks(currentUser, tasks, rolePermissions, { clients, projects }),
    [clients, currentUser, projects, rolePermissions, tasks],
  );
  const selectedProject = projectId ? assignableProjects.find(project => project.id === projectId) : undefined;
  // Team feedback F2: a task added from a project counts toward that client's
  // current published month, so delivery progress moves when it is done.
  const currentCycle = !createTaskInitialDeliverableId && selectedProject?.clientId && canManageServiceCycles(currentUser, rolePermissions)
    ? getCurrentPublishedCycle(serviceCycles, selectedProject.clientId, getTodayInputDate())
    : undefined;
  const linkableDeliverables = getLinkableDeliverables(deliverables, currentCycle?.id);
  const suggestedDeliverable = suggestDeliverableForTask(title, linkableDeliverables);
  const countsTowardId = deliverableChoice === 'none'
    ? ''
    : (linkableDeliverables.some(item => item.id === deliverableChoice) ? deliverableChoice : suggestedDeliverable?.id || '');
  const filteredUsers = department
    ? assignableTaskAssignees(currentUser, department, users, rolePermissions)
        .filter(user => canAssignOthers || user.id === currentUser?.id)
    : [];
  const linkedTaskContext = Boolean(createTaskInitialClientId || createTaskInitialClientName);
  const showCompanyLink = currentUser?.role !== 'Client' || linkedTaskContext;
  // Opened from inside a project: company and project are fixed, so the long
  // company/project dropdowns are not shown (team feedback, 9 Nov 2026).
  const projectLocked = Boolean(createTaskInitialProjectId);
  const clientOptions = React.useMemo(() => {
    const visibilityScope = { clients, projects };
    const visibleKeys = new Set(
      getVisibleClientNames(currentUser, tasks, projects, rolePermissions, visibilityScope)
        .map(name => name.trim().toLowerCase())
    );
    const names = clients
      .filter(client => !client.discovered)
      // A Project Manager starts work for the companies they own; Boss Koo
      // (also a Project Manager account) can start work for any company.
      .filter(client => currentUser?.role === 'Project Manager' && !isBossKoo(currentUser)
        ? client.createdBy === currentUser.id
        : client.createdBy === currentUser?.id || visibleKeys.has(client.clientName.trim().toLowerCase()))
      .map(client => client.clientName.trim());
    if (selectedProject) names.push(selectedProject.clientName.trim());
    return Array.from(new Set(names.filter(Boolean))).sort((left, right) => left.localeCompare(right));
  }, [clients, currentUser, projects, rolePermissions, selectedProject, tasks]);
  const serviceOptions = React.useMemo(
    () => getServiceOptions(assignableProjects, visibleTasksForChoices),
    [assignableProjects, visibleTasksForChoices],
  );
  const serviceChoices = React.useMemo(() => {
    if (!serviceType || hasChoice(serviceOptions, serviceType)) return serviceOptions;
    return [...serviceOptions, serviceType];
  }, [serviceOptions, serviceType]);

  const resetForm = React.useCallback(() => {
    setProjectId('');
    setMilestoneId('');
    setDeliverableChoice('');
    setApprovalMode('inherit');
    setTitle('');
    setDescription('');
    setClientName('');
    setCustomerDetails('');
    setBriefLinks('');
    setBriefMust('');
    setBriefAvoid('');
    setFacebookPage('');
    setWebsite('');
    setDepartment('');
    setAssignedTo('');
    setSecondaryAssigneeId('');
    setServiceType('Design');
    setIsAddingCustomService(false);
    setCustomServiceInput('');
    setCustomServiceError('');
    setPriority('Medium');
    setVisibility(['Staff', 'HOD'].includes(currentUser?.role || '') ? 'internal' : 'client-visible');
    setStartDate(getTodayInputDate());
    setDueDate('');
    setAttachmentLink('');
    setAttachmentName('');
    setNotes('');
    setAssignmentError('');
    setFormError('');
    setPendingTaskId('');
    pendingTaskRecord.current = null;
  }, [currentUser?.role]);

  React.useEffect(() => { resetForm(); }, [currentUser?.id, resetForm]);

  const recovery = useRecoverableForm('create-task', { projectId, milestoneId, approvalMode, title, description, clientName, customerDetails, facebookPage, website, department, assignedTo, secondaryAssigneeId, serviceType, priority, visibility, startDate, dueDate, attachmentLink, attachmentName, notes, customServiceInput }, formEdited, isOpen && !pendingTaskId);
  const restoreDraft = () => {
    const value = recovery.restore(); if (!value || typeof value.title !== 'string') return;
    if (additionalDetailsRef.current) additionalDetailsRef.current.open = true;
    setProjectId(value.projectId); setMilestoneId(typeof value.milestoneId === 'string' ? value.milestoneId : ''); setApprovalMode(['inherit', 'none', 'hod', 'pm'].includes(value.approvalMode) ? value.approvalMode : 'inherit'); setTitle(value.title); setDescription(value.description); setClientName(value.clientName); setCustomerDetails(value.customerDetails); setFacebookPage(value.facebookPage); setWebsite(value.website); setDepartment(value.department); setAssignedTo(value.assignedTo); setSecondaryAssigneeId(typeof value.secondaryAssigneeId === 'string' ? value.secondaryAssigneeId : ''); setServiceType(value.serviceType); setPriority(value.priority); setVisibility(value.visibility); setStartDate(value.startDate); setDueDate(value.dueDate); setAttachmentLink(value.attachmentLink); setAttachmentName(value.attachmentName); setNotes(value.notes); setCustomServiceInput(value.customServiceInput); setFormEdited(true);
  };
  const closeAndReset = () => {
    recovery.clear(); markPristine(); setFormEdited(false); resetForm();
    onClose();
  };
  const requestClose = async () => { if (!isSubmitting && (!formEdited || await confirmDiscard(t))) closeAndReset(); };

  // The defaults belong to one opening. Background refreshes replace the users
  // and projects this effect reads; applying the defaults again then cleared
  // the assignee and dates the person had already chosen.
  const openedWith = React.useRef<{ key: string; projectFilled: boolean } | null>(null);
  const openingKey = JSON.stringify([currentUser?.id, currentUser?.role, createTaskInitialProjectId, createTaskInitialClientId, createTaskInitialClientName, createTaskInitialDate, createTaskInitialServiceType, createTaskInitialAssignee]);
  // Runs again with resetForm above when the form is mounted anew.
  React.useEffect(() => () => { openedWith.current = null; }, []);
  React.useEffect(() => {
    if (!isOpen) { openedWith.current = null; return; }
    const alreadyOpened = openedWith.current?.key === openingKey;
    // The project may arrive after the form opened; fill it in once it does.
    if (alreadyOpened && (openedWith.current!.projectFilled || projectId)) return;
    if (alreadyOpened) {
      const lateProject = createTaskInitialProjectId
        ? assignableProjects.find(project => project.id === createTaskInitialProjectId)
        : undefined;
      if (lateProject) {
        setProjectId(lateProject.id);
        setClientName(lateProject.clientName);
        openedWith.current!.projectFilled = true;
      }
      return;
    }
    {
      const initialMember = createTaskInitialAssignee
        ? users.find(user => user.id === createTaskInitialAssignee && user.role !== 'Client')
        : undefined;
      const initialDepartment = initialMember
        ? departmentChoices.find(item => getMemberDepartments(initialMember).includes(item))
        : undefined;
      setStartDate(createTaskInitialDate || getTodayInputDate());
      setDueDate(createTaskInitialDate || '');
      dueDateDefaulted.current = Boolean(createTaskInitialDate);
      setDueSameAsStart(false);
      setFormError('');
      setAssignmentError('');
      const lockedProject = createTaskInitialProjectId ? assignableProjects.find(project => project.id === createTaskInitialProjectId) : undefined;
      let openedProjectId = '';
      if (lockedProject) {
        setProjectId(lockedProject.id);
        setClientName(lockedProject.clientName);
        openedProjectId = lockedProject.id;
      } else if (createTaskInitialClientName) {
        const initialProject = assignableProjects.find(project => project.clientId === createTaskInitialClientId || project.clientName.toLowerCase() === createTaskInitialClientName.toLowerCase());
        setProjectId(initialProject?.id || '');
        setClientName(createTaskInitialClientName);
        openedProjectId = initialProject?.id || '';
      }
      openedWith.current = { key: openingKey, projectFilled: !createTaskInitialProjectId || Boolean(lockedProject) };
      if (createTaskInitialServiceType) setServiceType(createTaskInitialServiceType);
      // Click reduction: reuse this person's last department, and the last
      // assignee on the same project while they can still be assigned.
      const remembered = initialMember ? null : readCreateTaskChoice(currentUser?.id);
      const rememberedDepartment = departmentChoices.find(item => item === remembered?.department) || '';
      const rememberedAssignee = rememberedDepartment && remembered?.assignedTo && openedProjectId && remembered.projectId === openedProjectId
        && assignableTaskAssignees(currentUser, rememberedDepartment, users, rolePermissions).some(user => user.id === remembered.assignedTo && (canAssignOthers || user.id === currentUser?.id))
        ? remembered.assignedTo : '';
      setAssignedTo(initialMember?.id || rememberedAssignee);
      setSecondaryAssigneeId('');
      setRememberedFill(!initialDepartment && rememberedDepartment ? { department: rememberedDepartment, assignedTo: rememberedAssignee } : null);
      setDepartment(current => (
        initialDepartment
          || rememberedDepartment
          || (current && departmentChoices.some(item => item === current)
          ? current
          : departmentChoices.length === 1 ? departmentChoices[0] : '')
      ));
    }
  }, [assignableProjects, canAssignOthers, createTaskInitialAssignee, createTaskInitialClientId, createTaskInitialClientName, createTaskInitialDate, createTaskInitialProjectId, createTaskInitialServiceType, currentUser, departmentChoices, isOpen, openingKey, projectId, rolePermissions, users]);

  // Work counted toward a month defaults to that month's last day, once per opening.
  React.useEffect(() => {
    if (!isOpen || dueDateDefaulted.current || dueDate || !countsTowardId) return;
    const fallback = defaultDueDateForMonth(currentCycle?.periodEnd, getTodayInputDate());
    if (!fallback) return;
    dueDateDefaulted.current = true;
    setDueDate(fallback);
  }, [countsTowardId, currentCycle?.periodEnd, dueDate, isOpen]);



  if (!isOpen) return null;

  // Visible remembered defaults (role UX): only while the pre-filled values are still in place.
  const rememberedStillUsed = rememberedFill && department === rememberedFill.department;
  const rememberedAssigneeName = rememberedStillUsed && rememberedFill.assignedTo && assignedTo === rememberedFill.assignedTo
    ? users.find(user => user.id === rememberedFill.assignedTo)?.name || ''
    : '';
  const rememberedNote = rememberedStillUsed ? [rememberedFill.department, rememberedAssigneeName].filter(Boolean).join(', ') : '';
  // The closed section still says what it will save, so a default is never a surprise.
  const chosenDetails = [
    serviceType,
    `${t('Priority')}: ${t(priority)}`,
    t(visibility === 'internal' ? 'Internal only' : 'Visible to client'),
    users.find(user => user.id === secondaryAssigneeId)?.name,
  ].filter(Boolean).join(' · ');
  const clearRememberedFill = () => {
    forgetCreateTaskChoice(currentUser?.id);
    setRememberedFill(null);
    setDepartment(departmentChoices.length === 1 ? departmentChoices[0] : '');
    setAssignedTo('');
    setSecondaryAssigneeId('');
    setAssignmentError('');
  };

  const isValidOptionalUrl = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return true;
    try {
      return Boolean(safeHttpsUrl(trimmed));
    } catch {
      return false;
    }
  };

  const selectProject = (id: string) => {
    setProjectId(id);
    setMilestoneId('');
    if (!id) return;

    const project = assignableProjects.find(item => item.id === id);
    if (project) setClientName(project.clientName);
  };

  const selectService = (value: string) => {
    if (value === CUSTOM_SERVICE_VALUE) {
      setIsAddingCustomService(true);
      setCustomServiceInput('');
      setCustomServiceError('');
      return;
    }

    setServiceType(value);
    setIsAddingCustomService(false);
    setCustomServiceInput('');
    setCustomServiceError('');
  };

  const addCustomService = () => {
    const trimmed = customServiceInput.trim();
    if (!trimmed) return;

    if (trimmed.length > 40) {
      setCustomServiceError('Service name must be 40 characters or less.');
      return;
    }

    const existingService = serviceChoices.find(choice => choice.toLowerCase() === trimmed.toLowerCase());
    if (existingService) {
      setServiceType(existingService);
      setIsAddingCustomService(false);
      setCustomServiceInput('');
      setCustomServiceError('');
      return;
    }

    setServiceType(trimmed);
    setIsAddingCustomService(false);
    setCustomServiceInput('');
    setCustomServiceError('');
  };

  const handleCustomServiceKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCustomService();
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsAddingCustomService(false);
      setCustomServiceInput('');
      setCustomServiceError('');
    }
  };

  const confirmTaskSave = async (taskId: string) => {
    setPendingTaskId(taskId);
    const result = await runTask(() => retryPendingSave('task.create'));
    if (!result) return;
    if (!result.ok) {
      if (result.code === 'FORBIDDEN' || result.code === 'VALIDATION') {
        const discarded = await runTask(async () => {
          await discardMutation({ reload: true, confirm: false });
          const latest = useStore.getState().backend;
          return latest.mode === 'supabase' && latest.status !== 'live' ? { ok: false, error: latest.error || 'Unable to reload saved data. Try again.' } : { ok: true, error: undefined };
        });
        if (!discarded) return;
        if (!discarded.ok) { setFormError(discarded.error); return; }
        pendingTaskRecord.current = null;
        setPendingTaskId('');
      }
      setFormError(result.error || 'The task is waiting to be saved. Check the save status and retry.');
      return;
    }
    const submitted = pendingTaskRecord.current;
    const latest = useStore.getState().tasks.find(task => task.id === taskId);
    if (!submitted || !latest || ['title', 'description', 'assignedTo', 'secondaryAssigneeId', 'department', 'clientName', 'projectId', 'startDate', 'dueDate', 'serviceType', 'priority', 'visibility'].some(key => JSON.stringify(latest[key as keyof typeof latest]) !== JSON.stringify(submitted[key as keyof typeof submitted]))) {
      pendingTaskRecord.current = null;
      setPendingTaskId('');
      setFormError(t('The pending task creation is no longer available. Review your draft before saving again.'));
      return;
    }
      acknowledgeActionFeedback(useStore.getState());
    closeAndReset();
    navigate(`/tasks?taskId=${taskId}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssignmentError('');
    setFormError('');
    if (!currentUser) return;

    if (isSubmitting) return;
    if (pendingTaskId) { await confirmTaskSave(pendingTaskId); return; }

    const trimmedTitle = title.trim();
    const trimmedClientName = clientName.trim();
    const selectedClient = clients.find(client => (
      client.clientName.trim().toLowerCase() === trimmedClientName.toLowerCase()
      && (currentUser.role !== 'Project Manager' || isBossKoo(currentUser) || client.createdBy === currentUser.id)
    ));
    const trimmedServiceType = serviceType.trim();
    const finalStartDate = startDate.trim() || getTodayInputDate();
    const finalDueDate = dueDate.trim();

    const hasDeliverableContext = Boolean(createTaskInitialDeliverableId);
    if (isStaffTaskCreator && !projectId && !hasDeliverableContext) {
      setFormError('Choose an available company or brand before creating this task.');
      return;
    }

    if (!trimmedTitle) {
      setFormError('Task title is required.');
      return;
    }

    if (!trimmedClientName) {
      setFormError('Choose a company from the Companies database.');
      return;
    }

    if (!selectedClient && !selectedProject) {
      setFormError('Create this company in the Companies tab before creating tasks for it.');
      return;
    }

    if (!trimmedServiceType) {
      setFormError('Service type is required.');
      return;
    }

    if (!department) {
      setAssignmentError('Choose a department for this task.');
      return;
    }

    if (finalStartDate && finalDueDate && new Date(finalDueDate) < new Date(finalStartDate)) {
      setFormError('Due date cannot be earlier than the start date.');
      return;
    }

    if (![facebookPage, website, attachmentLink].every(isValidOptionalUrl)) {
      setFormError('Links must be valid HTTPS URLs.');
      if (additionalDetailsRef.current) additionalDetailsRef.current.open = true;
      return;
    }

    const canWriteBrief = currentUser?.role === 'Project Manager';
    const briefReferences = canWriteBrief ? briefLinks.split('\n').map(line => line.trim()).filter(Boolean) : [];
    if (briefReferences.some(link => !safeHttpsUrl(link))) {
      setFormError('Links must be valid HTTPS URLs.');
      if (additionalDetailsRef.current) additionalDetailsRef.current.open = true;
      return;
    }
    const brief = canWriteBrief && (briefReferences.length || briefMust.trim() || briefAvoid.trim())
      ? { references: briefReferences.slice(0, 5), mustHave: briefMust.trim() || undefined, avoid: briefAvoid.trim() || undefined, updatedBy: currentUser!.id, updatedAt: new Date().toISOString() }
      : undefined;
    const resolvedAssignedTo = assignedTo;
    const taskId = addTask({
      title: trimmedTitle,
      description: description.trim(),
      projectId: projectId || undefined,
      milestoneId: milestoneId || undefined,
      // Review flow (19 Nov 2026, supersedes D1): a project's own default wins;
      // otherwise the department HOD reviews submitted work and the responsible
      // PM gives the final approval. Without an eligible HOD it falls back to the PM.
      approvalMode: selectedProject?.defaultApprovalMode || 'hod',
      clientId: createTaskInitialClientId || selectedProject?.clientId || selectedClient?.id,
      serviceCycleId: createTaskInitialCycleId || (countsTowardId ? currentCycle?.id : undefined),
      deliverableId: createTaskInitialDeliverableId || countsTowardId || undefined,
      clientName: trimmedClientName,
      projectName: projectId ? assignableProjects.find(p => p.id === projectId)?.projectName : undefined,
      customerDetails: customerDetails.trim(),
      brief,
      facebookPage: safeHttpsUrl(facebookPage) || undefined,
      website: safeHttpsUrl(website) || undefined,
      visibility,
      department,
      assignedTo: resolvedAssignedTo,
      secondaryAssigneeId: showSecondaryAssignee && resolvedAssignedTo ? secondaryAssigneeId || undefined : undefined,
      serviceType: trimmedServiceType,
      priority,
      startDate: finalStartDate,
      dueDate: finalDueDate,
      createdBy: currentUser.id,
      status: 'Pending',
      completionPercentage: 0,
      attachmentLink: safeHttpsUrl(attachmentLink) || undefined,
      attachmentName: attachmentName.trim() || undefined,
      notes: notes.trim() || undefined,
      isRecurring: false,
      recurrenceFrequency: 'None',
    });

    if (!taskId) {
      setFormError(
        canCreateManualTasks(currentUser, rolePermissions)
          ? 'This task could not be created. Review the selected company, department, and fields.'
          : 'You do not have permission to create tasks.'
      );
      return;
    }

    rememberCreateTaskChoice(currentUser?.id, { department, assignedTo: resolvedAssignedTo, projectId });
    pendingTaskRecord.current = useStore.getState().tasks.find(task => task.id === taskId) || null;
    await confirmTaskSave(taskId);
  };

  return (
    <>
      <ModalShell
        onEdit={() => setFormEdited(true)}
        labelledBy={titleId}
        describedBy={descriptionId}
        onClose={requestClose}
        panelClassName="max-w-2xl"
      >
      {recovery.storageFailed && <p role="alert" className="px-5 py-3 text-sm text-amber-800">{t('feedback.draftStorageFailed')}</p>}
        {recovery.available && <DraftRecoveryNotice onRestore={restoreDraft} onDiscard={recovery.clear} />}
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/80 px-6 py-4">
          <div>
            <h2 id={titleId} className="text-xl font-semibold text-slate-950">{t('Create task')}</h2>
            <p id={descriptionId} className="mt-1 text-sm text-slate-600">{t('Assign work to a specific department or position.')}</p>
            <ContextualTutorialLink tutorialId="create-task" label={t('Need help creating a task?')} />
          </div>
          <button 
            onClick={requestClose}
            aria-label={t('Close create task modal')}
            title={t('common.close')}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 custom-scrollbar">
          <form id="create-task-form" data-onboarding-target="create-task" onSubmit={handleSubmit} className="space-y-6">
            <fieldset disabled={isSubmitting || Boolean(pendingTaskId)} className="min-w-0 border-0 p-0 space-y-6">
            
            {/* Task Basic Info */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">{t('Task details')}</h3>
              
              {projectLocked && selectedProject ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                  <p className="text-xs font-medium text-slate-500">{t('Company / project')}</p>
                  <p className="mt-0.5 font-semibold text-slate-900" data-i18n-skip>{selectedProject.clientName} · {selectedProject.projectName}</p>
                </div>
              ) : showCompanyLink && (
              <div>
                <div className="mb-1 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                  <label htmlFor={projectSelectId} className="block text-sm font-medium text-slate-700">
                    {isStaffTaskCreator ? <>{t('Link to Company / Brand')} <span className="text-red-500">*</span></> : <>{t('Project')} {t('(Optional)')}</>}
                  </label>
                  {canCreateProjects && !isStaffTaskCreator && (
                    <button
                      type="button"
                      onClick={() => setIsProjectModalOpen(true)}
                      className="flex items-center whitespace-nowrap text-xs font-semibold text-blue-600 transition-colors hover:text-blue-700"
                    >
                      <Plus className="mr-0.5 h-3 w-3" /> {t('New project')}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <select
                    id={projectSelectId}
                    value={projectId}
                    onChange={e => selectProject(e.target.value)}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 pr-10 outline-none shadow-sm cursor-pointer appearance-none"
                  >
                    <option value="">{t(isStaffTaskCreator ? 'Choose an available company or brand' : 'No project (standalone task)')}</option>
                    {assignableProjects.map(p => (
                      <option key={p.id} data-i18n-skip value={p.id}>{p.projectName} ({p.clientName})</option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-60 text-slate-500" />
                </div>
              </div>
              )}

              {selectedProject && (selectedProject.milestones || []).length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-slate-700">{t('Milestone')} {t('(Optional)')}
                    <select value={milestoneId} onChange={event => setMilestoneId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm shadow-sm">
                      <option value="">{t('No milestone')}</option>
                      {(selectedProject.milestones || []).map(milestone => <option key={milestone.id} value={milestone.id} data-i18n-skip>{milestone.name}</option>)}
                    </select>
                  </label>
                </div>
              )}

              {currentCycle && linkableDeliverables.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-slate-700">{t('Counts toward')} {t('(Optional)')}
                    <select
                      value={countsTowardId || 'none'}
                      onChange={event => setDeliverableChoice(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm shadow-sm"
                    >
                      <option value="none">{t("Not part of this month's plan")}</option>
                      {linkableDeliverables.map(item => <option key={item.id} value={item.id} data-i18n-skip>{item.title}</option>)}
                    </select>
                  </label>
                  <p className="mt-1 text-xs text-slate-500">{t("Finishing this task moves this month's delivery progress.")}</p>
                </div>
              )}

              <div>
                <label htmlFor={taskTitleId} className="block text-sm font-medium text-slate-700 mb-1">{t('Task Title')} <span className="text-red-500">*</span></label>
                <input 
                  id={taskTitleId}
                  type="text" required
                  value={title} onChange={e => setTitle(e.target.value)}
                  className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none shadow-sm"
                  placeholder={t('e.g., Design Facebook Banners')}
                />
              </div>

            </div>

            {/* A project already names its company, so this is only asked without one. */}
            {!selectedProject && (!isStaffTaskCreator || clientName) && <div className="space-y-4">
              
              <div>
                <div>
                  <div className="mb-1 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                    <label htmlFor={clientSelectId} className="block text-sm font-medium text-slate-700">{t('Company name')} <span className="text-red-500">*</span></label>
                    {!isStaffTaskCreator && (
                      <button
                        type="button"
                        onClick={() => {
                          closeAndReset();
                          navigate('/projects');
                        }}
                        className="flex items-center whitespace-nowrap text-xs font-semibold text-blue-600 transition-colors hover:text-blue-700"
                      >
                        <Plus className="w-3 h-3 mr-0.5" /> {t('Manage companies')}
                      </button>
                    )}
                  </div>
                  <select
                    id={clientSelectId}
                    required
                    disabled={isStaffTaskCreator}
                    value={clientName} onChange={e => setClientName(e.target.value)}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none shadow-sm disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  >
                    <option value="">{t('Choose a company')}</option>
                    {clientOptions.map(option => <option key={option} value={option}>{option}</option>)}
                  </select>
                </div>
              </div>

            </div>}

            {/* Assignment & Scheduling */}
            <div className="space-y-4 border-t border-slate-200/80 pt-5">
              <h3 className="text-sm font-semibold text-slate-900">{t('Assignment and timeline')}</h3>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={departmentId} className="block text-sm font-medium text-slate-700 mb-1">{t('Assign to Position/Department')} <span className="text-red-500">*</span></label>
                  <div className="relative">
                    <select
                      id={departmentId}
                      value={department}
                      onChange={e => {
                        const nextDepartment = e.target.value as Department;
                        setDepartment(nextDepartment);
                        // A PM hands work to the department's HOD; preselect the only eligible one.
                        const onlyHod = currentUser?.role === 'Project Manager' && nextDepartment
                          ? assignableTaskAssignees(currentUser, nextDepartment, users, rolePermissions)
                            .filter(user => user.id !== currentUser.id && isHodUser(user, rolePermissions))
                          : [];
                        setAssignedTo(onlyHod.length === 1 ? onlyHod[0].id : ''); // Reset assignee when department changes
                        setSecondaryAssigneeId('');
                        setAssignmentError('');
                      }}
                      className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 pr-10 outline-none shadow-sm cursor-pointer appearance-none"
                    >
                      <option value="">{t('Choose department')}</option>
                      {departmentChoices.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                    <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-60 text-slate-500" />
                  </div>
                </div>
                <div>
                  <label htmlFor={assigneeId} className="block text-sm font-medium text-slate-700 mb-1">{t('Assignee')}</label>
                  <div className="relative">
                    <select
                      id={assigneeId}
                      value={assignedTo}
                      onChange={e => {
                        setAssignedTo(e.target.value);
                        if (!e.target.value || e.target.value === secondaryAssigneeId) setSecondaryAssigneeId('');
                      }}
                      className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 pr-10 outline-none shadow-sm cursor-pointer appearance-none"
                    >
                      <option value="">{t('Unassigned')}</option>
                      {filteredUsers.map(u => (
                        <option key={u.id} data-i18n-skip value={u.id}>{formatTaskAssigneeName(u, rolePermissions, t('HOD'))}</option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-60 text-slate-500" />
                  </div>
                  {assignmentError && (
                    <p className="text-xs text-red-500 mt-1"><SystemMessage message={assignmentError} /></p>
                  )}
                </div>
              </div>
              {rememberedNote && <p className="-mt-2 flex flex-wrap items-center gap-x-2 text-xs text-slate-500" data-remembered-defaults>
                <span>{t('ui.lastUsed', { choice: rememberedNote })}</span>
                <button type="button" onClick={clearRememberedFill} className="min-h-6 font-medium text-blue-700 underline-offset-2 hover:underline">{t('Clear')}</button>
              </p>}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={startDateInputId} className="block text-sm font-medium text-slate-700 mb-1">{t('Start Date')} <span className="text-red-500">*</span></label>
                  <input 
                    id={startDateInputId}
                    type="date" required
                    value={startDate} onChange={e => { setStartDate(e.target.value); if (dueSameAsStart) setDueDate(e.target.value); }}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none shadow-sm"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between gap-3">
                    <label htmlFor={dueDateInputId} className="block text-sm font-medium text-slate-700">{t('Due Date')}</label>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        data-testid="due-same-as-start"
                        checked={dueSameAsStart}
                        onChange={e => {
                          setDueSameAsStart(e.target.checked);
                          if (e.target.checked) setDueDate(startDate);
                        }}
                        className="h-4 w-4 rounded border-slate-300 accent-current"
                      />
                      {t('Same date')}
                    </label>
                  </div>
                  <input 
                    id={dueDateInputId}
                    type="date"
                    value={dueDate} onChange={e => setDueDate(e.target.value)}
                    disabled={dueSameAsStart}
                    aria-describedby={dueDate ? undefined : `${dueDateInputId}-hint`}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none shadow-sm disabled:cursor-not-allowed disabled:opacity-70"
                  />
                  {!dueDate && <p id={`${dueDateInputId}-hint`} className="mt-1 text-xs text-slate-500">{t('Without a due date this task is never reported as overdue.')}</p>}
                </div>
              </div>

            </div>

            {/* Links and notes */}
            <details ref={additionalDetailsRef} onInvalidCapture={() => { if (additionalDetailsRef.current) additionalDetailsRef.current.open = true; }}>
              <summary className="min-h-11 cursor-pointer rounded-control py-3 text-sm font-semibold text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><span>{t('Additional details')}</span><span className="font-normal text-muted"> · {chosenDetails}</span></summary>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Service Type')}</label>
                  <div className="relative">
                    <select
                      value={serviceType} onChange={e => selectService(e.target.value)}
                      className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 pr-10 outline-none shadow-sm cursor-pointer appearance-none"
                    >
                      {serviceChoices.map(s => <option key={s} value={s}>{s}</option>)}
                      <option value={CUSTOM_SERVICE_VALUE}>+ {t('Add custom service')}</option>
                    </select>
                    <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-60 text-slate-500" />
                  </div>
                  {isAddingCustomService && (
                    <div className="mt-2 flex gap-2">
                      <input
                        type="text"
                        value={customServiceInput}
                        onChange={e => { setCustomServiceInput(e.target.value); setCustomServiceError(''); }}
                        onKeyDown={handleCustomServiceKeyDown}
                        maxLength={40}
                        autoFocus
                        className="min-w-0 flex-1 bg-white border border-dashed border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block px-3 py-2 outline-none shadow-sm"
                        placeholder={t('Custom service')}
                      />
                      <Button
                        type="button"
                        data-draft-control
                        onClick={addCustomService}
                        disabled={!customServiceInput.trim()}
                        variant="secondary" className="shrink-0"
                      >
                        <Plus className="w-4 h-4" /> {t('Add')}
                      </Button>
                    </div>
                  )}
                  {customServiceError && (
                    <p className="text-xs text-red-500 mt-1"><SystemMessage message={customServiceError} /></p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Priority')}</label>
                  <div className="relative">
                    <select
                      value={priority} onChange={e => setPriority(e.target.value as Priority)}
                      className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 pr-10 outline-none shadow-sm cursor-pointer appearance-none"
                    >
                      {PRIORITIES.map(p => <option key={p} value={p}>{t(p)}</option>)}
                    </select>
                    <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-60 text-slate-500" />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">{t('Client visibility')}</label>
                  <div className="relative">
                    <select
                      value={visibility} onChange={e => setVisibility(e.target.value as TaskVisibility)}
                      className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 pr-10 outline-none shadow-sm cursor-pointer appearance-none"
                    >
                      <option value="client-visible">{t('Visible to client')}</option>
                      <option value="internal">{t('Internal only')}</option>
                    </select>
                    <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-60 text-slate-500" />
                  </div>
                </div>
                {showSecondaryAssignee && (
                  <label className="block">
                    <span className={fieldLabel}>{t('Second assignee')} <span className="font-normal text-muted">{t('(Optional)')}</span></span>
                    <select
                      value={secondaryAssigneeId}
                      disabled={!assignedTo}
                      onChange={event => setSecondaryAssigneeId(event.target.value)}
                      className={`${inputBase} px-2.5`}
                    >
                      <option value="">{t('No second assignee')}</option>
                      {eligibleHodDelegationStaff(users, rolePermissions).filter(user => user.id !== assignedTo).map(user => (
                        <option key={user.id} data-i18n-skip value={user.id}>{formatTaskAssigneeName(user, rolePermissions, t('HOD'))}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <div className="space-y-4 py-4">
                <label htmlFor={briefId} className="block text-sm font-medium text-ink">{t('Description')}</label>
                <textarea id={briefId} rows={3} value={description} onChange={e => setDescription(e.target.value)} className="w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink" placeholder={t('Describe the task requirements...')} />
                <label htmlFor={facebookId} className="block text-sm font-medium text-ink">{t('Facebook Page')}</label>
                <input id={facebookId} type="url" value={facebookPage} onChange={e => setFacebookPage(e.target.value)} className="w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink" placeholder="https://facebook.com/..." />
                {currentUser?.role === 'Project Manager' && (
                  <fieldset className="space-y-3 rounded-lg border border-line bg-inset p-3">
                    <legend className="px-1 text-sm font-semibold text-ink">{t('Client brief')}</legend>
                    <p className="text-xs text-muted">{t('What the client asked for, so the team does not have to guess.')}</p>
                    <label htmlFor={briefIds.links} className="block text-xs font-medium text-muted">{t('Reference links (one per line)')}
                      <textarea id={briefIds.links} rows={2} value={briefLinks} onChange={e => setBriefLinks(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink" />
                    </label>
                    <BriefTemplateButton serviceType={serviceType} value={briefMust} onChange={setBriefMust} />
                    <label htmlFor={briefIds.must} className="block text-xs font-medium text-muted">{t('Must include')}
                      <textarea id={briefIds.must} rows={2} maxLength={1000} value={briefMust} onChange={e => setBriefMust(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink" />
                    </label>
                    <label htmlFor={briefIds.avoid} className="block text-xs font-medium text-muted">{t('Avoid')}
                      <textarea id={briefIds.avoid} rows={2} maxLength={1000} value={briefAvoid} onChange={e => setBriefAvoid(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink" />
                    </label>
                  </fieldset>
                )}
                <label htmlFor={websiteId} className="block text-sm font-medium text-ink">{t('Company Website')}</label>
                <input id={websiteId} type="url" value={website} onChange={e => setWebsite(e.target.value)} className="w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink" placeholder="https://..." />
              </div>
            <div className="space-y-4 border-t border-slate-200/80 pt-5">
              <h3 className="text-sm font-semibold text-slate-900">{t('Links and notes')}</h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={attachmentLinkId} className="block text-sm font-medium text-slate-700 mb-1">{t('Attachment URL')}</label>
                  <input
                    id={attachmentLinkId}
                    type="url"
                    value={attachmentLink}
                    onChange={e => setAttachmentLink(e.target.value)}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none shadow-sm"
                    placeholder="https://drive.google.com/..."
                  />
                </div>
                <div>
                  <label htmlFor={attachmentNameId} className="block text-sm font-medium text-slate-700 mb-1">{t('Attachment Label')}</label>
                  <input
                    id={attachmentNameId}
                    type="text"
                    value={attachmentName}
                    onChange={e => setAttachmentName(e.target.value)}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none shadow-sm"
                    placeholder={t('Brief, artwork, source folder...')}
                  />
                </div>
              </div>

              <div>
                <label htmlFor={notesId} className="block text-sm font-medium text-slate-700 mb-1">{t('Internal Notes')}</label>
                <input
                  id={notesId}
                  type="text"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="w-full bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none shadow-sm"
                  placeholder={t('Any context the team should keep visible')}
                />
              </div>
            </div>

            </details>
            </fieldset>
            {(formError || pendingResolution) && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900" role="alert" aria-live="assertive">
                <p><SystemMessage message={formError || t('Your change is waiting to be saved. Use Retry my changes in the workspace banner.')} /></p>
                {pendingResolution && <BackendFreshness compact className="mt-3" />}
              </div>
            )}
          </form>
        </div>

        {/* Footer */}
        <div className={modalFooter}>
          <button 
            type="button"
            onClick={requestClose}
            className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors shadow-sm"
          >
            {t('common.cancel')}
          </button>
          <button aria-busy={isSubmitting} 
            type="submit"
            form="create-task-form"
            disabled={isSubmitting || (pendingResolution && !pendingTaskId)}
            className="px-5 py-2.5 text-sm font-medium text-white bg-brand rounded-lg hover:bg-brand/90 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? t('Saving task...') : pendingTaskId ? t('Retry saving task') : t('Create & open task')}
          </button>
        </div>

      </ModalShell>
      
      {/* Nested Create Project Modal */}
      <CreateProjectModal 
        isOpen={isProjectModalOpen} 
        onClose={() => setIsProjectModalOpen(false)} 
        onProjectCreated={(newId) => {
          setProjectId(newId);
          // Get the newly created project directly from the latest store state
          const newProj = useStore.getState().projects.find(p => p.id === newId);
          if (newProj) setClientName(newProj.clientName);
          setIsProjectModalOpen(false);
        }}
      />
    </>
  );
};

export default CreateTaskModal;
