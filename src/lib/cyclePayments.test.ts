import { describe, expect, it } from 'vitest';
import type { ClientServicePlan, ServiceCycle, ServicePricingSnapshot } from '../types';
import { halfPaymentMinor, planMonthlyMinor } from './cyclePayments';

describe('halfPaymentMinor', () => {
  it('prefills half of the monthly total when nothing has been received', () => {
    expect(halfPaymentMinor({ total: 100001, remaining: 100001 })).toBe(50001);
  });

  it('never prefills more than the remaining balance', () => {
    expect(halfPaymentMinor({ total: 100000, remaining: 30000 })).toBe(30000);
    expect(halfPaymentMinor({ total: 100000, remaining: 50000 })).toBe(50000);
  });
});

describe('planMonthlyMinor', () => {
  const plan = { id: 'plan', clientId: 'co' } as ClientServicePlan;
  const month = { id: 'dec', planId: 'plan', clientId: 'co' } as ServiceCycle;
  const price = (parentType: ServicePricingSnapshot['parentType'], parentId: string, totalMinor: number) => ({ parentType, parentId, clientId: 'co', totalMinor }) as ServicePricingSnapshot;

  it('counts the running month at its own price, even when that is zero', () => {
    expect(planMonthlyMinor(plan, month, [price('client_plan', 'plan', 86_400), price('service_cycle', 'dec', 302_400)])).toBe(302_400);
    expect(planMonthlyMinor(plan, month, [price('client_plan', 'plan', 86_400), price('service_cycle', 'dec', 0)])).toBe(0);
  });

  it('uses the plan when no month is running, and nothing when no price is known', () => {
    expect(planMonthlyMinor(plan, undefined, [price('client_plan', 'plan', 86_400), price('service_cycle', 'dec', 302_400)])).toBe(86_400);
    expect(planMonthlyMinor(plan, month, [])).toBeUndefined();
  });
});
