import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Task, User } from '../types';
import { recordTaskWorkTransition } from '../lib/staffWorkflow';
import { useStore } from './index';

const initialState = useStore.getState();

const pm: User = { id: 'pm-d', name: 'PM Dates', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const hod: User = { id: 'hod-d', name: 'HOD Dates', role: 'HOD', departments: ['Designer'], department: 'Designer' };
const staff: User = { id: 'staff-d', name: 'Staff Dates', role: 'Staff', departments: ['Designer'], department: 'Designer' };

const task: Task = {
  id: 'task-d', clientName: 'Acme', serviceType: 'Design', title: 'Poster', description: '', department: 'Designer',
  assignedTo: staff.id, assignedBy: pm.id, createdBy: pm.id, responsibleHodId: hod.id, startDate: '2026-12-01', dueDate: '2026-12-10',
  priority: 'Medium', status: 'In Progress', completionPercentage: 40, isCompleted: false, revisionCount: 0,
  clientApprovalStatus: 'Pending', isRecurring: false, recurrenceFrequency: 'None', visibility: 'internal',
};

const current = () => useStore.getState().tasks[0];

describe('only a PM or HOD changes task dates', () => {
  const seed = (user: User) => useStore.setState({
    ...initialState,
    currentUser: user,
    users: [pm, hod, staff],
    clients: [{ id: 'client-d', clientName: 'Acme', createdBy: pm.id, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }],
    projects: [],
    tasks: [{ ...task }],
    notifications: [],
    rolePermissions: [],
    backend: { ...initialState.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
  }, true);
  beforeEach(() => seed(staff));
  afterEach(() => useStore.setState(initialState, true));

  it('refuses Staff moving the due or start date, but still saves their other edits', () => {
    expect(useStore.getState().updateTaskDueDate(task.id, '2026-12-20')).toEqual({ ok: false, error: 'Only a Project Manager or HOD can change task dates.' });
    expect(useStore.getState().updateTask(task.id, { dueDate: '2026-12-20' }).ok).toBe(false);
    expect(useStore.getState().updateTask(task.id, { startDate: '2026-12-02' }).ok).toBe(false);
    expect(current()).toMatchObject({ startDate: '2026-12-01', dueDate: '2026-12-10' });
    expect(useStore.getState().updateTask(task.id, { startDate: '2026-12-01', dueDate: '2026-12-10', notes: 'Draft shared' }).ok).toBe(true);
    expect(current().notes).toBe('Draft shared');
  });

  it('lets the HOD and the PM move the dates', () => {
    seed(hod);
    expect(useStore.getState().updateTaskDueDate(task.id, '2026-12-12').ok).toBe(true);
    seed(pm);
    expect(useStore.getState().updateTask(task.id, { dueDate: '2026-12-14' }).ok).toBe(true);
    expect(current().dueDate).toBe('2026-12-14');
  });
});

describe('the hand-in time', () => {
  it('is kept after the work is approved and completed', () => {
    const handedIn = recordTaskWorkTransition(task, { ...task, status: 'Waiting Approval' }, staff.id, '2026-12-09T08:00:00.000Z');
    expect(handedIn.workState).toMatchObject({ handedInAt: '2026-12-09T08:00:00.000Z', reviewRequestedAt: '2026-12-09T08:00:00.000Z' });
    const approved = recordTaskWorkTransition(handedIn, { ...handedIn, status: 'Approved' }, pm.id, '2026-12-12T08:00:00.000Z');
    const completed = recordTaskWorkTransition(approved, { ...approved, status: 'Completed', isCompleted: true }, pm.id, '2026-12-13T08:00:00.000Z');
    expect(completed.workState?.handedInAt).toBe('2026-12-09T08:00:00.000Z');
    expect(completed.workState?.reviewRequestedAt).toBeUndefined();
  });

  it('carries over the review time of work handed in before it was recorded', () => {
    const waiting = { ...task, status: 'Waiting Approval' as const, workState: { reviewRequestedBy: staff.id, reviewRequestedAt: '2026-12-08T08:00:00.000Z' } };
    expect(recordTaskWorkTransition(waiting, { ...waiting, status: 'Approved' }, pm.id).workState?.handedInAt).toBe('2026-12-08T08:00:00.000Z');
  });

  it('moves to the latest hand-in after a revision', () => {
    const first = recordTaskWorkTransition(task, { ...task, status: 'Waiting Approval' }, staff.id, '2026-12-05T08:00:00.000Z');
    const revision = recordTaskWorkTransition(first, { ...first, status: 'Revision' }, pm.id, '2026-12-06T08:00:00.000Z');
    const second = recordTaskWorkTransition(revision, { ...revision, status: 'Waiting Approval' }, staff.id, '2026-12-08T08:00:00.000Z');
    expect(second.workState?.handedInAt).toBe('2026-12-08T08:00:00.000Z');
  });
});
