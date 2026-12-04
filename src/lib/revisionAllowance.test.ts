import { describe, expect, it } from 'vitest';
import type { TaskApprovalEvent } from '../types';
import { countClientRevisions, getRevisionAllowance, normalizeIncludedRevisions } from './revisionAllowance';

const asks = (count: number) => Array.from({ length: count }, (_, index) => ({
  id: `A${index}`, userId: 'client', status: 'Rejected', createdAt: '2026-12-01T00:00:00.000Z',
}) as TaskApprovalEvent);

const projects = [{ id: 'p1', includedRevisions: 2 }, { id: 'p2' }];

describe('revision allowance', () => {
  it('reports usage against the project allowance', () => {
    expect(getRevisionAllowance({ projectId: 'p1', approvalHistory: asks(1) }, projects)).toEqual({ used: 1, included: 2, remaining: 1, over: false });
    expect(getRevisionAllowance({ projectId: 'p1', approvalHistory: asks(2) }, projects)).toEqual({ used: 2, included: 2, remaining: 0, over: false });
    expect(getRevisionAllowance({ projectId: 'p1', approvalHistory: asks(3) }, projects)).toEqual({ used: 3, included: 2, remaining: 0, over: true });
  });
  it('reports usage only without an allowance', () => {
    expect(getRevisionAllowance({ projectId: 'p2', approvalHistory: asks(4) }, projects)).toEqual({ used: 4, over: false });
    expect(getRevisionAllowance({ approvalHistory: asks(1) }, projects)).toEqual({ used: 1, over: false });
  });
  it('treats an allowance of zero as no included revisions', () => {
    expect(getRevisionAllowance({ projectId: 'z', approvalHistory: asks(1) }, [{ id: 'z', includedRevisions: 0 }])).toMatchObject({ included: 0, over: true });
  });
  it('counts only the rounds the client asked for', () => {
    const history = [...asks(1), { id: 'ok', userId: 'client', status: 'Approved', createdAt: '2026-12-02T00:00:00.000Z' } as TaskApprovalEvent];
    expect(countClientRevisions({ approvalHistory: history })).toBe(1);
    expect(countClientRevisions({})).toBe(0);
    // Internal rounds raise revisionCount but leave the client's allowance alone.
    const task = { projectId: 'p1', revisionCount: 3, approvalHistory: history };
    expect(getRevisionAllowance(task, projects)).toEqual({ used: 1, included: 2, remaining: 1, over: false });
  });
  it('normalizes the allowance input', () => {
    expect(normalizeIncludedRevisions('3')).toBe(3);
    expect(normalizeIncludedRevisions(2.9)).toBe(2);
    expect(normalizeIncludedRevisions(99)).toBe(20);
    expect(normalizeIncludedRevisions(-1)).toBeUndefined();
    expect(normalizeIncludedRevisions('')).toBeUndefined();
    expect(normalizeIncludedRevisions('abc')).toBeUndefined();
  });
});
