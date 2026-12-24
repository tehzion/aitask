import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Task, User } from '../types';
import { getClientVisibleComments } from '../lib/clientPortal';
import { canMessageClient, isTeamOnlyComment } from '../lib/clientMessages';
import { useStore } from './index';

const initialState = useStore.getState();

const pm: User = { id: 'pm-msg', name: 'PM Msg', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const staff: User = { id: 'staff-msg', name: 'Staff Msg', role: 'Staff', departments: ['Designer'], department: 'Designer' };
const client: User = { id: 'client-msg', name: 'Acme Buyer', role: 'Client', companyName: 'Acme', department: 'Client', departments: ['Client'] };

const task: Task = {
  id: 'task-msg',
  clientName: 'Acme',
  serviceType: 'Design',
  title: 'Poster',
  description: '',
  department: 'Designer',
  assignedTo: staff.id,
  createdBy: pm.id,
  startDate: '2026-12-01',
  dueDate: '2026-12-20',
  priority: 'Medium',
  status: 'In Progress',
  completionPercentage: 40,
  isCompleted: false,
  revisionCount: 0,
  clientApprovalStatus: 'Pending',
  isRecurring: false,
  recurrenceFrequency: 'None',
  visibility: 'client-visible',
};

const comments = () => useStore.getState().tasks.find(item => item.id === task.id)?.comments || [];
const clientNotices = () => useStore.getState().notifications.filter(item => item.targetClient === 'Acme');

describe('team notes and client messages', () => {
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
    }, true);
  });

  afterEach(() => useStore.setState(initialState, true));

  it('keeps a team comment on a client task with the team and does not notify the client', () => {
    expect(useStore.getState().addComment(task.id, 'Use the darker logo').ok).toBe(true);
    expect(comments()[0].visibility).toBe('internal');
    expect(getClientVisibleComments(comments(), client.id)).toEqual([]);
    expect(clientNotices()).toEqual([]);
  });

  it('sends a PM message to the client when chosen', () => {
    expect(useStore.getState().addComment(task.id, 'First draft lands Friday', { audience: 'client' }).ok).toBe(true);
    expect(comments()[0].visibility).toBe('client-visible');
    expect(getClientVisibleComments(comments(), client.id).map(item => item.text)).toEqual(['First draft lands Friday']);
    expect(clientNotices().map(item => item.title)).toEqual(['Team Update']);
  });

  it('does not let Staff message the client', () => {
    useStore.setState({ currentUser: staff });
    expect(canMessageClient(staff, task)).toBe(false);
    expect(useStore.getState().addComment(task.id, 'Hi client', { audience: 'client' }).ok).toBe(false);
    expect(useStore.getState().addComment(task.id, 'Exported the files').ok).toBe(true);
    expect(isTeamOnlyComment(comments()[0])).toBe(true);
    expect(clientNotices()).toEqual([]);
  });

  it('keeps the client feedback visible to the client who wrote it', () => {
    useStore.setState({ currentUser: client });
    expect(useStore.getState().addComment(task.id, 'Looks great').ok).toBe(true);
    expect(comments()[0].visibility).toBe('client-visible');
  });

  it('treats a client message on an internal task as a team note', () => {
    useStore.setState({ tasks: [{ ...task, visibility: 'internal' }] });
    expect(useStore.getState().addComment(task.id, 'Internal only', { audience: 'client' }).ok).toBe(false);
    expect(useStore.getState().addComment(task.id, 'Internal only').ok).toBe(true);
    expect(comments()[0].visibility).toBe('internal');
  });
});
