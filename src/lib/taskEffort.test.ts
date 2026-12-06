import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { summarizeEffort } from './taskEffort';
import { getTeamWorkloadSummaries } from './taskReporting';

const task = (id: string, extra: Partial<Task>) => ({ id, status: 'In Progress', isCompleted: false, assignedTo: 'gan', dueDate: '', ...extra } as Task);

describe('effort', () => {
  it('adds up open, sized work and counts unsized work apart', () => {
    expect(summarizeEffort([
      task('a', { effort: 'S' }), task('b', { effort: 'L' }), task('c', {}),
      task('done', { effort: 'L', status: 'Completed', isCompleted: true }),
      task('cancelled', { effort: 'M', status: 'Cancelled' }),
    ])).toEqual({ hours: 9, unsized: 1 });
  });

  it('feeds the team workload', () => {
    const member = { id: 'gan', name: 'Gan', role: 'Staff', department: 'Designer', departments: ['Designer'] } as never;
    const [row] = getTeamWorkloadSummaries([task('a', { effort: 'M' }), task('b', {})], [member], 'overall', new Date(2026, 11, 7));
    expect(row).toMatchObject({ open: 2, effortHours: 4, unsizedOpen: 1 });
  });
});
