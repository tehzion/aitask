import { expect, it } from 'vitest';
import { isReadBackType, storedCopyDiffers } from './savedCopy';

it('treats the same record in another key order as the same', () => {
  expect(storedCopyDiffers('task', { id: 'T-1', output: { a: 1, b: [{ x: 1, y: 2 }] }, note: undefined }, { output: { b: [{ y: 2, x: 1 }], a: 1 }, id: 'T-1' })).toBe(false);
});

it('notices a value the database stamped, changed or removed', () => {
  expect(storedCopyDiffers('task', { id: 'T-1' }, { id: 'T-1', assignedAt: '2026-12-23' })).toBe(true);
  expect(storedCopyDiffers('task', { id: 'T-1', completionPercentage: 50 }, { id: 'T-1', completionPercentage: 80 })).toBe(true);
  expect(storedCopyDiffers('project', { id: 'P-1', note: 'x' }, { id: 'P-1' })).toBe(true);
});

it('ignores save times and fields the app never sends', () => {
  expect(storedCopyDiffers('task', { id: 'T-1', updatedAt: 'a' }, { id: 'T-1', updatedAt: 'b', internalReview: { decisionId: 'D-1' } })).toBe(false);
  expect(storedCopyDiffers('project', { id: 'P-1' }, { id: 'P-1', internalReview: {} })).toBe(true);
});

it('reads back work records only', () => {
  expect(['task', 'project', 'client', 'deliverable'].every(isReadBackType)).toBe(true);
  expect(isReadBackType('notification')).toBe(false);
});
