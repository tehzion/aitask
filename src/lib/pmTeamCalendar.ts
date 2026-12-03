import { addDays } from 'date-fns/addDays';
import { endOfMonth } from 'date-fns/endOfMonth';
import { format } from 'date-fns/format';
import { startOfMonth } from 'date-fns/startOfMonth';
import type { Department, Task, User } from '../types';

/**
 * Team calendar for Project Managers: a PM also sees, read-only, the tasks of
 * the other PMs (for example the operations manager). Only what the calendar
 * draws is shared; projects, plans, notes and files stay private.
 *
 * Mirrors public.aitask_read_pm_team_calendar
 * (supabase/migrations/20261203130000_pm_team_calendar.sql), which serves the
 * live workspace. The local demo uses selectPmTeamCalendarRows instead.
 */
export interface PmTeamCalendarRow {
  id: string;
  title: string;
  startDate: string;
  dueDate: string;
  status: string;
  isCompleted: boolean;
  assignedTo: string;
  secondaryAssigneeId?: string;
  department: string;
  clientId?: string;
  clientName: string;
  /** The other PM this task belongs to. */
  ownerPmId: string;
}

export const PM_TEAM_CALENDAR_MAX_DAYS = 120;

const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

export const canSeePmTeamCalendar = (user: User | null | undefined) => user?.role === 'Project Manager';

/** The month on screen plus the days of the neighbouring months a grid shows. */
export const getPmTeamCalendarRange = (anchor: Date) => ({
  from: format(addDays(startOfMonth(anchor), -7), 'yyyy-MM-dd'),
  to: format(addDays(endOfMonth(anchor), 7), 'yyyy-MM-dd'),
});

const isTeamPm = (user: User, viewerId: string) => (
  user.role === 'Project Manager' && !user.isSuperAdmin && user.id !== viewerId
);

/** The PM a task belongs to: its creator, the one who assigned it, or an assignee. */
export const getPmTeamOwnerId = (task: Pick<Task, 'createdBy' | 'assignedBy' | 'assignedTo' | 'secondaryAssigneeId'>, pmIds: ReadonlySet<string>) => (
  [task.createdBy, task.assignedBy, task.assignedTo, task.secondaryAssigneeId]
    .filter((id): id is string => Boolean(id) && pmIds.has(id as string))
    .sort()[0]
);

const overlaps = (task: Pick<Task, 'startDate' | 'dueDate'>, from: string, to: string) => {
  if (!DATE_PREFIX.test(task.startDate || '')) return false;
  const start = task.startDate.slice(0, 10);
  const end = DATE_PREFIX.test(task.dueDate || '') ? task.dueDate.slice(0, 10) : start;
  return start <= to && end >= from;
};

/** Local-mode equivalent of the server feed, for the demo workspace. */
export const selectPmTeamCalendarRows = (
  viewer: User | null | undefined,
  users: User[],
  tasks: Task[],
  from: string,
  to: string,
): PmTeamCalendarRow[] => {
  if (!viewer || !canSeePmTeamCalendar(viewer)) return [];
  const pmIds = new Set(users.filter(user => isTeamPm(user, viewer.id)).map(user => user.id));
  if (!pmIds.size) return [];
  return tasks
    .filter(task => task.status !== 'Cancelled' && overlaps(task, from, to))
    .map(task => ({ task, ownerPmId: getPmTeamOwnerId(task, pmIds) }))
    .filter((entry): entry is { task: Task; ownerPmId: string } => Boolean(entry.ownerPmId))
    .map(({ task, ownerPmId }) => ({
      id: task.id,
      title: task.title,
      startDate: task.startDate,
      dueDate: task.dueDate || '',
      status: task.status,
      isCompleted: Boolean(task.isCompleted),
      assignedTo: task.assignedTo || '',
      secondaryAssigneeId: task.secondaryAssigneeId || undefined,
      department: task.department || '',
      clientId: task.clientId,
      clientName: task.clientName || '',
      ownerPmId,
    }));
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Keeps only well-formed rows from the server reply. */
export const parsePmTeamCalendarRows = (data: unknown): PmTeamCalendarRow[] => {
  if (!Array.isArray(data)) return [];
  return data.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const id = text(row.id);
    const startDate = text(row.startDate);
    const ownerPmId = text(row.ownerPmId);
    if (!id || !ownerPmId || !DATE_PREFIX.test(startDate)) return [];
    return [{
      id,
      title: text(row.title),
      startDate,
      dueDate: text(row.dueDate),
      status: text(row.status) || 'Pending',
      isCompleted: row.isCompleted === true,
      assignedTo: text(row.assignedTo),
      secondaryAssigneeId: text(row.secondaryAssigneeId) || undefined,
      department: text(row.department),
      clientId: text(row.clientId) || undefined,
      clientName: text(row.clientName),
      ownerPmId,
    }];
  });
};

/** A calendar-only task: enough to draw it, nothing that can be opened or edited. */
export const toPmTeamCalendarTask = (row: PmTeamCalendarRow): Task => ({
  id: row.id,
  title: row.title,
  startDate: row.startDate,
  dueDate: row.dueDate,
  status: row.status,
  isCompleted: row.isCompleted,
  assignedTo: row.assignedTo,
  secondaryAssigneeId: row.secondaryAssigneeId,
  department: row.department as Department,
  clientId: row.clientId,
  clientName: row.clientName,
  serviceType: '',
  description: '',
  createdBy: row.ownerPmId,
  priority: 'Medium',
  completionPercentage: row.isCompleted ? 100 : 0,
  revisionCount: 0,
  clientApprovalStatus: 'Pending',
  isRecurring: false,
});

/** Adds the other PMs' tasks the viewer cannot already see. */
export const mergePmTeamCalendarTasks = (ownTasks: Task[], rows: PmTeamCalendarRow[]) => {
  const ownIds = new Set(ownTasks.map(task => task.id));
  const teamTasks = rows.filter(row => !ownIds.has(row.id)).map(toPmTeamCalendarTask);
  return {
    tasks: teamTasks.length ? [...ownTasks, ...teamTasks] : ownTasks,
    teamOwnerByTaskId: new Map(rows.filter(row => !ownIds.has(row.id)).map(row => [row.id, row.ownerPmId])),
  };
};
