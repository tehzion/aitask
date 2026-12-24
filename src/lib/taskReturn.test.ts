import { beforeEach, describe, expect, it } from 'vitest';
import { readTaskReturnTo, recordPageScroll, recordTaskEntry, resetTaskEntryForTests, resolveTaskReturnTo, safeWorkspaceReturnPath, takeTaskSpot, taskReturnState } from './taskReturn';

describe('task return path', () => {
  beforeEach(() => resetTaskEntryForTests());

  it('uses the address a link passed along', () => {
    expect(readTaskReturnTo(taskReturnState('/calendar', '?view=week'))).toBe('/calendar?view=week');
    expect(resolveTaskReturnTo(taskReturnState('/calendar'), 't1')).toBe('/calendar');
  });

  it('ignores missing, external and job-list paths', () => {
    expect(readTaskReturnTo(null)).toBeNull();
    expect(readTaskReturnTo({ returnTo: 42 })).toBeNull();
    expect(readTaskReturnTo({ returnTo: 'https://example.com' })).toBeNull();
    expect(readTaskReturnTo({ returnTo: '//example.com' })).toBeNull();
    expect(readTaskReturnTo({ returnTo: '/tasks?taskId=1' })).toBeNull();
  });

  it('returns to the page a task was opened from', () => {
    recordTaskEntry('/notifications', '');
    recordTaskEntry('/tasks', '?taskId=t1');
    expect(resolveTaskReturnTo(null, 't1')).toBe('/notifications');
  });

  it('keeps the origin while filters change on the same task', () => {
    recordTaskEntry('/', '');
    recordTaskEntry('/tasks', '?taskId=t1');
    recordTaskEntry('/tasks', '?taskId=t1&view=board');
    expect(resolveTaskReturnTo(null, 't1')).toBe('/');
  });

  it('stays on the job list for a task opened from inside it', () => {
    recordTaskEntry('/projects', '');
    recordTaskEntry('/tasks', '?client=UrbanEats');
    recordTaskEntry('/tasks', '?client=UrbanEats&taskId=t2');
    expect(resolveTaskReturnTo(null, 't2')).toBeNull();
  });

  it('stays on the job list after switching to another task', () => {
    recordTaskEntry('/calendar', '');
    recordTaskEntry('/tasks', '?taskId=t1');
    recordTaskEntry('/tasks', '?taskId=t3');
    expect(resolveTaskReturnTo(null, 't3')).toBeNull();
  });

  it('stays on the job list when the page was opened directly', () => {
    recordTaskEntry('/tasks', '?taskId=t1');
    expect(resolveTaskReturnTo(null, 't1')).toBeNull();
  });

  it('never returns to sign-in or other pages outside the workspace', () => {
    recordTaskEntry('/tasks', '?taskId=t1');
    recordTaskEntry('/login', '');
    recordTaskEntry('/tasks', '?taskId=t1');
    expect(resolveTaskReturnTo(null, 't1')).toBeNull();
    expect(readTaskReturnTo({ returnTo: '/login?next=1' })).toBeNull();
    expect(readTaskReturnTo({ returnTo: '/account/password' })).toBeNull();
    expect(readTaskReturnTo({ returnTo: '/feedback/results' })).toBeNull();
    expect(readTaskReturnTo({ returnTo: '/loginhelp' })).toBe('/loginhelp');
  });

  it('keeps any workspace page, including a task, as a page to continue to', () => {
    expect(safeWorkspaceReturnPath('/tasks?taskId=t1')).toBe('/tasks?taskId=t1');
    expect(safeWorkspaceReturnPath('/calendar')).toBe('/calendar');
    expect(safeWorkspaceReturnPath('/login')).toBeNull();
    expect(safeWorkspaceReturnPath('https://example.com')).toBeNull();
    expect(safeWorkspaceReturnPath(undefined)).toBeNull();
  });

  it('does not return to a page that redirected to the task', () => {
    recordTaskEntry('/settings', '');
    recordTaskEntry('/tasks', '?taskId=t1', true);
    expect(resolveTaskReturnTo(null, 't1')).toBeNull();
  });

  it('returns to the company page a delivery was opened from', () => {
    recordTaskEntry('/clients/CL-1', '?tab=delivery');
    recordTaskEntry('/clients', '?client=Acme&taskId=t1');
    expect(resolveTaskReturnTo(null, 't1')).toBe('/clients/CL-1?tab=delivery');
  });

  it('gives back the spot on the page once, and only on that page', () => {
    recordTaskEntry('/calendar', '');
    recordPageScroll('/calendar', 640);
    recordTaskEntry('/tasks', '?taskId=t1');
    recordPageScroll('/tasks?taskId=t1', 0);
    expect(takeTaskSpot('/tasks?taskId=t1')).toBeNull();
    recordTaskEntry('/calendar', '');
    expect(takeTaskSpot('/calendar')).toEqual({ taskId: 't1', path: '/calendar', scrollTop: 640 });
    expect(takeTaskSpot('/calendar')).toBeNull();
  });

  it('forgets the spot after going somewhere else', () => {
    recordTaskEntry('/calendar', '');
    recordPageScroll('/calendar', 640);
    recordTaskEntry('/tasks', '?taskId=t1');
    recordTaskEntry('/reports', '');
    recordTaskEntry('/calendar', '');
    expect(takeTaskSpot('/calendar')).toBeNull();
  });
});
