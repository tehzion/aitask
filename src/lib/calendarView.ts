import type { CalendarFilter } from './calendarMetrics';
import { onWorkspaceSessionInvalidated } from './workspaceSession';

/**
 * What someone was looking at on the calendar, so that opening a task, another
 * page or a refresh brings them back to the same person and month. Kept for
 * this browser tab and one account; cleared at sign-out.
 */
export interface CalendarView {
  assigneeId: string;
  companyKey: string;
  companyName: string;
  filter: CalendarFilter;
  mode: 'month' | 'week';
  showTeamTasks: boolean;
  showHolidays: boolean;
  /** yyyy-MM-dd */
  date: string;
  selectedDate: string;
}

const KEY = 'aitask:calendar-view:v1';
const FILTERS: CalendarFilter[] = ['all', 'open', 'due-today', 'overdue', 'completed', 'no-due-date'];
const text = (value: unknown) => typeof value === 'string' ? value : '';
const day = (value: unknown) => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(text(value)) ? text(value) : '';

export const saveCalendarView = (userId: string, today: string, view: CalendarView) => {
  try { window.sessionStorage.setItem(KEY, JSON.stringify({ ...view, userId, savedOn: today })); } catch { /* storage unavailable */ }
};

/** The saved view, or null. A view from an earlier day opens on today's month. */
export const readCalendarView = (userId: string | undefined, today: string): CalendarView | null => {
  if (!userId) return null;
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(KEY) || 'null') as Record<string, unknown> | null;
    if (!saved || typeof saved !== 'object' || saved.userId !== userId) return null;
    const sameDay = saved.savedOn === today;
    return {
      assigneeId: text(saved.assigneeId),
      companyKey: text(saved.companyKey),
      companyName: text(saved.companyName),
      filter: FILTERS.find(filter => filter === saved.filter) || 'all',
      mode: saved.mode === 'week' ? 'week' : 'month',
      showTeamTasks: saved.showTeamTasks !== false,
      showHolidays: saved.showHolidays !== false,
      date: sameDay ? day(saved.date) : '',
      selectedDate: sameDay ? day(saved.selectedDate) : '',
    };
  } catch { return null; }
};

export const clearCalendarView = () => {
  try { window.sessionStorage.removeItem(KEY); } catch { /* storage unavailable */ }
};
onWorkspaceSessionInvalidated(clearCalendarView);
