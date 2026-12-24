import type { CustomRole, Task, User } from '../types';
import type { VisibilityScope } from './access';
import { isTaskOpen } from './taskCompletion';
import { canReviewTaskInternally } from './taskWorkflowAccess';
import { parseOptionalDate } from './utils';

const DAY = 24 * 60 * 60 * 1000;

export interface ReviewHolder {
  /** Undefined for reviews nobody but Boss Koo can approve. */
  reviewer?: Pick<User, 'id' | 'name'>;
  waiting: number;
  oldestDays: number;
  medianDays: number;
  /** Waiting more than seven days. */
  stale: number;
}

const reviewAgeDays = (task: Task, now: Date) => {
  const since = parseOptionalDate((task.workState?.reviewRequestedAt || task.updatedAt || '').slice(0, 10));
  return since ? Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY)) : 0;
};

const median = (values: number[]) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

/**
 * Who is holding internal reviews right now and for how long. A task counts for
 * every person who may approve it. Boss Koo can approve anything, so Boss is
 * left out; a review only Boss can approve is grouped as "no reviewer".
 */
export const getReviewHolders = (
  tasks: readonly Task[],
  users: readonly User[],
  roles: CustomRole[] = [],
  scope: VisibilityScope = {},
  now = new Date(),
): ReviewHolder[] => {
  const candidates = users.filter(user => user.role !== 'Client' && !user.isSuperAdmin && !user.directoryOnly && user.hasLogin !== false);
  const ages = new Map<string, number[]>();
  for (const task of tasks) {
    if (task.status !== 'Waiting Approval' || !isTaskOpen(task)) continue;
    // reviewAccess describes the signed-in viewer only, so judge each person on the task itself.
    const neutral = { ...task, reviewAccess: undefined };
    const reviewers = candidates.filter(user => canReviewTaskInternally(user, neutral, roles, scope));
    const age = reviewAgeDays(task, now);
    for (const key of reviewers.length ? reviewers.map(user => user.id) : ['']) {
      ages.set(key, [...(ages.get(key) || []), age]);
    }
  }
  return [...ages.entries()].map(([id, list]) => {
    const user = users.find(item => item.id === id);
    return {
      reviewer: user ? { id: user.id, name: user.name } : undefined,
      waiting: list.length,
      oldestDays: Math.max(...list),
      medianDays: median(list),
      stale: list.filter(days => days >= 7).length,
    };
  }).sort((left, right) => right.oldestDays - left.oldestDays || right.waiting - left.waiting);
};
