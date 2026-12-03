import { isBefore } from 'date-fns/isBefore';
import { isSameDay } from 'date-fns/isSameDay';
import { startOfDay } from 'date-fns/startOfDay';
import type { ClientProfile, Task } from '../types';
import { getClientKey } from './access';
import { isTaskCompleted } from './taskCompletion';
import { parseDateOnlyLocal } from './utils';

export type CalendarFilter = 'all' | 'open' | 'due-today' | 'overdue' | 'completed' | 'no-due-date';

export const getCalendarCompanies = (tasks: Task[], clients: ClientProfile[]) => {
  const clientsById = new Map(clients.map(client => [client.id, client]));
  const idsByName = new Map<string, Set<string>>();
  const recordCompany = (id: string, name: string) => {
    const nameKey = getClientKey(name);
    if (!nameKey) return;
    const ids = idsByName.get(nameKey) ?? new Set<string>();
    ids.add(id);
    idsByName.set(nameKey, ids);
  };
  clients.forEach(client => recordCompany(client.id, client.clientName));
  tasks.forEach(task => {
    if (task.clientId) recordCompany(task.clientId, task.clientName);
  });

  const names = new Map<string, string>();
  const keyByTaskId = new Map<string, string>();
  for (const task of tasks) {
    const nameKey = getClientKey(task.clientName);
    const ids = idsByName.get(nameKey);
    const id = task.clientId || (ids?.size === 1 ? ids.values().next().value : undefined);
    if (!id && !nameKey) continue;
    const key = id ? `id:${id}` : `name:${nameKey}`;
    names.set(key, (id && clientsById.get(id)?.clientName) || names.get(key) || task.clientName);
    keyByTaskId.set(task.id, key);
  }
  return { names, keyByTaskId };
};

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

/** Cancelled work is left off the calendar so it does not crowd live work. */
export const getCalendarTasks = (tasks: Task[]) => tasks.filter(task => task.status !== 'Cancelled');
