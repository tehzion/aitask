import { describe, expect, it } from 'vitest';
import type { ServiceCycle, ServicePricingSnapshot, Task } from '../types';
import { getClientProfitability } from './clientProfitability';

const cycle = (id: string, clientId: string, clientName: string, status: ServiceCycle['status'] = 'Published') => ({
  id, clientId, clientName, planId: 'p', planRevision: 1, periodStart: '2026-12-01', periodEnd: '2026-12-31', status,
  currency: 'MYR', serviceItems: [], discountType: 'none', discountValue: 0, taxRateBps: 0, pricingSnapshotId: `snap-${id}`,
  createdAt: '', updatedAt: '',
}) as unknown as ServiceCycle;
const snap = (cycleId: string, clientId: string, totalMinor: number) => ({
  id: `snap-${cycleId}`, clientId, parentType: 'service_cycle', parentId: cycleId, currency: 'MYR', itemPrices: [],
  discountType: 'none', discountValue: 0, taxRateBps: 0, subtotalMinor: totalMinor, discountMinor: 0, taxMinor: 0, totalMinor,
  createdAt: '', updatedAt: '',
}) as ServicePricingSnapshot;
const task = (id: string, clientId: string, extra: Partial<Task>) => ({
  id, title: id, clientId, clientName: '', status: 'In Progress', dueDate: '2026-12-10', ...extra,
}) as unknown as Task;
const clients = [{ id: 'c1', clientName: 'Alpha' }, { id: 'c2', clientName: 'Beta' }];

describe('getClientProfitability', () => {
  it('compares contract value with sized hours, lowest return first', () => {
    const rows = getClientProfitability('2026-12-06',
      [cycle('y1', 'c1', 'Alpha'), cycle('y2', 'c2', 'Beta'), cycle('y3', 'c2', 'Beta', 'Draft')],
      [snap('y1', 'c1', 400000), snap('y2', 'c2', 100000), snap('y3', 'c2', 999999)],
      [
        task('a', 'c1', { effort: 'L' }),
        task('b', 'c1', {}),
        task('c', 'c2', { effort: 'L' }),
        task('d', 'c2', { effort: 'M', status: 'Approved', isCompleted: true, completedAt: '2026-12-03T10:00:00Z' }),
        task('e', 'c2', { effort: 'L', dueDate: '2027-01-05' }),
        task('f', 'c2', { effort: 'L', status: 'Cancelled' }),
      ],
      clients);
    expect(rows.map(row => row.clientName)).toEqual(['Beta', 'Alpha']);
    expect(rows[0]).toMatchObject({ valueMinor: 100000, hours: 12, sizedTasks: 2, unsizedTasks: 0, valuePerHourMinor: 8333 });
    expect(rows[1]).toMatchObject({ valueMinor: 400000, hours: 8, unsizedTasks: 1, valuePerHourMinor: 50000 });
  });

  it('counts only the billing period running on the day, even when it starts mid-month', () => {
    const mid = (id: string, start: string, end: string) => ({ ...cycle(id, 'c1', 'Alpha'), periodStart: start, periodEnd: end }) as ServiceCycle;
    const rows = getClientProfitability('2026-12-20',
      [mid('nov', '2026-11-15', '2026-12-14'), mid('dec', '2026-12-15', '2027-01-14')],
      [snap('nov', 'c1', 300000), snap('dec', 'c1', 300000)],
      [task('in', 'c1', { effort: 'M', dueDate: '2027-01-10' }), task('before', 'c1', { effort: 'L', dueDate: '2026-12-10' })],
      clients);
    expect(rows).toEqual([expect.objectContaining({ valueMinor: 300000, hours: 4, sizedTasks: 1 })]);
  });

  it('leaves out companies with no priced contract this month', () => {
    expect(getClientProfitability('2026-12-06', [], [], [task('a', 'c1', { effort: 'S' })], clients)).toEqual([]);
  });
});
