import type { Task } from '../types';
import { isAwaitingClientReview } from './clientPortal';

/** Days a delivery may wait for the client before the PM is nudged to follow up. */
export const CLIENT_REVIEW_FOLLOW_UP_DAYS = 3;

const DAY = 24 * 60 * 60 * 1000;

/** When the delivery was handed to the client: its completion, else its last change. */
export const clientReviewWaitingSince = (task: Task): number | undefined => {
  const moment = Date.parse(task.completedAt || task.updatedAt || '');
  return Number.isFinite(moment) ? moment : undefined;
};

/**
 * Deliveries the client has had for at least `days` days without accepting or
 * asking for changes, oldest first, so the PM can follow up before the server
 * approves them on its own after CLIENT_AUTO_APPROVE_DAYS.
 */
export const getClientReviewFollowUps = (tasks: readonly Task[], now = new Date(), days = CLIENT_REVIEW_FOLLOW_UP_DAYS): Task[] => (
  tasks
    .filter(task => isAwaitingClientReview(task))
    .map(task => ({ task, since: clientReviewWaitingSince(task) }))
    .filter((item): item is { task: Task; since: number } => item.since !== undefined && now.getTime() - item.since >= days * DAY)
    .sort((a, b) => a.since - b.since)
    .map(item => item.task)
);

export const daysWaitingForClient = (task: Task, now = new Date()) => {
  const since = clientReviewWaitingSince(task);
  return since === undefined ? 0 : Math.max(0, Math.floor((now.getTime() - since) / DAY));
};

/**
 * Like a marketplace order, a delivery the client leaves unanswered is
 * approved on its own: the client is warned after the warning days and the
 * server job (private.aitask_auto_approve_silent_deliveries) approves it after
 * CLIENT_AUTO_APPROVE_DAYS. Keep these in step with that job.
 */
export const CLIENT_AUTO_APPROVE_DAYS = 7;
export const CLIENT_AUTO_APPROVE_WARNING_DAYS = 5;

/**
 * When an unanswered delivery will be approved automatically, if it is
 * waiting. A delivery already past the limit is approved on the job's next
 * hourly run, so it shows today rather than a date in the past.
 */
export const clientAutoApproveAt = (task: Task, now = new Date()): Date | undefined => {
  if (!isAwaitingClientReview(task)) return undefined;
  const since = clientReviewWaitingSince(task);
  return since === undefined ? undefined : new Date(Math.max(since + CLIENT_AUTO_APPROVE_DAYS * DAY, now.getTime()));
};

/** A client is reminded about one delivery at most once a day. */
export const CLIENT_REMINDER_COOLDOWN_MS = DAY;
export const CLIENT_REMINDER_TITLE = 'Reminder: review waiting';

export const lastClientReminderAt = (
  taskId: string,
  notifications: readonly { title: string; createdAt: string; targetClient?: string; route?: { page?: string; entityId?: string } }[],
): number | undefined => notifications
  .filter(item => item.title === CLIENT_REMINDER_TITLE && item.targetClient && item.route?.page === 'tasks' && item.route.entityId === taskId)
  .map(item => Date.parse(item.createdAt))
  .filter(Number.isFinite)
  .sort((left, right) => right - left)[0];
