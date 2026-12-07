import type { Task } from '../types';

type CompletionState = Pick<Task, 'isCompleted' | 'status' | 'completedAt'>;

export const isTaskCompleted = (task: Pick<Task, 'isCompleted' | 'status'>) => (
  task.status !== 'Cancelled' && (task.isCompleted || task.status === 'Completed')
);

/**
 * When the work was delivered, for on-time measures: the assignee handing it in
 * for review counts, not the reviewer's later approval. Work completed without
 * a review falls back to its completion time.
 */
export const getTaskDeliveredAt = (task: Pick<Task, 'workState' | 'completedAt'>) => (
  task.workState?.handedInAt || task.workState?.reviewRequestedAt || task.completedAt
);

// Keep this store-level predicate independent of reporting/date-formatting code.
export const isTaskOpen = (task: Pick<Task, 'isCompleted' | 'status'>) => !isTaskCompleted(task) && task.status !== 'Cancelled';

/**
 * Work being reworked after a revision request. `revisionCount` keeps the
 * number of rounds forever, so a task that was revised once and then
 * resubmitted, approved or sent to the client is no longer in revision.
 */
export const isTaskInRevision = (task: Pick<Task, 'isCompleted' | 'status' | 'revisionCount'>) => (
  isTaskOpen(task)
  && (task.status === 'Revision'
    || ((Number(task.revisionCount) || 0) > 0 && (task.status === 'In Progress' || task.status === 'Pending')))
);

export const resolveTaskCompletedAt = (
  task: CompletionState,
  nextIsCompleted: boolean,
  completedAt = new Date().toISOString(),
) => {
  if (!nextIsCompleted) return undefined;
  return isTaskCompleted(task) ? task.completedAt : completedAt;
};

// Acceptance is optional: an assignee who has started the work (In Progress,
// review, revision) is no longer waiting to accept it.
export const isTaskAwaitingAcceptance = (task: Pick<Task, 'isCompleted' | 'status' | 'assignedTo' | 'workState'>) => (
  isTaskOpen(task) && task.status === 'Pending' && Boolean(task.assignedTo) && task.workState?.acceptedBy !== task.assignedTo
);
