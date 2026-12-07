import type { Task, TaskExtensionRequest } from '../types';
import { isTaskOpen } from './taskCompletion';

/**
 * Asking the client for more time, the way a marketplace seller asks the
 * buyer: the team proposes a later date with a reason, and the due date only
 * moves when the client accepts.
 */
export const MAX_EXTENSION_REASON_LENGTH = 200;

const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

export const pendingExtension = (task: Pick<Task, 'extensionRequest'>): TaskExtensionRequest | undefined => (
  task.extensionRequest?.status === 'pending' ? task.extensionRequest : undefined
);

/** Why a request cannot be made, or null when it can. */
export const extensionRequestError = (task: Task, proposedDueDate: string, reason: string): string | null => {
  if (!isTaskOpen(task)) return 'Only open work can get a new date.';
  if (!isDay(task.dueDate)) return 'Set a due date before asking the client for more time.';
  if (!isDay(proposedDueDate)) return 'Choose the new date.';
  if (proposedDueDate <= task.dueDate) return 'The new date must be after the current due date.';
  if (!reason.trim()) return 'Tell the client why more time is needed.';
  if ([...reason.trim()].length > MAX_EXTENSION_REASON_LENGTH) return 'Keep the reason to 200 characters or less.';
  if (pendingExtension(task)) return 'The client has not answered the last request yet.';
  return null;
};

export const buildExtensionRequest = (task: Task, proposedDueDate: string, reason: string, userId: string, nowIso: string): TaskExtensionRequest => ({
  proposedDueDate,
  fromDueDate: task.dueDate,
  reason: reason.trim(),
  requestedBy: userId,
  requestedAt: nowIso,
  status: 'pending',
});

/**
 * When the team sets the due date itself, a request the client has not
 * answered no longer matches the date it was made from, so it is dropped.
 */
export const withoutStaleExtension = (task: Pick<Task, 'dueDate' | 'extensionRequest'>, nextDueDate: string | undefined) => (
  pendingExtension(task) && (nextDueDate || '') !== (task.dueDate || '') ? undefined : task.extensionRequest
);

/**
 * The client's answer. Accepting moves the due date and records the move
 * with the team's reason, the same note a direct date change shows.
 * Mirrors public.aitask_client_decide_extension on the server.
 */
export const applyExtensionDecision = (task: Task, accept: boolean, nowIso: string): Task => {
  const request = pendingExtension(task);
  if (!request) return task;
  const decided: TaskExtensionRequest = { ...request, status: accept ? 'accepted' : 'declined', decidedAt: nowIso };
  if (!accept) return { ...task, extensionRequest: decided, updatedAt: nowIso };
  return {
    ...task,
    dueDate: request.proposedDueDate,
    dateChange: { from: task.dueDate, reason: request.reason, changedBy: request.requestedBy, changedAt: nowIso },
    dueReminderSent: false,
    extensionRequest: decided,
    updatedAt: nowIso,
  };
};
