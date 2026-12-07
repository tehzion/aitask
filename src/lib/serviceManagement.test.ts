import { describe, expect, it } from 'vitest';
import type { ClientServicePlan, Deliverable, ServiceCycle, ServiceItem, Task } from '../types';
import { applyPricingSnapshot, calculatePlanTotalMinor, clampBillingDate, cyclePeriodEnd, getCycleServiceProgress, latestMonthEnd, makeCycleRecords, makePricingSnapshot, isRevisionStartBoundary, nextBillingDate, nextRevisionBoundary, resolveRevisionStart, resolveDeliverableStatus, SHORT_VIDEO_WORKFLOW_TEMPLATE, snapshotWorkflow, stripServiceItemPrices } from './serviceManagement';

const items: ServiceItem[] = [{ id: 'item-1', name: 'Video', platforms: ['TikTok'], unit: 'video', quantity: 3, unitPriceMinor: 12500 }];

describe('service management calculations', () => {
  it('finds the last day covered by a company\'s months, leaving out cancelled ones', () => {
    const month = (clientId: string, periodEnd: string, status: ServiceCycle['status']) => ({ clientId, periodEnd, status }) as ServiceCycle;
    const cycles = [
      month('CL-35', '2026-10-29', 'Published'),
      month('CL-35', '2026-11-29', 'Completed'),
      month('CL-35', '2026-12-29', 'Cancelled'),
      month('CL-other', '2027-01-14', 'Published'),
    ];
    expect(latestMonthEnd(cycles, 'CL-35')).toBe('2026-11-29');
    expect(latestMonthEnd(cycles, 'CL-none')).toBe('');
  });
  it('clamps billing days for short and leap-year months', () => {
    expect(clampBillingDate(2026, 1, 31)).toBe('2026-02-28');
    expect(clampBillingDate(2028, 1, 31)).toBe('2028-02-29');
    expect(nextBillingDate('2026-01-31', 31)).toBe('2026-02-28');
    expect(cyclePeriodEnd('2026-01-31', 31)).toBe('2026-02-27');
  });

  it('calculates quantity, discount and tax in minor units', () => {
    expect(calculatePlanTotalMinor(items, 'percent', 1000, 800)).toEqual({
      subtotal: 37500,
      discount: 3750,
      tax: 2700,
      total: 36450,
    });
  });

  it('creates independent cycle and deliverable snapshots', () => {
    const plan: ClientServicePlan = {
      id: 'plan-1', clientId: 'client-1', clientName: 'Acme', name: 'Growth', origin: 'custom', revision: 1,
      status: 'Active', currency: 'MYR', serviceItems: structuredClone(items), discountType: 'none', discountValue: 0,
      taxRateBps: 0, startDate: '2026-08-15', billingDay: 15, createdBy: 'admin', createdAt: '2026-08-15T00:00:00.000Z', updatedAt: '2026-08-15T00:00:00.000Z',
    };
    let id = 0;
    const result = makeCycleRecords(plan, plan.startDate, prefix => `${prefix}-${++id}`, '2026-08-15T00:00:00.000Z');
    expect(result.deliverables).toHaveLength(3);
    expect(result.cycle.periodEnd).toBe('2026-09-14');
    plan.serviceItems[0].name = 'Changed later';
    expect(result.cycle.serviceItems[0].name).toBe('Video');
  });

  it('freezes workflow revisions and separates pricing from operational scope', () => {
    const workflow = snapshotWorkflow(SHORT_VIDEO_WORKFLOW_TEMPLATE);
    const scopedItems = [{ ...items[0], workflow }];
    const pricing = makePricingSnapshot({ id: 'price-1', clientId: 'client-1', parentType: 'client_plan', parentId: 'plan-1', items: scopedItems, discountType: 'percent', discountValue: 1000, taxRateBps: 800 });
    const operational = stripServiceItemPrices(scopedItems);
    SHORT_VIDEO_WORKFLOW_TEMPLATE.steps[0].title = 'Changed catalog step';
    expect(workflow.steps[0].title).toBe('Content Idea');
    expect(operational[0].unitPriceMinor).toBe(0);
    expect(applyPricingSnapshot({ serviceItems: operational, discountType: 'none' as const, discountValue: 0, taxRateBps: 0 }, pricing)).toMatchObject({
      serviceItems: [{ unitPriceMinor: 12500 }], discountType: 'percent', discountValue: 1000, taxRateBps: 800,
    });
    SHORT_VIDEO_WORKFLOW_TEMPLATE.steps[0].title = 'Content Idea';
  });

  it.each(['Planned', 'In Progress', 'Ready', 'Delivered'] as const)('preserves manual %s status without linked tasks', status => {
    const deliverable = { id: 'manual', clientId: 'client-1', status, taskIds: [] } as unknown as Deliverable;
    expect(resolveDeliverableStatus(deliverable, [])).toBe(status);
    expect(resolveDeliverableStatus(deliverable, [{ id: 'unrelated', clientId: 'client-1', deliverableId: 'other' } as Task])).toBe(status);
    expect(resolveDeliverableStatus({ ...deliverable, taskIds: ['foreign-task'] }, [{ id: 'foreign-task', clientId: 'other-company' } as Task])).toBe(status);
  });

  it('derives deliverable and monthly included/completed/remaining progress', () => {
    const deliverable: Deliverable = {
      id: 'deliverable-1', clientId: 'client-1', clientName: 'Acme', planId: 'plan-1', cycleId: 'cycle-1',
      serviceItemId: 'item-1', sequence: 1, title: 'Video 1', status: 'Planned', taskIds: ['task-1', 'task-2'], attachments: [],
      createdAt: '2026-08-15T00:00:00.000Z', updatedAt: '2026-08-15T00:00:00.000Z',
    };
    const task = (id: string, completed: boolean, required = true): Task => ({
      id, clientId: 'client-1', deliverableId: deliverable.id, clientName: 'Acme', serviceType: 'Video', title: id,
      description: '', department: 'Video Editor', assignedTo: 'editor', createdBy: 'admin', startDate: '2026-08-15', dueDate: '',
      priority: 'Medium', status: completed ? 'Completed' : 'In Progress', completionPercentage: completed ? 100 : 50,
      isCompleted: completed, revisionCount: 0, clientApprovalStatus: 'Pending', isRecurring: false, comments: [], approvalHistory: [],
      workflowStepRequired: required,
    });
    expect(resolveDeliverableStatus(deliverable, [task('task-1', true), task('task-2', false, false)])).toBe('Ready');
    expect(resolveDeliverableStatus(deliverable, [{ ...task('task-1', false), clientId: 'other-company' }])).toBe('Planned');
    expect(resolveDeliverableStatus({ ...deliverable, status: 'Delivered' }, [{ ...task('task-1', false), clientId: 'other-company' }])).toBe('Delivered');
    expect(resolveDeliverableStatus(deliverable, [{ ...task('task-1', true), deliverableId: undefined }])).toBe('Ready');
    const cycle = {
      id: 'cycle-1', clientId: 'client-1', clientName: 'Acme', planId: 'plan-1', planRevision: 1,
      periodStart: '2026-08-15', periodEnd: '2026-09-14', status: 'Published' as const, currency: 'MYR' as const,
      serviceItems: items, discountType: 'none' as const, discountValue: 0, taxRateBps: 0,
      createdAt: '2026-08-15T00:00:00.000Z', updatedAt: '2026-08-15T00:00:00.000Z',
    };
    expect(getCycleServiceProgress(cycle, [{ ...deliverable, status: 'Delivered' }, { ...deliverable, id: 'deliverable-2', sequence: 2, status: 'Ready' }])).toEqual([
      // Ready (all required tasks complete) counts as done, same as Delivered.
      { serviceItemId: 'item-1', name: 'Video', included: 2, completed: 2, remaining: 0 },
    ]);
    expect(getCycleServiceProgress(cycle, [
      { ...deliverable, status: 'Delivered' },
      { ...deliverable, id: 'foreign', clientId: 'other-company', clientName: 'Other', status: 'Delivered' },
    ])).toEqual([{ serviceItemId: 'item-1', name: 'Video', included: 1, completed: 1, remaining: 0 }]);
    // Legacy deliverables that omit clientId still count for their cycle.
    expect(getCycleServiceProgress(cycle, [
      { ...deliverable, status: 'Delivered' },
      { ...deliverable, id: 'legacy', clientId: undefined, status: 'Delivered' },
    ])).toEqual([{ serviceItemId: 'item-1', name: 'Video', included: 2, completed: 2, remaining: 0 }]);
  });
});

describe('billing-day transition boundaries', () => {
  it.each([
    ['2026-01-31', 15, '2026-02-15', '2026-02-14'],
    ['2028-02-29', 31, '2028-03-31', '2028-03-30'],
    ['2026-02-28', 31, '2026-03-31', '2026-03-30'],
    ['2026-12-31', 1, '2027-01-01', '2026-12-31'],
    ['2028-02-28', 31, '2028-02-29', '2028-02-28'],
  ])('previews %s changing to day %i without moving the preserved start', (start, day, following, end) => {
    expect(nextBillingDate(start, Number(day))).toBe(following);
    expect(cyclePeriodEnd(start, Number(day))).toBe(end);
    expect(end >= start).toBe(true);
  });
});

describe('nextRevisionBoundary', () => {
  it('uses the next cycle start even after it has passed, so a late plan leaves no gap', () => {
    expect(nextRevisionBoundary({ nextCycleStart: '2026-11-16', billingDay: 16 }, '2026-11-04')).toBe('2026-11-16');
    expect(nextRevisionBoundary({ nextCycleStart: '2026-10-16', billingDay: 16 }, '2026-11-04')).toBe('2026-10-16');
    expect(nextRevisionBoundary({ nextCycleStart: '2026-11-04', billingDay: 4 }, '2026-11-04')).toBe('2026-11-04');
    expect(nextRevisionBoundary({ billingDay: 31 }, '2026-11-04')).toBe('2026-11-30');
  });
});

describe('revision start dates', () => {
  const source = { nextCycleStart: '2026-11-16', billingDay: 16 };

  it('accepts only the plan’s billing dates, from the next boundary up to a year ahead', () => {
    expect(isRevisionStartBoundary(source, '2026-11-16', '2026-11-04')).toBe(true);
    expect(isRevisionStartBoundary(source, '2026-12-16', '2026-11-04')).toBe(true);
    expect(isRevisionStartBoundary(source, '2027-11-16', '2026-11-04')).toBe(true);
    expect(isRevisionStartBoundary(source, '2027-12-16', '2026-11-04')).toBe(false);
    expect(isRevisionStartBoundary(source, '2026-11-15', '2026-11-04')).toBe(false);
    expect(isRevisionStartBoundary(source, '2026-10-16', '2026-11-04')).toBe(false);
    expect(isRevisionStartBoundary(source, 'not a date', '2026-11-04')).toBe(false);
  });

  it('follows short months for late billing days', () => {
    const late = { billingDay: 31 };
    expect(isRevisionStartBoundary(late, '2026-01-31', '2026-01-10')).toBe(true);
    expect(isRevisionStartBoundary(late, '2026-02-28', '2026-01-10')).toBe(true);
    expect(isRevisionStartBoundary(late, '2026-03-31', '2026-01-10')).toBe(true);
    expect(isRevisionStartBoundary(late, '2026-02-27', '2026-01-10')).toBe(false);
  });

  it('uses the chosen later date, and otherwise rolls forward to the next boundary', () => {
    expect(resolveRevisionStart(source, '2026-12-16', '2026-11-04')).toBe('2026-12-16');
    expect(resolveRevisionStart(source, '2026-11-16', '2026-11-04')).toBe('2026-11-16');
    expect(resolveRevisionStart(source, '2026-10-16', '2026-11-04')).toBe('2026-11-16');
    expect(resolveRevisionStart(source, '2026-12-20', '2026-11-04')).toBe('2026-11-16');
    expect(resolveRevisionStart(source, undefined, '2026-11-04')).toBe('2026-11-16');
  });
});
