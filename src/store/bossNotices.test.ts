import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project, Task, User } from '../types';
import { resetDateNoticeMerging, useStore } from './index';

const initialState = useStore.getState();

const boss: User = { id: 'boss-n', name: 'Boss Koo', role: 'Project Manager', isSuperAdmin: true, departments: ['Management'], department: 'Management' };
const pm: User = { id: 'pm-n', name: 'PM Ting', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const staff: User = { id: 'staff-n', name: 'Staff Gan', role: 'Staff', departments: ['Designer'], department: 'Designer' };

const project: Project = {
  id: 'project-n', clientName: 'Acme', projectName: 'Acme Social', projectManagerIds: [pm.id], createdBy: pm.id,
  status: 'Active', startDate: '2026-11-01', deadline: '2026-12-31', milestones: [],
} as unknown as Project;

const task = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-n', clientName: 'Acme', projectId: project.id, projectName: project.projectName, serviceType: 'Design', title: 'Poster', description: '',
  department: 'Designer', assignedTo: staff.id, assignedBy: pm.id, createdBy: pm.id, startDate: '2026-12-01', dueDate: '2026-12-10',
  priority: 'Medium', status: 'In Progress', completionPercentage: 40, isCompleted: false, revisionCount: 0, clientApprovalStatus: 'Pending',
  isRecurring: false, recurrenceFrequency: 'None', visibility: 'internal', ...overrides,
});

const titlesFor = (userId: string) => useStore.getState().notifications.filter(item => item.targetUserId === userId).map(item => item.title);

describe('Boss Koo hears about outcomes, not every routine edit', () => {
  const seed = (item: Task) => useStore.setState({
    ...initialState,
    currentUser: pm,
    users: [boss, pm, staff],
    clients: [{ id: 'client-n', clientName: 'Acme', createdBy: pm.id, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }],
    projects: [project],
    tasks: [item],
    notifications: [],
    rolePermissions: [],
    backend: { ...initialState.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
  }, true);
  beforeEach(() => { resetDateNoticeMerging(); seed(task()); });
  afterEach(() => useStore.setState(initialState, true));

  it('keeps a PM date change on someone else\'s work away from Boss Koo', () => {
    expect(useStore.getState().updateTask('task-n', { dueDate: '2026-12-12' }).ok).toBe(true);
    expect(titlesFor(staff.id)).toContain('Task Dates Updated');
    expect(titlesFor(boss.id)).not.toContain('Task Dates Updated');
  });

  it('still tells Boss Koo about date changes on work Boss Koo assigned', () => {
    seed(task({ assignedBy: boss.id, createdBy: boss.id }));
    expect(useStore.getState().updateTask('task-n', { dueDate: '2026-12-12' }).ok).toBe(true);
    expect(titlesFor(boss.id)).toContain('Task Dates Updated');
  });

  it('sends one dates notice when the start and due dates are saved one after the other', () => {
    expect(useStore.getState().updateTask('task-n', { startDate: '2026-12-02' }).ok).toBe(true);
    expect(useStore.getState().updateTask('task-n', { dueDate: '2026-12-12' }).ok).toBe(true);
    expect(titlesFor(staff.id).filter(title => title === 'Task Dates Updated')).toHaveLength(1);
  });

  it('tells Boss Koo when work is completed', () => {
    seed(task({ status: 'Approved', completionPercentage: 80 }));
    expect(useStore.getState().updateTaskStatus('task-n', 'Completed').ok).toBe(true);
    expect(titlesFor(boss.id)).toContain('Task Status Updated');
  });
});
