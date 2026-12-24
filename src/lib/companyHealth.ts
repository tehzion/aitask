import type { Deliverable, ServiceCycle, Task } from '../types';
import { isDeliverableWorkDone } from './serviceManagement';
import { isTaskOverdue } from './taskReporting';
import type { UnpaidMonth } from './unpaidMonths';

export interface CompanyHealth {
  /** This month's deliverables; `total` is 0 when no month is running. */
  done: number;
  total: number;
  /** This month is planned but still a draft. */
  notStarted: boolean;
  late: number;
  /** Months that have started and are not fully paid. Only counted for people who may see prices. */
  unpaid: number;
}

const nameKey = (value: string) => value.trim().toLowerCase();

/** How each company is doing today, by company name. Pass only what the reader may see. */
export const getCompanyHealth = (
  companies: readonly { name: string; id?: string }[],
  data: { tasks: readonly Task[]; cycles: readonly ServiceCycle[]; deliverables: readonly Deliverable[]; unpaidMonths: readonly UnpaidMonth[] },
  now: Date,
  todayKey: string,
) => {
  // The month running today, never next month's draft.
  const running = new Map(data.cycles
    .filter(cycle => (cycle.status === 'Published' || cycle.status === 'Completed') && cycle.periodStart <= todayKey && todayKey <= cycle.periodEnd)
    .map(cycle => [cycle.id, cycle.clientId]));
  const drafts = new Set(data.cycles.filter(cycle => cycle.status === 'Draft' && cycle.periodStart <= todayKey && todayKey <= cycle.periodEnd).map(cycle => cycle.clientId));
  const count = <T,>(items: readonly T[], keyOf: (item: T) => string | undefined) => {
    const counts = new Map<string, number>();
    items.forEach(item => { const key = keyOf(item); if (key) counts.set(key, (counts.get(key) || 0) + 1); });
    return counts;
  };
  const total = count(data.deliverables, item => running.get(item.cycleId));
  const done = count(data.deliverables.filter(isDeliverableWorkDone), item => running.get(item.cycleId));
  const late = count(data.tasks.filter(task => isTaskOverdue(task, now)), task => nameKey(task.clientName));
  const unpaid = count(data.unpaidMonths, month => month.clientId);
  return new Map(companies.map(({ name, id = '' }): [string, CompanyHealth] => [nameKey(name), {
    done: done.get(id) || 0, total: total.get(id) || 0, notStarted: !total.get(id) && drafts.has(id), late: late.get(nameKey(name)) || 0, unpaid: unpaid.get(id) || 0,
  }]));
};
