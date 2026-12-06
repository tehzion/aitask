import type { Task, TaskEffort } from '../types';
import { isTaskOpen } from './taskCompletion';

export const TASK_EFFORTS: readonly TaskEffort[] = ['S', 'M', 'L'];

export const TASK_EFFORT_LABELS: Record<TaskEffort, string> = {
  S: 'Small (under an hour)',
  M: 'Medium (about half a day)',
  L: 'Large (a day or more)',
};

/** Rough hours behind each size, used to compare load between people. */
export const TASK_EFFORT_HOURS: Record<TaskEffort, number> = { S: 1, M: 4, L: 8 };

export interface EffortLoad {
  /** Estimated hours of open, sized work. */
  hours: number;
  /** Open tasks nobody has sized yet. */
  unsized: number;
}

export const summarizeEffort = (tasks: readonly Task[]): EffortLoad => tasks
  .filter(isTaskOpen)
  .reduce<EffortLoad>((load, task) => task.effort
    ? { ...load, hours: load.hours + TASK_EFFORT_HOURS[task.effort] }
    : { ...load, unsized: load.unsized + 1 }, { hours: 0, unsized: 0 });
