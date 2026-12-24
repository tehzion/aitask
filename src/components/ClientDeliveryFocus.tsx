import { confirmDiscard } from '../lib/askConfirm';
import '../lib/pageCopy';
import SystemMessage from './SystemMessage';
import TaskOutputFiles from './TaskOutputFiles';
import type { ClientDelivery } from '../lib/clientDeliveries';
import React from 'react';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { useToastStore } from '../store/useToastStore';
import DraftRecoveryNotice from './DraftRecoveryNotice';
import { CalendarDays, CheckCircle2, ExternalLink, FileText, History, MessageSquareText, Send, Star, UserRound, XCircle } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { Task } from '../types';
import { canCommentOnTask, canReviewTaskAsClient, canViewTask } from '../lib/access';
import { getClientDeliveryStage, getClientDeliveryStageLabel, getClientDeliveryStageTone, getClientTaskTitle, getClientVisibleComments } from '../lib/clientPortal';
import { formatLocalizedDate } from '../lib/i18n';
import { getRevisionAllowance, revisionLabelKey } from '../lib/revisionAllowance';
import { formatLocalizedDistanceToNow } from '../lib/relativeTime';
import { safeHttpsUrl } from '../lib/security';
import { appendFileMark } from '../lib/fileMarks';
import { cn, parseOptionalDate } from '../lib/utils';
import { isPendingMutationResolution, useStore } from '../store';
import { Button, ProgressBar, StatusChip } from './ui';
import { inputBase } from './uiTokens';
import SideSheet from './SideSheet';
import TaskTimeline from './TaskTimeline';
import BackendFreshness from './BackendFreshness';
import SessionRecoveryButton from './SessionRecoveryButton';
import { useI18n } from './I18nProvider';
import { ClientExtensionCard } from './DeadlineExtension';

/** Fiverr-style revision reasons: a tap starts the note so the team gets specific feedback. */
const CHANGE_REASONS = ['Colours', 'Text or wording', 'Layout', 'Size or format', 'Brand match', 'Something else'] as const;

interface ClientDeliveryFocusProps {
  /** The finished item. The client answers on the step it currently needs an answer for. */
  delivery: ClientDelivery | null;
  onClose: () => void;
}

const ClientDeliveryFocusForm = ({ delivery, onClose }: ClientDeliveryFocusProps) => {
  const task = delivery;
  const { locale, t } = useI18n();
  const {
    users,
    tasks,
    projects,
    currentUser,
    rolePermissions,
    backend,
    addComment,
    reviewClientApproval,
    commitPendingMutation,
  } = useStore(useShallow(state => ({
    users: state.users,
    tasks: state.tasks,
    projects: state.projects,
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    backend: state.backend,
    addComment: state.addComment,
    reviewClientApproval: state.reviewClientApproval,
    commitPendingMutation: state.commitPendingMutation,
  })));
  const [decisionNote, setDecisionNote] = React.useState('');
  const [commentText, setCommentText] = React.useState('');
  const [error, setError] = React.useState('');
  const [decisionError, setDecisionError] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  type PendingSave = { taskId: string; command: 'approval.review' | 'comment.add'; text: string; commentId?: string; approvalId?: string; status?: 'Approved' | 'Rejected'; failed?: boolean };
  const [pendingSave, setPendingSave] = React.useState<PendingSave | null>(null);
  const [isDiscarding, setIsDiscarding] = React.useState(false);
  const mounted = React.useRef(true);
  const generation = React.useRef(0);
  const observedResolution = React.useRef(false);
  const stepIds = React.useRef<string[]>([]); stepIds.current = task?.steps.map(step => step.id) || [];
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [stars, setStars] = React.useState(0);
  const [ratingComment, setRatingComment] = React.useState('');
  const decisionNoteRef = React.useRef<HTMLTextAreaElement>(null);
  const decisionErrorId = React.useId();

  const draftValue = React.useRef({ decisionNote, commentText });
  draftValue.current = { decisionNote, commentText };
  const dirty = Boolean(decisionNote.trim() || commentText.trim());
  const markPristine = useUnsavedChanges(Boolean(task) && (dirty || isSubmitting || Boolean(pendingSave)));
  const recovery = useRecoverableForm(`client-delivery:${task?.deliverable?.id || task?.id || ''}`,
    { decisionNote, commentText }, dirty, Boolean(task));
  const discardPending = async () => {
    const session = captureWorkspaceSession();
    setIsDiscarding(true);
    try {
      await useStore.getState().discardMutation();
      if (!mounted.current || !isWorkspaceSessionCurrent(session)) return false;
      const latest = useStore.getState().backend;
      if (latest.mode === 'supabase' && latest.status !== 'live') throw new Error(latest.error || t('The change is waiting to be saved.'));
      setPendingSave(null); setError(''); observedResolution.current = false;
      return true;
    } catch (failure) {
      if (mounted.current && isWorkspaceSessionCurrent(session)) setError(failure instanceof Error ? failure.message : t('The change is waiting to be saved.'));
      return false;
    } finally { if (mounted.current && isWorkspaceSessionCurrent(session)) setIsDiscarding(false); }
  };
  const requestClose = async () => {
    if (isSubmitting || backend.isSaving || isDiscarding) return;
    if ((dirty || pendingSave) && !await confirmDiscard(t)) return;
    if (pendingSave && !await discardPending()) return;
    recovery.clear(); markPristine(); onClose();
  };
  const restoreDraft = () => {
    const draft = recovery.restore();
    if (!draft) return;
    if (typeof draft.decisionNote === 'string') setDecisionNote(draft.decisionNote);
    if (typeof draft.commentText === 'string') setCommentText(draft.commentText);
  };

  const recoveryRef = React.useRef(recovery); recoveryRef.current = recovery;
  const finishSave = React.useCallback((submitted: PendingSave) => {
    if (!stepIds.current.includes(submitted.taskId)) return;
    const values = draftValue.current;
    if (submitted.command === 'comment.add') {
      if (values.commentText === submitted.text && !values.decisionNote.trim()) recoveryRef.current.clear();
      setCommentText(value => value === submitted.text ? '' : value);
    } else {
      if (values.decisionNote === submitted.text && !values.commentText.trim()) recoveryRef.current.clear();
      setDecisionNote(value => value === submitted.text ? '' : value);
      // The same item may need another answer later; it starts without this rating.
      setStars(0); setRatingComment('');
      useToastStore.getState().addToast(submitted.status === 'Approved' ? 'Thank you. The delivery is approved.' : 'Your changes were sent to the team.', 'success');
    }
    setPendingSave(null); setError(''); observedResolution.current = false;
  }, []);

  React.useEffect(() => {
    if (!pendingSave?.failed || isSubmitting) return;
    if (isPendingMutationResolution(backend)) { observedResolution.current = true; return; }
    if (!observedResolution.current || backend.status !== 'live' || backend.hasLocalChanges || backend.pendingMutations || backend.isSaving || backend.isPulling) return;
    const saved = tasks.find(item => item.id === pendingSave.taskId);
    const acknowledged = pendingSave.commentId
      ? saved?.comments?.some(item => item.id === pendingSave.commentId)
      : saved?.approvalHistory?.some(item => item.id === pendingSave.approvalId);
    if (acknowledged) finishSave(pendingSave);
    else { setPendingSave(null); setError(''); observedResolution.current = false; }
  }, [backend, finishSave, isSubmitting, pendingSave, tasks]);

  // After an answer the item can move on to its next step. Until that answer is
  // saved, the panel stays on the step it was given for.
  const step = task?.steps.find(item => item.id === (pendingSave?.taskId || task.id));
  if (!task || !step || currentUser?.role !== 'Client' || !canViewTask(currentUser, step, rolePermissions)) return null;

  const pendingResolution = isPendingMutationResolution(backend);
  const canReview = !backend.upgradeRequired && !pendingResolution && canReviewTaskAsClient(currentUser, step, rolePermissions);
  const canComment = !backend.upgradeRequired && !pendingResolution && canCommentOnTask(currentUser, step, rolePermissions);
  const dueDate = parseOptionalDate(task.dueDate);
  // Every step's shared links, the current step's first.
  const linkSteps = [step, ...task.steps.filter(item => item.id !== step.id)];
  const attachments = linkSteps
    .map(item => ({ url: item.attachmentLink ? safeHttpsUrl(item.attachmentLink) : null, name: item.attachmentName }))
    .filter((item, index, all) => item.url && all.findIndex(other => other.url === item.url) === index);
  const websites = [...new Set(linkSteps.map(item => item.website && safeHttpsUrl(item.website)).filter(Boolean))] as string[];
  const displayTask: Task = pendingSave?.command === 'approval.review'
    ? { ...task, status: step.status, isCompleted: step.isCompleted, clientApprovalStatus: 'Pending' } : task;
  const stage = getClientDeliveryStage(displayTask);
  const revisionAllowance = getRevisionAllowance(step, projects);
  const visibleComments = getClientVisibleComments(task.comments, currentUser.id);
  const isSaving = isSubmitting || backend.isSaving || isDiscarding;
  const mutationLocked = backend.upgradeRequired || pendingResolution || backend.isPulling;

  const performSave = async (submitted: PendingSave, retry = false) => {
    const session = captureWorkspaceSession();
    const attempt = ++generation.current;
    const actorId = currentUser.id;
    const isCurrent = () => {
      const current = useStore.getState();
      const delivery = current.tasks.find(item => item.id === submitted.taskId);
      return mounted.current && isWorkspaceSessionCurrent(session) && attempt === generation.current
        && current.currentUser?.id === actorId && current.currentUser.role === 'Client'
        && Boolean(delivery && canViewTask(current.currentUser, delivery, current.rolePermissions));
    };
    setIsSubmitting(true); setError(''); setPendingSave(submitted);
    try {
      const result = retry ? await useStore.getState().retryPendingSave() : await commitPendingMutation(submitted.command);
      if (!isCurrent()) return;
      if (result.ok) finishSave(submitted);
      else {
        setPendingSave({ ...submitted, failed: true });
        observedResolution.current = isPendingMutationResolution(useStore.getState().backend);
        setError(result.error || 'Your change is waiting to be saved. Use Retry my changes in the workspace banner.');
      }
    } catch (failure) {
      if (isCurrent()) {
        setPendingSave({ ...submitted, failed: true });
        observedResolution.current = isPendingMutationResolution(useStore.getState().backend);
        setError(failure instanceof Error ? failure.message : t('The change is waiting to be saved.'));
      }
    } finally { if (isCurrent()) setIsSubmitting(false); }
  };

  const submitDecision = async (status: 'Approved' | 'Rejected') => {
    if (isSaving || pendingSave || mutationLocked || !canReview) return;
    if (status === 'Rejected' && !decisionNote.trim()) {
      setDecisionError(t('Tell the team what needs to change before sending the request.'));
      window.setTimeout(() => decisionNoteRef.current?.focus(), 0);
      return;
    }
    setDecisionError('');
    const localResult = reviewClientApproval(step.id, status, decisionNote, status === 'Approved' && stars > 0 ? { stars, comment: ratingComment } : undefined);
    if (!localResult.ok) { setError(localResult.error ? t(localResult.error) : 'Unable to review this task.'); return; }
    const history = useStore.getState().tasks.find(item => item.id === step.id)?.approvalHistory || [];
    await performSave({ taskId: step.id, command: 'approval.review', text: decisionNote, status, approvalId: history[history.length - 1]?.id });
  };

  const submitComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!commentText.trim() || isSaving || pendingSave || mutationLocked || !canComment) return;
    const localResult = addComment(step.id, commentText);
    if (!localResult.ok || !localResult.id) { setError(localResult.error || 'You do not have permission to comment on this task.'); return; }
    await performSave({ taskId: step.id, command: 'comment.add', text: commentText, commentId: localResult.id });
  };

  // While a change is being written, Approve must not be the button that stands out.
  const askingForChanges = Boolean(decisionError) || CHANGE_REASONS.some(reason => decisionNote.includes(`${t(reason)}:`));
  const teamIsChangingIt = task.clientApprovalStatus === 'Rejected' && !['delivered', 'cancelled'].includes(stage);
  const footer = canReview ? (
    <div className="grid gap-2 sm:grid-cols-2">
      <Button aria-busy={isSaving} disabled={isSaving || Boolean(pendingSave) || mutationLocked} variant={askingForChanges || decisionNote.trim() ? 'secondary' : 'primary'} onClick={() => void submitDecision('Approved')} className="min-h-12">
        <CheckCircle2 className="h-4 w-4" />{isSaving ? t('Saving…') : t('Approve delivery')}
      </Button>
      <Button disabled={isSaving || Boolean(pendingSave) || mutationLocked} variant={askingForChanges ? 'primary' : 'secondary'} onClick={() => void submitDecision('Rejected')} className={cn('min-h-12', !askingForChanges && 'border-red-200 text-red-700 hover:bg-red-50')}>
        <XCircle className="h-4 w-4" />{t('Request changes')}
      </Button>
    </div>
  ) : (
    <div className="flex items-center justify-between gap-4">
      <p className="text-sm text-muted">{pendingSave?.command === 'approval.review' ? t('Your change is waiting to be saved. Use Retry my changes in the workspace banner.') : getClientDeliveryStageLabel(task) === 'Awaiting final completion' ? t('Client approved. Awaiting PM final completion.') : stage === 'delivered' ? t(task.steps.some(item => item.clientApprovalStatus === 'Approved') ? 'This delivery is approved.' : 'This delivery is finished.') : stage === 'cancelled' ? t('This delivery was cancelled.') : t(teamIsChangingIt ? 'The team is working on your changes. You can review again when they are ready.' : 'You can approve this or ask for changes when it is ready.')}</p>
      <Button variant="secondary" className="shrink-0 whitespace-nowrap" disabled={isSaving} onClick={() => void requestClose()}>{t('Close')}</Button>
    </div>
  );

  return (
    <SideSheet
      isOpen
      onClose={() => void requestClose()}
      closeDisabled={isSaving}
      title={t('Delivery details')}
      className="max-w-2xl"
      footer={footer}
    >
      <div className="space-y-7">
        {recovery.storageFailed && <p role="alert" className="px-5 py-3 text-sm text-amber-800">{t('feedback.draftStorageFailed')}</p>}
        {recovery.available && <DraftRecoveryNotice onRestore={restoreDraft} onDiscard={recovery.clear} />}
        <section aria-labelledby="delivery-outcome-title">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip tone={getClientDeliveryStageTone(displayTask)}>{t(getClientDeliveryStageLabel(displayTask))}</StatusChip>
            <span data-i18n-skip className="text-xs font-medium text-muted">{t(task.serviceType)}</span>
          </div>
          <h3 id="delivery-outcome-title" data-i18n-skip className="mt-4 text-2xl font-semibold tracking-tight text-ink text-pretty">{getClientTaskTitle(task)}</h3>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted text-pretty">{task.description ? <span data-i18n-skip>{task.description}</span> : t(task.deliverable && stage !== 'needs_review' ? stage === 'delivered' ? 'This delivery is finished.' : 'clientPortal.agencyPreparing' : 'The requested outcome will appear here when the team adds a brief.')}</p>
        </section>

        <section className="rounded-panel bg-inset p-4 sm:p-5" aria-label={t('Delivery timing and progress')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><p className="text-xs font-medium text-muted">{t('Expected date')}</p><p className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-ink"><CalendarDays className="h-4 w-4 text-accent" />{dueDate ? formatLocalizedDate(dueDate, locale) : stage === 'delivered' ? '–' : t('To be confirmed')}</p></div>
            <div><p className="text-xs font-medium text-muted">{t('Agency contact')}</p><p className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-ink"><UserRound className="h-4 w-4 text-accent" />{t('Agency team')}</p></div>
          </div>
          <ProgressBar className="mt-4" value={task.progress} max={100} label={t('Delivery progress')} />
          {task.dateChange && task.dueDate && task.dateChange.from !== task.dueDate && (
            <div data-testid="client-date-change" className="mt-3 rounded-control bg-surface px-3 py-2.5 text-sm leading-6 text-ink ring-1 ring-line">
              <p className="font-semibold">{t('ui.dateMoved', { from: formatLocalizedDate(parseOptionalDate(task.dateChange.from) ?? new Date(), locale), to: dueDate ? formatLocalizedDate(dueDate, locale) : '' })}</p>
              {task.dateChange.reason && <p data-i18n-skip className="mt-1 text-muted">{task.dateChange.reason}</p>}
            </div>
          )}
          {task.steps.map(item => <ClientExtensionCard key={item.id} task={item} />)}
          {revisionAllowance.used > 0 && (
            <p data-testid="client-revision-usage" className="mt-3 text-sm font-medium text-ink">
              {t(revisionLabelKey(revisionAllowance), { used: revisionAllowance.used, included: revisionAllowance.included ?? 0 })}
            </p>
          )}
          {stage === 'running_late' && <div className="mt-4 rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm leading-6 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100"><p className="font-semibold">{t(teamIsChangingIt ? 'The team is working on your changes.' : 'clientPortal.runningLate')}</p><p className="mt-1">{t('clientPortal.runningLateText')}</p></div>}
          {stage === 'timing_changed' && <div className="mt-4 rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm leading-6 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100"><p className="font-semibold">{t('Expected timing has changed')}</p><p className="mt-1">{t('The date above is the latest shared date. Contact the agency team through the conversation below if you need more context.')}</p></div>}
        </section>

        <section aria-labelledby="delivery-files-title">
          <div className="flex items-center gap-2"><FileText className="h-4 w-4 text-accent" /><h3 id="delivery-files-title" className="font-semibold text-ink">{t('Preview and files')}</h3></div>
          <div className="mt-3 space-y-2">
            {attachments.map(item => <a key={item.url} href={item.url!} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-between gap-3 rounded-control border border-line px-3 text-sm font-semibold text-ink transition-colors duration-160 hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"><span className="truncate">{item.name ? <span data-i18n-skip>{item.name}</span> : t('Open delivery file')}</span><ExternalLink className="h-4 w-4 shrink-0 text-accent" /></a>)}
            {websites.map(website => <a key={website} href={website} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-between gap-3 rounded-control border border-line px-3 text-sm font-semibold text-ink transition-colors duration-160 hover:bg-inset">{t('Website reference')}<ExternalLink className="h-4 w-4 shrink-0 text-accent" /></a>)}
            <TaskOutputFiles
              task={task}
              draftNote={`${decisionNote}\n${commentText}`}
              onMark={isSaving || pendingSave || mutationLocked ? undefined
                : canReview ? line => { setDecisionNote(current => appendFileMark(current, line)); setDecisionError(''); }
                  : canComment ? line => setCommentText(current => appendFileMark(current, line)) : undefined}
            />
            {!attachments.length && !task.outputAttachments?.length && !websites.length && <p className="rounded-control border border-dashed border-line px-4 py-6 text-sm text-muted">{t('No files have been shared for this delivery yet.')}</p>}
          </div>
        </section>

        {(canReview || pendingSave?.command === 'approval.review' || Boolean(decisionNote.trim())) && (
          <section aria-labelledby="delivery-decision-title">
            <h3 id="delivery-decision-title" className="font-semibold text-ink">{t('Your decision')}</h3>
            <p className="mt-1 text-sm leading-6 text-muted">{t('A note is optional when approving. A clear reason is required when requesting changes.')}</p>
            {canReview && (
              <div role="group" aria-label={t('What needs to change?')} className="mt-3">
                <p className="text-xs font-medium text-muted">{t('What needs to change? Tap to start your note.')}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {CHANGE_REASONS.map(reason => {
                    const label = t(reason);
                    const active = decisionNote.includes(`${label}:`);
                    return (
                      <button
                        key={reason}
                        type="button"
                        aria-pressed={active}
                        disabled={isSaving || Boolean(pendingSave)}
                        onClick={() => {
                          if (!active) setDecisionNote(current => `${current.trim() ? (current.endsWith('\n') ? current : `${current}\n`) : ''}${label}: `);
                          setDecisionError('');
                          window.setTimeout(() => decisionNoteRef.current?.focus(), 0);
                        }}
                        className={cn('min-h-9 rounded-full border px-3 text-sm font-medium transition-colors duration-160 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 disabled:opacity-50', active ? 'border-accent bg-accent/10 text-ink' : 'border-line text-muted hover:bg-inset')}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <textarea
              ref={decisionNoteRef}
              value={decisionNote}
              onChange={event => { setDecisionNote(event.target.value); setDecisionError(''); }}
              rows={3}
              className={cn(inputBase, 'mt-3 resize-none px-3 py-2.5')}
              placeholder={t('Add context for the team…')}
              aria-label={t('Decision note')}
              aria-invalid={decisionError ? 'true' : undefined}
              aria-describedby={decisionError ? decisionErrorId : undefined}
            />
            {decisionError && <p id={decisionErrorId} role="alert" className="mt-2 text-sm font-medium text-red-700 dark:text-red-200"><SystemMessage message={decisionError} /></p>}
            {!step.clientRating && <fieldset className="mt-4">
              <legend className="text-sm font-medium text-ink">{t('How happy are you with this delivery? (optional, when approving)')}</legend>
              <div role="radiogroup" aria-label={t('Client satisfaction')} className="mt-1 flex items-center gap-1">
                {[1, 2, 3, 4, 5].map(value => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={stars === value}
                    aria-label={t(value === 1 ? 'rating.oneStar' : 'rating.stars', { count: value })}
                    onClick={() => setStars(current => current === value ? 0 : value)}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                  >
                    <Star aria-hidden="true" className={cn('h-6 w-6', value <= stars ? 'fill-current text-amber-700' : 'text-muted')} />
                  </button>
                ))}
              </div>
              {stars > 0 && (
                <input
                  value={ratingComment}
                  maxLength={500}
                  onChange={event => setRatingComment(event.target.value)}
                  aria-label={t('Comment')}
                  placeholder={t('One line about the delivery (optional)')}
                  className={cn(inputBase, 'mt-2 px-3 py-2')}
                />
              )}
            </fieldset>}
          </section>
        )}

        {(error || pendingResolution || pendingSave?.failed) && (
          <div role="alert" aria-live="assertive" className="rounded-control border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-100">
            <p><SystemMessage message={error || t('Your change is waiting to be saved. Use Retry my changes in the workspace banner.')} /></p>
            {pendingResolution && <BackendFreshness compact className="mt-3" onRetry={async () => { if (pendingSave && !isSaving) await performSave(pendingSave, true); else await useStore.getState().retryPendingSave(); }} onDiscard={async () => { if (!isSaving && await confirmDiscard(t)) void discardPending(); }} />}
            {backend.errorCode === 'AUTH_REQUIRED' && <SessionRecoveryButton />}
            {pendingSave?.failed && !pendingResolution && backend.errorCode !== 'AUTH_REQUIRED' && <div className="mt-3 flex gap-2"><Button variant="secondary" disabled={isSaving} onClick={() => void performSave(pendingSave, true)}>{t('Retry save')}</Button><Button variant="secondary" disabled={isSaving} onClick={async () => { if (await confirmDiscard(t)) void discardPending(); }}>{t('Restore saved data')}</Button></div>}
          </div>
        )}

        <section aria-labelledby="delivery-conversation-title">
          <div className="flex items-center gap-2"><MessageSquareText className="h-4 w-4 text-accent" /><h3 id="delivery-conversation-title" className="font-semibold text-ink">{t('Feedback and updates')}</h3></div>
          <div className="mt-4 space-y-4">
            {visibleComments.map(comment => {
              const author = users.find(user => user.id === comment.userId && user.role === 'Client');
              return <article key={comment.id} className="rounded-control bg-inset px-4 py-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold text-ink">{author?.name ? <span data-i18n-skip>{author.name}</span> : t('Team member')}</p><time className="text-xs text-muted">{formatLocalizedDistanceToNow(new Date(comment.createdAt), locale)}</time></div><p data-i18n-skip className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted">{comment.text}</p></article>;
            })}
            {visibleComments.length === 0 && <p className="rounded-control border border-dashed border-line px-4 py-6 text-sm text-muted">{t('No feedback has been shared yet.')}</p>}
          </div>
          {(canComment || pendingSave?.command === 'comment.add') && <form onSubmit={submitComment} className="mt-4"><label className="sr-only" htmlFor={`delivery-comment-${task.id}`}>{t('Share feedback')}</label><div className="flex items-end gap-2"><textarea id={`delivery-comment-${task.id}`} value={commentText} onChange={event => setCommentText(event.target.value)} rows={2} className={cn(inputBase, 'min-h-12 resize-none px-3 py-2.5')} placeholder={t('Share feedback with the team…')} /><Button type="submit" disabled={!commentText.trim() || isSaving || Boolean(pendingSave) || mutationLocked} className="h-12 w-12 shrink-0 px-0" aria-label={t('Send feedback')}><Send className="h-4 w-4" /></Button></div></form>}
        </section>

        {(task.approvalHistory || []).length > 0 && (
          <section aria-labelledby="delivery-history-title">
            <div className="flex items-center gap-2"><History className="h-4 w-4 text-accent" /><h3 id="delivery-history-title" className="font-semibold text-ink">{t('Decision history')}</h3></div>
            <TaskTimeline task={task} users={users} audience="client" className="mt-4" />
          </section>
        )}
      </div>
    </SideSheet>
  );
};

// Remount form state when the delivery or account changes so drafts and
// in-flight save callbacks cannot cross delivery/account boundaries.
const ClientDeliveryFocus = (props: ClientDeliveryFocusProps) => {
  const account = useStore(state => state.currentUser?.authUserId || state.currentUser?.id || '');
  return props.delivery ? <ClientDeliveryFocusForm key={`${account}:${props.delivery.deliverable?.id || props.delivery.id}`} {...props} /> : null;
};

export default ClientDeliveryFocus;
