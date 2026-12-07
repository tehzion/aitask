import { describe, expect, it } from 'vitest';
import type { Project, Task, User } from '../types';
import { getReviewHolders } from './reviewHolders';

const boss = { id: 'boss', name: 'Boss Koo', role: 'Project Manager', department: 'Management', departments: ['Management'], isSuperAdmin: true } as User;
const pm = { id: 'pm', name: 'PM Ting', role: 'Project Manager', department: 'Management', departments: ['Management'] } as User;
const staff = { id: 'staff', name: 'Staff Gan', role: 'Staff', department: 'Designer', departments: ['Designer'] } as User;
const project = { id: 'p1', clientName: 'Acme', projectName: 'Launch', projectManagerIds: ['pm'], status: 'Active' } as Project;
const waiting = (id: string, requested: string, extra: Partial<Task> = {}) => ({
  id, title: id, clientName: 'Acme', projectId: 'p1', department: 'Designer', assignedTo: 'staff', createdBy: 'pm', status: 'Waiting Approval',
  isCompleted: false, visibility: 'internal', workState: { reviewRequestedBy: 'staff', reviewRequestedAt: requested }, ...extra,
} as Task);

describe('review holders', () => {
  it('groups waiting reviews by who can approve them, leaving Boss Koo out', () => {
    const now = new Date('2026-12-07T09:00:00');
    const holders = getReviewHolders([
      waiting('a', '2026-12-06T09:00:00Z'),
      waiting('b', '2026-11-25T09:00:00Z'),
      waiting('c', '2026-12-03T09:00:00Z'),
      { ...waiting('done', '2026-11-01T09:00:00Z'), status: 'Completed', isCompleted: true } as Task,
    ], [boss, pm, staff], [], { projects: [project], users: [boss, pm, staff] }, now);
    expect(holders.map(holder => holder.reviewer?.id)).not.toContain('boss');
    const pmRow = holders.find(holder => holder.reviewer?.id === 'pm');
    expect(pmRow).toMatchObject({ waiting: 3, oldestDays: 12, medianDays: 4, stale: 1 });
  });
});
