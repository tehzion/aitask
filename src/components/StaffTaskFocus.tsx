import '../lib/pageCopy';
import { appendFileMark } from '../lib/fileMarks';
import { getTaskDueText } from '../lib/taskDueText';
import TaskOutputFiles, { ReviewSettingsDisclosure, type OutputUploadState } from './TaskOutputFiles';
import { formatLocalizedDateRange } from '../lib/i18n';
import { useReviewCoverExpiry } from '../hooks/useReviewCoverExpiry';
import { useRevisionAllowance } from '../hooks/useRevisionAllowance';
import { getLocalizedTaskStatus } from '../lib/localeLabels';
import { acknowledgeActionFeedback, dismissActionFeedback, queueActionFeedback } from '../lib/actionFeedback';
import { msg } from '../lib/messages';
import SystemMessage from './SystemMessage';
import '../lib/staffWorkflowCopy';
import { getTaskProgress } from '../lib/taskProgress';
import { getTaskStatusControls } from '../lib/taskStatusControls';
import React from 'react';
import { AlertTriangle, CheckCircle2, Clock3, ExternalLink, Paperclip, RotateCcw, Send } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { Task, TaskStatus } from '../types';
import { getMentionCandidates, isPendingMutationResolution, useStore } from '../store';
import { CommentText, MentionSuggestions } from './Mentions';
import { CommentAudienceBadge, CommentAudiencePicker } from './CommentAudience';
import { TeamExtensionControl } from './DeadlineExtension';
import type { CommentAudience } from '../lib/clientMessages';
import { WORK_FIELD_LABELS } from '../lib/taskTimeline';
import { getLatestRevisionNote, getStaffGuidedAction, getTaskBlockers, getUnavailableTaskDependencyCount } from '../lib/staffWorkspace';
import { safeHttpsUrl } from '../lib/security';
import { inputBase } from './uiTokens';
import { Button } from './ui';
import { TaskStatusBadges, TaskWorkflowSteps } from './TaskCard';
import SideSheet from './SideSheet';
import BackendFreshness from './BackendFreshness';
import SessionRecoveryButton from './SessionRecoveryButton';
import { useI18n } from './I18nProvider';
import TaskRatingControl from './TaskRatingControl';
import ClientLinkForDelivery from './ClientLinkForDelivery';
import TaskBriefPanel from './TaskBriefPanel';
import TaskTimeline from './TaskTimeline';
import ReviewReplyChips from './ReviewReplyChips';
import { buildTaskTimeline, getWorkHistoryFields } from '../lib/taskTimeline';
import { formatLocalizedDistanceToNow } from '../lib/relativeTime';
import { getVisibleTasks, getTaskAccess } from '../lib/access';
import { canRequestTaskRevision, getDepartmentReviewers, getInternalReviewLane } from '../lib/taskWorkflowAccess';
import { useQuickAssign } from '../hooks/useQuickAssign';
import { useAssigneeWorkload } from '../hooks/useAssigneeWorkload';
import QuickAssignSelect from './QuickAssignSelect';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import ConfirmDialog from './ConfirmDialog';
import { askConfirm } from '../lib/askConfirm';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import DraftRecoveryNotice from './DraftRecoveryNotice';
import { hasTaskEvidence, isTaskLinkedToDeliverable, taskWorkContactId, type TaskWorkIntent } from '../lib/staffWorkflow';
import { isTaskOpen, isTaskOverdue } from '../lib/taskReporting';
import { canApproveInternalReview, getWorkflowStepKind, INTERNAL_REVIEW_PERMISSION_MESSAGE, isWorkflowTaskSatisfied, workflowTransitionError } from '../lib/workflowReview';

interface StaffTaskFocusProps {
  isOpen: boolean;
  task: Task | null;
  onClose: () => void;
  onOpenFullEditor?: () => void;
}

const StaffTaskFocusContent: React.FC<StaffTaskFocusProps> = ({ isOpen, task, onClose, onOpenFullEditor }) => {
  const { locale, t } = useI18n();
  const {
    tasks,
    clients,
    projects,
    users,
    currentUser,
    deliverables,
    serviceCycles,
    taskStatuses,
    backend,
    updateTaskStatus,
    updateTaskWork,
    requestRevision,
    addComment,
    commitPendingMutation,
    rolePermissions,
  } = useStore(useShallow(state => ({
    tasks: state.tasks,
    clients: state.clients,
    projects: state.projects,
    users: state.users,
    currentUser: state.currentUser,
    deliverables: state.deliverables,
    serviceCycles: state.serviceCycles,
    taskStatuses: state.taskStatuses,
    backend: state.backend,
    updateTaskStatus: state.updateTaskStatus,
    updateTaskWork: state.updateTaskWork,
    requestRevision: state.requestRevision,
    addComment: state.addComment,
    commitPendingMutation: state.commitPendingMutation,
    rolePermissions: state.rolePermissions,
  })));
  const [comment, setComment] = React.useState('');
  const [commentAudience, setCommentAudience] = React.useState<CommentAudience>('team');
  const [isSaving, setIsSaving] = React.useState(false);
  const [outputUpload, setOutputUpload] = React.useState<OutputUploadState>({ busy: false, pending: false });
  const [error, setError] = React.useState('');
  const [pendingStatus, setPendingStatus] = React.useState<TaskStatus | null>(null);
  const [pendingSave, setPendingSave] = React.useState<{ taskId: string; commentId?: string; text?: string; status?: TaskStatus; workIntent?: TaskWorkIntent; reviewUpdate?: boolean; revisionRequest?: boolean; revisionCount?: number; revisionNote?: string; failed?: boolean; rejected?: boolean } | null>(null);
  const [helpReason, setHelpReason] = React.useState('');
  const [revisionNote, setRevisionNote] = React.useState('');
  const [revisionNoteOpen, setRevisionNoteOpen] = React.useState(false);
  const revisionNoteField = React.useRef<HTMLTextAreaElement>(null);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [helpMode, setHelpMode] = React.useState<'help' | 'review'>('help');
  const commentRef = React.useRef(comment); commentRef.current = comment;
  const helpRef = React.useRef(helpReason); helpRef.current = helpReason;
  const revisionNoteRef = React.useRef(revisionNote); revisionNoteRef.current = revisionNote;
  const recovery = useRecoverableForm(`staff-task:${task?.id || ''}`, { text: comment, helpReason, helpMode, pendingCommentId: pendingSave?.commentId, pendingText: pendingSave?.text }, Boolean(comment.trim() || helpReason.trim()), isOpen && Boolean(task && currentUser));
  const [exitAction, setExitAction] = React.useState<(() => void) | null>(null);
  const [isDiscarding, setIsDiscarding] = React.useState(false);
  const discardTitleId = React.useId();
  const completionHintId = React.useId();
  const currentTaskId = React.useRef(task?.id);
  currentTaskId.current = task?.id;
  const pendingSaveRef = React.useRef(pendingSave);
  pendingSaveRef.current = pendingSave;
  const observedResolution = React.useRef(false);
  const operationGeneration = React.useRef(0);
  const clearUnsaved = useUnsavedChanges(isOpen && Boolean(comment.trim() || helpReason.trim() || revisionNote.trim() || isSaving || pendingSave || outputUpload.busy || outputUpload.pending));
  const liveTask = task ? tasks.find(item => item.id === task.id) || null : null;
  const mentionNames = React.useMemo(() => users.filter(user => user.role !== 'Client').map(user => user.name), [users]);
  const mentionScope = useStore(useShallow(state => ({ currentUser: state.currentUser, users: state.users, clients: state.clients, projects: state.projects, rolePermissions: state.rolePermissions })));
  const mentionCandidates = React.useMemo(() => (liveTask ? getMentionCandidates(mentionScope, liveTask) : []), [liveTask, mentionScope]);
  const revision = useRevisionAllowance(liveTask ?? { revisionCount: 0, projectId: undefined });
  useReviewCoverExpiry(liveTask?.reviewCover?.expiresAt);

  React.useEffect(() => {
    setComment('');
    setError('');
    setIsSaving(false);
    setPendingStatus(null);
    setPendingSave(null);
    setExitAction(null);
    setIsDiscarding(false);
    setRevisionNote(''); setRevisionNoteOpen(false);
    setHelpReason(''); setHelpOpen(false); setHelpMode('help');
    operationGeneration.current++;
  }, [task?.id, currentUser?.id]);
  React.useEffect(() => () => { operationGeneration.current++; dismissActionFeedback(currentUser?.id, `task:${task?.id}`); }, [currentUser?.id, task?.id]);

  const finishSave = React.useCallback((submitted: NonNullable<typeof pendingSave>) => {
    if (currentTaskId.current !== submitted.taskId) return;
    if (submitted.reviewUpdate && helpRef.current === submitted.text) { setHelpReason(''); setHelpOpen(false); recovery.clear(); }
    if (submitted.text !== undefined && !submitted.reviewUpdate) setComment(current => current === submitted.text ? '' : current);
    if (submitted.revisionRequest && revisionNoteRef.current === submitted.revisionNote) { setRevisionNote(''); setRevisionNoteOpen(false); }
    if (submitted.workIntent?.kind === 'block' && helpRef.current === submitted.workIntent.reason) { setHelpReason(''); setHelpOpen(false); }
    if ((submitted.reviewUpdate || submitted.text === undefined || commentRef.current === submitted.text) && (!helpRef.current.trim() || helpRef.current === submitted.workIntent?.reason)) recovery.clear();
    acknowledgeActionFeedback(useStore.getState());
    setPendingSave(null);
    setError('');
    observedResolution.current = false;
  }, [recovery]);

  React.useEffect(() => {
    if (!pendingSave?.failed || isSaving) return;
    if (isPendingMutationResolution(backend)) { observedResolution.current = true; return; }
    if (!observedResolution.current || backend.status !== 'live' || backend.hasLocalChanges || backend.pendingMutations || backend.isSaving || backend.isPulling) return;
    const savedTask = tasks.find(item => item.id === pendingSave.taskId);
    const acknowledged = pendingSave.workIntent
      ? workIntentApplied(savedTask, pendingSave.workIntent, currentUser?.id)
      : pendingSave.commentId
      ? savedTask?.comments?.some(item => item.id === pendingSave.commentId)
      : pendingSave.revisionRequest
      ? savedTask?.status === 'In Progress' && savedTask.revisionCount === pendingSave.revisionCount
      : savedTask?.status === pendingSave.status;
    if (acknowledged) finishSave(pendingSave);
    else { setPendingSave(null); setError(t('The pending update was not saved. Review your draft before sending it again.')); observedResolution.current = false; }
  }, [backend, currentUser?.id, finishSave, isSaving, pendingSave, tasks, t]);

  const quickAssign = useQuickAssign(liveTask);
  const assigneeWorkload = useAssigneeWorkload(Boolean(quickAssign));
  if (!liveTask) return null;

  const visibleTasks = getVisibleTasks(currentUser, tasks, rolePermissions, { users, clients, projects });
  const hasTimeline = buildTaskTimeline(liveTask, users, 'team').length > 0;
  const incompletePredecessors = getTaskBlockers(liveTask, visibleTasks);
  const unavailablePredecessorCount = getUnavailableTaskDependencyCount(liveTask, visibleTasks);
  const guidedAction = getStaffGuidedAction(liveTask, taskStatuses, currentUser, rolePermissions, { users, clients, projects });
  const statusOptions = getTaskStatusControls(currentUser, liveTask, taskStatuses, rolePermissions, { users, clients, projects }, { tasks, cycles: serviceCycles, deliverables });
  const guidedActionError = statusOptions.find(option => option.status === guidedAction.targetStatus)?.disabledReason;
  const taskProgress = getTaskProgress(liveTask, users);
  const workflowKind = getWorkflowStepKind(liveTask, serviceCycles, deliverables);
  const transitionError = (status: TaskStatus) => workflowTransitionError(liveTask, { ...liveTask, status, isCompleted: status === 'Completed' }, currentUser, visibleTasks, serviceCycles, deliverables, rolePermissions, { users, clients, projects });
  const reviewAction = workflowKind === 'internal_review' && liveTask.status === 'Waiting Approval' && canApproveInternalReview(currentUser, liveTask, rolePermissions, { users, clients, projects }) && !isWorkflowTaskSatisfied(liveTask, tasks);
  const deliverable = deliverables.find(item => item.id === liveTask.deliverableId);
  const cycle = serviceCycles.find(item => item.id === liveTask.serviceCycleId);
  const attachment = safeHttpsUrl(liveTask.attachmentLink);
  const pendingResolution = isPendingMutationResolution(backend);
  const mutationLocked = backend.upgradeRequired === true || pendingResolution || backend.isSaving || backend.isPulling || outputUpload.busy;
  const taskAccess = getTaskAccess(currentUser, liveTask, rolePermissions, { users, clients, projects });
  if (!taskAccess.canView) return null;
  const canEdit = taskAccess.canEdit;
  const canComment = taskAccess.canComment;
  const contact = users.find(member => member.id === taskWorkContactId(liveTask));
  const assignee = users.find(member => member.id === liveTask.assignedTo);
  const secondaryAssignee = users.find(member => member.id === liveTask.secondaryAssigneeId);
  const responsibleHod = liveTask.responsibleHodId && liveTask.responsibleHodId !== liveTask.assignedTo
    ? users.find(member => member.id === liveTask.responsibleHodId)
    : undefined;
  const overdue = isTaskOverdue(liveTask);
  // Name the reviewer in the lane that will decide, using the existing routing rules.
  const reviewerNames = liveTask.status === 'Waiting Approval' ? (() => {
    const scope = { users, clients, projects };
    const lane = getInternalReviewLane(liveTask, users, rolePermissions, scope);
    const candidates = getDepartmentReviewers(users, liveTask, rolePermissions, scope);
    const inLane = lane === 'projectManager'
      ? candidates.filter(member => member.role === 'Project Manager')
      : candidates.filter(member => member.role !== 'Project Manager' || member.id === liveTask.reviewCover?.reviewerId);
    return (inLane.length ? inLane : candidates).map(member => member.name).join(', ');
  })() : '';
  const linkedOutput = isTaskLinkedToDeliverable(liveTask, deliverables);
  const evidenceAvailable = hasTaskEvidence(liveTask, deliverables, tasks);

  const performSave = async (submitted: NonNullable<typeof pendingSave>, retry = false) => {
    const session = captureWorkspaceSession();
    const generation = ++operationGeneration.current;
    const isCurrent = () => isWorkspaceSessionCurrent(session) && generation === operationGeneration.current && currentTaskId.current === submitted.taskId;
    setIsSaving(true);
    setError('');
    setPendingSave(submitted);
    try {
      const result = retry ? await useStore.getState().retryPendingSave() : await commitPendingMutation(submitted.commentId ? 'comment.add' : submitted.revisionRequest ? 'approval.revision' : 'task.update');
      if (!isCurrent()) return;
      const saved = useStore.getState().tasks.find(item => item.id === submitted.taskId);
      const applied = saved && (submitted.workIntent ? workIntentApplied(saved, submitted.workIntent, currentUser?.id)
        : submitted.commentId ? saved.comments?.some(item => item.id === submitted.commentId)
        : submitted.revisionRequest ? saved.status === 'In Progress' && saved.revisionCount === submitted.revisionCount
        : saved.status === submitted.status);
      if (result.ok && applied) finishSave(submitted);
      else {
        const rejectionCode = result.code || useStore.getState().backend.errorCode || '';
        const rejected = ['FORBIDDEN', 'VALIDATION', 'NOT_FOUND'].includes(rejectionCode);
        // A rejected quick status action has no draft content to preserve. Reload
        // its canonical task immediately so Staff are not left on an optimistic
        // status with every action disabled until they discover Restore saved data.
        if (rejected && submitted.status) {
          const rejectionMessage = result.error || 'This task status could not be saved.';
          await useStore.getState().discardMutation();
          if (!isCurrent()) return;
          const refreshedState = useStore.getState();
          const refreshedTask = refreshedState.tasks.find(item => item.id === submitted.taskId);
          if (refreshedState.backend.status === 'live' && refreshedTask?.status === submitted.status) {
            finishSave(submitted);
            return;
          }
          if (refreshedState.backend.status === 'live') {
            setPendingSave(null);
            observedResolution.current = false;
            setError(rejectionMessage);
            return;
          }
        }
        setPendingSave({ ...submitted, failed: true, rejected });
        observedResolution.current = isPendingMutationResolution(useStore.getState().backend);
        setError(result.error || 'This update is waiting to be saved. Use Retry at the top of the page to continue.');
      }
    } catch (failure) {
      if (isCurrent()) {
        setPendingSave({ ...submitted, failed: true });
        setError(failure instanceof Error ? failure.message : t('The change is waiting to be saved.'));
      }
    } finally {
      if (isCurrent()) setIsSaving(false);
    }
  };

  const requestExit = (action: () => void) => {
    if (isSaving || outputUpload.busy) return;
    if (comment.trim() || helpReason.trim() || revisionNote.trim() || pendingSave || outputUpload.pending) setExitAction(() => action);
    else { clearUnsaved(); action(); }
  };

  const confirmExit = async () => {
    if (!exitAction || isDiscarding || outputUpload.busy) return;
    const session = captureWorkspaceSession();
    const taskId = liveTask.id;
    setIsDiscarding(true);
    try {
      if (pendingSave || (outputUpload.pending && useStore.getState().backend.hasLocalChanges)) {
        await useStore.getState().discardMutation();
        const current = useStore.getState().backend;
        if (current.mode === 'supabase' && current.status !== 'live') throw new Error(current.error || t('The change is waiting to be saved.'));
      }
      if (!isWorkspaceSessionCurrent(session) || currentTaskId.current !== taskId) return;
      operationGeneration.current++;
      setComment(''); setPendingSave(null); setError('');
      setHelpReason(''); setRevisionNote(''); recovery.clear();
      observedResolution.current = false;
      clearUnsaved();
      exitAction();
      setExitAction(null);
    } catch (failure) {
      if (currentTaskId.current === taskId) { setError(failure instanceof Error ? failure.message : t('The change is waiting to be saved.')); setExitAction(null); }
    } finally {
      if (currentTaskId.current === taskId) setIsDiscarding(false);
    }
  };

  const persistStatus = async (status: TaskStatus, skipDependencyPrompt = false) => {
    if (isSaving || pendingSave || mutationLocked || !canEdit || (status === liveTask.status && !reviewAction)) return;
    const gateError = transitionError(status);
    if (gateError) { setError(t(gateError)); return; }
    if (!skipDependencyPrompt && incompletePredecessors.length > 0 && !['Pending', 'Cancelled'].includes(status)) { setPendingStatus(status); return; }
    if (status === 'Cancelled' && !await askConfirm({ title: t('Cancel this task?'), description: t('Work on it stops, and it leaves everyone’s to-do list.'), confirmLabel: t('Cancel task'), cancelLabel: t('Keep task') })) return;
    const localResult = updateTaskStatus(liveTask.id, status);
    if (!localResult.ok) { setError(String(t(localResult.error || 'Unable to update the task status.'))); return; }
    await performSave({ taskId: liveTask.id, status });
  };

  const submitComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pendingSave?.failed) { await performSave(pendingSave, true); return; }
    if (!comment.trim() || mutationLocked || !canComment || isSaving || pendingSave) return;
    const text = comment;
    const localResult = addComment(liveTask.id, text, { audience: commentAudience });
    if (!localResult.ok || !localResult.id) { setError(localResult.error || t('You do not have permission to comment on this task.')); return; }
    setCommentAudience('team');
    await performSave({ taskId: liveTask.id, commentId: localResult.id, text });
  };

  const saveWork = async (intent: TaskWorkIntent) => {
    if (isSaving || pendingSave || mutationLocked || !canEdit) return;
    const result = updateTaskWork(liveTask.id, intent);
    if (!result.ok) { setError(t(result.error || 'Unable to update the task status.')); return; }
    await performSave({ taskId: liveTask.id, workIntent: intent });
  };

  const submitHelp = async (event: React.FormEvent) => {
    event.preventDefault();
    if (helpMode === 'help') { await saveWork({ kind: 'block', reason: helpReason }); return; }
    if (!helpReason.trim() || isSaving || pendingSave || mutationLocked || !canComment || !currentUser) return;
    const text = helpReason;
    const result = addComment(liveTask.id, text);
    if (!result.ok || !result.id) { setError(result.error || 'Unable to add the comment.'); return; }
    const commentId = result.id;
    queueActionFeedback(currentUser.id, `task:${liveTask.id}:comment:${commentId}`, msg('feedback.reviewUpdateRequested'), saved => saved.tasks.some(item => item.id === liveTask.id && item.comments?.some(comment => comment.id === commentId)));
    await performSave({ taskId: liveTask.id, commentId, text, reviewUpdate: true });
  };

  const revisionAvailable = canEdit
    && ['Waiting Approval', 'Approved', 'Completed'].includes(liveTask.status)
    && canRequestTaskRevision(currentUser, liveTask, rolePermissions, { users, clients, projects });

  const requestRevisionNow = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!revisionAvailable || isSaving || pendingSave || mutationLocked) return;
    const note = revisionNote.trim();
    const localResult = requestRevision(liveTask.id, note);
    if (!localResult.ok) {
      setError(String(t(localResult.error || 'Unable to request a revision.')));
      return;
    }
    const updatedTask = useStore.getState().tasks.find(item => item.id === liveTask.id);
    await performSave({ taskId: liveTask.id, revisionRequest: true, revisionCount: updatedTask?.revisionCount, revisionNote: note });
  };

  const reviewerNote = isTaskOpen(liveTask) && !['Waiting Approval', 'Approved'].includes(liveTask.status) ? getLatestRevisionNote(liveTask) : undefined;
  const writingRevision = revisionAvailable && revisionNoteOpen;
  const openRevisionNote = () => {
    setRevisionNoteOpen(true);
    window.setTimeout(() => revisionNoteField.current?.focus(), 0);
  };
  // Starting or handing in belongs to the person doing the work, so it is not the big button for anyone else,
  // nor for an HOD who still has to hand the task to Staff.
  const startIsSecondary = ['In Progress', 'Waiting Approval'].includes(guidedAction.targetStatus || '')
    && (Boolean(quickAssign) || ![liveTask.assignedTo, liveTask.secondaryAssigneeId].includes(currentUser?.id));

  // Only a genuinely missing requirement gets a footer message; evidence is
  // required solely for delivery-linked work.
  const footerHint = guidedActionError;

  const footer = canEdit ? (
    <div className="space-y-2">
      {/* Kept in the footer: above the content it moved every button as a refresh came and went. */}
      {(backend.isSaving || backend.isPulling) && !isSaving && <p role="status" className="text-sm text-muted">{t('feedback.savingLocked')}</p>}
      {footerHint && <p id={completionHintId} className="text-sm text-amber-800 dark:text-[#fff2c2]">{t(footerHint)}</p>}
      {writingRevision && <form onSubmit={event => void requestRevisionNow(event)} data-onboarding-target="task-review">
        <label className="block text-xs font-medium text-muted">{t('Revision note (optional)')}
          <textarea ref={revisionNoteField} value={revisionNote} onChange={event => setRevisionNote(event.target.value)} rows={2} maxLength={2000} className={`${inputBase} mt-1.5 resize-none px-3 py-2`} />
        </label>
        {currentUser && <ReviewReplyChips userId={currentUser.id} value={revisionNote} onChange={setRevisionNote} />}
      </form>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {writingRevision ? <>
            <Button aria-busy={isSaving} disabled={mutationLocked || isSaving || Boolean(pendingSave)} onClick={() => void requestRevisionNow()}>
              <RotateCcw className="h-4 w-4" />{isSaving ? t('Requesting...') : t('Send back')}
            </Button>
            <Button variant="ghost" disabled={isSaving} onClick={() => { setRevisionNote(''); setRevisionNoteOpen(false); }}>{t('common.cancel')}</Button>
          </> : <>
            {onOpenFullEditor && <Button variant="secondary" disabled={isSaving || outputUpload.busy || Boolean(pendingSave)} onClick={() => requestExit(onOpenFullEditor)}>{t('Edit task')}</Button>}
            {/* Opens the note first: work sent back in one tap told Staff nothing about what to fix. */}
            {revisionAvailable && <Button variant="secondary" data-onboarding-target="task-review" disabled={mutationLocked || isSaving || Boolean(pendingSave)} onClick={openRevisionNote}>
              <RotateCcw className="h-4 w-4" />{t('Request revision')}
            </Button>}
          </>}
        </div>
        {writingRevision ? null : reviewAction ? <Button aria-busy={isSaving}
          className="sm:min-w-40"
          disabled={mutationLocked || !canEdit || isSaving || Boolean(pendingSave) || Boolean(transitionError('Approved')) || pendingStatus !== null}
          onClick={event => { if (event.detail < 2) void persistStatus('Approved'); }}
        >
          <CheckCircle2 className="h-4 w-4" />{isSaving ? t('Saving…') : t('Approve internal review')}
        </Button> : guidedAction.kind === 'advance' && guidedAction.targetStatus ? <Button aria-busy={isSaving}
          variant={startIsSecondary ? 'secondary' : 'primary'}
          className="sm:min-w-40"
          disabled={mutationLocked || !canEdit || isSaving || Boolean(pendingSave) || guidedAction.disabled || Boolean(guidedActionError) || pendingStatus !== null}
          aria-describedby={guidedActionError ? completionHintId : undefined}
          // The next step's button takes this one's place, so a double press must not do both.
          onClick={event => { if (event.detail < 2) void persistStatus(guidedAction.targetStatus!); }}
        >
          <CheckCircle2 className="h-4 w-4" />{isSaving ? t('Saving…') : t(guidedAction.label)}
        </Button> : guidedAction.kind === 'waiting' ? <span role="status" className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line bg-inset px-4 py-2 text-sm font-semibold text-muted">
          <Clock3 className="h-4 w-4" />{t(liveTask.status === 'Waiting Approval' ? 'Awaiting Review' : guidedAction.label)}
        </span> : guidedAction.kind === 'picker' ? <div className="flex flex-wrap gap-2" role="group" aria-label={t('Available task actions')}>
          {statusOptions.filter(option => option.status !== liveTask.status).map(option => <Button
            key={option.status}
            variant="secondary"
            disabled={mutationLocked || !canEdit || isSaving || Boolean(pendingSave) || Boolean(option.disabledReason) || pendingStatus !== null}
            title={option.disabledReason ? t(option.disabledReason) : undefined}
            onClick={() => void persistStatus(option.status as TaskStatus)}
          >{option.status === 'Cancelled' ? t('Cancel task') : t('ui.moveToStatus', { status: getLocalizedTaskStatus(option.status, locale) })}</Button>)}
        </div> : null}
      </div>
    </div>
  ) : null;

  return (
    <>
    <SideSheet
      isOpen={isOpen}
      onClose={() => requestExit(onClose)}
      closeDisabled={isSaving || isDiscarding || outputUpload.busy}
      title={liveTask.title}
      description={`${liveTask.clientName} · ${t(liveTask.serviceType)}`}
      titleIsUserContent
      descriptionIsUserContent
      className="w-full sm:max-w-xl"
      footer={footer}
    >
      <div className="space-y-6 pb-2">
        {!canEdit && <p role="status" className="text-sm text-muted">{t('You can view this task, but your account cannot edit it.')}</p>}
        {recovery.storageFailed && <p role="alert" className="text-sm text-amber-800">{t('feedback.draftStorageFailed')}</p>}
        {backend.upgradeRequired && <p role="status" className="text-sm text-muted">{t('errors.workspaceUpgrade')}</p>}
        {recovery.available && !comment.trim() && !helpReason.trim() && <DraftRecoveryNotice onRestore={() => {
          const recovered = recovery.restore();
          if (!recovered) return;
          const alreadyPresent = recovered.text === recovered.pendingText && recovered.pendingCommentId && liveTask.comments?.some(item => item.id === recovered.pendingCommentId);
          if (alreadyPresent) setError(t('This recovered update already appears in the task. Check save confirmation before sending it again.'));
          else if (typeof recovered.text === 'string') setComment(recovered.text);
          if (typeof recovered.helpReason === 'string') { setHelpReason(recovered.helpReason); setHelpOpen(Boolean(recovered.helpReason)); setHelpMode(recovered.helpMode === 'review' ? 'review' : 'help'); }
          recovery.clear();
        }} onDiscard={recovery.clear} />}
        {pendingStatus && (
          <section role="alertdialog" aria-labelledby="staff-dependency-confirm-title" aria-describedby="staff-dependency-confirm-description" className="rounded-panel border border-amber-200 bg-amber-50 p-4 text-amber-950 shadow-sm dark:bg-[#31240f] dark:text-[#fff2c2] dark:ring-1 dark:ring-[#765d22]">
            <div className="flex gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h3 id="staff-dependency-confirm-title" className="font-semibold">{t('Earlier steps are unfinished')}</h3>
                <p id="staff-dependency-confirm-description" className="mt-1 text-sm leading-6">{t('ui.earlierStepsConfirm', { count: incompletePredecessors.length, status: getLocalizedTaskStatus(pendingStatus, locale) })}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" onClick={() => setPendingStatus(null)}>{t('common.cancel')}</Button>
                  <Button type="button" onClick={() => { const nextStatus = pendingStatus; setPendingStatus(null); void persistStatus(nextStatus, true); }}>{t('Continue')}</Button>
                </div>
              </div>
            </div>
          </section>
        )}
        {(error || pendingResolution) && (
          <div role="alert" aria-live="assertive" className="rounded-control bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 ring-1 ring-amber-200">
            <p><SystemMessage message={error === 'You do not have permission to make this change.' && backend.errorCode === 'FORBIDDEN' ? t('This change could not be saved because access was denied.') : error || t('Your change is waiting to be saved. Use Retry my changes in the workspace banner.')} /></p>
            {pendingSave?.rejected && <p className="mt-2">{t('The task shown may include your unsaved change.')}</p>}
            {pendingResolution && <BackendFreshness compact hideBackendError={Boolean(error && error === backend.error)} className="mt-3" onRetry={async () => { const submitted = pendingSaveRef.current; if (submitted && !isSaving) await performSave(submitted, true); else await useStore.getState().retryPendingSave(); }} onDiscard={pendingSave ? () => requestExit(() => undefined) : undefined} />}
            {backend.errorCode === 'AUTH_REQUIRED' && <SessionRecoveryButton />}
            {pendingSave?.failed && !pendingSave.rejected && !pendingResolution && backend.errorCode !== 'AUTH_REQUIRED' && <Button variant="secondary" className="mt-3" disabled={isSaving} onClick={() => void performSave(pendingSave, true)}>{t('Retry save')}</Button>}
          </div>
        )}

        <section aria-labelledby="staff-task-state" className="space-y-3">
          <h3 id="staff-task-state" className="sr-only">{t('Status')}</h3>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <TaskStatusBadges task={liveTask} />
            <span className="text-muted">{t(liveTask.priority)} {t('priority')}</span>
            <span className={overdue ? 'font-semibold text-red-700 dark:text-red-300' : 'text-muted'}>{getTaskDueText(liveTask, locale)}</span>
            {liveTask.revisionCount > 0 && <span className="font-medium text-amber-700">{revision.label}{revision.allowance.over ? ` · ${t('Beyond the revisions included in this project.')}` : ''}</span>}
          </div>
          <TeamExtensionControl task={liveTask} />
        </section>
        {liveTask.status !== 'Cancelled' && <TaskWorkflowSteps task={liveTask} label={t('Task progress')} progress={taskProgress} />}
        <TaskBriefPanel task={liveTask} canEdit={currentUser?.role === 'Project Manager' && canEdit && isTaskOpen(liveTask)} />
        <ClientLinkForDelivery task={liveTask} />
        {liveTask.visibility !== 'internal' && (liveTask.isCompleted || liveTask.status === 'Completed') && (
          <TaskRatingControl task={liveTask} canRate={currentUser?.role === 'Project Manager' && canEdit} />
        )}

        {incompletePredecessors.length > 0 && (
          <section className="rounded-panel bg-amber-50 p-4 text-[#6b3f00] ring-1 ring-amber-200 dark:bg-[#31240f] dark:text-[#fff2c2] dark:ring-[#765d22]" aria-labelledby="staff-task-blockers">
            <div className="flex gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <div><h3 id="staff-task-blockers" className="font-semibold">{t('Earlier workflow steps')}</h3><p className="mt-1 text-sm leading-6">{t('These earlier workflow steps are unfinished.')}</p><ul className="mt-2 space-y-1 text-sm">{incompletePredecessors.map(item => <li key={item.id}><span aria-hidden="true">• </span><span data-i18n-skip>{item.title}</span></li>)}</ul></div>
            </div>
          </section>
        )}
        {unavailablePredecessorCount > 0 && (
          <section className="rounded-panel bg-slate-50 p-4 text-sm text-muted ring-1 ring-line" aria-label={t('Dependency status unavailable')}>
            {liveTask.workflowDependenciesReady === true ? t('Earlier steps are complete; their details are outside your access.') : t(`Dependency status for ${unavailablePredecessorCount} earlier step${unavailablePredecessorCount === 1 ? '' : 's'} is unavailable. Confirm with the task owner before starting.`)}
          </section>
        )}

        {workflowKind === 'internal_review' && <section className="border-b border-line pb-4 text-sm" aria-label={t('Internal review')}>
          <p className="font-semibold text-ink">{t('Internal review')}</p>
          <p className="mt-1 text-muted">{liveTask.internalReview ? t('ui.reviewedBy', { name: users.find(user => user.id === liveTask.internalReview?.reviewedBy)?.name || t('Team member') }) : t('Waiting for review')}</p>
          {!liveTask.internalReview && !canApproveInternalReview(currentUser, liveTask, rolePermissions, { users, clients, projects }) && <p className="mt-2 text-muted">{t(transitionError('Approved') || INTERNAL_REVIEW_PERMISSION_MESSAGE)}</p>}
        </section>}
        {/* What to fix comes before everything else on work that was sent back. */}
        {reviewerNote && <section aria-label={t('What to fix')} className="rounded-panel bg-amber-50 p-4 text-sm text-amber-950 ring-1 ring-amber-200 dark:bg-[#31240f] dark:text-[#fff2c2] dark:ring-[#765d22]">
          <h3 className="font-semibold">{t('What to fix')}</h3>
          <p data-i18n-skip className="mt-1 whitespace-pre-wrap break-words leading-6">{reviewerNote}</p>
        </section>}
        <section aria-labelledby="staff-work-ownership" className="text-sm">
          <h3 id="staff-work-ownership" className="sr-only">{t('People')}</h3>
          {quickAssign && <div className="mb-4 flex"><QuickAssignSelect task={liveTask} quickAssign={quickAssign} workload={assigneeWorkload} className="min-h-11" /></div>}
          <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            <dt className="text-muted">{t('Assigned')}</dt>
            <dd className="min-w-0 break-words font-medium text-ink"><span data-i18n-skip>{assignee?.name || t('Unassigned')}{secondaryAssignee ? `, ${secondaryAssignee.name}` : ''}</span></dd>
            {responsibleHod && <><dt className="text-muted">{t('Responsible HOD')}</dt><dd className="min-w-0 break-words text-ink"><span data-i18n-skip>{responsibleHod.name}</span></dd></>}
            {!responsibleHod && contact && !(liveTask.status === 'Waiting Approval' && reviewerNames === contact.name) && <><dt className="text-muted">{t('Task contact')}</dt><dd className="min-w-0 break-words text-ink"><span data-i18n-skip>{contact.name}</span></dd></>}
            {liveTask.status === 'Waiting Approval' && <><dt className="text-muted">{t('Reviewer')}</dt><dd className="min-w-0 break-words text-ink">{reviewerNames ? <span data-i18n-skip>{reviewerNames}</span> : t('Not assigned')}{liveTask.workState?.reviewRequestedAt && <span className="text-muted"> · {t('Sent for review')} {formatLocalizedDistanceToNow(new Date(liveTask.workState.reviewRequestedAt), locale)}</span>}</dd></>}
          </dl>
          {pendingSave?.workIntent && !pendingSave.rejected && <p className="mt-2 text-muted" role="status">{t('Awaiting save confirmation')}</p>}
          {liveTask.workState?.blocker && <div className="mt-3 rounded-control bg-amber-50 px-3 py-2 text-amber-950 ring-1 ring-amber-200 dark:bg-[#31240f] dark:text-[#fff2c2] dark:ring-[#765d22]" role="status"><p className="font-semibold">{t('Help requested')} · <span className="font-normal">{formatLocalizedDistanceToNow(new Date(liveTask.workState.blocker.openedAt), locale)}</span></p><p data-i18n-skip className="mt-1 whitespace-pre-wrap">{liveTask.workState.blocker.reason}</p></div>}
          {canEdit && isTaskOpen(liveTask) && <div className="mt-3 flex flex-wrap gap-2">
            {!quickAssign && liveTask.assignedTo === currentUser?.id && liveTask.workState?.acceptedBy !== currentUser.id && <Button variant="secondary" className="min-h-10 px-3 py-1.5" disabled={isSaving || Boolean(pendingSave) || mutationLocked} onClick={() => void saveWork({ kind: 'accept' })}>{t('Accept assignment')}</Button>}
            {!quickAssign && liveTask.status === 'Pending' && liveTask.assignedTo === currentUser?.id && liveTask.workState?.acceptedBy !== currentUser.id && <p className="order-last basis-full text-xs text-muted">{t('Starting work also accepts the task.')}</p>}
            {/* Only opens the form, so a background refresh must not swallow the click; sending still waits. */}
            {/* The reviewer does not need to chase themself. */}
            {!(liveTask.status === 'Waiting Approval' && (reviewAction || guidedAction.kind === 'advance')) && <Button variant="quiet" className="min-h-10" disabled={isSaving || Boolean(pendingSave) || backend.upgradeRequired === true} onClick={() => { setHelpMode(liveTask.status === 'Waiting Approval' ? 'review' : 'help'); setHelpOpen(true); }}>{t(liveTask.status === 'Waiting Approval' ? 'Request review update' : 'Request help or handover')}</Button>}
            {liveTask.workState?.blocker && <Button variant="quiet" className="min-h-10" disabled={isSaving || Boolean(pendingSave) || mutationLocked} onClick={() => void saveWork({ kind: 'unblock' })}>{t('Mark as solved')}</Button>}
          </div>}
          {helpOpen && canEdit && <form className="mt-3" onSubmit={event => void submitHelp(event)}>
            <label className="block font-medium text-ink">{t(helpMode === 'review' ? 'feedback.reviewPrompt' : 'What do you need to continue?')}<textarea value={helpReason} onChange={event => setHelpReason(event.target.value)} maxLength={2000} rows={3} className={`${inputBase} mt-2 px-3 py-2`} /></label>
            <p className="mt-2 text-xs text-muted">{t(helpMode === 'review' ? 'feedback.reviewHelp' : 'feedback.helpPrompt')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="submit" disabled={!helpReason.trim() || isSaving || Boolean(pendingSave) || mutationLocked}>{t(helpMode === 'review' ? 'Request review update' : 'Send help request')}</Button>
              <Button type="button" variant="ghost" onClick={() => { setHelpOpen(false); setHelpReason(''); }}>{t('common.cancel')}</Button>
            </div>
          </form>}
        </section>

        {canEdit && <ReviewSettingsDisclosure task={liveTask} />}

        <section aria-labelledby="staff-task-brief" className="border-t border-line/70 pt-5">
          <h3 id="staff-task-brief" className="text-sm font-semibold text-ink">{t('Details')}</h3>
          <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-ink">{liveTask.description ? <span data-i18n-skip>{liveTask.description}</span> : <span className="text-muted">{t('No description.')}</span>}</p>
          {liveTask.notes && <p data-i18n-skip className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted">{liveTask.notes}</p>}
          {(deliverable || cycle) && <p className="mt-2 text-xs text-muted">{deliverable && <>{t('Deliverable')}: <span data-i18n-skip>{deliverable.title}</span></>}{deliverable && cycle && ' · '}{cycle && <>{t('Month')}: {formatLocalizedDateRange(cycle.periodStart, cycle.periodEnd, locale)}</>}</p>}
        </section>

        <section aria-labelledby="staff-task-attachments" className="space-y-2 border-t border-line/70 pt-5">
          <div className="flex items-baseline justify-between gap-3">
            <h3 id="staff-task-attachments" className="text-sm font-semibold text-ink">{t('Attachments and links')}</h3>
            <span className="text-xs text-muted">{t('Optional')}</span>
          </div>
          {/* Output is optional for every task, including delivery-linked work. */}
          {linkedOutput && evidenceAvailable
            ? <p className="text-sm text-muted">{t('Output added for this deliverable.')}</p>
            : !liveTask.attachmentLink && (canEdit && onOpenFullEditor
              ? <Button variant="secondary" className="min-h-10 px-3 py-1.5" disabled={isSaving || outputUpload.busy || Boolean(pendingSave)} onClick={() => requestExit(onOpenFullEditor)}><Paperclip className="h-4 w-4" aria-hidden="true" />{t('Add a file or link')}</Button>
              : <p className="text-sm text-muted">{t(canEdit ? 'Add files or links in Edit task if needed.' : 'No attachments.')}</p>)}
          {liveTask.attachmentLink && (attachment
            ? <a href={attachment} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-line px-3 text-sm font-medium text-ink hover:bg-inset hover:text-accent"><span className="truncate">{liveTask.attachmentName ? <span data-i18n-skip>{liveTask.attachmentName}</span> : t('Open attachment')}</span><ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" /></a>
            : <p className="text-sm text-red-700">{t('This attachment link is invalid.')}</p>)}
          <TaskOutputFiles
            task={liveTask}
            onUploadStateChange={setOutputUpload}
            showReviewSettings={false}
            draftNote={`${revisionNote}\n${comment}`}
            onMark={mutationLocked || isSaving || pendingSave ? undefined
              : revisionAvailable ? line => { setRevisionNoteOpen(true); setRevisionNote(current => appendFileMark(current, line)); }
                : canComment ? line => setComment(current => appendFileMark(current, line)) : undefined}
          />
        </section>

        {hasTimeline && (
          <section aria-labelledby="staff-task-timeline" className="border-t border-line/70 pt-5">
            <h3 id="staff-task-timeline" className="text-sm font-semibold text-ink">{t('Delivery timeline')}</h3>
            <TaskTimeline task={liveTask} users={users} audience="team" className="mt-3" />
          </section>
        )}
        <section aria-labelledby="staff-task-updates" className="border-t border-line/70 pt-5">
          <h3 id="staff-task-updates" className="text-sm font-semibold text-ink">{t('Updates')}</h3>
          <div className="mt-2 divide-y divide-line/60">
            {(liveTask.comments || []).map(item => {
              const author = users.find(user => user.id === item.userId);
              return <article key={item.id} className="py-3"><div className="flex items-baseline justify-between gap-3"><p className="text-sm font-semibold text-ink">{author?.name ? <span data-i18n-skip>{author.name}</span> : t('Team member')}</p><span className="flex shrink-0 items-center gap-2"><CommentAudienceBadge comment={item} task={liveTask} users={users} /><time className="text-xs text-muted">{formatLocalizedDistanceToNow(new Date(item.createdAt), locale)}</time></span></div><p data-i18n-skip className="mt-1 whitespace-pre-wrap text-sm leading-6 text-ink"><CommentText text={item.text} names={mentionNames} /></p>{pendingSave?.commentId === item.id && <p className="mt-1 text-xs font-medium text-muted" role="status">{t('Awaiting save confirmation')}</p>}</article>;
            })}
            {(liveTask.comments || []).length === 0 && <p className="py-2 text-sm text-muted">{t('No updates yet.')}</p>}
          </div>
          {canEdit && !canComment && <p className="mt-2 text-xs text-muted">{t('Read-only task view. You can update tasks assigned to you or created by you.')}</p>}
          {canComment ? (
            <form onSubmit={submitComment} className="mt-2 flex items-end gap-2">
              <label className="min-w-0 flex-1"><span className="sr-only">{t('Add work update')}</span><textarea value={comment} onChange={event => setComment(event.target.value)} rows={2} placeholder={t('Add a work update…')} className={`${inputBase} resize-none px-3 py-2.5`} /><MentionSuggestions text={comment} candidates={mentionCandidates} onPick={setComment} /><CommentAudiencePicker task={liveTask} user={currentUser} audience={commentAudience} onChange={setCommentAudience} className="mt-1.5" /></label>
              <Button type="submit" aria-label={t('Send work update')} disabled={!comment.trim() || mutationLocked || isSaving || Boolean(pendingSave)} className="h-11 w-11 shrink-0 px-0"><Send className="h-4 w-4" /></Button>
            </form>
          ) : null}
          <details className="group mt-4">
            <summary id="staff-task-history" className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-details-marker]:hidden"><span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">›</span>{t('History')} <span className="calm-number text-xs font-medium text-muted">{(liveTask.workHistory || []).length + (liveTask.approvalHistory || []).length}</span></summary>
          <div className="mt-2 space-y-3 border-l border-line pl-4">
            {[...(liveTask.workHistory || [])].reverse().map(event => <article key={event.id} className="text-sm"><p className="text-ink"><span data-i18n-skip className="font-semibold">{users.find(member => member.id === event.userId)?.name || t('Team member')}</span> · {getWorkHistoryFields(event.fields).map(field => t(workFieldLabels[field] || 'Task updated')).join(', ')}</p><time className="mt-1 block text-xs text-muted">{formatLocalizedDistanceToNow(new Date(event.createdAt), locale)}</time></article>)}
            {[...(liveTask.approvalHistory || [])].reverse().map(event => {
              const author = users.find(user => user.id === event.userId);
              return (
                <article key={event.id} className="relative text-sm">
                  <span className="absolute -left-[1.31rem] top-1.5 h-2 w-2 rounded-full bg-accent ring-4 ring-surface" />
                  <p className="text-ink">{author?.name ? <span data-i18n-skip className="font-semibold">{author.name}</span> : <span className="font-semibold">{t('Team member')}</span>} {t('marked client review')} <span className="font-semibold">{t(event.status)}</span>.</p>
                  {event.note && <p data-i18n-skip className="mt-1 text-muted">{event.note}</p>}
                  <time className="mt-1 block text-xs text-muted">{formatLocalizedDistanceToNow(new Date(event.createdAt), locale)}</time>
                </article>
              );
            })}
            {liveTask.updatedAt && (
              <article className="relative text-sm">
                <span className="absolute -left-[1.31rem] top-1.5 h-2 w-2 rounded-full bg-line ring-4 ring-surface" />
                <p className="text-ink">{t('Task updated')}</p>
                <time className="mt-1 block text-xs text-muted">{formatLocalizedDistanceToNow(new Date(liveTask.updatedAt), locale)}</time>
              </article>
            )}
            {!liveTask.updatedAt && (liveTask.approvalHistory || []).length === 0 && <p className="text-sm text-muted">{t('No recorded history yet.')}</p>}
          </div>
          </details>
        </section>
      </div>
    </SideSheet>
    {exitAction && <ConfirmDialog
      title={t('Discard unsaved changes?')}
      description={pendingSave ? t('Discard pending changes and reload the latest saved workspace?') : t('Your work update has not been sent.')}
      confirmLabel={t('Discard changes')} cancelLabel={t('Keep editing')}
      labelledBy={discardTitleId} onConfirm={confirmExit} onClose={() => setExitAction(null)} busy={isDiscarding}
    />}
    </>
  );
};

const workFieldLabels = WORK_FIELD_LABELS;
const workIntentApplied = (task: Task | undefined, intent: TaskWorkIntent, actorId?: string) => Boolean(task && (intent.kind === 'accept' ? task.workState?.acceptedBy === actorId : intent.kind === 'block' ? task.workState?.blocker?.reason === intent.reason?.trim() : !task.workState?.blocker));
const StaffTaskFocus: React.FC<StaffTaskFocusProps> = props => {
  const account = useStore(state => state.currentUser?.id);
  return <StaffTaskFocusContent key={`${account}:${props.task?.id}`} {...props} />;
};
export default StaffTaskFocus;
