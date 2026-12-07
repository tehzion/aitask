import type { TaskStatus, User } from '../types';

const REVIEW_STATUSES: readonly string[] = ['Waiting Approval', 'Approved', 'Completed'];
const WORKING_STATUSES: readonly string[] = ['Pending', 'In Progress', 'Revision'];

/**
 * Status moves Boss Koo should hear about: work finished or cancelled, or sent
 * back after review. Everyday moves (Pending to In Progress, and so on) stay
 * with the people doing the work; Boss Koo sees them on the dashboard instead
 * of as hundreds of notifications. "Approved" is a step on the way to
 * "Completed", which Boss Koo hears about, so it is not repeated.
 */
export const isBossMilestoneStatusMove = (previous: TaskStatus | string, next: TaskStatus | string) => {
  if (previous === next) return false;
  if (next === 'Completed' || next === 'Cancelled') return true;
  return REVIEW_STATUSES.includes(previous) && WORKING_STATUSES.includes(next);
};

/**
 * A move between working statuses (Pending, In Progress, Revision): someone
 * started, paused or picked work back up. Managers see that on their boards;
 * only the person whose task it is hears about it, and only when someone else
 * moved it.
 */
export const isRoutineWorkingMove = (previous: TaskStatus | string, next: TaskStatus | string) => (
  previous !== next && WORKING_STATUSES.includes(previous) && WORKING_STATUSES.includes(next)
);

/**
 * Drops Boss Koo from an oversight notice (dates, instructions, routine
 * progress) unless Boss Koo is personally on the task: created or assigned it,
 * is its contact, works on it, or manages its project.
 */
export const withoutBossOversightNotice = (
  recipientIds: readonly string[],
  users: readonly Pick<User, 'id' | 'isSuperAdmin'>[],
  involvedIds: readonly (string | undefined | null)[] = [],
): string[] => {
  const involved = new Set(involvedIds.filter(Boolean));
  const bosses = new Set(users.filter(user => user.isSuperAdmin && !involved.has(user.id)).map(user => user.id));
  return recipientIds.filter(id => !bosses.has(id));
};

/** Drops Boss Koo from a routine status notice unless the move is a milestone. */
export const withoutRoutineBossNotice = (
  recipientIds: readonly string[],
  users: readonly Pick<User, 'id' | 'isSuperAdmin'>[],
  previous: TaskStatus | string,
  next: TaskStatus | string,
  involvedIds: readonly (string | undefined | null)[] = [],
): string[] => {
  if (isBossMilestoneStatusMove(previous, next)) return [...recipientIds];
  return withoutBossOversightNotice(recipientIds, users, involvedIds);
};

/** A rating this low needs a person to follow up, so it is an action item. */
export const LOW_RATING_STARS = 2;
export const isLowClientRating = (stars: number | undefined) => typeof stars === 'number' && stars >= 1 && stars <= LOW_RATING_STARS;

/** Adds the reason a date moved to the notice, kept short. */
export const dateChangeNoticeMessage = (title: string, actorName: string, reason?: string) => {
  const base = `The start date or due date for "${title}" was updated by ${actorName}.`;
  const clean = reason?.trim();
  return clean ? `${base} Reason: ${clean.length > 200 ? `${clean.slice(0, 199)}…` : clean}` : base;
};
