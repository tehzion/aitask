import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project, Task, User } from '../types';
import { isAwaitingClientReview } from '../lib/clientPortal';
import { useStore } from './index';

const initialState = useStore.getState();

const boss: User = { id: 'boss-r', name: 'Boss Koo', role: 'Project Manager', isSuperAdmin: true, departments: ['Management'], department: 'Management' };
const pm: User = { id: 'pm-r', name: 'PM Ting', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const otherPm: User = { id: 'pm-other', name: 'PM Jing', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const hod: User = { id: 'hod-r', name: 'HOD Mabel', role: 'HOD', departments: ['Designer'], department: 'Designer' };
const staff: User = { id: 'staff-r', name: 'Staff Gan', role: 'Staff', departments: ['Designer'], department: 'Designer' };

const project: Project = {
  id: 'project-r', clientName: 'Acme', projectName: 'Acme Social', projectManagerIds: [pm.id], createdBy: pm.id,
  status: 'Active', startDate: '2026-11-01', deadline: '2026-12-31', milestones: [],
} as unknown as Project;

const delivered = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-r', clientName: 'Acme', projectId: project.id, projectName: project.projectName, serviceType: 'Design', title: 'Poster', description: '',
  department: 'Designer', assignedTo: staff.id, assignedBy: pm.id, createdBy: pm.id, startDate: '2026-12-01', dueDate: '2026-12-10',
  priority: 'Medium', status: 'Completed', isCompleted: true, completedAt: '2026-12-03T00:00:00.000Z', completionPercentage: 100,
  revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false, recurrenceFrequency: 'None', visibility: 'client-visible', ...overrides,
});

const current = () => useStore.getState().tasks[0];

describe('a PM records an approval the client gave outside the app', () => {
  const seed = (task: Task, user: User = pm) => useStore.setState({
    ...initialState,
    currentUser: user,
    users: [boss, pm, otherPm, hod, staff],
    clients: [{ id: 'client-r', clientName: 'Acme', createdBy: pm.id, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }],
    projects: [project],
    tasks: [task],
    notifications: [],
    rolePermissions: [],
    backend: { ...initialState.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
  }, true);
  beforeEach(() => seed(delivered()));
  afterEach(() => useStore.setState(initialState, true));

  it('marks completed work as approved, keeps how it was approved, and tells the assignee', () => {
    expect(isAwaitingClientReview(current())).toBe(true);
    expect(useStore.getState().recordClientApproval('task-r', 'Approved by phone')).toEqual({ ok: true });
    expect(current()).toMatchObject({ clientApprovalStatus: 'Approved', status: 'Completed', isCompleted: true, completedAt: '2026-12-03T00:00:00.000Z' });
    expect(current().approvalHistory).toEqual([expect.objectContaining({ userId: pm.id, status: 'Approved', note: 'Approved by phone', recordedForClient: true })]);
    expect(isAwaitingClientReview(current())).toBe(false);
    expect(useStore.getState().notifications.map(item => [item.targetUserId, item.title])).toEqual([[staff.id, 'Client Approved Task']]);
  });

  it('completes approved work in the same step', () => {
    seed(delivered({ status: 'Approved', isCompleted: false, completedAt: undefined, completionPercentage: 80 }));
    expect(useStore.getState().recordClientApproval('task-r', 'Approved on WhatsApp').ok).toBe(true);
    expect(current()).toMatchObject({ clientApprovalStatus: 'Approved', status: 'Completed', isCompleted: true, completionPercentage: 100 });
    expect(current().completedAt).toBeTruthy();
  });

  it('lets Boss Koo record it too', () => {
    seed(delivered(), boss);
    expect(useStore.getState().recordClientApproval('task-r', 'Approved in the meeting').ok).toBe(true);
  });

  it('needs a note on how the client approved', () => {
    expect(useStore.getState().recordClientApproval('task-r', '   ').ok).toBe(false);
    expect(current().clientApprovalStatus).toBe('Pending');
  });

  it('is refused for HOD, Staff and a PM who does not manage the work', () => {
    for (const user of [hod, staff, otherPm]) {
      seed(delivered(), user);
      expect(useStore.getState().recordClientApproval('task-r', 'Approved by phone').ok).toBe(false);
      expect(current().clientApprovalStatus).toBe('Pending');
    }
  });

  it('is refused for internal work and for work still in progress', () => {
    seed(delivered({ visibility: 'internal' }));
    expect(useStore.getState().recordClientApproval('task-r', 'Approved by phone').ok).toBe(false);
    seed(delivered({ status: 'In Progress', isCompleted: false, completedAt: undefined, completionPercentage: 30 }));
    expect(useStore.getState().recordClientApproval('task-r', 'Approved by phone').ok).toBe(false);
  });
});
