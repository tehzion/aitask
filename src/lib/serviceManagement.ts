import type {
  ClientServicePlan,
  Deliverable,
  ServiceCycle,
  ServiceItem,
  ServicePricingSnapshot,
  ServiceWorkflowSnapshot,
  ServiceWorkflowTemplate,
  Task,
} from '../types';
import type { AppLocale } from './i18n';
import { isWorkflowTaskSatisfied } from './workflowReview';

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const utcDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

export const clampBillingDate = (year: number, monthIndex: number, billingDay: number) => {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return isoDate(new Date(Date.UTC(year, monthIndex, Math.min(Math.max(1, billingDay), lastDay))));
};

export const nextBillingDate = (afterDate: string, billingDay: number) => {
  const after = utcDate(afterDate);
  let year = after.getUTCFullYear();
  let month = after.getUTCMonth();
  let candidate = clampBillingDate(year, month, billingDay);
  if (candidate <= afterDate) {
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
    candidate = clampBillingDate(year, month, billingDay);
  }
  return candidate;
};

/**
 * The billing boundary a draft revision of an active plan can be scheduled
 * for: the source plan's next cycle start. Months are no longer created
 * automatically, so that date stays open until someone schedules next
 * month's plan, even when it has already passed: a plan written late still
 * starts the day after the previous month ended, with no gap. Without a
 * recorded start, the next billing day after today is used.
 */
export const nextRevisionBoundary = (source: Pick<ClientServicePlan, 'nextCycleStart' | 'billingDay'>, today: string) => (
  source.nextCycleStart || nextBillingDate(today, source.billingDay)
);

/** How far ahead a draft revision may be scheduled, in billing cycles. */
export const REVISION_START_HORIZON = 12;

/**
 * True when `date` is one of the source plan's billing boundaries, from the next
 * boundary up to REVISION_START_HORIZON cycles ahead. Revisions only take effect
 * at these boundaries, because cycles run billing day to billing day.
 */
export const isRevisionStartBoundary = (source: Pick<ClientServicePlan, 'nextCycleStart' | 'billingDay'>, date: string, today: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  let boundary = nextRevisionBoundary(source, today);
  for (let step = 0; step <= REVISION_START_HORIZON; step += 1) {
    if (boundary === date) return true;
    if (boundary > date) return false;
    boundary = nextBillingDate(boundary, source.billingDay);
  }
  return false;
};

/**
 * The boundary a draft revision will start on: the date the person chose when it
 * is a valid, later boundary, otherwise the next boundary. A saved date that has
 * already passed therefore rolls forward instead of going stale.
 */
export const resolveRevisionStart = (source: Pick<ClientServicePlan, 'nextCycleStart' | 'billingDay'>, requested: string | undefined, today: string, earliest = '') => {
  const first = nextRevisionBoundary(source, today);
  if (requested && isEarlyRevisionStart(source, requested, today, earliest)) return requested;
  return requested && requested > first && isRevisionStartBoundary(source, requested, today) ? requested : first;
};

/**
 * The earliest date a next-month plan may start, when it starts early: the day
 * after the running month began. The running month then ends the day before
 * the chosen date (client feedback, 9 Dec 2026). '' when the plan has no month
 * running up to its next billing date, so only billing dates are offered.
 */
export const earliestRevisionStart = (
  source: Pick<ClientServicePlan, 'id' | 'nextCycleStart' | 'billingDay'>,
  cycles: readonly Pick<ServiceCycle, 'planId' | 'status' | 'periodStart' | 'periodEnd'>[],
  today: string,
) => {
  const first = nextRevisionBoundary(source, today);
  const running = cycles
    .filter(cycle => cycle.planId === source.id && cycle.status !== 'Cancelled' && cycle.periodStart < first && cycle.periodEnd >= addDays(first, -1))
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart))[0];
  return running ? addDays(running.periodStart, 1) : '';
};

/** True when `date` starts a next-month plan early, inside the running month. */
export const isEarlyRevisionStart = (source: Pick<ClientServicePlan, 'nextCycleStart' | 'billingDay'>, date: string, today: string, earliest: string) => (
  Boolean(earliest) && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= earliest && date < nextRevisionBoundary(source, today)
);

export const addDays = (value: string, days: number) => {
  const date = utcDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
};

export const cyclePeriodEnd = (periodStart: string, billingDay: number) => {
  const next = utcDate(nextBillingDate(periodStart, billingDay));
  next.setUTCDate(next.getUTCDate() - 1);
  return isoDate(next);
};

/**
 * The last day covered by a company's months, so a restarted plan can warn
 * when its first month would overlap one that already exists. Cancelled
 * months are left out. Returns '' when the company has no months.
 */
export const latestMonthEnd = (cycles: readonly ServiceCycle[], clientId: string) => cycles
  .filter(cycle => cycle.clientId === clientId && cycle.status !== 'Cancelled')
  .reduce((latest, cycle) => cycle.periodEnd > latest ? cycle.periodEnd : latest, '');

/** A revision changes future service scope, not the start of the contract. */
export const getPlanContractStartDate = (plan: ClientServicePlan, plans: readonly ClientServicePlan[]) => {
  let current = plan;
  const visited = new Set([plan.id]);
  while (current.supersedesPlanId && !visited.has(current.supersedesPlanId)) {
    const previous = plans.find(item => item.id === current.supersedesPlanId && item.clientId === plan.clientId);
    if (!previous) break;
    visited.add(previous.id);
    current = previous;
  }
  return current.startDate;
};

export const calculateServiceSubtotalMinor = (items: ServiceItem[]) => items.reduce(
  (sum, item) => sum + Math.max(0, Math.trunc(item.quantity)) * Math.max(0, Math.trunc(item.unitPriceMinor)),
  0,
);

export const calculatePlanTotalMinor = (
  items: ServiceItem[],
  discountType: ClientServicePlan['discountType'],
  discountValue: number,
  taxRateBps: number,
) => {
  const subtotal = calculateServiceSubtotalMinor(items);
  const discount = discountType === 'percent'
    ? Math.round(subtotal * Math.min(10_000, Math.max(0, discountValue)) / 10_000)
    : discountType === 'fixed'
      ? Math.min(subtotal, Math.max(0, Math.trunc(discountValue)))
      : 0;
  const taxable = Math.max(0, subtotal - discount);
  const tax = Math.round(taxable * Math.min(10_000, Math.max(0, taxRateBps)) / 10_000);
  return { subtotal, discount, tax, total: taxable + tax };
};

export const snapshotWorkflow = (template: ServiceWorkflowTemplate): ServiceWorkflowSnapshot => ({
  templateId: template.id,
  templateRevision: template.revision,
  templateName: template.name,
  name: template.name,
  steps: template.steps
    .map(step => ({ ...step }))
    .sort((left, right) => left.order - right.order),
});

export const makePricingSnapshot = (data: {
  id: string;
  clientId: string;
  parentType: ServicePricingSnapshot['parentType'];
  parentId: string;
  items?: ServiceItem[];
  discountType?: ServicePricingSnapshot['discountType'];
  discountValue?: number;
  taxRateBps?: number;
  now?: string;
}): ServicePricingSnapshot => {
  const items = data.items || [];
  const discountType = data.discountType || 'none';
  const discountValue = Math.max(0, Math.trunc(data.discountValue || 0));
  const taxRateBps = Math.max(0, Math.min(10_000, Math.trunc(data.taxRateBps || 0)));
  const totals = calculatePlanTotalMinor(items, discountType, discountValue, taxRateBps);
  const subtotalMinor = totals.subtotal;
  const discountMinor = discountType === 'percent'
    ? Math.round(subtotalMinor * Math.min(10_000, discountValue) / 10_000)
    : discountType === 'fixed' ? Math.min(subtotalMinor, discountValue) : 0;
  const taxable = Math.max(0, subtotalMinor - discountMinor);
  const taxMinor = Math.round(taxable * taxRateBps / 10_000);
  const now = data.now || new Date().toISOString();
  return {
    id: data.id,
    clientId: data.clientId,
    parentType: data.parentType,
    parentId: data.parentId,
    currency: 'MYR',
    itemPrices: items.map(item => ({ serviceItemId: item.id, unitPriceMinor: Math.max(0, Math.trunc(item.unitPriceMinor)) })),
    discountType,
    discountValue,
    taxRateBps,
    subtotalMinor,
    discountMinor,
    taxMinor,
    totalMinor: taxable + taxMinor,
    createdAt: now,
    updatedAt: now,
  };
};

export const applyPricingSnapshot = <T extends { serviceItems?: ServiceItem[]; discountType?: ClientServicePlan['discountType']; discountValue?: number; taxRateBps?: number }>(
  item: T,
  pricing?: ServicePricingSnapshot,
): T => {
  if (!pricing) return item;
  const prices = new Map(pricing.itemPrices.map(line => [line.serviceItemId, line.unitPriceMinor]));
  return {
    ...item,
    serviceItems: item.serviceItems?.map(serviceItem => ({
      ...serviceItem,
      unitPriceMinor: prices.get(serviceItem.id) ?? serviceItem.unitPriceMinor,
    })),
    discountType: pricing.discountType,
    discountValue: pricing.discountValue,
    taxRateBps: pricing.taxRateBps,
  };
};

export const stripServiceItemPrices = (items: ServiceItem[]): ServiceItem[] => items.map(item => ({ ...item, unitPriceMinor: 0 }));

export const resolveDeliverableStatus = (
  deliverable: Deliverable,
  tasks: Task[],
  cycles: ServiceCycle[] = [],
): Deliverable['status'] => {
  const linked = tasks.filter(task => task.clientId === deliverable.clientId && (task.deliverableId === deliverable.id || deliverable.taskIds?.includes(task.id)));
  const workflow = cycles.find(cycle => cycle.id === deliverable.cycleId && cycle.clientId === deliverable.clientId)
    ?.serviceItems?.find(item => item.id === deliverable.serviceItemId)?.workflow;
  const workflowComplete = !workflow || workflow.steps.filter(step => step.required !== false).every(step => linked.some(task =>
    task.deliverableId === deliverable.id && task.serviceCycleId === deliverable.cycleId
    && task.workflowTemplateId === workflow.templateId && task.workflowTemplateRevision === workflow.templateRevision
    && task.workflowStepId === step.id && isWorkflowTaskSatisfied({ ...task, workflowStepKind: step.kind, workflowStepRequired: step.required }, linked)));
  // Task-free services (such as management fees) are tracked manually.
  if (!linked.length) return !workflowComplete && ['Ready', 'Delivered'].includes(deliverable.status) ? 'Planned' : deliverable.status;
  const required = linked.filter(task => task.workflowStepRequired !== false);
  const allRequiredComplete = workflowComplete && required.every(task => isWorkflowTaskSatisfied(task, linked));
  if (allRequiredComplete) return deliverable.status === 'Delivered' ? 'Delivered' : 'Ready';
  const anyStarted = linked.some(task => task.status !== 'Pending' || task.completionPercentage > 0 || task.revisionCount > 0);
  return anyStarted ? 'In Progress' : 'Planned';
};

export const canSetDeliverableStatus = (
  deliverable: Deliverable,
  status: Deliverable['status'],
  tasks: Task[],
  cycles: ServiceCycle[] = [],
  canonicalProgress = false,
) => (canonicalProgress && ['Ready', 'Delivered'].includes(deliverable.status) && ['Ready', 'Delivered'].includes(status))
  || resolveDeliverableStatus({ ...deliverable, status }, tasks, cycles) === status;

/**
 * Progress counts completed work: a deliverable whose required tasks are all
 * complete (Ready) counts the same as one the PM has confirmed (Delivered).
 * Delivered stays the separate "sent to the client" confirmation.
 */
export const isDeliverableWorkDone = (deliverable: Pick<Deliverable, 'status'>) => (
  deliverable.status === 'Ready' || deliverable.status === 'Delivered'
);

export const getCycleServiceProgress = (cycle: ServiceCycle, deliverables: Deliverable[]) => cycle.serviceItems.map(item => {
  // A cycle id is unique to one client, so the clientId comparison is only a
  // defensive cross-check. Keep legacy/edge deliverables that omit clientId
  // instead of dropping them from the cycle's progress.
  const slots = deliverables.filter(deliverable => deliverable.cycleId === cycle.id
    && (!deliverable.clientId || !cycle.clientId || deliverable.clientId === cycle.clientId)
    && deliverable.serviceItemId === item.id);
  const completed = slots.filter(isDeliverableWorkDone).length;
  return { serviceItemId: item.id, name: item.name, included: slots.length, completed, remaining: Math.max(0, slots.length - completed) };
});

export const addDaysClamped = (periodStart: string, offset: number | undefined, periodEnd: string) => {
  if (offset === undefined) return '';
  const date = utcDate(periodStart);
  date.setUTCDate(date.getUTCDate() + Math.max(0, Math.trunc(offset)));
  return [isoDate(date), periodEnd].sort()[0];
};

export const SHORT_VIDEO_WORKFLOW_TEMPLATE: ServiceWorkflowTemplate = {
  id: 'SWT-short-video-production',
  name: 'Short Video Production',
  description: 'Editable ten-step production flow for short-form video deliverables.',
  serviceTypes: ['Short Video', 'Video'],
  revision: 1,
  isActive: true,
  steps: [
    ['Content Idea', 'Operation', 'work', false],
    ['Script Writing', 'Operation', 'work', false],
    ['Script Internal Review', 'Operation', 'internal_review', false],
    ['Client Script Approval', 'Operation', 'client_approval', true],
    ['Shooting', 'Video Shooting', 'work', false],
    ['Video Editing', 'Video Editor', 'work', false],
    ['Internal Review', 'Operation', 'internal_review', false],
    ['Client Approval', 'Operation', 'client_approval', true],
    ['Revision', 'Video Editor', 'work', false],
    ['Posting', 'Operation', 'publishing', true],
  ].map(([title, department, kind, clientVisible], index) => ({
    id: `SWTS-short-video-${index + 1}`,
    order: index + 1,
    title: String(title),
    department: department as ServiceWorkflowTemplate['steps'][number]['department'],
    kind: kind as ServiceWorkflowTemplate['steps'][number]['kind'],
    clientVisible: Boolean(clientVisible),
    required: true,
  })),
  createdAt: '2026-08-15T00:00:00.000Z',
  updatedAt: '2026-08-15T00:00:00.000Z',
};

export const makeCycleRecords = (
  plan: ClientServicePlan,
  periodStart: string,
  makeId: (prefix: string) => string,
  now = new Date().toISOString(),
): { cycle: ServiceCycle; deliverables: Deliverable[] } => {
  const cycleId = makeId('CY');
  const cycle: ServiceCycle = {
    id: cycleId,
    clientId: plan.clientId,
    clientName: plan.clientName,
    planId: plan.id,
    planRevision: plan.revision,
    periodStart,
    periodEnd: cyclePeriodEnd(periodStart, plan.billingDay),
    status: 'Draft',
    currency: plan.currency,
    serviceItems: plan.serviceItems.map(item => ({
      ...item,
      platforms: [...item.platforms],
      workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
    })),
    discountType: plan.discountType,
    discountValue: plan.discountValue,
    taxRateBps: plan.taxRateBps,
    createdAt: now,
    updatedAt: now,
  };
  const deliverables = plan.serviceItems.flatMap(item => (
    Array.from({ length: Math.max(0, Math.trunc(item.quantity)) }, (_, index): Deliverable => ({
      id: makeId('DL'),
      clientId: plan.clientId,
      clientName: plan.clientName,
      planId: plan.id,
      cycleId,
      serviceItemId: item.id,
      sequence: index + 1,
      title: `${item.name} ${index + 1}`,
      status: 'Planned',
      taskIds: [],
      attachments: [],
      createdAt: now,
      updatedAt: now,
    }))
  ));
  return { cycle, deliverables };
};

export const formatMoney = (minor: number, currency = 'MYR', locale: AppLocale = 'en') => new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-MY', {
  style: 'currency',
  currency,
}).format(minor / 100);
