import { differenceInCalendarDays } from 'date-fns/differenceInCalendarDays';
import { parseISO } from 'date-fns/parseISO';
import type { ClientServicePlan } from '../types';

/**
 * Running plans whose next month has no scheduled plan yet. Months no longer
 * start by themselves (supabase/migrations/20261203120000_manual_next_month_plans.sql),
 * so a company whose next billing day passes with nothing scheduled simply
 * stops: this list is how PMs and the Boss see that coming.
 */
export interface NextMonthPlanNeeded {
  plan: ClientServicePlan;
  /** The day next month should start (the plan's next billing day). */
  dueDate: string;
  /** Days from today; 0 is today, negative means the month has not started. */
  daysLeft: number;
  /** A draft is written but not scheduled yet. */
  draft?: ClientServicePlan;
  /**
   * The contract end date (a reminder only; months keep starting after it)
   * falls before next month. Shown so the PM decides to renew or stop.
   */
  contractEnded?: string;
}

export const NEXT_MONTH_PLAN_HORIZON_DAYS = 14;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const getNextMonthPlansNeeded = (
  plans: ClientServicePlan[],
  today: string,
  horizonDays = NEXT_MONTH_PLAN_HORIZON_DAYS,
): NextMonthPlanNeeded[] => {
  if (!DATE.test(today)) return [];
  const todayDate = parseISO(today);
  const drafts = new Map<string, ClientServicePlan>();
  const scheduled = new Set<string>();
  for (const plan of plans) {
    if (plan.status !== 'Draft' || !plan.supersedesPlanId) continue;
    if (plan.revisionScheduleStatus === 'scheduled') scheduled.add(plan.supersedesPlanId);
    else drafts.set(plan.supersedesPlanId, plan);
  }
  return plans
    .flatMap(plan => {
      const dueDate = plan.nextCycleStart || '';
      if (plan.status !== 'Active' || !DATE.test(dueDate) || scheduled.has(plan.id)) return [];
      const daysLeft = differenceInCalendarDays(parseISO(dueDate), todayDate);
      if (daysLeft > horizonDays) return [];
      // The contract end date is a reminder only and is often just the end of
      // the first month, so it never hides a company that is still running.
      const contractEnded = plan.contractEndDate && DATE.test(plan.contractEndDate) && plan.contractEndDate < dueDate
        ? plan.contractEndDate : undefined;
      return [{ plan, dueDate, daysLeft, draft: drafts.get(plan.id), ...(contractEnded ? { contractEnded } : {}) }];
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.plan.clientName.localeCompare(b.plan.clientName));
};
