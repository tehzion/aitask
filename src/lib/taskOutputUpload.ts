import type { AttachmentRef, Task } from '../types';
import { isWorkspaceMutationLocked, useStore } from '../store';
import { BACKEND_UPGRADE_REQUIRED_MESSAGE, loadSecureBackendCapabilities, SECURE_WORKSPACE_ID } from './secureWorkspace';
import { forgetPendingServiceFile, removeServiceFile, trackPendingServiceFile, uploadServiceFile } from './serviceFiles';
import { shouldUseSecureSupabase } from './supabaseClient';
import { userFacingText } from './userFacingMessage';

export const requireReviewRemediation = async () => {
  if (useStore.getState().backend.mode !== 'supabase') return;
  const result = await loadSecureBackendCapabilities();
  if (!result.compatible || !result.capabilities.hodReviewRemediation) throw new Error(BACKEND_UPGRADE_REQUIRED_MESSAGE);
};

export const saveTaskOutputFile = async (task: Task, file: File, isCurrent: () => boolean, retained?: AttachmentRef): Promise<{ ok: boolean; error?: string; attachment?: AttachmentRef }> => {
  await requireReviewRemediation();
  if (!isCurrent()) return { ok: false };
  const actor = useStore.getState().currentUser;
  if (!actor || !task.clientId || !task.serviceCycleId) return { ok: false, error: 'Choose an output file belonging to this task and cycle.' };
  let attachment = retained;
  if (!attachment) {
    const uploaded = await uploadServiceFile({ file, workspaceId: SECURE_WORKSPACE_ID, clientId: task.clientId, cycleId: task.serviceCycleId, userId: actor.id });
    if (!uploaded.ok) return uploaded;
    attachment = uploaded.attachment;
  }
  if (!isCurrent()) return { ok: false, attachment };
  if (retained && useStore.getState().tasks.some(item => item.id === task.id && item.outputAttachments?.some(output => output.path === attachment!.path)) && useStore.getState().backend.hasLocalChanges) {
    const retry = await useStore.getState().retryPendingSave('task.update');
    if (!isCurrent()) return { ok: false, attachment };
    if (!retry.ok) return { ...retry, attachment };
    if (useStore.getState().tasks.some(item => item.id === task.id && item.outputAttachments?.some(output => output.path === attachment!.path))) { forgetPendingServiceFile(attachment); return { ok: true }; }
  }
  const result = await useStore.getState().attachTaskOutput(task.id, attachment);
  if (!result.ok) {
    // A mutation lock or a session change is transient: keep the upload so the
    // caller can retry with the same path instead of deleting a valid object and
    // forcing a full re-upload.
    if (isWorkspaceMutationLocked(useStore.getState())) {
      return { ok: false, error: userFacingText(result.error, 'The change is waiting to be saved.'), attachment };
    }
    const cleanup = await removeServiceFile(attachment);
    return { ok: false, error: userFacingText(result.error, 'The change is waiting to be saved.'), attachment: cleanup.ok ? undefined : attachment };
  }
  const saved = await useStore.getState().commitPendingMutation('task.update');
  if (!isCurrent()) return { ok: false, attachment };
  if (!saved.ok) return { ...saved, attachment };
  if (!useStore.getState().tasks.some(item => item.id === task.id && item.outputAttachments?.some(output => output.path === attachment!.path))) return { ok: false, error: 'The output file has not been confirmed. Retry the save.', attachment };
  forgetPendingServiceFile(attachment);
  return { ok: true };
};

/** Takes a file off the task, then deletes the stored copy if this person uploaded it. */
export const removeTaskOutputFile = async (task: Task, attachment: AttachmentRef, isCurrent: () => boolean): Promise<{ ok: boolean; error?: string }> => {
  await requireReviewRemediation();
  if (!isCurrent()) return { ok: false };
  const actorId = useStore.getState().currentUser?.id;
  const result = await useStore.getState().removeTaskOutput(task.id, attachment);
  if (!result.ok) return { ok: false, error: userFacingText(result.error, 'The change is waiting to be saved.') };
  const saved = await useStore.getState().commitPendingMutation('task.update');
  if (!isCurrent()) return { ok: false };
  if (!saved.ok) return { ok: false, error: userFacingText(saved.error, 'The change is waiting to be saved.') };
  if (useStore.getState().tasks.some(item => item.id === task.id && item.outputAttachments?.some(file => file.path === attachment.path))) return { ok: false, error: 'The file is still on this task. Try removing it again.' };
  // Storage lets only the uploader delete, and keeps a file that other work still
  // uses. If the delete fails, Upload recovery in Settings can finish it later.
  if (shouldUseSecureSupabase() && attachment.uploadedBy === actorId) {
    trackPendingServiceFile(attachment);
    await removeServiceFile(attachment);
  }
  return { ok: true };
};
