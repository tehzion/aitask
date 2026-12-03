import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { filterCalendarTasks, filterCalendarTasksByScope, getCalendarOverview, getCalendarScopeOptions, getCalendarTaskSummary, getCalendarTasks } from './calendarMetrics';
import { normalizeCalendarTaskRange } from './calendarRanges';
import { isTaskOverdue } from './taskReporting';

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  clientName: 'Acme',
  serviceType: 'Design',
  title: 'Campaign artwork',
  description: '',
  department: 'Designer',
  assignedTo: 'staff-1',
  createdBy: 'boss-1',
  startDate: '2026-09-14',
  dueDate: '2026-09-19',
  priority: 'Medium',
  status: 'Pending',
  completionPercentage: 0,
  isCompleted: false,
  revisionCount: 0,
  clientApprovalStatus: 'Pending',
  isRecurring: false,
  ...overrides,
});

describe('calendar overview metrics and filters', () => {
  const now = new Date(2026, 8, 19, 12, 0, 0);
  const tasks = [
    makeTask({ id: 'open-today', dueDate: '2026-09-19' }),
    makeTask({ id: 'overdue', dueDate: '2026-09-18', status: 'In Progress' }),
    makeTask({ id: 'completed', dueDate: '2026-09-19', status: 'Completed', isCompleted: true, completionPercentage: 100 }),
    makeTask({ id: 'cancelled', dueDate: '2026-09-18', status: 'Cancelled' }),
    makeTask({ id: 'no-due-date', dueDate: '' }),
  ];

  it('counts visible work using local date boundaries', () => {
    expect(getCalendarOverview(tasks, now)).toEqual({
      total: 5,
      open: 3,
      dueToday: 2,
      overdue: 1,
      completed: 1,
      noDueDate: 1,
    });
    expect(getCalendarTaskSummary(tasks, now)).toEqual({ total: 5, open: 3, completed: 1, overdue: 1 });
  });

  it('filters tasks without including cancelled work in open or overdue views', () => {
    expect(filterCalendarTasks(tasks, 'all', now).map(task => task.id)).toEqual([
      'open-today', 'overdue', 'completed', 'cancelled', 'no-due-date',
    ]);
    expect(filterCalendarTasks(tasks, 'open', now).map(task => task.id)).toEqual(['open-today', 'overdue', 'no-due-date']);
    expect(filterCalendarTasks(tasks, 'due-today', now).map(task => task.id)).toEqual(['open-today', 'completed']);
    expect(filterCalendarTasks(tasks, 'overdue', now).map(task => task.id)).toEqual(['overdue']);
    expect(filterCalendarTasks(tasks, 'completed', now).map(task => task.id)).toEqual(['completed']);
    expect(filterCalendarTasks(tasks, 'no-due-date', now).map(task => task.id)).toEqual(['no-due-date']);
  });

  it('keeps impossible dates undated in Calendar, ranges and dashboard overdue totals', () => {
    const invalid = makeTask({ startDate: '2026-02-01', dueDate: '2026-02-31' });
    expect(getCalendarOverview([invalid], now)).toMatchObject({ overdue: 0, dueToday: 0, noDueDate: 1 });
    expect(filterCalendarTasks([invalid], 'overdue', now)).toEqual([]);
    expect(filterCalendarTasks([invalid], 'no-due-date', now)).toEqual([invalid]);
    expect(isTaskOverdue(invalid, now)).toBe(false);
    expect(normalizeCalendarTaskRange(invalid)).toMatchObject({ endDate: '2026-02-01', hasDueDate: false });
    expect(normalizeCalendarTaskRange({ ...invalid, startDate: '2026-02-31' })).toBeNull();
  });
});

describe('calendar company and staff scope', () => {
  const tasks = [
    makeTask({ id: 'a', clientId: 'C1', clientName: 'Acme', assignedTo: 'u1' }),
    makeTask({ id: 'b', clientId: 'C2', clientName: 'Beta', assignedTo: 'u2' }),
    makeTask({ id: 'c', clientName: 'Gamma ', assignedTo: 'u1' }),
    makeTask({ id: 'd', clientId: 'C1', clientName: 'Acme', assignedTo: 'u2', status: 'Cancelled' }),
  ];

  it('leaves cancelled work off the calendar', () => {
    expect(getCalendarTasks(tasks).map(task => task.id)).toEqual(['a', 'b', 'c']);
  });

  it('narrows to one company, one staff member, or both', () => {
    const live = getCalendarTasks(tasks);
    expect(filterCalendarTasksByScope(live, { company: 'id:C1', staff: '' }).map(task => task.id)).toEqual(['a']);
    expect(filterCalendarTasksByScope(live, { company: '', staff: 'u1' }).map(task => task.id)).toEqual(['a', 'c']);
    expect(filterCalendarTasksByScope(live, { company: 'name:gamma', staff: 'u1' }).map(task => task.id)).toEqual(['c']);
    expect(filterCalendarTasksByScope(live, { company: '', staff: '' })).toHaveLength(3);
  });

  it('lists each company and assignee once, sorted by name', () => {
    const names: Record<string, string> = { u1: 'Winnie', u2: 'Mabel' };
    const options = getCalendarScopeOptions(getCalendarTasks(tasks), id => names[id]);
    expect(options.companies).toEqual([
      { value: 'id:C1', label: 'Acme' },
      { value: 'id:C2', label: 'Beta' },
      { value: 'name:gamma', label: 'Gamma' },
    ]);
    expect(options.staff).toEqual([{ value: 'u2', label: 'Mabel' }, { value: 'u1', label: 'Winnie' }]);
  });
});
