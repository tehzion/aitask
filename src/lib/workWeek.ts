import { addDays } from 'date-fns/addDays';
import { endOfDay } from 'date-fns/endOfDay';
import { startOfDay } from 'date-fns/startOfDay';
import { startOfWeek } from 'date-fns/startOfWeek';

/**
 * AiTask runs on a Monday-to-Saturday work week. Sunday is never part of a
 * reporting, workload, delivery, or calendar week.
 */
export const WORK_WEEK_STARTS_ON = { weekStartsOn: 1 } as const;
export const WORK_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const DAYS_IN_WORK_WEEK = 6;

export const getWorkWeekRange = (anchor: Date): { start: Date; end: Date } => {
  const start = startOfDay(startOfWeek(anchor, WORK_WEEK_STARTS_ON));
  return { start, end: endOfDay(addDays(start, DAYS_IN_WORK_WEEK - 1)) };
};

/**
 * The week ahead for due-date views ("Due this week"). On a Sunday the week
 * just ended has nothing left to do, so these views look at the coming
 * Monday-to-Saturday instead. Completion history keeps getWorkWeekRange.
 */
export const getDueWeekRange = (anchor: Date): { start: Date; end: Date } => (
  getWorkWeekRange(anchor.getDay() === 0 ? addDays(anchor, 1) : anchor)
);

export const getWorkWeekStart = (anchor: Date): Date => getWorkWeekRange(anchor).start;

export const isWorkWeekDay = (date: Date): boolean => date.getDay() !== 0;
