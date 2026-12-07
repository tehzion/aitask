import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Task, User } from '../types';
import { getMentionCandidates, useStore } from './index';

const initialState = useStore.getState();
const boss: User = { id: 'boss-m', name: 'Boss Koo', role: 'Project Manager', departments: ['Management'], department: 'Management', isSuperAdmin: true };
const pm: User = { id: 'pm-m', name: 'PM Ting', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const otherPm: User = { id: 'pm-other', name: 'PM Jing', role: 'Project Manager', departments: ['Management'], department: 'Management' };
const staff: User = { id: 'staff-m', name: 'Staff Gan', role: 'Staff', departments: ['Designer'], department: 'Designer' };
const colleague: User = { id: 'staff-c', name: 'Staff XinDi', role: 'Staff', departments: ['Designer'], department: 'Designer' };

const task: Task = {
  id: 'task-m', clientName: 'Acme', serviceType: 'Design', title: 'Poster', description: '', department: 'Designer',
  assignedTo: staff.id, createdBy: pm.id, assignedBy: pm.id, startDate: '2026-12-01', dueDate: '', priority: 'Medium', status: 'In Progress',
  completionPercentage: 0, isCompleted: false, revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false,
  recurrenceFrequency: 'None', visibility: 'internal',
};

describe('mentions and effort', () => {
  beforeEach(() => {
    useStore.setState({
      ...initialState,
      currentUser: pm,
      users: [boss, pm, otherPm, staff, colleague],
      clients: [{ id: 'client-m', clientName: 'Acme', createdBy: pm.id, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }],
      projects: [],
      tasks: [{ ...task }],
      notifications: [],
      rolePermissions: [],
    }, true);
  });
  afterEach(() => { useStore.setState(initialState, true); });

  it('notifies a mentioned teammate once, and never someone who cannot see the task', () => {
    expect(useStore.getState().addComment(task.id, 'Please check with @Boss Koo and @PM Jing').ok).toBe(true);
    const notices = useStore.getState().notifications;
    // Boss Koo already hears about every comment, so the mention adds no second notice.
    expect(notices.filter(item => item.targetUserId === boss.id)).toHaveLength(1);
    expect(notices.some(item => item.targetUserId === otherPm.id)).toBe(false);
    useStore.setState({ currentUser: boss, notifications: [] });
    expect(useStore.getState().addComment(task.id, 'FYI @PM Ting').ok).toBe(true);
    expect(useStore.getState().notifications.filter(item => item.targetUserId === pm.id).map(item => item.title)).toEqual(['New Comment']);
    useStore.setState({ notifications: [] });
    expect(useStore.getState().addComment(task.id, 'FYI @Staff Gan').ok).toBe(true);
    expect(useStore.getState().notifications.filter(item => item.targetUserId === staff.id)).toHaveLength(1);
  });

  it('reaches a teammate who would not otherwise hear about the comment', () => {
    useStore.setState({ tasks: [{ ...task, secondaryAssigneeId: colleague.id }] });
    expect(useStore.getState().addComment(task.id, '@Staff XinDi can you take the second size?').ok).toBe(true);
    expect(useStore.getState().notifications.filter(item => item.targetUserId === colleague.id).map(item => item.title)).toEqual(['You were mentioned']);
  });

  it('limits Staff mentions to the people the server lets Staff notify', () => {
    useStore.setState({ currentUser: staff });
    const names = getMentionCandidates(useStore.getState(), useStore.getState().tasks[0]).map(item => item.id);
    expect(names).toContain(pm.id);
    expect(names).not.toContain(colleague.id);
  });

  it('sends a Staff or HOD mention as a comment notice the server accepts', () => {
    useStore.setState({ currentUser: staff, tasks: [{ ...task, secondaryAssigneeId: colleague.id }] });
    expect(useStore.getState().addComment(task.id, '@Staff XinDi please check the sizes').ok).toBe(true);
    const notices = useStore.getState().notifications;
    expect(notices.filter(item => item.targetUserId === colleague.id).map(item => item.title)).toEqual(['New Comment']);
    expect(notices.some(item => item.title === 'You were mentioned')).toBe(false);
  });

  it('lets a PM size work and stops Staff from changing it', () => {
    expect(useStore.getState().updateTask(task.id, { effort: 'L' }).ok).toBe(true);
    expect(useStore.getState().tasks[0].effort).toBe('L');
    useStore.setState({ currentUser: staff });
    expect(useStore.getState().updateTask(task.id, { effort: 'S' }).ok).toBe(false);
    expect(useStore.getState().updateTask(task.id, { effort: 'L' }).ok).toBe(true);
  });
});
