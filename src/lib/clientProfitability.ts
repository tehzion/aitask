import type { ServiceCycle, ServicePricingSnapshot, Task } from '../types';
import { cycleChargeMinor } from './cyclePayments';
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

const monthOf = (value: string | undefined) => (value || '').slice(0, 7);

export const getClientProfitability = (
  month: string, // YYYY-MM
  cycles: readonly ServiceCycle[],
  snapshots: readonly ServicePricingSnapshot[],
  tasks: readonly Task[],
  clients: readonly { id: string; clientName: string }[],
): ClientProfitabilityRow[] => {
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;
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

  cycles
    .filter(cycle => (cycle.status === 'Published' || cycle.status === 'Completed')
      && cycle.periodStart <= monthEnd && cycle.periodEnd >= monthStart)
    .forEach(cycle => { rowFor(cycle.clientId, cycle.clientName).valueMinor += cycleChargeMinor(cycle, [...snapshots]); });

  tasks
    .filter(task => task.status !== 'Cancelled')
    // This month's work: finished in the month, or still open and due in it.
    .filter(task => (isTaskCompleted(task) && monthOf(task.completedAt) === month)
      || (isTaskOpen(task) && monthOf(task.dueDate) === month))
    .forEach(task => {
      const clientId = task.clientId || nameToId.get((task.clientName || '').trim().toLowerCase());
      // Only companies with a contract this month are compared.
      const row = clientId ? rows.get(clientId) : undefined;
      if (!row) return;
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
