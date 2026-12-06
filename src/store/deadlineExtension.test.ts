import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Task, User } from '../types';
import { useStore } from './index';

const initialState = useStore.getState();

const pm: User = { id: 'pm-ext', name: 'PM Ext', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const staff: User = { id: 'staff-ext', name: 'Staff Ext', role: 'Staff', departments: ['Designer'], department: 'Designer' };
const client: User = { id: 'client-ext', name: 'Acme Buyer', role: 'Client', companyName: 'Acme', department: 'Client', departments: ['Client'] };

const task: Task = {
  id: 'task-ext', clientName: 'Acme', serviceType: 'Design', title: 'Poster', description: '', department: 'Designer',
  assignedTo: staff.id, createdBy: pm.id, startDate: '2026-12-01', dueDate: '2026-12-10', priority: 'Medium', status: 'In Progress',
  completionPercentage: 40, isCompleted: false, revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false,
  recurrenceFrequency: 'None', visibility: 'client-visible',
};

const current = () => useStore.getState().tasks.find(item => item.id === task.id)!;

describe('asking the client for more time', () => {
  beforeEach(() => {
    useStore.setState({
      ...initialState,
      currentUser: pm,
      users: [pm, staff, client],
      clients: [{ id: 'client-acme', clientName: 'Acme', createdBy: pm.id, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }],
      projects: [],
      tasks: [{ ...task }],
      notifications: [],
      rolePermissions: [],
      backend: { ...initialState.backend, mode: 'local', status: 'local', hasLocalChanges: false, pendingMutations: 0 },
    }, true);
  });
  afterEach(() => useStore.setState(initialState, true));

  it('records a pending request, tells the client, and leaves the date until they answer', () => {
    expect(useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', 'Waiting for the product photos')).toEqual({ ok: true });
    expect(current().dueDate).toBe('2026-12-10');
    expect(current().extensionRequest).toMatchObject({ status: 'pending', proposedDueDate: '2026-12-15', fromDueDate: '2026-12-10', requestedBy: pm.id });
    expect(useStore.getState().notifications.filter(item => item.targetClient === 'Acme').map(item => item.title)).toEqual(['New date requested']);
    // Only one open request at a time.
    expect(useStore.getState().requestDeadlineExtension(task.id, '2026-12-20', 'More').ok).toBe(false);
  });

  it('is not offered when the company has no client account to answer it', () => {
    useStore.setState({ users: [pm, staff] });
    const result = useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', 'Waiting for the product photos');
    expect(result.ok).toBe(false);
    expect(current().extensionRequest).toBeUndefined();
    expect(useStore.getState().notifications).toEqual([]);
  });

  it('rejects an earlier date, a missing reason, and Staff', () => {
    expect(useStore.getState().requestDeadlineExtension(task.id, '2026-12-09', 'Earlier').ok).toBe(false);
    expect(useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', '  ').ok).toBe(false);
    useStore.setState({ currentUser: staff });
    expect(useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', 'Need time').ok).toBe(false);
  });

  it('moves the date with the reason when the client accepts, and tells the PM', async () => {
    useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', 'Waiting for the product photos');
    useStore.setState({ currentUser: client, notifications: [] });
    expect(await useStore.getState().decideDeadlineExtension(task.id, true)).toEqual({ ok: true });
    expect(current().dueDate).toBe('2026-12-15');
    expect(current().dateChange).toMatchObject({ from: '2026-12-10', reason: 'Waiting for the product photos' });
    expect(current().extensionRequest?.status).toBe('accepted');
    expect(useStore.getState().notifications.map(item => [item.targetUserId, item.title])).toEqual([[pm.id, 'New date accepted']]);
    expect((await useStore.getState().decideDeadlineExtension(task.id, true)).ok).toBe(false);
  });

  it('keeps the date when the client declines', async () => {
    useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', 'Waiting for the product photos');
    useStore.setState({ currentUser: client });
    expect((await useStore.getState().decideDeadlineExtension(task.id, false)).ok).toBe(true);
    expect(current().dueDate).toBe('2026-12-10');
    expect(current().extensionRequest?.status).toBe('declined');
  });

  it('lets the PM withdraw an unanswered request; a teammate cannot answer for the client', async () => {
    useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', 'Waiting for the product photos');
    expect((await useStore.getState().decideDeadlineExtension(task.id, true)).ok).toBe(false);
    expect(useStore.getState().withdrawDeadlineExtension(task.id).ok).toBe(true);
    expect(current().extensionRequest).toBeUndefined();
  });

  it('drops an unanswered request when the PM sets the date directly', async () => {
    useStore.getState().requestDeadlineExtension(task.id, '2026-12-15', 'Waiting for the product photos');
    expect(useStore.getState().updateTaskDueDate(task.id, '2026-12-20').ok).toBe(true);
    expect(current().dueDate).toBe('2026-12-20');
    expect(current().extensionRequest).toBeUndefined();
  });
});
