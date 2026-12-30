import { getTaskAssigneeIds } from './taskAssignees';
import type { Task } from '../types';
import { getTaskDeliveredAt, isTaskCompleted } from './taskCompletion';

export interface DeliveryMetrics {
  /** Tasks finished inside the period. */
  completed: number;
  /** Finished tasks that had a due date, and how many of those were on or before it. */
  withDueDate: number;
  onTime: number;
  /** Share of finished tasks, 0-100, that went back for at least one revision. */
  revisionRate: number;
  averageRevisions: number;
  /** Median hours from being assigned to accepting the task; undefined when no sample. */
  medianAcceptanceHours?: number;
  ratedCount: number;
  averageRating?: number;
}

export interface PersonDeliveryMetrics extends DeliveryMetrics {
  userId: string;
}

const DAY = 24 * 60 * 60 * 1000;

const median = (values: number[]) => {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** A due date is the last moment of that calendar day (local time). */
const endOfDueDate = (dueDate: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dueDate);
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999).getTime();
};

export const isCompletedInPeriod = (task: Task, now: Date, days: number) => {
  if (!isTaskCompleted(task)) return false;
  const finished = Date.parse(task.completedAt || '');
  return Number.isFinite(finished) && finished <= now.getTime() && finished >= now.getTime() - days * DAY;
};

/**
 * Delivery quality for a set of tasks, Fiverr-style: on-time rate (handed in
 * for review by the end of the due day), revision
 * rate, speed of accepting work and client rating. Meant for coaching, so it
 * only describes finished work in the chosen period.
 */
export const computeDeliveryMetrics = (tasks: readonly Task[], now = new Date(), days = 90, personId?: string): DeliveryMetrics => {
  const finished = tasks.filter(task => isCompletedInPeriod(task, now, days));
  let withDueDate = 0;
  let onTime = 0;
  const acceptance: number[] = [];
  let ratedCount = 0;
  let ratingSum = 0;
  for (const task of finished) {
    const due = task.dueDate ? endOfDueDate(task.dueDate) : undefined;
    if (due !== undefined) {
      withDueDate += 1;
      if (Date.parse(getTaskDeliveredAt(task)!) <= due) onTime += 1;
    }
    const assigned = Date.parse(task.assignedAt || '');
    const accepted = Date.parse(task.workState?.acceptedAt || '');
    // Only the primary assignee owns acceptance. Both receive completion credit.
    if ((!personId || task.assignedTo === personId) && Number.isFinite(assigned) && Number.isFinite(accepted) && accepted >= assigned) acceptance.push((accepted - assigned) / (60 * 60 * 1000));
    if (task.clientRating) { ratedCount += 1; ratingSum += task.clientRating.stars; }
  }
  const revised = finished.filter(task => task.revisionCount > 0).length;
  const revisionTotal = finished.reduce((sum, task) => sum + Math.max(0, task.revisionCount || 0), 0);
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    completed: finished.length,
    withDueDate,
    onTime,
    revisionRate: finished.length ? Math.round((revised / finished.length) * 100) : 0,
    averageRevisions: finished.length ? round(revisionTotal / finished.length) : 0,
    medianAcceptanceHours: (() => { const value = median(acceptance); return value === undefined ? undefined : round(value); })(),
    ratedCount,
    averageRating: ratedCount ? round(ratingSum / ratedCount) : undefined,
  };
};

export const onTimeRate = (metrics: Pick<DeliveryMetrics, 'withDueDate' | 'onTime'>) => (
  metrics.withDueDate ? Math.round((metrics.onTime / metrics.withDueDate) * 100) : undefined
);

/** One row per assignee with finished work in the period, busiest first. */
export const computePersonDeliveryMetrics = (tasks: readonly Task[], now = new Date(), days = 90): PersonDeliveryMetrics[] => {
  const byPerson = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!isCompletedInPeriod(task, now, days)) continue;
    for (const id of new Set(getTaskAssigneeIds(task))) {
      byPerson.set(id, [...(byPerson.get(id) || []), task]);
    }
  }
  return [...byPerson.entries()]
    .map(([userId, list]) => ({ userId, ...computeDeliveryMetrics(list, now, days, userId) }))
    .sort((a, b) => b.completed - a.completed || a.userId.localeCompare(b.userId));
};

/**
 * How many of the most recent finished tasks in a row met their due date.
 * Tasks without a due date are skipped, not counted as misses or hits.
 */
export const onTimeStreak = (tasks: readonly Task[], now = new Date()): number => {
  const finished = tasks
    .filter(task => isTaskCompleted(task) && Number.isFinite(Date.parse(task.completedAt || '')) && Date.parse(task.completedAt!) <= now.getTime() && task.dueDate && endOfDueDate(task.dueDate) !== undefined)
    .sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!));
  let streak = 0;
  for (const task of finished) {
    if (Date.parse(getTaskDeliveredAt(task)!) > endOfDueDate(task.dueDate)!) break;
    streak += 1;
  }
  return streak;
};

export interface WeeklyDeliveryPoint {
  /** Monday of the week, local time. */
  weekStart: Date;
  completed: number;
  withDueDate: number;
  onTime: number;
}

const startOfWeekMonday = (date: Date) => {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day;
};

/**
 * Finished work per week for the last `weeks` weeks (oldest first, current week
 * last), with how many of each week's tasks had a due date and met it. Weeks
 * with nothing finished are kept so the chart shows the gap.
 */
export const computeWeeklyTrend = (tasks: readonly Task[], now = new Date(), weeks = 8): WeeklyDeliveryPoint[] => {
  const current = startOfWeekMonday(now);
  const points = Array.from({ length: weeks }, (_, index) => {
    const weekStart = new Date(current);
    weekStart.setDate(weekStart.getDate() - (weeks - 1 - index) * 7);
    return { weekStart, completed: 0, withDueDate: 0, onTime: 0 };
  });
  for (const task of tasks) {
    if (!isTaskCompleted(task)) continue;
    const finished = Date.parse(task.completedAt || '');
    if (!Number.isFinite(finished) || finished > now.getTime()) continue;
    const week = startOfWeekMonday(new Date(finished));
    const point = points.find(item => item.weekStart.getTime() === week.getTime());
    if (!point) continue;
    point.completed += 1;
    const due = task.dueDate ? endOfDueDate(task.dueDate) : undefined;
    if (due !== undefined) {
      point.withDueDate += 1;
      if (Date.parse(getTaskDeliveredAt(task)!) <= due) point.onTime += 1;
    }
  }
  return points;
};

export interface ClientRatingSummary {
  count: number;
  average?: number;
}

/** All-time satisfaction across rated deliveries. */
export const summarizeClientRatings = (tasks: readonly Task[]): ClientRatingSummary => {
  const stars = tasks.flatMap(task => (task.clientRating ? [task.clientRating.stars] : []));
  if (!stars.length) return { count: 0 };
  return { count: stars.length, average: Math.round((stars.reduce((sum, value) => sum + value, 0) / stars.length) * 10) / 10 };
};
