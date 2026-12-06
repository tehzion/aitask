import { describe, expect, it } from 'vitest';
import type { Project, Task, User } from '../types';
import { buildPastProjects, filterPastProjects, projectsReadyToComplete, searchPastProjects, wasDeliveredOnTime } from './pastWork';

const task = (id: string, values: Partial<Task>): Task => ({
  id, title: id, clientName: 'Acme', projectId: 'p-done', projectName: 'Done project', status: 'Completed', isCompleted: true,
  revisionCount: 0, assignedTo: 'staff-1', dueDate: '2026-11-10', completedAt: '2026-11-12T09:00:00', ...values,
}) as unknown as Task;
const project = (id: string, values: Partial<Project> = {}): Project => ({ id, projectName: id, clientName: 'Acme', projectManagerIds: ['pm'], ...values }) as unknown as Project;

describe('past work', () => {
  const tasks = [
    task('done-a', { workState: { handedInAt: '2026-11-10T18:00:00' }, clientRating: { stars: 5, ratedBy: 'pm', ratedAt: '' } }),
    task('done-b', { completedAt: '2026-11-20T09:00:00' }),
    task('dropped', { status: 'Cancelled', isCompleted: false, completedAt: undefined }),
    task('open', { projectId: 'p-live', projectName: 'Live project', status: 'In Progress', isCompleted: false, completedAt: undefined }),
    task('live-done', { projectId: 'p-live', projectName: 'Live project' }),
    task('closed-open', { projectId: 'p-closed', projectName: 'Closed project', assignedTo: 'staff-2', status: 'Pending', isCompleted: false, completedAt: undefined, updatedAt: undefined }),
    task('no-project', { projectId: undefined }),
  ];
  const projects = [project('p-done'), project('p-live'), project('p-closed', { status: 'Closed' })];

  it('lists projects with all work finished, and closed projects, but not ones with open work', () => {
    const rows = buildPastProjects(tasks, projects);
    expect(rows.map(row => row.id)).toEqual(['p-done', 'p-closed']);
    expect(rows[0]).toMatchObject({ finished: 2, cancelled: 1, withDueDate: 2, onTime: 1, ratingAverage: 5, status: 'Active', lastFinishedAt: new Date('2026-11-20T09:00:00').toISOString() });
    expect(rows[0].tasks.map(item => item.id)).toEqual(['done-b', 'done-a', 'dropped']);
    expect(rows[1].status).toBe('Closed');
  });

  it('judges on time by the hand-in, not the approval', () => {
    expect(wasDeliveredOnTime(tasks[0])).toBe(true);
    expect(wasDeliveredOnTime(tasks[1])).toBe(false);
    expect(wasDeliveredOnTime(task('undated', { dueDate: '' }))).toBeUndefined();
  });

  it('narrows by period and by search', () => {
    const rows = buildPastProjects(tasks, projects);
    expect(filterPastProjects(rows, 'quarter', new Date('2026-12-07T12:00:00')).map(row => row.id)).toEqual(['p-done']);
    expect(filterPastProjects(rows, 'all', new Date('2026-12-07T12:00:00'))).toHaveLength(2);
    expect(searchPastProjects(rows, 'done-b', () => '').map(row => row.id)).toEqual(['p-done']);
    expect(searchPastProjects(rows, 'mei', id => (id === 'staff-1' ? 'Mei Ling' : '')).map(row => row.id)).toEqual(['p-done']);
  });

  it('offers bulk completion only for finished Active projects the person manages', () => {
    const rows = buildPastProjects(tasks, projects);
    const pm = { id: 'pm', role: 'Project Manager' } as User;
    const otherPm = { id: 'pm-2', role: 'Project Manager' } as User;
    const staff = { id: 'staff-1', role: 'Staff' } as User;
    expect(projectsReadyToComplete(rows, pm).map(row => row.id)).toEqual(['p-done']);
    expect(projectsReadyToComplete(rows, otherPm)).toEqual([]);
    expect(projectsReadyToComplete(rows, staff)).toEqual([]);
    expect(projectsReadyToComplete(rows, null)).toEqual([]);
  });
});
