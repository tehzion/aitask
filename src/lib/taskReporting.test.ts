import { describe, expect, it } from 'vitest';
import type { Task, User } from '../types';
import {
  classifyDueWork,
  isHandedInOnTime,
  getAgencyPulseMetrics,
  getDueWorkPerformance,
  getNeedsAttentionTasks,
  getOperationsPeriod,
  getRecentCompletionTasks,
  getTeamMemberTaskGroups,
  getTeamWorkloadSummaries,
  getDepartmentWorkloadSummaries,
  getTrackedWeeklyCompletions,
  isTaskOverdue,
} from './taskReporting';

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  clientName: 'Acme',
  serviceType: 'Design',
  title: 'Campaign artwork',
  description: '',
  department: 'Designer',
  assignedTo: 'staff-1',
  createdBy: 'admin-1',
  startDate: '2026-07-27',
  dueDate: '2026-07-31',
  priority: 'Medium',
  status: 'Pending',
  completionPercentage: 0,
  isCompleted: false,
  revisionCount: 0,
  clientApprovalStatus: 'Pending',
  isRecurring: false,
  ...overrides,
});

const users: User[] = [
  { id: 'staff-1', name: 'Alex', role: 'Staff', departments: ['Designer'], department: 'Designer' },
  { id: 'staff-2', name: 'Bea', role: 'Staff', departments: ['Video Editor'], department: 'Video Editor' },
  { id: 'client-1', name: 'Client', role: 'Client', departments: ['Client'], department: 'Client', companyName: 'Acme' },
];

describe('Boss operations reporting', () => {
  const now = new Date(2026, 6, 31, 12, 0, 0);

  it('counts multi-department work by task department without duplicating person totals', () => {
    const member: User = { ...users[0], departments: ['Video Shooting', 'Video Editor'] };
    const tasks = [
      makeTask({ id: 'shoot', department: 'Video Shooting' }),
      makeTask({ id: 'edit', department: 'Editor' as Task['department'], dueDate: '2026-07-30' }),
      makeTask({ id: 'design', department: 'Designer', status: 'Waiting Approval' }),
      makeTask({ id: 'done', department: 'Video Editor', status: 'Completed', isCompleted: true, completedAt: now.toISOString() }),
      makeTask({ id: 'unassigned', assignedTo: '' }),
      makeTask({ id: 'hidden-member', assignedTo: 'missing' }),
      makeTask({ id: 'client-task', assignedTo: 'client-1' }),
    ];
    const groups = getDepartmentWorkloadSummaries(tasks, [member, users[2]], 'week', now);
    expect(groups.find(group => group.department === 'Video Shooting')).toMatchObject({ open: 1, overdue: 0 });
    expect(groups.find(group => group.department === 'Video Editor')).toMatchObject({ open: 1, overdue: 1, completedThisWeek: 1 });
    expect(groups.find(group => group.department === 'Designer')).toMatchObject({ open: 1, waitingApproval: 1, members: 1 });
    expect(groups.reduce((sum, group) => sum + group.open, 0)).toBe(3);
    expect(getTeamWorkloadSummaries(tasks, [member], 'week', now)[0].open).toBe(3);
    // A second assignee carries the task too, as /tasks?assignee= shows it.
    const shared = makeTask({ id: 'shared', assignedTo: 'someone-else', secondaryAssigneeId: member.id });
    expect(getTeamWorkloadSummaries([...tasks, shared], [member], 'week', now)[0].open).toBe(4);
    expect(getDepartmentWorkloadSummaries(tasks, [{ ...member, departments: [...member.departments].reverse() }], 'week', now)).toEqual(groups);
  });

  it('keeps overdue links consistent for completed, cancelled, invalid and due-today tasks', () => {
    expect(isTaskOverdue(makeTask({ dueDate: '2026-07-30' }), now)).toBe(true);
    expect(isTaskOverdue(makeTask({ dueDate: '2026-07-31' }), now)).toBe(false);
    expect(isTaskOverdue(makeTask({ dueDate: '2026-07-30', status: 'Completed', isCompleted: false }), now)).toBe(false);
    expect(isTaskOverdue(makeTask({ dueDate: '2026-07-30', status: 'Cancelled' }), now)).toBe(false);
    expect(isTaskOverdue(makeTask({ dueDate: 'invalid' }), now)).toBe(false);
    expect(isTaskOverdue(makeTask({ dueDate: '' }), now)).toBe(false);
  });

  it('builds four weekly due-work cohorts with tracked and open states', () => {
    const weeks = getDueWorkPerformance([
      makeTask({ id: 'on-time', dueDate: '2026-07-31', status: 'Completed', isCompleted: true, completedAt: new Date(2026, 6, 31, 23, 59).toISOString() }),
      makeTask({ id: 'late', dueDate: '2026-07-30', status: 'Completed', isCompleted: true, completedAt: new Date(2026, 7, 1, 0, 1).toISOString() }),
      makeTask({ id: 'open', dueDate: '2026-08-01' }),
      makeTask({ id: 'cancelled', dueDate: '2026-07-31', status: 'Cancelled' }),
      makeTask({ id: 'sunday', dueDate: '2026-08-02' }),
      makeTask({ id: 'no-date', dueDate: '' }),
    ], now);

    expect(weeks).toHaveLength(4);
    expect(weeks[3]).toMatchObject({ onTime: 1, late: 1, upcoming: 2, open: 0, overdue: 0, untracked: 0, tracked: 2, completionRate: 50, isCurrent: true });
    expect(weeks[3].tasks.map(task => task.id)).toEqual(['on-time', 'late', 'open', 'sunday']);
  });

  it('counts work due on a Sunday in the week that just ended and classifies untracked completions separately', () => {
    const untracked = makeTask({ id: 'untracked', dueDate: '2026-07-28', status: 'Completed', isCompleted: true, completedAt: undefined });
    const weeks = getDueWorkPerformance([
      makeTask({ id: 'monday', dueDate: '2026-07-27' }),
      makeTask({ id: 'saturday', dueDate: '2026-08-01' }),
      makeTask({ id: 'sunday', dueDate: '2026-08-02' }),
      makeTask({ id: 'next-monday', dueDate: '2026-08-03' }),
      untracked,
    ], now);

    expect(weeks[3].tasks.map(task => task.id)).toEqual(['monday', 'saturday', 'sunday', 'untracked']);
    expect(weeks[3]).toMatchObject({ upcoming: 2, open: 0, overdue: 1, untracked: 1, tracked: 0, completionRate: 0 });
  });

  it('keeps due-today work separate from upcoming and overdue work', () => {
    const weeks = getDueWorkPerformance([
      makeTask({ id: 'due-today', dueDate: '2026-07-31' }),
      makeTask({ id: 'upcoming', dueDate: '2026-08-01' }),
      makeTask({ id: 'overdue', dueDate: '2026-07-30' }),
    ], now);

    expect(weeks[3]).toMatchObject({ open: 1, upcoming: 1, overdue: 1, tracked: 0 });
  });

  it('uses a Monday-to-Saturday local week and displays the exact range', () => {
    const period = getOperationsPeriod(now);
    expect(period.start.getDay()).toBe(1);
    expect(period.end.getDay()).toBe(6);
    expect(period.label).toBe('27 Jul - 1 Aug 2026');
  });

  it('separates today, week, overdue, and all-time metrics', () => {
    const completedToday = makeTask({
      id: 'completed-today',
      status: 'Completed',
      isCompleted: true,
      completedAt: new Date(2026, 6, 31, 0, 5).toISOString(),
    });
    const completedEarlier = makeTask({
      id: 'completed-earlier',
      dueDate: '2026-07-29',
      status: 'Completed',
      isCompleted: true,
      completedAt: new Date(2026, 6, 28, 23, 55).toISOString(),
    });
    const historical = makeTask({ id: 'historical', status: 'Completed', isCompleted: true, completedAt: undefined });
    const overdue = makeTask({ id: 'overdue', dueDate: '2026-07-26', status: 'In Progress' });
    const waiting = makeTask({ id: 'waiting', dueDate: '', status: 'Waiting Approval' });
    const cancelled = makeTask({ id: 'cancelled', status: 'Cancelled' });
    const metrics = getAgencyPulseMetrics([completedToday, completedEarlier, historical, overdue, waiting, cancelled], now);

    // "Due" counts outstanding work only, so the two tasks due today that were
    // already completed are reported under Completed, not Due.
    expect(metrics.today).toEqual({ completed: 1, due: 0, open: 0 });
    expect(metrics.week.completed).toBe(2);
    expect(metrics.week.overdue).toBe(1);
    expect(metrics.overall).toEqual({ open: 2, inProgress: 1, waitingApproval: 1, completed: 3 });
    expect(metrics.untrackedHistoricalCompletions).toBe(1);
  });

  it('orders overdue tasks before waiting approval and excludes cancelled work', () => {
    const tasks = [
      makeTask({ id: 'waiting', dueDate: '', status: 'Waiting Approval' }),
      makeTask({ id: 'later-overdue', dueDate: '2026-07-20' }),
      makeTask({ id: 'earlier-overdue', dueDate: '2026-07-10' }),
      makeTask({ id: 'cancelled', dueDate: '2026-07-01', status: 'Cancelled' }),
    ];
    expect(getNeedsAttentionTasks(tasks, now).map(task => task.id))
      .toEqual(['earlier-overdue', 'later-overdue', 'waiting']);
  });

  it('counts work overdue earlier this week as well as previous weeks', () => {
    const tasks = [
      makeTask({ id: 'yesterday', dueDate: '2026-07-30' }),
      makeTask({ id: 'monday', dueDate: '2026-07-27' }),
      makeTask({ id: 'last-week', dueDate: '2026-07-24' }),
      makeTask({ id: 'today', dueDate: '2026-07-31' }),
      makeTask({ id: 'future', dueDate: '2026-08-01' }),
      makeTask({ id: 'cancelled', dueDate: '2026-07-30', status: 'Cancelled' }),
      makeTask({ id: 'completed', dueDate: '2026-07-30', status: 'Completed' }),
      makeTask({ id: 'no-deadline', dueDate: '' }),
    ];
    expect(getAgencyPulseMetrics(tasks, now).week.overdue).toBe(3);
    expect(getNeedsAttentionTasks(tasks, now).map(task => task.id)).toEqual(['last-week', 'monday', 'yesterday']);
  });

  it('excludes untracked historical completions from period lists and charts', () => {
    const tracked = makeTask({
      id: 'tracked',
      status: 'Completed',
      isCompleted: true,
      completedAt: new Date(2026, 6, 31, 9, 0).toISOString(),
    });
    const historical = makeTask({ id: 'historical', status: 'Completed', isCompleted: true });

    expect(getRecentCompletionTasks([tracked, historical], 'week', now).map(task => task.id)).toEqual(['tracked']);
    expect(getTrackedWeeklyCompletions([tracked, historical], now, 1)[0]?.completed).toBe(1);
  });

  it('summarizes every internal member without treating clients as team workload', () => {
    const tasks = [
      makeTask({ id: 'today', dueDate: '2026-07-31' }),
      makeTask({ id: 'overdue', dueDate: '2026-07-25', status: 'In Progress' }),
      makeTask({ id: 'review', dueDate: '', status: 'Waiting Approval' }),
      makeTask({
        id: 'completed',
        status: 'Completed',
        isCompleted: true,
        completedAt: new Date(2026, 6, 30, 10, 0).toISOString(),
      }),
    ];

    const summaries = getTeamWorkloadSummaries(tasks, users, 'week', now);

    expect(summaries.map(summary => summary.member.id)).toEqual(['staff-1', 'staff-2']);
    expect(summaries[0]).toMatchObject({
      dueToday: 1,
      dueThisWeek: 1,
      open: 3,
      overdue: 1,
      waitingApproval: 1,
      completedThisWeek: 1,
      periodOpen: 1,
      signal: 'attention',
    });
    expect(summaries[1]).toMatchObject({ open: 0, periodOpen: 0, signal: 'available' });
  });

  it('groups a member task list without duplicating overdue, today, and future work', () => {
    const tasks = [
      makeTask({ id: 'overdue', dueDate: '2026-07-25' }),
      makeTask({ id: 'today', dueDate: '2026-07-31' }),
      makeTask({ id: 'week', dueDate: '2026-08-01' }),
      makeTask({ id: 'later', dueDate: '2026-08-05' }),
      makeTask({ id: 'unscheduled', dueDate: '' }),
      makeTask({
        id: 'completed',
        status: 'Completed',
        isCompleted: true,
        completedAt: new Date(2026, 6, 29, 9, 0).toISOString(),
      }),
      makeTask({ id: 'other-member', assignedTo: 'staff-2' }),
    ];

    const groups = getTeamMemberTaskGroups(tasks, 'staff-1', now);

    expect(groups.overdue.map(task => task.id)).toEqual(['overdue']);
    expect(groups.today.map(task => task.id)).toEqual(['today']);
    expect(groups.thisWeek.map(task => task.id)).toEqual(['week']);
    expect(groups.later.map(task => task.id)).toEqual(['later']);
    expect(groups.noDueDate.map(task => task.id)).toEqual(['unscheduled']);
    expect(groups.completedThisWeek.map(task => task.id)).toEqual(['completed']);
  });
});

describe('work handed in on time', () => {
  const base = { id: 'h', dueDate: '2026-12-01', status: 'Waiting Approval', workState: { reviewRequestedAt: '2026-11-28T03:00:00.000Z' } } as unknown as Task;
  it('is not late while it waits for the reviewer past its due date', () => {
    expect(isHandedInOnTime(base)).toBe(true);
    expect(isHandedInOnTime({ ...base, status: 'Approved' })).toBe(true);
  });
  it('is late when it was handed in after the due date, or not handed in at all', () => {
    expect(isHandedInOnTime({ ...base, workState: { reviewRequestedAt: '2026-12-03T03:00:00.000Z' } } as Task)).toBe(false);
    expect(isHandedInOnTime({ ...base, status: 'In Progress' })).toBe(false);
    expect(isHandedInOnTime({ ...base, workState: {} } as Task)).toBe(false);
  });
});

describe('due work outcome uses the hand-in time', () => {
  const now = new Date(2026, 11, 5, 12, 0);
  it('counts finished work as on time when it was handed in by the due date', () => {
    const task = { id: 'x', dueDate: '2026-12-01', status: 'Completed', isCompleted: true, completedAt: '2026-12-04T03:00:00.000Z', workState: { handedInAt: new Date(2026, 11, 1, 17, 0).toISOString() } } as unknown as Task;
    expect(classifyDueWork(task, now)).toBe('onTime');
    expect(classifyDueWork({ ...task, workState: {} }, now)).toBe('late');
  });
  it('counts work waiting on the reviewer apart from overdue when it was handed in on time', () => {
    const task = { id: 'y', dueDate: '2026-12-01', status: 'Waiting Approval', isCompleted: false, workState: { handedInAt: new Date(2026, 10, 30, 17, 0).toISOString() } } as unknown as Task;
    expect(classifyDueWork(task, now)).toBe('withReviewer');
    expect(isTaskOverdue(task, now)).toBe(false);
    expect(isHandedInOnTime(task)).toBe(true);
    expect(classifyDueWork({ ...task, status: 'In Progress', workState: {} }, now)).toBe('overdue');
  });
});

describe('counts and lists agree', () => {
  const now = new Date(2026, 6, 31, 12);
  const shared = makeTask({ id: 'shared', secondaryAssigneeId: 'staff-2' });

  it('lists a shared task for both people, like the count beside their names', () => {
    const [, second] = getTeamWorkloadSummaries([shared], users, 'week', now);
    expect(second.open).toBe(1);
    expect(getTeamMemberTaskGroups([shared], 'staff-2', now).today.map(task => task.id)).toEqual(['shared']);
  });

  it('counts a shared task once in its department', () => {
    expect(getDepartmentWorkloadSummaries([shared], users, 'week', now).find(group => group.department === 'Designer')).toMatchObject({ open: 1, dueToday: 1 });
  });

  it('marks only the three people with the most overdue work', () => {
    const people = [1, 2, 3, 4, 5].map(id => ({ ...users[0], id: `p${id}` }));
    const tasks = people.flatMap((person, index) => Array.from({ length: index + 1 }, (_, n) => makeTask({ id: `${person.id}-${n}`, assignedTo: person.id, dueDate: '2026-07-20' })));
    const summaries = getTeamWorkloadSummaries(tasks, people, 'week', now);
    expect(summaries.filter(row => row.signal === 'attention').map(row => row.member.id)).toEqual(['p3', 'p4', 'p5']);
    // Late work is never called available: the count is shown instead.
    expect(summaries[0]).toMatchObject({ overdue: 1, signal: 'overdue' });
    expect(summaries.every(row => row.overdue === 0 || !['available', 'balanced'].includes(row.signal))).toBe(true);
  });
});
