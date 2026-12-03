import { describe, expect, it } from 'vitest';
import type { Task, User } from '../types';
import {
  getPmTeamCalendarRange,
  mergePmTeamCalendarTasks,
  parsePmTeamCalendarRows,
  selectPmTeamCalendarRows,
} from './pmTeamCalendar';

const user = (id: string, role: User['role'], extra: Partial<User> = {}) => ({ id, name: id.toUpperCase(), role, ...extra }) as User;

const task = (id: string, extra: Partial<Task> = {}) => ({
  id,
  title: id,
  startDate: '2026-12-05',
  dueDate: '2026-12-06',
  status: 'Pending',
  isCompleted: false,
  assignedTo: 'staff',
  createdBy: 'staff',
  department: 'Operation',
  clientName: 'Client',
  description: 'private notes',
  projectId: 'project-1',
  ...extra,
}) as Task;

const users = [
  user('tt', 'Project Manager'),
  user('jy', 'Project Manager'),
  user('boss', 'Project Manager', { isSuperAdmin: true }),
  user('mabel', 'HOD' as User['role']),
  user('staff', 'Staff'),
];

describe('PM team calendar', () => {
  it('shows a PM the other PMs’ tasks, but not the owner’s own, cancelled ones or other months', () => {
    const rows = selectPmTeamCalendarRows(users[0], users, [
      task('jy-created', { createdBy: 'jy' }),
      task('jy-assigned', { createdBy: 'mabel', assignedBy: 'jy' }),
      task('jy-cancelled', { createdBy: 'jy', status: 'Cancelled' }),
      task('jy-january', { createdBy: 'jy', startDate: '2027-01-20', dueDate: '2027-01-21' }),
      task('jy-spans', { createdBy: 'jy', startDate: '2026-11-01', dueDate: '2026-12-02' }),
      task('jy-second', { createdBy: 'staff', secondaryAssigneeId: 'jy' }),
      task('boss-own', { createdBy: 'boss' }),
      task('tt-own', { createdBy: 'tt' }),
    ], '2026-11-24', '2027-01-07');
    expect(rows.map(row => [row.id, row.ownerPmId])).toEqual([
      ['jy-created', 'jy'],
      ['jy-assigned', 'jy'],
      ['jy-spans', 'jy'],
      ['jy-second', 'jy'],
    ]);
    expect(Object.keys(rows[0])).not.toContain('description');
    expect(Object.keys(rows[0])).not.toContain('projectId');
  });

  it('shows nothing to staff, HODs or clients', () => {
    const tasks = [task('jy-created', { createdBy: 'jy' })];
    for (const viewer of [users[3], users[4], user('client', 'Client')]) {
      expect(selectPmTeamCalendarRows(viewer, users, tasks, '2026-12-01', '2026-12-31')).toEqual([]);
    }
  });

  it('covers the visible month and the days around it', () => {
    expect(getPmTeamCalendarRange(new Date(2026, 11, 15))).toEqual({ from: '2026-11-24', to: '2027-01-07' });
  });

  it('keeps tasks the PM already sees editable and adds only the others', () => {
    const own = [task('shared', { createdBy: 'jy' })];
    const rows = parsePmTeamCalendarRows([
      { id: 'shared', title: 'Shared', startDate: '2026-12-05', ownerPmId: 'jy' },
      { id: 'other', title: 'Other', startDate: '2026-12-07', dueDate: '', status: 'In Progress', ownerPmId: 'jy' },
      { id: 'broken', title: 'No date', startDate: '', ownerPmId: 'jy' },
      null,
    ]);
    const merged = mergePmTeamCalendarTasks(own, rows);
    expect(merged.tasks.map(item => item.id)).toEqual(['shared', 'other']);
    expect([...merged.teamOwnerByTaskId]).toEqual([['other', 'jy']]);
    expect(merged.tasks[1]).toMatchObject({ title: 'Other', status: 'In Progress', description: '', createdBy: 'jy' });
  });

  it('treats a bad server reply as no team tasks', () => {
    expect(parsePmTeamCalendarRows(null)).toEqual([]);
    expect(parsePmTeamCalendarRows({ id: 'x' })).toEqual([]);
  });
});
