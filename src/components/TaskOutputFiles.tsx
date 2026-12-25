import '../lib/pageCopy';
import { isTaskAssignee } from '../lib/taskAssignees';
import '../lib/hodReviewCopy';
import React from 'react';
import { Download, Eye, Trash2, Upload } from 'lucide-react';
import type { AttachmentRef, Task } from '../types';
import { useStore } from '../store';
import { getTaskOutputAttachments, getTaskReviewInputLinks } from '../lib/taskOutputEvidence';
import { captureWorkspaceSession, isWorkspaceSessionCurrent, onWorkspaceSessionInvalidated } from '../lib/workspaceSession';
import { parseFileMarks } from '../lib/fileMarks';
import { getClientVisibleComments } from '../lib/clientPortal';
import { formatFileSize, getServiceFileContentProblem, getServiceFilePreviewKind, getServiceFileProblem, SERVICE_FILE_ACCEPT } from '../lib/serviceFileTypes';
import { safeHttpsUrl } from '../lib/security';
import { formatLocalizedDate } from '../lib/i18n';
import { useI18n } from './I18nProvider';
import ConfirmDialog from './ConfirmDialog';
import { getTaskAccess, isBossKoo } from '../lib/access';
import { canManageTaskReview } from '../lib/taskWorkflowAccess';
import { useSaveAction } from '../hooks/useSaveAction';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { useShallow } from 'zustand/react/shallow';
import SystemMessage from './SystemMessage';
import ContextualTutorialLink from './ContextualTutorialLink';
import { DialogSkeleton } from './PageSkeleton';
import UploadProgress from './UploadProgress';

const TaskReviewSettings = React.lazy(() => import('./TaskReviewSettings'));
const FilePreview = React.lazy(() => import('./FilePreview'));

export type OutputUploadState = { busy: boolean; pending: boolean };

/** Review routing for managers, kept as a secondary disclosure. */
export function ReviewSettingsDisclosure({ task }: { task: Task }) {
  const { t } = useI18n();
  const state = useStore(useShallow(s => ({ currentUser: s.currentUser, users: s.users, clients: s.clients, projects: s.projects, rolePermissions: s.rolePermissions })));
  if (!canManageTaskReview(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) return null;
  // Open only when a Super Admin may need the audited override.
  const open = isBossKoo(state.currentUser) && task.status === 'Waiting Approval';
  return <details open={open} className="group rounded-control border border-line/70"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-sm font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-details-marker]:hidden">{t('Review settings')}<span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">›</span></summary><div className="border-t border-line/70 p-3"><React.Suspense fallback={null}><TaskReviewSettings key={`${task.id}:${state.currentUser?.id || ''}`} task={task} /></React.Suspense></div></details>;
}

interface TaskOutputFilesProps {
  task: Task;
  onUploadStateChange?: (state: OutputUploadState) => void;
  showReviewSettings?: boolean;
  /** Set when this person can write feedback: receives a line that points at one place in a file. */
  onMark?: (line: string) => void;
  /** Feedback being written now, so its marks show before it is sent. */
  draftNote?: string;
}

export default function TaskOutputFiles({ task, onUploadStateChange, showReviewSettings = true, onMark, draftNote }: TaskOutputFilesProps) {
  const { t, locale } = useI18n();
  const deliverables = useStore(state => state.deliverables);
  const actorId = useStore(state => state.currentUser?.id);
  const state = useStore(useShallow(s => ({ currentUser: s.currentUser, users: s.users, clients: s.clients, projects: s.projects, rolePermissions: s.rolePermissions, backend: s.backend })));
  const access = getTaskAccess(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
  const hasLinkedDeliverable = deliverables.some(item => (item.id === task.deliverableId || item.taskIds.includes(task.id)) && item.clientId === task.clientId && item.cycleId === task.serviceCycleId);
  const canUpload = access.canEdit && hasLinkedDeliverable && Boolean(task.clientId && task.serviceCycleId && (isTaskAssignee(task, actorId) || canManageTaskReview(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })))
    && !['Waiting Approval', 'Approved', 'Completed', 'Cancelled'].includes(task.status);
  const { busy: uploading, run } = useSaveAction(`output:${task.id}`);
  const input = React.useRef<HTMLInputElement>(null);
  const [refused, setRefused] = React.useState<{ name: string; problem: string } | null>(null);
  const [uploadError, setUploadError] = React.useState('');
  const [savedCount, setSavedCount] = React.useState(0);
  const [progress, setProgress] = React.useState<{ current: number; total: number } | null>(null);
  // Files still to send, the one that stopped first. Its stored copy, if any, is reused on retry.
  const retained = React.useRef<{ files: File[]; attachment?: AttachmentRef } | null>(null);
  const { busy: removing, run: runRemove } = useSaveAction(`output-remove:${task.id}`);
  const [removeTarget, setRemoveTarget] = React.useState<AttachmentRef | null>(null);
  const [removeError, setRemoveError] = React.useState('');
  const [removed, setRemoved] = React.useState(false);
  const removeTitleId = React.useId();
  const listId = React.useId();
  const working = uploading || removing;
  const pendingUpload = Boolean(uploadError && retained.current);
  useUnsavedChanges(working || pendingUpload, working);
  React.useLayoutEffect(() => {
    onUploadStateChange?.({ busy: working, pending: pendingUpload });
    return () => onUploadStateChange?.({ busy: false, pending: false });
  }, [onUploadStateChange, working, pendingUpload]);
  React.useEffect(() => { retained.current = null; setUploadError(''); setSavedCount(0); setProgress(null); setRemoveTarget(null); setRemoveError(''); setRemoved(false); setRefused(null); }, [task.id, actorId]);
  const upload = async (queue: File[], attachment?: AttachmentRef) => {
    setUploadError(''); setSavedCount(0); setRemoved(false);
    retained.current = { files: queue, attachment };
    let sent = 0;
    await run(async isCurrent => {
      const { saveTaskOutputFile } = await import('../lib/taskOutputUpload');
      for (const file of queue) {
        setProgress({ current: sent + 1, total: queue.length });
        const result = await saveTaskOutputFile(task, file, isCurrent, retained.current?.attachment);
        if (!isCurrent()) return result;
        retained.current = result.ok ? { files: queue.slice(sent + 1) } : { files: queue.slice(sent), attachment: result.attachment };
        if (!result.ok) return result;
        sent += 1;
      }
      return { ok: true };
    }, result => {
      setProgress(null); setSavedCount(sent);
      if (input.current) input.current.value = '';
      if (result.ok) retained.current = null;
      else setUploadError(result.error || 'The change is waiting to be saved.');
    });
  };
  const choose = async (chosen: File[]) => {
    if (!chosen.length) return;
    // Refuse a file that can never be accepted before anything is sent, so
    // nobody is left holding a retry that cannot work.
    for (const file of chosen) {
      const problem = getServiceFileProblem(file) || await getServiceFileContentProblem(file);
      if (!problem) continue;
      if (input.current) input.current.value = '';
      retained.current = null; setSavedCount(0); setRemoved(false);
      setRefused({ name: file.name, problem });
      return;
    }
    setRefused(null);
    await upload(chosen);
  };
  const giveUp = async () => {
    const attachment = retained.current?.attachment;
    retained.current = null; setUploadError('');
    if (attachment) { const { removeServiceFile } = await import('../lib/serviceFiles'); await removeServiceFile(attachment); }
  };
  const remove = async () => {
    if (!removeTarget) return;
    setRemoveError('');
    await runRemove(async isCurrent => {
      const { removeTaskOutputFile } = await import('../lib/taskOutputUpload');
      return removeTaskOutputFile(task, removeTarget, isCurrent);
    }, result => { if (result.ok) { setRemoveTarget(null); setSavedCount(0); setRemoved(true); } else setRemoveError(result.error || 'The change is waiting to be saved.'); });
  };
  const files = getTaskOutputAttachments(task, deliverables, actorId);
  const links = getTaskReviewInputLinks(task, actorId).filter(link => safeHttpsUrl(link.url));
  const [pending, setPending] = React.useState<string | null>(null);
  const [downloadFailed, setDownloadFailed] = React.useState(false);
  const [previewKey, setPreviewKey] = React.useState<string | null>(null);
  const previewFile = previewKey ? files.find(file => `${file.bucket}:${file.path}` === previewKey) : undefined;
  const availableFiles = React.useRef(files);
  availableFiles.current = files;
  const active = React.useRef(false);
  const busy = React.useRef(false);
  const generation = React.useRef(0);
  const context = React.useRef('');
  context.current = `${task.id}:${actorId || ''}`;
  React.useEffect(() => {
    active.current = true;
    busy.current = false;
    setPending(null);
    setDownloadFailed(false);
    setPreviewKey(null);
    const unsubscribe = onWorkspaceSessionInvalidated(() => {
      generation.current += 1;
      busy.current = false;
      setPending(null);
      setDownloadFailed(false);
      setPreviewKey(null);
    });
    return () => { active.current = false; generation.current += 1; unsubscribe(); };
  }, [task.id, actorId]);

  React.useEffect(() => {
    if (pending && !files.some(file => `${file.bucket}:${file.path}` === pending)) {
      generation.current += 1;
      busy.current = false;
      setPending(null);
    }
  }, [files, pending]);

  const download = async (file: typeof files[number]) => {
    if (busy.current) return;
    busy.current = true;
    const session = captureWorkspaceSession();
    const capturedContext = context.current;
    const capturedGeneration = generation.current;
    const sameView = () => active.current && context.current === capturedContext && generation.current === capturedGeneration;
    const isCurrent = () => sameView() && isWorkspaceSessionCurrent(session)
      && availableFiles.current.some(item => item.bucket === file.bucket && item.path === file.path);
    setPending(`${file.bucket}:${file.path}`);
    setDownloadFailed(false);
    try {
      const { downloadServiceFile } = await import('../lib/serviceFiles');
      if (!isCurrent()) return;
      const result = await downloadServiceFile(file, { isCurrent });
      if (isCurrent() && !result.ok) setDownloadFailed(true);
    } catch {
      if (isCurrent()) setDownloadFailed(true);
    } finally {
      if (sameView()) { busy.current = false; setPending(null); }
    }
  };

  const previewMarks = React.useMemo(() => {
    if (!previewFile) return [];
    const comments = state.currentUser?.role === 'Client' ? getClientVisibleComments(task.comments, actorId) : task.comments || [];
    // Feedback older than this upload was about an earlier version of the file.
    const since = Date.parse(previewFile.uploadedAt || '') || 0;
    const written = [...comments.map(item => ({ text: item.text, at: item.createdAt })), ...(task.approvalHistory || []).map(item => ({ text: item.note, at: item.createdAt }))]
      .filter(item => !since || !(Date.parse(item.at) < since))
      .sort((left, right) => left.at.localeCompare(right.at));
    return parseFileMarks(previewFile.fileName, [...written.map(item => item.text), draftNote]);
  }, [actorId, draftNote, previewFile, state.currentUser?.role, task.approvalHistory, task.comments]);

  const canConfigure = canManageTaskReview(state.currentUser, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects });
  // Uploads belong to delivery-linked work; ordinary and closed tasks show no
  // upload notice because their outputs are optional.
  if (!files.length && !links.length && !canUpload && !(canConfigure && showReviewSettings) && !task.accountableLeadId) return null;
  return <>{task.accountableLeadId && <p className="text-sm text-muted">{t('Accountable lead')}: <span data-i18n-skip>{state.users.find(user => user.id === task.accountableLeadId)?.name || t('Team member')}</span></p>}{canConfigure && showReviewSettings && <ReviewSettingsDisclosure task={task} />}{canUpload && <section className="space-y-2" aria-label={t('Upload output')}>
    <label className="block text-sm font-semibold text-ink">{t('Upload output')}<input ref={input} type="file" multiple accept={SERVICE_FILE_ACCEPT} disabled={working || state.backend.hasLocalChanges || state.backend.upgradeRequired || state.backend.mode !== 'supabase'}
      onChange={event => void choose(Array.from(event.target.files || []))} className="mt-2 block w-full text-sm text-muted file:mr-3 file:min-h-11 file:rounded-control file:border file:border-line file:bg-inset file:px-3 file:text-ink" /></label>
    <p className="text-xs text-muted">{t(state.backend.mode === 'supabase' ? 'PDF, image or video, up to 50 MB each. These files become task output for review.' : 'Private file uploads require the Supabase backend.')}</p><ContextualTutorialLink tutorialId="upload-deliverables" label={t('Need help uploading deliverables?')} />
    {uploading && <UploadProgress label={progress && progress.total > 1 ? t('ui.uploadingFileOf', progress) : t('Uploading and saving output…')} showLabel />}
    {savedCount > 0 && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{savedCount > 1 ? t('ui.outputFilesSaved', { count: savedCount }) : t('Output file saved for review.')}</p>}
    {removed && <p role="status" className="text-sm text-ink">{t('File removed from this task.')}</p>}
    {refused && <p role="alert" className="text-sm text-red-700 dark:text-red-300"><span data-i18n-skip className="font-semibold break-words">{refused.name}</span>{': '}<SystemMessage message={refused.problem} /></p>}
    {uploadError && <div role="alert" className="space-y-2 text-sm text-red-700 dark:text-red-300"><p><SystemMessage message={uploadError} /></p>{retained.current && <div className="flex flex-wrap gap-2"><button type="button" disabled={working || state.backend.isSaving || state.backend.isPulling} onClick={() => { if (retained.current) void upload(retained.current.files, retained.current.attachment); }} className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line px-3"><Upload aria-hidden="true" className="h-4 w-4" />{t('Retry output save')}</button><button type="button" disabled={working || state.backend.isSaving} onClick={() => void giveUp()} className="inline-flex min-h-11 items-center rounded-control px-3 text-muted hover:text-ink">{t('Cancel upload')}</button></div>}</div>}
  </section>}{files.length > 0 && <section aria-label={t('Output files')} className="space-y-2">
    <h3 className="text-sm font-semibold text-ink">{t('Output files')}</h3>
    {files.map(file => {
      const key = `${file.bucket}:${file.path}`;
      const row = 'flex min-h-11 items-center gap-3 text-left text-sm text-ink hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/35 disabled:opacity-60';
      const details = [file.sizeBytes ? formatFileSize(file.sizeBytes) : '', Date.parse(file.uploadedAt || '') ? formatLocalizedDate(new Date(file.uploadedAt), locale) : ''].filter(Boolean).join(' · ');
      const detailsId = details ? `${listId}-${file.id}` : undefined;
      const name = <span className="min-w-0 flex-1"><span data-i18n-skip className="block break-words [overflow-wrap:anywhere]">{file.fileName}</span>{details && <span id={detailsId} data-i18n-skip className="block text-xs text-muted">{details}</span>}</span>;
      const canRemove = canUpload && task.outputAttachments?.some(item => item.bucket === file.bucket && item.path === file.path);
      const downloadLabel = t(pending === key ? 'Downloading…' : 'Download');
      return <div key={key} className="flex items-stretch overflow-hidden rounded-control border border-line bg-inset">
        {getServiceFilePreviewKind(file) && <button type="button" aria-label={`${file.fileName} ${t('Preview')}`} aria-describedby={detailsId} onClick={() => setPreviewKey(key)} className={`${row} min-w-0 flex-1 px-3 py-2`}>
          <Eye aria-hidden="true" className="h-4 w-4 shrink-0" />{name}<span className="shrink-0 text-xs font-semibold">{t('Preview')}</span>
        </button>}
        {getServiceFilePreviewKind(file)
          ? <button type="button" disabled={pending !== null} aria-busy={pending === key} aria-label={`${file.fileName} ${downloadLabel}`} onClick={() => void download(file)} className={`${row} w-12 shrink-0 justify-center border-l border-line`}><Download aria-hidden="true" className="h-4 w-4" /></button>
          : <button type="button" disabled={pending !== null} aria-busy={pending === key} aria-label={`${file.fileName} ${downloadLabel}`} aria-describedby={detailsId} onClick={() => void download(file)} className={`${row} min-w-0 flex-1 px-3 py-2`}>
            <Download aria-hidden="true" className="h-4 w-4 shrink-0" />{name}<span className="shrink-0 text-xs font-semibold">{downloadLabel}</span>
          </button>}
        {canRemove && <button type="button" disabled={working || state.backend.hasLocalChanges} aria-label={t('ui.removeFile', { name: file.fileName })} onClick={() => { setRemoveError(''); setRemoveTarget(file); }} className={`${row} w-12 shrink-0 justify-center border-l border-line text-muted hover:text-red-700`}><Trash2 aria-hidden="true" className="h-4 w-4" /></button>}
      </div>;
    })}
    {previewFile && <React.Suspense fallback={<DialogSkeleton />}><FilePreview file={previewFile} marks={previewMarks} onMark={onMark} onDownload={() => void download(previewFile)} onClose={() => setPreviewKey(null)} /></React.Suspense>}
    {removeTarget && <ConfirmDialog
      labelledBy={removeTitleId}
      title={t('Remove this file?')}
      description={t('ui.removeFileDetail', { name: removeTarget.fileName })}
      confirmLabel="Remove file"
      error={removeError}
      busy={removing}
      onClose={() => setRemoveTarget(null)}
      onConfirm={remove}
    />}
    {pending && <p role="status" className="text-sm text-muted">{t('Downloading…')}</p>}
    {downloadFailed && <p role="alert" className="text-sm text-red-700">{t('The file could not be downloaded.')}</p>}
  </section>}{links.length > 0 && <section aria-label={t('Review inputs')} className="space-y-2">
    <h3 className="text-sm font-semibold text-ink">{t('Review inputs')}</h3>
    {links.map(link => <a key={`${link.taskId}:${link.url}`} href={safeHttpsUrl(link.url)!} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 rounded-control border border-line bg-inset px-3 py-2 text-sm text-accent hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
      <span data-i18n-skip className="min-w-0 flex-1 break-words">{link.name === 'Output' ? t('Output') : link.name}</span><span className="shrink-0 text-xs font-semibold">{t('Open output')}</span>
    </a>)}
  </section>}</>;
}
