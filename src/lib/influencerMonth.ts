import { endOfMonth } from 'date-fns/endOfMonth';
import { parseISO } from 'date-fns/parseISO';
import { getCalendarTasksInPeriod } from './calendarRanges';
import { isTaskCompleted } from './taskCompletion';
import { getTodayInputDate, parseOptionalDate } from './utils';
import type { Project, Task } from '../types';

export const completionDate = (task: Task) => {
    const completedAt = isTaskCompleted(task) && parseOptionalDate(task.completedAt);
    return completedAt ? getTodayInputDate(completedAt) : undefined;
  };

export function influencerMonthTasks(month: string, projects: Project[], tasks: Task[], projectId?: string | null) {
  const projectsById = new Set(projects.filter(p => p.isInfluencerProject).map(p => p.id));
  const candidates = tasks.filter(task => task.projectId && projectsById.has(task.projectId) && (!projectId || task.projectId === projectId));
  const start = parseISO(`${month}-01`);
  const scheduled = new Set(getCalendarTasksInPeriod(candidates, { start, end: endOfMonth(start) }).map(task => task.id));
  return candidates.filter(task => scheduled.has(task.id) || completionDate(task)?.startsWith(`${month}-`));
}
