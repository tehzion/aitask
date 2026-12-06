import type { ServiceCycle, ServicePricingSnapshot, Task } from '../types';
import { cycleChargeMinor } from './cyclePayments';
import { getBillingToday } from './monthlyRecords';
import { TASK_EFFORT_HOURS } from './taskEffort';
import { isTaskCompleted, isTaskOpen } from './taskCompletion';

/**
 * Boss-only view of what each company pays this month against the work it
 * takes. Hours come from task effort sizes, so they are estimates; tasks with
 * no size are counted separately rather than guessed.
 */
export interface ClientProfitabilityRow {
  clientId: string;
  clientName: string;
  valueMinor: number;
  hours: number;
  sizedTasks: number;
  unsizedTasks: number;
  /** Contract value per estimated hour, or null when no work is sized. */
  valuePerHourMinor: number | null;
}

export const getClientProfitability = (
  day: string, // YYYY-MM-DD in the workspace's calendar, usually today
  cycles: readonly ServiceCycle[],
  snapshots: readonly ServicePricingSnapshot[],
  tasks: readonly Task[],
  clients: readonly { id: string; clientName: string }[],
): ClientProfitabilityRow[] => {
  const periods = new Map<string, { start: string; end: string }>();
  const nameToId = new Map(clients.map(client => [client.clientName.trim().toLowerCase(), client.id]));
  const rows = new Map<string, ClientProfitabilityRow>();
  const rowFor = (clientId: string, clientName: string) => {
    let row = rows.get(clientId);
    if (!row) {
      row = { clientId, clientName, valueMinor: 0, hours: 0, sizedTasks: 0, unsizedTasks: 0, valuePerHourMinor: null };
      rows.set(clientId, row);
    }
    return row;
  };

  // The billing period running on that day: periods can start mid-month, so
  // matching the calendar month would count two of them.
  cycles
    .filter(cycle => (cycle.status === 'Published' || cycle.status === 'Completed')
      && cycle.periodStart <= day && cycle.periodEnd >= day)
    .forEach(cycle => {
      rowFor(cycle.clientId, cycle.clientName).valueMinor += cycleChargeMinor(cycle, [...snapshots]);
      periods.set(cycle.clientId, { start: cycle.periodStart, end: cycle.periodEnd });
    });

  tasks
    .filter(task => task.status !== 'Cancelled')
    .forEach(task => {
      const clientId = task.clientId || nameToId.get((task.clientName || '').trim().toLowerCase());
      // Only companies with a contract running now are compared.
      const row = clientId ? rows.get(clientId) : undefined;
      const period = clientId ? periods.get(clientId) : undefined;
      if (!row || !period) return;
      // The same period's work: finished in it, or still open and due in it.
      const completedDay = isTaskCompleted(task) && task.completedAt && Number.isFinite(Date.parse(task.completedAt))
        ? getBillingToday(new Date(task.completedAt)) : '';
      const inPeriod = (value: string) => Boolean(value) && value >= period.start && value <= period.end;
      if (!(inPeriod(completedDay) || (isTaskOpen(task) && inPeriod((task.dueDate || '').slice(0, 10))))) return;
      if (task.effort) {
        row.hours += TASK_EFFORT_HOURS[task.effort];
        row.sizedTasks += 1;
      } else {
        row.unsizedTasks += 1;
      }
    });

  return [...rows.values()]
    .filter(row => row.valueMinor > 0)
    .map(row => ({ ...row, valuePerHourMinor: row.hours > 0 ? Math.round(row.valueMinor / row.hours) : null }))
    // Lowest return per hour first: those are the contracts to look at.
    .sort((left, right) => (left.valuePerHourMinor ?? Number.MAX_SAFE_INTEGER) - (right.valuePerHourMinor ?? Number.MAX_SAFE_INTEGER)
      || left.clientName.localeCompare(right.clientName));
};
