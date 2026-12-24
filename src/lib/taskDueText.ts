import type { Task } from '../types';
import type { AppLocale } from './i18n';
import { formatMessage, msg } from './messages';
import { startOfDay } from 'date-fns/startOfDay';
import { isTaskOpen } from './taskCompletion';
import { isHandedInOnTime } from './taskReporting';
import { getRelativeDueDateString, parseOptionalDate } from './utils';

/** When a task is due, in words. Work handed in on time never reads as overdue while a reviewer has it. */
export const getTaskDueText = (task: Task, locale: AppLocale, now = new Date()) => {
  const due = parseOptionalDate(task.dueDate);
  if (due && due < startOfDay(now) && isTaskOpen(task) && isHandedInOnTime(task)) return formatMessage(msg('task.handedInOnTime'), locale);
  return getRelativeDueDateString(task.dueDate, task.isCompleted, task.status, locale);
};
