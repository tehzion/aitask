import { endOfMonth } from 'date-fns/endOfMonth';
import { addMonths } from 'date-fns/addMonths';
import { format } from 'date-fns/format';
import { startOfMonth } from 'date-fns/startOfMonth';
import type { Deliverable, ServiceCycle, Task } from '../types';
import { isTaskCompleted, isTaskOpen } from './taskCompletion';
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
  deliverables: { planned: number; delivered: Deliverable[] };
  completed: Task[];
  onTime: { measured: number; onTime: number };
  approvals: number;
  changesRequested: number;
  rating?: { average: number; count: number };
  comingUp: Task[];
}

export const parseReportMonth = (value: string | null | undefined, now = new Date()) => (
  value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : format(now, 'yyyy-MM')
);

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
): ClientMonthReport => {
  const monthStart = startOfMonth(parseOptionalDate(`${month}-01`) || new Date());
  const monthEnd = endOfMonth(monthStart);
  const key = client.clientName.trim().toLowerCase();
  const isClients = (item: { clientId?: string; clientName?: string }) => (
    client.id && item.clientId ? item.clientId === client.id : (item.clientName || '').trim().toLowerCase() === key
  );
  // Only work the client can see belongs in their report.
  const shared = tasks.filter(task => isClients(task) && task.visibility !== 'internal');

  const monthCycleIds = new Set(cycles
    .filter(cycle => isClients(cycle) && cycle.status !== 'Draft' && cycle.status !== 'Cancelled')
    .filter(cycle => {
      const start = parseOptionalDate(cycle.periodStart);
      const end = parseOptionalDate(cycle.periodEnd);
      return Boolean(start && end && start <= monthEnd && end >= monthStart);
    })
    .map(cycle => cycle.id));
  const clientDeliverables = deliverables.filter(isClients);
  const planned = clientDeliverables.filter(item => monthCycleIds.has(item.cycleId)).length;
  const delivered = clientDeliverables
    .filter(item => item.status === 'Delivered' && inRange(item.deliveredAt, monthStart, monthEnd))
    .sort((left, right) => (left.deliveredAt || '').localeCompare(right.deliveredAt || ''));

  const completed = shared
    .filter(task => isTaskCompleted(task) && inRange(task.completedAt, monthStart, monthEnd))
    .sort((left, right) => (left.completedAt || '').localeCompare(right.completedAt || ''));
  const withDueDate = completed.filter(task => parseOptionalDate(task.dueDate));
  const onTime = withDueDate.filter(task => (task.completedAt || '').slice(0, 10) <= task.dueDate).length;

  const decisions = shared.flatMap(task => task.approvalHistory || []).filter(event => inRange(event.createdAt, monthStart, monthEnd));
  const ratings = shared.map(task => task.clientRating).filter((rating): rating is NonNullable<Task['clientRating']> => Boolean(rating && inRange(rating.ratedAt, monthStart, monthEnd)));

  const nextStart = startOfMonth(addMonths(monthStart, 1));
  const nextEnd = endOfMonth(nextStart);
  const comingUp = shared
    .filter(task => isTaskOpen(task) && inRange(parseOptionalDate(task.dueDate)?.toISOString(), monthStart, nextEnd))
    .filter(task => (parseOptionalDate(task.dueDate) || nextEnd) >= (monthEnd < new Date() ? nextStart : monthStart))
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate))
    .slice(0, 12);

  return {
    month,
    monthStart,
    monthEnd,
    deliverables: { planned, delivered },
    completed,
    onTime: { measured: withDueDate.length, onTime },
    approvals: decisions.filter(event => event.status === 'Approved').length,
    changesRequested: decisions.filter(event => event.status === 'Rejected').length,
    rating: ratings.length ? { average: Math.round((ratings.reduce((sum, item) => sum + item.stars, 0) / ratings.length) * 10) / 10, count: ratings.length } : undefined,
    comingUp,
  };
};
