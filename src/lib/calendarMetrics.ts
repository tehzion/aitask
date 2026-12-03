import { isBefore } from 'date-fns/isBefore';
import { isSameDay } from 'date-fns/isSameDay';
import { startOfDay } from 'date-fns/startOfDay';
import type { Task } from '../types';
import { isTaskCompleted } from './taskCompletion';
import { parseDateOnlyLocal } from './utils';

export type CalendarFilter = 'all' | 'open' | 'due-today' | 'overdue' | 'completed' | 'no-due-date';

export interface CalendarOverview {
  total: number;
  open: number;
  dueToday: number;
  overdue: number;
  completed: number;
  noDueDate: number;
}

export interface CalendarTaskSummary {
  total: number;
  open: number;
  completed: number;
  overdue: number;
}

export const isCalendarTaskOpen = (task: Task) => !isTaskCompleted(task) && task.status !== 'Cancelled';

const getDueDate = (task: Task) => parseDateOnlyLocal(task.dueDate);

export const getCalendarOverview = (tasks: Task[], now = new Date()): CalendarOverview => {
  const today = startOfDay(now);
  return {
    total: tasks.length,
    open: tasks.filter(isCalendarTaskOpen).length,
    dueToday: tasks.filter(task => {
      const dueDate = getDueDate(task);
      return Boolean(dueDate && isSameDay(dueDate, today));
    }).length,
    overdue: tasks.filter(task => {
      const dueDate = getDueDate(task);
      return Boolean(isCalendarTaskOpen(task) && dueDate && isBefore(dueDate, today));
    }).length,
    completed: tasks.filter(isTaskCompleted).length,
    noDueDate: tasks.filter(task => !getDueDate(task)).length,
  };
};

export const getCalendarTaskSummary = (tasks: Task[], now = new Date()): CalendarTaskSummary => {
  const overview = getCalendarOverview(tasks, now);
  return {
    total: overview.total,
    open: overview.open,
    completed: overview.completed,
    overdue: overview.overdue,
  };
};

export const filterCalendarTasks = (
  tasks: Task[],
  filter: CalendarFilter,
  now = new Date(),
): Task[] => {
  if (filter === 'all') return tasks;
  const today = startOfDay(now);
  return tasks.filter(task => {
    const dueDate = getDueDate(task);
    if (filter === 'open') return isCalendarTaskOpen(task);
    if (filter === 'due-today') return Boolean(dueDate && isSameDay(dueDate, today));
    if (filter === 'overdue') return Boolean(isCalendarTaskOpen(task) && dueDate && isBefore(dueDate, today));
    if (filter === 'completed') return isTaskCompleted(task);
    return !dueDate;
  });
};

/** Who and which company the calendar is narrowed to. Empty means everyone. */
export interface CalendarScope {
  company: string;
  staff: string;
}

export interface CalendarScopeOption {
  value: string;
  label: string;
}

/** Tasks of one company share a key: its id when known, otherwise its name. */
export const getCalendarCompanyKey = (task: Pick<Task, 'clientId' | 'clientName'>) => (
  task.clientId ? `id:${task.clientId}` : `name:${(task.clientName || '').trim().toLowerCase()}`
);

/** Cancelled work is left off the calendar so it does not crowd live work. */
export const getCalendarTasks = (tasks: Task[]) => tasks.filter(task => task.status !== 'Cancelled');

export const filterCalendarTasksByScope = (tasks: Task[], scope: CalendarScope): Task[] => tasks.filter(task => (
  (!scope.company || getCalendarCompanyKey(task) === scope.company)
  && (!scope.staff || task.assignedTo === scope.staff)
));

const byLabel = (left: CalendarScopeOption, right: CalendarScopeOption) => left.label.localeCompare(right.label);

/** Companies and assignees that appear in the tasks this person can see. */
export const getCalendarScopeOptions = (
  tasks: Task[],
  userName: (id: string) => string | undefined,
): { companies: CalendarScopeOption[]; staff: CalendarScopeOption[] } => {
  const companies = new Map<string, string>();
  const staff = new Map<string, string>();
  for (const task of tasks) {
    const name = (task.clientName || '').trim();
    if (name) {
      const key = getCalendarCompanyKey(task);
      if (!companies.has(key)) companies.set(key, name);
    }
    if (task.assignedTo && !staff.has(task.assignedTo)) {
      const label = userName(task.assignedTo);
      if (label) staff.set(task.assignedTo, label);
    }
  }
  return {
    companies: [...companies].map(([value, label]) => ({ value, label })).sort(byLabel),
    staff: [...staff].map(([value, label]) => ({ value, label })).sort(byLabel),
  };
};
