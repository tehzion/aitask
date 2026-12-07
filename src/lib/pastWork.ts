import type { Project, ProjectLifecycleStatus, Task, User } from '../types';
import { getTaskDeliveredAt, isTaskCompleted, isTaskOpen } from './taskCompletion';
import { canManageProjectLifecycle, projectStatus } from './projectManagement';

const DAY = 24 * 60 * 60 * 1000;

export type PastWorkPeriod = 'all' | 'quarter' | 'year';
export const PAST_WORK_PERIODS: PastWorkPeriod[] = ['all', 'quarter', 'year'];

export interface PastProject {
  id: string;
  name: string;
  clientName: string;
  /** The project record, when it is in scope; lifecycle actions need it. */
  project?: Project;
  /** Active here means every task is finished but nobody has completed or closed the project. */
  status: ProjectLifecycleStatus;
  tasks: Task[];
  finished: number;
  cancelled: number;
  /** Newest completion time among its tasks, when known. */
  lastFinishedAt?: string;
  /** Finished tasks with a due date, and how many were handed in by it. */
  withDueDate: number;
  onTime: number;
  ratingAverage?: number;
  ratingCount: number;
}

const finishedTime = (task: Task) => Date.parse(task.completedAt || task.updatedAt || '');
/** Milliseconds, or 0 when unknown, so undated items sort last instead of breaking the order. */
const timeOrZero = (value?: string) => Date.parse(value || '') || 0;

/** Whether a finished task was handed in by the end of its due day (undefined without a due date). */
export const wasDeliveredOnTime = (task: Task): boolean | undefined => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(task.dueDate || '');
  const delivered = Date.parse(getTaskDeliveredAt(task) || '');
  if (!match || !Number.isFinite(delivered) || !isTaskCompleted(task)) return undefined;
  return delivered <= new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999).getTime();
};

/**
 * Finished projects for a PM to look back on: projects marked completed or closed, or
 * whose work is all finished or cancelled with at least one finished task.
 * Projects with open work stay in the other tabs. Newest finished first.
 */
export const buildPastProjects = (tasks: readonly Task[], projects: readonly Project[]): PastProject[] => {
  const byProject = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.projectId) continue;
    byProject.set(task.projectId, [...(byProject.get(task.projectId) || []), task]);
  }
  const rows: PastProject[] = [];
  for (const [projectId, list] of byProject) {
    const project = projects.find(item => item.id === projectId);
    const status: ProjectLifecycleStatus = project ? projectStatus(project) : 'Active';
    const closed = status === 'Closed' || status === 'Completed';
    const finishedTasks = list.filter(isTaskCompleted);
    if (!closed && (list.some(isTaskOpen) || finishedTasks.length === 0)) continue;
    const times = finishedTasks.map(finishedTime).filter(Number.isFinite);
    const outcomes = finishedTasks.map(wasDeliveredOnTime).filter((value): value is boolean => value !== undefined);
    const ratings = finishedTasks.flatMap(task => (task.clientRating ? [task.clientRating.stars] : []));
    rows.push({
      id: projectId,
      name: project?.projectName || list[0].projectName || projectId,
      clientName: project?.clientName || list[0].clientName,
      project,
      status,
      tasks: [...list].sort((a, b) => timeOrZero(b.completedAt || b.updatedAt) - timeOrZero(a.completedAt || a.updatedAt) || a.title.localeCompare(b.title)),
      finished: finishedTasks.length,
      cancelled: list.filter(task => task.status === 'Cancelled').length,
      lastFinishedAt: times.length ? new Date(Math.max(...times)).toISOString() : undefined,
      withDueDate: outcomes.length,
      onTime: outcomes.filter(Boolean).length,
      ratingAverage: ratings.length ? Math.round((ratings.reduce((sum, value) => sum + value, 0) / ratings.length) * 10) / 10 : undefined,
      ratingCount: ratings.length,
    });
  }
  return rows.sort((a, b) => timeOrZero(b.lastFinishedAt) - timeOrZero(a.lastFinishedAt) || a.name.localeCompare(b.name));
};

/** Keep projects finished inside the period; "all" keeps everything. */
export const filterPastProjects = (rows: readonly PastProject[], period: PastWorkPeriod, now: Date): PastProject[] => {
  if (period === 'all') return [...rows];
  const since = period === 'quarter' ? now.getTime() - 90 * DAY : new Date(now.getFullYear(), 0, 1).getTime();
  return rows.filter(row => timeOrZero(row.lastFinishedAt) >= since);
};

/** Matches the project, company, a task title or an assignee's name. */
export const searchPastProjects = (rows: readonly PastProject[], query: string, nameOf: (id?: string) => string): PastProject[] => {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter(row => [row.name, row.clientName, ...row.tasks.flatMap(task => [task.title, nameOf(task.assignedTo)])]
    .some(value => (value || '').toLowerCase().includes(needle)));
};

/** Projects whose work is all finished but which are still Active, that this person may mark completed. */
export const projectsReadyToComplete = (rows: readonly PastProject[], actor: User | null | undefined): PastProject[] => (
  rows.filter(row => row.status === 'Active' && row.project && canManageProjectLifecycle(actor, row.project))
);
