import { beforeEach, describe, expect, it } from 'vitest';
import { clearCalendarView, readCalendarView, saveCalendarView, type CalendarView } from './calendarView';
import { invalidateWorkspaceSession } from './workspaceSession';

const store = new Map<string, string>();
const view: CalendarView = { assigneeId: 'staff-1', companyKey: 'c1', companyName: 'Alpha Co', filter: 'overdue', mode: 'week', showTeamTasks: false, showHolidays: true, date: '2027-02-10', selectedDate: '2027-02-11' };

describe('remembered calendar view', () => {
  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); },
    } } });
  });
  it('comes back the same day for the same account', () => {
    saveCalendarView('pm-1', '2026-12-23', view);
    expect(readCalendarView('pm-1', '2026-12-23')).toEqual(view);
    expect(readCalendarView('pm-2', '2026-12-23')).toBeNull();
    expect(readCalendarView(undefined, '2026-12-23')).toBeNull();
  });
  it('keeps the person but not the month on another day', () => {
    saveCalendarView('pm-1', '2026-12-22', view);
    expect(readCalendarView('pm-1', '2026-12-23')).toMatchObject({ assigneeId: 'staff-1', date: '', selectedDate: '' });
  });
  it('is cleared at sign-out and ignores damaged data', () => {
    saveCalendarView('pm-1', '2026-12-23', view);
    invalidateWorkspaceSession();
    expect(readCalendarView('pm-1', '2026-12-23')).toBeNull();
    store.set('aitask:calendar-view:v1', '{broken');
    expect(readCalendarView('pm-1', '2026-12-23')).toBeNull();
    saveCalendarView('pm-1', '2026-12-23', { ...view, date: '2026-99-99', filter: 'nope' as never });
    expect(readCalendarView('pm-1', '2026-12-23')).toMatchObject({ date: '', filter: 'all' });
    clearCalendarView();
    expect(store.size).toBe(0);
  });
});
