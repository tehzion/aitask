import { describe, expect, it } from 'vitest';
import type { Deliverable, ServiceCycle, Task } from '../types';
import { getCompanyHealth } from './companyHealth';
import type { UnpaidMonth } from './unpaidMonths';

const now = new Date(2026, 11, 24, 12);
const cycle = (id: string, periodStart: string, periodEnd: string, status: string, clientId = 'c1') => ({ id, clientId, periodStart, periodEnd, status }) as ServiceCycle;
const item = (cycleId: string, status: string) => ({ id: `${cycleId}-${status}`, cycleId, status }) as Deliverable;
const task = (clientName: string, extra: Partial<Task>) => ({ clientName, status: 'In Progress', isCompleted: false, dueDate: '2026-12-10', ...extra }) as Task;
const health = (data: Partial<Parameters<typeof getCompanyHealth>[1]>) => getCompanyHealth([{ name: 'Acme', id: 'c1' }, { name: 'No profile' }], { tasks: [], cycles: [], deliverables: [], unpaidMonths: [], ...data }, now, '2026-12-24');

describe('company health', () => {
  it('counts the running month, not next month\'s draft or an old one', () => {
    const result = health({
      cycles: [cycle('nov', '2026-11-01', '2026-11-30', 'Published'), cycle('dec', '2026-12-01', '2026-12-31', 'Published'), cycle('jan', '2027-01-01', '2027-01-31', 'Draft')],
      deliverables: [item('nov', 'Delivered'), item('dec', 'Delivered'), item('dec', 'Ready'), item('dec', 'Planned'), item('jan', 'Planned')],
    });
    expect(result.get('acme')).toMatchObject({ done: 2, total: 3, notStarted: false });
  });
  it('says when this month is still a draft', () => {
    expect(health({ cycles: [cycle('dec', '2026-12-01', '2026-12-31', 'Draft')], deliverables: [item('dec', 'Planned')] }).get('acme')).toMatchObject({ total: 0, notStarted: true });
  });
  it('counts late work with the shared rule, so work handed in on time is not late', () => {
    const result = health({ tasks: [
      task('Acme', {}), task(' ACME ', {}), task('Beta', {}), task('Acme', { status: 'Cancelled' }),
      task('Acme', { status: 'Waiting Approval', workState: { handedInAt: '2026-12-09T04:00:00Z' } as Task['workState'] }),
    ] });
    expect(result.get('acme')?.late).toBe(2);
  });
  it('counts unpaid months and gives a company without a profile zeros', () => {
    const result = health({ unpaidMonths: [{ clientId: 'c1' }, { clientId: 'c1' }, { clientId: 'c2' }] as UnpaidMonth[] });
    expect(result.get('acme')?.unpaid).toBe(2);
    expect(result.get('no profile')).toEqual({ done: 0, total: 0, notStarted: false, late: 0, unpaid: 0 });
  });
});
