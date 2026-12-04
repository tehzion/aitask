import { describe, expect, it } from 'vitest';
import type { ClientServicePlan } from '../types';
import { getNextMonthPlansNeeded } from './nextMonthPlans';

const plan = (id: string, extra: Partial<ClientServicePlan> = {}) => ({
  id,
  clientId: `client-${id}`,
  clientName: id,
  name: `${id} plan`,
  revision: 1,
  status: 'Active',
  nextCycleStart: '2026-12-10',
  billingDay: 10,
  ...extra,
}) as ClientServicePlan;

describe('next month plans needed', () => {
  it('lists running plans due soon without a scheduled next month, soonest first', () => {
    const rows = getNextMonthPlansNeeded([
      plan('later', { nextCycleStart: '2026-12-15' }),
      plan('missed', { nextCycleStart: '2026-12-01' }),
      plan('drafted'),
      plan('drafted-next', { status: 'Draft', supersedesPlanId: 'drafted', revisionScheduleStatus: 'draft' }),
      plan('scheduled'),
      plan('scheduled-next', { status: 'Draft', supersedesPlanId: 'scheduled', revisionScheduleStatus: 'scheduled' }),
      plan('far', { nextCycleStart: '2027-01-20' }),
      plan('paused', { status: 'Paused' }),
      plan('no-date', { nextCycleStart: undefined }),
      plan('ending', { contractEndDate: '2026-12-09' }),
      plan('renewing', { nextCycleStart: '2026-12-12', contractEndDate: '2026-12-12' }),
    ], '2026-12-04');
    expect(rows.map(row => [row.plan.id, row.daysLeft, row.draft?.id, row.contractEnded])).toEqual([
      ['missed', -3, undefined, undefined],
      ['drafted', 6, 'drafted-next', undefined],
      // The contract end date is a reminder only: still listed, and flagged.
      ['ending', 6, undefined, '2026-12-09'],
      ['renewing', 8, undefined, undefined],
      ['later', 11, undefined, undefined],
    ]);
  });

  it('includes the day the month is due and respects the horizon', () => {
    const plans = [plan('today', { nextCycleStart: '2026-12-04' }), plan('edge', { nextCycleStart: '2026-12-18' }), plan('past-edge', { nextCycleStart: '2026-12-19' })];
    expect(getNextMonthPlansNeeded(plans, '2026-12-04').map(row => row.plan.id)).toEqual(['today', 'edge']);
    expect(getNextMonthPlansNeeded(plans, 'not a date')).toEqual([]);
  });
});
