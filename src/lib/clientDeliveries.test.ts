import { describe, expect, it } from 'vitest';
import type { Deliverable, Task } from '../types';
import { buildClientDeliveries, findClientDelivery, getClientDeliveryPath } from './clientDeliveries';
import { getClientDeliveryStage, getClientDeliveryStageLabel, getClientFocusTask } from './clientPortal';

const now = new Date(2026, 11, 20, 12);
const step = (id: string, extra: Partial<Task> = {}) => ({
  id, title: `${id} step`, description: `${id} brief`, clientId: 'c', clientName: 'Acme', visibility: 'client-visible', serviceType: 'Video',
  status: 'Pending', isCompleted: false, clientApprovalStatus: 'Pending', startDate: '', dueDate: '', deliverableId: 'reel', updatedAt: '2026-12-01T00:00:00Z', ...extra,
} as Task);
const item = (extra: Partial<Deliverable> = {}) => ({
  id: 'reel', clientId: 'c', clientName: 'Acme', cycleId: 'dec', title: 'Launch reel', status: 'In Progress', taskIds: [], attachments: [], updatedAt: '2026-12-01T00:00:00Z', ...extra,
} as unknown as Deliverable);
const approved = { status: 'Completed', isCompleted: true, clientApprovalStatus: 'Approved' } as Partial<Task>;

describe('what a client is shown for one deliverable', () => {
  it('is one row with the item\'s name and its last date', () => {
    const rows = buildClientDeliveries([step('script', { ...approved, dueDate: '2026-12-10' }), step('edit', { status: 'In Progress', dueDate: '2026-12-22' }), step('post', { dueDate: '2026-12-28' })], [item()], now);
    expect(rows.map(row => [row.title, row.id, row.dueDate, getClientDeliveryStage(row, now)])).toEqual([['Launch reel', 'edit', '2026-12-28', 'in_delivery']]);
    // The brief of an internal step does not describe the finished item.
    expect(rows[0].description).toBe('');
  });

  it('puts a request for the client\'s answer first and opens the step it is about', () => {
    const rows = buildClientDeliveries([
      step('edit', { status: 'In Progress', dueDate: '2026-12-15' }), step('script', { status: 'Approved', dueDate: '2026-12-24' }), step('post', { dueDate: '2026-12-28' }),
      step('other', { deliverableId: undefined, status: 'In Progress', dueDate: '2026-12-21' }),
    ], [item()], now);
    expect(rows).toHaveLength(2);
    const focus = getClientFocusTask(rows, now)!;
    expect([focus.title, focus.id, focus.description, getClientDeliveryStage(focus, now)]).toEqual(['Launch reel', 'script', 'script brief', 'needs_review']);
  });

  it('still asks for an answer when the team already marked the item done', () => {
    const [row] = buildClientDeliveries([step('script', { status: 'Approved' })], [item({ status: 'Ready' })], now);
    expect(getClientDeliveryStage(row, now)).toBe('needs_review');
  });

  it('is finished when the item is, not when one step is', () => {
    const steps = [step('script', approved), step('post', { ...approved, completedAt: '2026-12-12T00:00:00Z' })];
    const [open] = buildClientDeliveries(steps, [item()], now);
    // Work the client cannot see is still going on, with no date left to promise.
    expect([getClientDeliveryStage(open, now), open.dueDate, open.progress]).toEqual(['in_delivery', '', 99]);
    const [ready] = buildClientDeliveries(steps, [item({ status: 'Ready' })], now);
    expect([getClientDeliveryStage(ready, now), getClientDeliveryStageLabel(ready, now), ready.completedAt]).toEqual(['delivered', 'Done', '2026-12-12T00:00:00Z']);
    const [delivered] = buildClientDeliveries(steps, [item({ status: 'Delivered', deliveredAt: '2026-12-14T00:00:00Z' })], now);
    expect([getClientDeliveryStageLabel(delivered, now), delivered.completedAt]).toEqual(['Delivered', '2026-12-14T00:00:00Z']);
  });

  it('opens from a link to any of its steps, also a cancelled one', () => {
    const rows = buildClientDeliveries([step('script', approved), step('extra', { status: 'Cancelled' }), step('post', { dueDate: '2026-12-28' })], [item()], now);
    for (const id of ['script', 'extra', 'post']) expect(findClientDelivery(rows, id)?.title).toBe('Launch reel');
    expect(findClientDelivery(rows, 'missing')).toBeUndefined();
    expect(getClientDeliveryPath(rows[0])).toBe('/tasks?taskId=post');
  });

  it('keeps work outside a deliverable, and steps whose deliverable is not known', () => {
    const rows = buildClientDeliveries([step('banner', { deliverableId: undefined }), step('lost', { deliverableId: 'gone' })], [], now);
    expect(rows.map(row => row.title)).toEqual(['banner step', 'lost step']);
  });

  it('links steps the way the live portal sends them, by the item\'s main task', () => {
    const live = { ...item({ primaryTaskId: 'post' }), taskIds: undefined } as unknown as Deliverable;
    expect(buildClientDeliveries([step('post', { deliverableId: undefined })], [live], now).map(row => row.title)).toEqual(['Launch reel']);
  });

  it('collects the files, comments and answers of every step', () => {
    const file = (path: string) => ({ id: path, bucket: 'b', path, fileName: path }) as never;
    const [row] = buildClientDeliveries([
      step('script', { ...approved, outputAttachments: [file('script.pdf')], comments: [{ id: '2', userId: 'x', text: 'late', createdAt: '2026-12-05' }] as Task['comments'] }),
      step('edit', { status: 'Approved', outputAttachments: [file('video.mp4'), file('script.pdf')], comments: [{ id: '1', userId: 'x', text: 'early', createdAt: '2026-12-02' }] as Task['comments'] }),
    ], [item()], now);
    expect(row.outputAttachments?.map(entry => entry.path)).toEqual(['video.mp4', 'script.pdf']);
    expect(row.comments?.map(entry => entry.text)).toEqual(['early', 'late']);
  });

  it('lists an item nobody shared work for yet on the services page', () => {
    const [row] = buildClientDeliveries([], [item({ status: 'Planned' })], now);
    expect([row.title, getClientDeliveryStage(row, now), getClientDeliveryPath(row)]).toEqual(['Launch reel', 'scheduled', '/clients/c?tab=deliveries&cycleId=dec']);
  });
});
