import { endOfMonth } from 'date-fns/endOfMonth';
import { addMonths } from 'date-fns/addMonths';
import { format } from 'date-fns/format';
import { startOfDay } from 'date-fns/startOfDay';
import { startOfMonth } from 'date-fns/startOfMonth';
import type { Deliverable, ServiceCycle, Task } from '../types';
import { getTaskDeliveredAt, isTaskCompleted, isTaskOpen } from './taskCompletion';
import { getBillingToday } from './monthlyRecords';
import { buildClientDeliveries, type ClientDelivery } from './clientDeliveries';
import { isDeliverableWorkDone } from './serviceManagement';
import { parseOptionalDate } from './utils';

/**
 * A client-safe summary of one month for one company: what was delivered,
 * how the client responded, and what comes next. It carries no staff names,
 * internal tasks or prices, so it can be printed and sent to the client.
 */
export interface ClientMonthReport {
  month: string; // YYYY-MM
  monthStart: Date;
  monthEnd: Date;
  /** `delivered` was planned for this month (or for no month at all); `earlier`
   * was planned for a month before and handed over in this one. */
  deliverables: { planned: number; deliveredFromPlan: number; delivered: Deliverable[]; earlier: Deliverable[]; /** On this month's plan and handed over, but not dated in this month. */ otherDates: Deliverable[] };
  completed: Task[];
  /** The same work as the client counts it: each finished item once, never its steps. */
  finished: ClientDelivery[];
  onTime: { measured: number; onTime: number };
  approvals: number;
  changesRequested: number;
  rating?: { average: number; count: number };
  comingUp: ClientDelivery[];
}

const belongsTo = (client: { id?: string; clientName: string }, item: { clientId?: string; clientName?: string }) => (
  client.id && item.clientId ? item.clientId === client.id : (item.clientName || '').trim().toLowerCase() === client.clientName.trim().toLowerCase()
);

export const parseReportMonth = (value: string | null | undefined, now = new Date()) => (
  value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : format(now, 'yyyy-MM')
);

/**
 * The months a client may open, newest first: over on the calendar, and every
 * plan month that starts in them closed by the team. Until then the figures
 * can still change.
 */
export const getClosedReportMonths = (
  client: { id?: string; clientName: string },
  cycles: readonly ServiceCycle[],
  now = new Date(),
) => {
  const thisMonth = getBillingToday(now).slice(0, 7);
  const closed = new Map<string, boolean>();
  cycles
    .filter(cycle => belongsTo(client, cycle) && cycle.status !== 'Draft' && cycle.status !== 'Cancelled')
    .forEach(cycle => {
      const month = cycle.periodStart.slice(0, 7);
      closed.set(month, closed.get(month) !== false && cycle.status === 'Completed');
    });
  return [...closed].filter(([month, isClosed]) => isClosed && month < thisMonth).map(([month]) => month).sort().reverse();
};

const inRange = (value: string | undefined, start: Date, end: Date) => {
  const time = Date.parse(value || '');
  return Number.isFinite(time) && time >= start.getTime() && time <= end.getTime();
};

export const buildClientMonthReport = (
  client: { id?: string; clientName: string },
  month: string,
  tasks: readonly Task[],
  deliverables: readonly Deliverable[],
  cycles: readonly ServiceCycle[],
  now = new Date(),
): ClientMonthReport => {
  const monthStart = startOfMonth(parseOptionalDate(`${month}-01`) || new Date());
  const monthEnd = endOfMonth(monthStart);
  const isClients = (item: { clientId?: string; clientName?: string }) => belongsTo(client, item);
  // Only work the client can see belongs in their report.
  const shared = tasks.filter(task => isClients(task) && task.visibility !== 'internal');

  const monthCycleIds = new Set(cycles
    .filter(cycle => isClients(cycle) && cycle.status !== 'Draft' && cycle.status !== 'Cancelled')
    // A billing period can start mid-month, so a month overlaps two of them;
    // count the one that starts in it.
    .filter(cycle => cycle.periodStart.slice(0, 7) === month)
    .map(cycle => cycle.id));
  const clientDeliverables = deliverables.filter(isClients);
  const planned = clientDeliverables.filter(item => monthCycleIds.has(item.cycleId)).length;
  const deliveredInMonth = clientDeliverables
    .filter(item => item.status === 'Delivered' && inRange(item.deliveredAt, monthStart, monthEnd))
    .sort((left, right) => (left.deliveredAt || '').localeCompare(right.deliveredAt || ''));

  const cycleMonths = new Map(cycles.map(cycle => [cycle.id, cycle.periodStart.slice(0, 7)]));
  const earlier = deliveredInMonth.filter(item => (cycleMonths.get(item.cycleId) || month) < month);
  const delivered = deliveredInMonth.filter(item => !earlier.includes(item));
  // Part of this month's plan, even when it was handed over early or late.
  const planDelivered = clientDeliverables.filter(item => monthCycleIds.has(item.cycleId) && item.status === 'Delivered');
  const deliveredFromPlan = planDelivered.length;
  const otherDates = planDelivered.filter(item => !deliveredInMonth.includes(item));

  const completed = shared
    .filter(task => isTaskCompleted(task) && inRange(task.completedAt, monthStart, monthEnd))
    .sort((left, right) => (left.completedAt || '').localeCompare(right.completedAt || ''));
  const items = buildClientDeliveries(shared, clientDeliverables, now);
  const finishedAt = (item: ClientDelivery) => item.completedAt || '';
  const finished = items
    .filter(item => (item.deliverable ? isDeliverableWorkDone(item.deliverable) : isTaskCompleted(item)) && inRange(finishedAt(item), monthStart, monthEnd))
    .sort((left, right) => finishedAt(left).localeCompare(finishedAt(right)));
  const withDueDate = completed.filter(task => parseOptionalDate(task.dueDate));
  // The same rule as the agency's own reports: judged on the day the work was
  // handed in, in the workspace's time zone, not on the day it was approved.
  // A client is not sent the hand-in time, so the server answers for them.
  const onTime = withDueDate.filter(task => task.finishedOnTime ?? getBillingToday(new Date(getTaskDeliveredAt(task) || task.completedAt || '')) <= task.dueDate).length;

  const decisions = shared.flatMap(task => task.approvalHistory || []).filter(event => inRange(event.createdAt, monthStart, monthEnd));
  const ratings = shared.map(task => task.clientRating).filter((rating): rating is NonNullable<Task['clientRating']> => Boolean(rating && inRange(rating.ratedAt, monthStart, monthEnd)));

  const nextStart = startOfMonth(addMonths(monthStart, 1));
  const nextEnd = endOfMonth(nextStart);
  // Upcoming work only: overdue tasks are not "coming up".
  const today = startOfDay(now);
  const from = today > monthEnd ? nextStart : today < monthStart ? monthStart : today;
  const comingUp = items
    .filter(task => {
      const due = parseOptionalDate(task.dueDate);
      return (task.deliverable ? !isDeliverableWorkDone(task.deliverable) && task.status !== 'Cancelled' : isTaskOpen(task)) && Boolean(due && due >= from && due <= nextEnd);
    })
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate))
    .slice(0, 12);

  return {
    month,
    monthStart,
    monthEnd,
    deliverables: { planned, deliveredFromPlan, delivered, earlier, otherDates },
    completed,
    finished,
    onTime: { measured: withDueDate.length, onTime },
    approvals: decisions.filter(event => event.status === 'Approved').length,
    changesRequested: decisions.filter(event => event.status === 'Rejected').length,
    rating: ratings.length ? { average: Math.round((ratings.reduce((sum, item) => sum + item.stars, 0) / ratings.length) * 10) / 10, count: ratings.length } : undefined,
    comingUp,
  };
};
