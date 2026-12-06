import { describe, expect, it } from 'vitest';
import type { Deliverable } from '../types';
import { getReadyDeliveries } from './readyToDeliver';
import { CLIENT_REMINDER_TITLE, lastClientReminderAt } from './clientReviewFollowUp';
import { isOpenWithoutDueDate } from './taskReporting';
import type { Task } from '../types';

const deliverable = (id: string, status: Deliverable['status'], updatedAt: string, clientId = 'c1') => ({
  id, status, updatedAt, createdAt: updatedAt, clientId, clientName: clientId, title: id,
} as Deliverable);

describe('ready to deliver', () => {
  const now = new Date('2026-12-07T09:00:00');
  it('lists finished, undelivered work in scope, oldest first', () => {
    const items = getReadyDeliveries([
      deliverable('fresh', 'Ready', '2026-12-07T08:00:00'),
      deliverable('old', 'Ready', '2026-12-01T08:00:00'),
      deliverable('sent', 'Delivered', '2026-11-01T08:00:00'),
      deliverable('other-pm', 'Ready', '2026-11-01T08:00:00', 'c2'),
    ], item => item.clientId === 'c1', now);
    expect(items.map(item => [item.deliverable.id, item.waitingDays])).toEqual([['old', 6], ['fresh', 0]]);
  });
});

describe('client reminders', () => {
  it('finds the latest reminder for one task only', () => {
    const notes = [
      { title: CLIENT_REMINDER_TITLE, createdAt: '2026-12-01T08:00:00Z', targetClient: 'Acme', route: { page: 'tasks', entityId: 't1' } },
      { title: CLIENT_REMINDER_TITLE, createdAt: '2026-12-05T08:00:00Z', targetClient: 'Acme', route: { page: 'tasks', entityId: 't1' } },
      { title: CLIENT_REMINDER_TITLE, createdAt: '2026-12-06T08:00:00Z', targetClient: 'Acme', route: { page: 'tasks', entityId: 't2' } },
      { title: 'Task Completed', createdAt: '2026-12-06T08:00:00Z', targetClient: 'Acme', route: { page: 'tasks', entityId: 't1' } },
    ];
    expect(lastClientReminderAt('t1', notes)).toBe(Date.parse('2026-12-05T08:00:00Z'));
    expect(lastClientReminderAt('t3', notes)).toBeUndefined();
  });
});

describe('work without a due date', () => {
  it('counts open work only', () => {
    const task = (extra: Partial<Task>) => ({ status: 'In Progress', isCompleted: false, dueDate: '', ...extra } as Task);
    expect(isOpenWithoutDueDate(task({}))).toBe(true);
    expect(isOpenWithoutDueDate(task({ dueDate: '2026-12-10' }))).toBe(false);
    expect(isOpenWithoutDueDate(task({ status: 'Cancelled' }))).toBe(false);
    expect(isOpenWithoutDueDate(task({ status: 'Completed', isCompleted: true }))).toBe(false);
  });
});

describe('client reminder in the inbox', () => {
  it('is a review that needs action, even without stored metadata', async () => {
    const { classifyNotification, getNotificationImportance } = await import('../modules/notifications/services/notificationCenter');
    const reminder = { title: CLIENT_REMINDER_TITLE, message: '"Poster" is waiting for your review. Please approve it or ask for changes.', route: { page: 'tasks' as const, entityId: 't1' } };
    expect(classifyNotification(reminder)).toBe('review');
    expect(getNotificationImportance(reminder)).toBe('action');
  });
});
