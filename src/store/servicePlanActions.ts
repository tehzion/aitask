import { isTaskAssignee } from '../lib/taskAssignees';
import {
  PLAN_DATES_ROLE_MESSAGE,
  PLAN_EDIT_ROLE_MESSAGE,
  PLAN_MONTHS_ROLE_MESSAGE,
  canEditClientPlanDates,
  canEditClientPlans,
  canEditPastMonths,
  canEditPlanMonths,
  canEditTask,
  canManageClientPlans,
  canManageServiceCycles,
  canOpenServiceClient,
  canRecordPayments,
  canViewServicePrices,
  isBossKoo,
} from '../lib/access';
import type { ClientProfile, ClientServicePlan, Deliverable, ServiceCycle, ServicePricingSnapshot, Task } from '../types';
import { safeHttpsUrl } from '../lib/security';
import {
  canSetDeliverableStatus,
  earliestRevisionStart,
  getPlanContractStartDate,
  isEarlyRevisionStart,
  isLaterRevisionStart,
  makeCycleRecords,
  makePricingSnapshot,
  nextBillingDate,
  resolveDeliverableStatus,
  resolveRevisionStart,
} from '../lib/serviceManagement';
import { useToastStore } from './useToastStore';
import { msg } from '../lib/messages';
import { MONTH_EDIT_LOCKED_MESSAGE, getBillingToday, isMonthEditLocked, validateRevisionItems } from '../lib/monthlyRecords';
import { cyclePaymentSummary } from '../lib/cyclePayments';
import { shouldUseSecureSupabase } from '../lib/supabaseClient';
import {
  addSecureMonthAddon,
  deleteSecureClientPlan,
  editSecureMonthServices,
  editSecureRunningPlan,
  removeSecureMonthAddon,
  removeSecureServiceMonth,
  updateSecureClientPlanDates,
  updateSecureServiceMonthDates,
} from '../lib/secureWorkspace';
import {
  addMonthAddon as addMonthAddonState,
  deleteClientPlan as deleteClientPlanState,
  editMonthServices as editMonthServicesState,
  editRunningPlan as editRunningPlanState,
  removeMonthAddon as removeMonthAddonState,
} from '../lib/planEdits';
import { isAwaitingClientReview } from '../lib/clientPortal';
import { CLIENT_REMINDER_COOLDOWN_MS, CLIENT_REMINDER_TITLE, lastClientReminderAt } from '../lib/clientReviewFollowUp';
import { allowedServiceCycleTransitions, checkServiceMonthDates, cleanProfileText, isServiceClientInScope, isValidIsoDate, makeNotification, normalizeClientKey, nowId, pendingMutationMessage, planLineage, realignNextMonth, recordLocalPlanDateActivity, serviceClientScopeError } from './storeRules';
import type { StoreState } from './index';

// Client plans, their months, payments and deliverables. Moved out of index.ts
// unchanged. The store passes in what it keeps to itself, so this file never
// loads the store.
export type ServicePlanActions = Pick<StoreState,
  | 'createClientWithPlan'
  | 'createClientPlan'
  | 'recordServiceCyclePayment'
  | 'voidServiceCyclePayment'
  | 'createClientPlanRevision'
  | 'scheduleClientPlanRevision'
  | 'returnClientPlanRevisionToDraft'
  | 'updateDraftClientPlan'
  | 'updateActivePlanDates'
  | 'changeClientPlanDates'
  | 'updateServiceMonthDates'
  | 'removeServiceMonth'
  | 'editRunningPlan'
  | 'editMonthServices'
  | 'deleteClientPlan'
  | 'addMonthAddon'
  | 'removeMonthAddon'
  | 'activateClientPlan'
  | 'generateDueLocalServiceCycles'
  | 'setClientPlanStatus'
  | 'setServiceCycleStatus'
  | 'remindClientReview'
  | 'updateDeliverableStatus'
  | 'correctDeliverableName'
>;

export const createServicePlanActions = ({ set, get, isWorkspaceMutationLocked, markIntendedChange, applyActivePlanDates, deriveServiceProgress }: {
  set: (patch: Partial<StoreState> | ((state: StoreState) => Partial<StoreState>)) => void;
  get: () => StoreState;
  isWorkspaceMutationLocked: (state: StoreState) => boolean;
  markIntendedChange: (entityType: 'client' | 'project', entityId: string, label: string) => void;
  applyActivePlanDates: (
    planId: string,
    data: Partial<Pick<ClientServicePlan, 'startDate' | 'billingDay' | 'contractEndDate'>>,
    options?: { dryRun?: boolean },
  ) => { ok: boolean; error?: string };
  deriveServiceProgress: (tasks: Task[], deliverables: Deliverable[], cycles: ServiceCycle[]) => { tasks: Task[]; deliverables: Deliverable[]; serviceCycles: ServiceCycle[] };
}): ServicePlanActions => ({
  createClientWithPlan: (data) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const actor = state.currentUser;
    if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot create client plans.' };
    const clientName = data.clientName.trim().slice(0, 240);
    if (!clientName) return { ok: false, error: 'Company name is required.' };
    if (state.clients.some(client => !client.discovered && normalizeClientKey(client.clientName) === normalizeClientKey(clientName))) {
      return { ok: false, error: 'This company already exists. Open its workspace to add a plan.' };
    }
    const serviceItems = data.serviceItems.map(item => ({
      ...item,
      id: item.id || nowId('SI'),
      name: item.name.trim().slice(0, 160),
      platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
      unit: item.unit.trim().slice(0, 80) || 'item',
      quantity: Math.max(1, Math.trunc(item.quantity)),
      unitPriceMinor: Math.max(0, Math.trunc(item.unitPriceMinor)),
      description: cleanProfileText(item.description, 2000),
      workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
    })).filter(item => item.name);
    if (!serviceItems.length) return { ok: false, error: 'Add at least one service item.' };
    if (serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'A plan can generate at most 400 deliverables per cycle.' };
    if (!isValidIsoDate(data.startDate)) return { ok: false, error: 'Choose a valid service start date.' };
    const now = new Date().toISOString();
    const clientId = nowId('CL');
    const planId = nowId('PLN');
    const client: ClientProfile = {
      id: clientId,
      clientName,
      createdBy: actor?.id,
      contactPerson: cleanProfileText(data.contactPerson, 160),
      email: cleanProfileText(data.email, 320),
      phone: cleanProfileText(data.phone, 80),
      address: cleanProfileText(data.address, 1000),
      website: data.website?.trim() ? safeHttpsUrl(data.website) || undefined : undefined,
      facebookPage: data.facebookPage?.trim() ? safeHttpsUrl(data.facebookPage) || undefined : undefined,
      notes: cleanProfileText(data.notes, 5000),
      createdAt: now,
      updatedAt: now,
    };
    const plan: ClientServicePlan = {
      id: planId,
      clientId,
      clientName,
      name: data.planName.trim().slice(0, 160) || `${clientName} Service Plan`,
      origin: data.origin,
      sourcePackageId: data.sourcePackageId,
      sourcePackageRevision: data.sourcePackageRevision,
      revision: 1,
      status: 'Draft',
      currency: 'MYR',
      serviceItems,
      discountType: data.discountType,
      discountValue: Math.max(0, Math.trunc(data.discountValue)),
      taxRateBps: Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps))),
      startDate: data.startDate,
      billingDay: Math.min(31, Math.max(1, Math.trunc(data.billingDay))),
      contractEndDate: data.contractEndDate && isValidIsoDate(data.contractEndDate) ? data.contractEndDate : undefined,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    const pricing = makePricingSnapshot({
      id: nowId('PRICE'), clientId, parentType: 'client_plan', parentId: planId, items: serviceItems,
      discountType: plan.discountType, discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
    });
    markIntendedChange('client', client.id, client.clientName);
    set(current => ({
      clients: [...current.clients, client],
      clientPlans: [...current.clientPlans, plan],
      servicePricingSnapshots: [...current.servicePricingSnapshots, pricing],
    }));
    useToastStore.getState().addToast(msg('plan.draftCreated', { name: clientName }), 'success');
    return { ok: true, clientId, planId };
  },

  createClientPlan: (clientId, data) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const actor = state.currentUser;
    if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot create client plans.' };
    const client = state.clients.find(item => item.id === clientId);
    if (!client) return { ok: false, error: 'Choose an existing company before creating a plan.' };
    if (!isServiceClientInScope(state, client.id)) return { ok: false, error: serviceClientScopeError };

    const serviceItems = data.serviceItems.map(item => ({
      ...item,
      id: item.id || nowId('SI'),
      name: item.name.trim().slice(0, 160),
      platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
      unit: item.unit.trim().slice(0, 80) || 'item',
      quantity: Math.max(1, Math.trunc(item.quantity)),
      unitPriceMinor: Math.max(0, Math.trunc(item.unitPriceMinor)),
      description: cleanProfileText(item.description, 2000),
      workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
    })).filter(item => item.name);
    if (!serviceItems.length) return { ok: false, error: 'Add at least one service item.' };
    if (serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'A plan can generate at most 400 deliverables per cycle.' };
    if (!isValidIsoDate(data.startDate)) return { ok: false, error: 'Choose a valid service start date.' };

    const now = new Date().toISOString();
    const planId = nowId('PLN');
    const plan: ClientServicePlan = {
      id: planId,
      clientId,
      clientName: client.clientName,
      name: data.planName.trim().slice(0, 160) || `${client.clientName} Service Plan`,
      origin: data.origin,
      sourcePackageId: data.sourcePackageId,
      sourcePackageRevision: data.sourcePackageRevision,
      revision: 1,
      status: 'Draft',
      currency: 'MYR',
      serviceItems,
      discountType: data.discountType,
      discountValue: Math.max(0, Math.trunc(data.discountValue)),
      taxRateBps: Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps))),
      startDate: data.startDate,
      billingDay: Math.min(31, Math.max(1, Math.trunc(data.billingDay))),
      contractEndDate: data.contractEndDate && isValidIsoDate(data.contractEndDate) ? data.contractEndDate : undefined,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    const pricing = makePricingSnapshot({
      id: nowId('PRICE'), clientId, parentType: 'client_plan', parentId: planId, items: serviceItems,
      discountType: plan.discountType, discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
    });
    set(current => ({
      clientPlans: [...current.clientPlans, plan],
      servicePricingSnapshots: [...current.servicePricingSnapshots, pricing],
    }));
    useToastStore.getState().addToast(msg('plan.createdForClient', { name: client.clientName }), 'success');
    return { ok: true, planId };
  },

  recordServiceCyclePayment: (cycleId, amountMinor, paymentDate, details) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const actor = state.currentUser;
    const cycle = state.serviceCycles.find(item => item.id === cycleId);
    if (!actor || actor.role === 'Client' || !cycle || !canRecordPayments(actor, state.rolePermissions) || !canOpenServiceClient(actor, cycle.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, cycle.clientId) || !['Published','Completed'].includes(cycle.status)) return { ok: false, error: 'You cannot record payments for this client.' };
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return { ok: false, error: 'Enter a positive amount in MYR.' };
    if (!isValidIsoDate(paymentDate) || paymentDate > getBillingToday()) return { ok: false, error: 'Choose a payment date that is not in the future.' };
    const summary = cyclePaymentSummary(cycle, state.servicePricingSnapshots, state.serviceCyclePayments);
    if (amountMinor > summary.remaining) return { ok: false, error: 'The amount exceeds the remaining balance.' };
    const id = nowId('PAY');
    set({ serviceCyclePayments: [...state.serviceCyclePayments, { method: details?.method, reference: details?.reference, proofPath: details?.proofPath, id, cycleId, clientId: cycle.clientId, amountMinor, paymentDate, createdBy: actor.id, createdAt: new Date().toISOString() }] });
    return { ok: true, id };
  },
  voidServiceCyclePayment: (paymentId, reason) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const actor = state.currentUser;
    const receipt = state.serviceCyclePayments.find(item => item.id === paymentId);
    if (!actor || actor.role === 'Client' || !receipt || !canRecordPayments(actor, state.rolePermissions) || !canOpenServiceClient(actor, state.clients.find(c => c.id === receipt.clientId)?.clientName || '', state.tasks, state.rolePermissions, state.clients, state.projects, receipt.clientId)) return { ok: false, error: 'You cannot record payments for this client.' };
    if (receipt.voidedAt) return { ok: false, error: 'This receipt has already been voided.' };
    if (!reason.trim()) return { ok: false, error: 'Enter a reason for voiding this receipt.' };
    set({ serviceCyclePayments: state.serviceCyclePayments.map(item => item.id === paymentId ? { ...item, voidedAt: new Date().toISOString(), voidedBy: actor.id, voidReason: reason.trim().slice(0, 1000) } : item) });
    return { ok: true };
  },
  createClientPlanRevision: (planId) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canManageClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot revise client plans.' };
    const source = state.clientPlans.find(item => item.id === planId);
    if (!source || !['Active', 'Paused', 'Ended'].includes(source.status)) return { ok: false, error: 'Only a running, paused or ended plan can be renewed.' };
    if (!isServiceClientInScope(state, source.clientId)) return { ok: false, error: serviceClientScopeError };
    const pending = state.clientPlans.find(item => item.supersedesPlanId === source.id && item.status === 'Draft');
    if (pending) return { ok: true, planId: pending.id };
    const now = new Date().toISOString();
    const nextPlanId = nowId('PLN');
    const revision = Math.max(0, ...state.clientPlans.filter(item => item.clientId === source.clientId).map(item => item.revision)) + 1;
    const latestCycle = state.serviceCycles
      .filter(cycle => cycle.clientId === source.clientId && cycle.planId === source.id)
      .sort((left, right) => right.periodStart.localeCompare(left.periodStart))[0];
    const effectiveFromCycleStart = source.nextCycleStart
      || (latestCycle ? nextBillingDate(latestCycle.periodStart, source.billingDay) : undefined)
      || nextBillingDate(getBillingToday(), source.billingDay);
    const nextPlan: ClientServicePlan = {
      ...source,
      id: nextPlanId,
      version: undefined,
      revision,
      status: 'Draft',
      supersedesPlanId: source.id,
      effectiveFromCycleStart,
      revisionScheduleStatus: 'draft',
      startDate: effectiveFromCycleStart,
      nextCycleStart: undefined,
      localDateActivity: undefined,
      serviceItems: source.serviceItems.map(item => ({
        ...item,
        platforms: [...item.platforms],
        workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
      })),
      createdBy: state.currentUser!.id,
      createdAt: now,
      updatedAt: now,
    };
    const sourcePricing = state.servicePricingSnapshots.find(item => item.parentId === source.id);
    const pricing = makePricingSnapshot({
      id: nowId('PRICE'), clientId: source.clientId, parentType: 'client_plan', parentId: nextPlanId,
      items: nextPlan.serviceItems, discountType: sourcePricing?.discountType || source.discountType,
      discountValue: sourcePricing?.discountValue ?? source.discountValue,
      taxRateBps: sourcePricing?.taxRateBps ?? source.taxRateBps, now,
    });
    set(current => ({
      clientPlans: [...current.clientPlans, nextPlan],
      servicePricingSnapshots: canViewServicePrices(state.currentUser, state.rolePermissions) ? [...current.servicePricingSnapshots, pricing] : current.servicePricingSnapshots,
    }));
    return { ok: true, planId: nextPlanId };
  },

  scheduleClientPlanRevision: (planId, effectiveDate, expectedVersion) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!canManageClientPlans(state.currentUser, state.rolePermissions) || !plan || !isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
    if (plan.status !== 'Draft' || !plan.supersedesPlanId) return { ok: false, error: 'Only a draft revision can be scheduled.' };
    if (expectedVersion !== undefined && plan.version !== expectedVersion) return { ok: false, error: 'This revision changed elsewhere. Review the saved revision before saving.' };
    const source = state.clientPlans.find(item => item.id === plan.supersedesPlanId && item.clientId === plan.clientId);
    if (!source || source.status !== 'Active') return { ok: false, error: 'Resume the active plan before scheduling a revision.' };
    // The chosen start date counts only while it is still a valid boundary; a
    // date that has passed rolls forward to the next one (see resolveRevisionStart).
    const next = resolveRevisionStart(source, plan.startDate, getBillingToday(), earliestRevisionStart(source, state.serviceCycles, getBillingToday()));
    if (next !== effectiveDate) return { ok: false, error: 'The billing date changed. Refresh and review the next cycle before scheduling.' };
    const error = validateRevisionItems(plan.serviceItems);
    if (error) return { ok: false, error };
    set({ clientPlans: state.clientPlans.map(item => item.id === plan.id ? { ...item, revisionScheduleStatus: 'scheduled', startDate: next, effectiveFromCycleStart: next, updatedAt: new Date().toISOString() } : item) });
    return { ok: true };
  },

  returnClientPlanRevisionToDraft: (planId, expectedVersion) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!canManageClientPlans(state.currentUser, state.rolePermissions) || !plan || !isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
    if (plan.status !== 'Draft' || !plan.supersedesPlanId) return { ok: false, error: 'This revision is already in use. Create a new revision for next month.' };
    if (expectedVersion !== undefined && plan.version !== expectedVersion) return { ok: false, error: 'This revision changed elsewhere. Review the saved revision before saving.' };
    set({ clientPlans: state.clientPlans.map(item => item.id === plan.id ? { ...item, revisionScheduleStatus: 'draft', updatedAt: new Date().toISOString() } : item) });
    return { ok: true };
  },

  updateDraftClientPlan: (planId, data) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canManageClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot edit client plans.' };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!plan || plan.status !== 'Draft') return { ok: false, error: 'Only draft plans can be edited.' };
    if (plan.revisionScheduleStatus === 'scheduled') return { ok: false, error: 'Return this scheduled plan to draft before editing.' };
    const itemError = validateRevisionItems(data.serviceItems || plan.serviceItems);
    if (itemError) return { ok: false, error: itemError };
    if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
    const mayEditPrices = canViewServicePrices(state.currentUser, state.rolePermissions);
    const serviceItems = (data.serviceItems || plan.serviceItems).map(item => ({
      ...item,
      name: item.name.trim().slice(0, 160),
      platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
      unit: item.unit.trim().slice(0, 80) || 'item',
      quantity: Math.max(1, Math.trunc(item.quantity)),
      unitPriceMinor: mayEditPrices ? Math.max(0, Math.trunc(item.unitPriceMinor))
        : plan.serviceItems.find(saved => saved.id === item.id)?.unitPriceMinor ?? 0,
      workflow: item.workflow ? { ...item.workflow, steps: item.workflow.steps.map(step => ({ ...step })) } : undefined,
    })).filter(item => item.name);
    if (!serviceItems.length || serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'Draft plans need 1–400 deliverable slots.' };
    const nextStartDate = data.startDate !== undefined
      ? (isValidIsoDate(data.startDate) ? data.startDate : plan.startDate)
      : plan.startDate;
    if (plan.supersedesPlanId && nextStartDate !== plan.startDate) {
      const revisionSource = state.clientPlans.find(item => item.id === plan.supersedesPlanId && item.clientId === plan.clientId);
      // Any date from the day after the running month began is allowed, with
      // no upper limit. Only dates before that would overlap earlier months.
      if (revisionSource?.status === 'Active' && !isLaterRevisionStart(revisionSource, nextStartDate, getBillingToday())
        && !isEarlyRevisionStart(revisionSource, nextStartDate, getBillingToday(), earliestRevisionStart(revisionSource, state.serviceCycles, getBillingToday()))) {
        return { ok: false, error: 'Start date is too early. Pick a date inside the current month or later.' };
      }
    }
    const nextBillingDay = data.billingDay !== undefined
      ? Math.min(31, Math.max(1, Math.trunc(data.billingDay)))
      : plan.billingDay;
    // Only change the contract end when the caller supplies the field; an
    // omitted key preserves the stored value. Callers clear it by passing ''.
    const nextContractEnd = data.contractEndDate !== undefined
      ? (data.contractEndDate && isValidIsoDate(data.contractEndDate) ? data.contractEndDate : undefined)
      : plan.contractEndDate;
    const contractStartDate = getPlanContractStartDate({ ...plan, startDate: nextStartDate }, state.clientPlans);
    if (nextContractEnd && nextContractEnd < contractStartDate) return { ok: false, error: 'Contract end date cannot be before the start date.' };
    const now = new Date().toISOString();
    const next: ClientServicePlan = {
      ...plan,
      ...data,
      name: data.name?.trim().slice(0, 160) || plan.name,
      serviceItems,
      startDate: nextStartDate,
      billingDay: nextBillingDay,
      discountType: mayEditPrices ? data.discountType ?? plan.discountType : plan.discountType,
      discountValue: mayEditPrices ? Math.max(0, Math.trunc(data.discountValue ?? plan.discountValue)) : plan.discountValue,
      taxRateBps: mayEditPrices ? Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps ?? plan.taxRateBps))) : plan.taxRateBps,
      contractEndDate: nextContractEnd,
      updatedAt: now,
    };
    const pricing = makePricingSnapshot({
      id: state.servicePricingSnapshots.find(item => item.parentId === plan.id)?.id || nowId('PRICE'),
      clientId: plan.clientId, parentType: 'client_plan', parentId: plan.id, items: serviceItems,
      discountType: next.discountType, discountValue: next.discountValue, taxRateBps: next.taxRateBps, now,
    });
    set(current => ({
      clientPlans: current.clientPlans.map(item => item.id === plan.id ? recordLocalPlanDateActivity(state, plan, next) : item),
      servicePricingSnapshots: !canViewServicePrices(state.currentUser, state.rolePermissions) ? current.servicePricingSnapshots : current.servicePricingSnapshots.some(item => item.parentId === plan.id)
        ? current.servicePricingSnapshots.map(item => item.parentId === plan.id ? { ...pricing, createdAt: item.createdAt } : item)
        : [...current.servicePricingSnapshots, pricing],
    }));
    return { ok: true };
  },

  updateActivePlanDates: (planId, data) => {
    const state = get();
    if (!canManageClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot edit client plans.' };
    return applyActivePlanDates(planId, data);
  },

  changeClientPlanDates: async (planId, data) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditClientPlanDates(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_DATES_ROLE_MESSAGE };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!plan) return { ok: false, error: 'Plan not found.' };
    if (plan.status === 'Draft') return { ok: false, error: 'Edit the dates on the draft plan.' };
    // Check the dates locally first, without keeping the change.
    const checked = applyActivePlanDates(planId, data, { dryRun: true });
    if (!checked.ok) return checked;
    if (!shouldUseSecureSupabase()) return applyActivePlanDates(planId, data);
    // Leaving out the contract end keeps the current one, as the local path does.
    const result = await updateSecureClientPlanDates(planId, {
      ...data,
      contractEndDate: 'contractEndDate' in data ? data.contractEndDate : plan.contractEndDate,
    });
    if (!result.ok) return result;
    await get().pullBackendNow({ force: true, silent: true });
    return { ok: true };
  },

  updateServiceMonthDates: async (cycleId, periodStart, periodEnd) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditPlanMonths(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_MONTHS_ROLE_MESSAGE };
    const checked = checkServiceMonthDates(state, cycleId, periodStart, periodEnd);
    if (!checked.ok) return checked;
    if (isMonthEditLocked(checked.cycle, getBillingToday(), canEditPastMonths(state.currentUser, state.rolePermissions))) return { ok: false, error: MONTH_EDIT_LOCKED_MESSAGE };
    if (shouldUseSecureSupabase()) {
      const result = await updateSecureServiceMonthDates(cycleId, periodStart, periodEnd);
      if (!result.ok) return result;
      await get().pullBackendNow({ force: true, silent: true });
      return { ok: true };
    }
    const now = new Date().toISOString();
    set(current => realignNextMonth({
      ...current,
      serviceCycles: current.serviceCycles.map(item => item.id === cycleId ? { ...item, periodStart, periodEnd, updatedAt: now } : item),
    }, checked.cycle.planId));
    return { ok: true };
  },

  removeServiceMonth: async (cycleId, moveToCycleId) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditPlanMonths(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_MONTHS_ROLE_MESSAGE };
    const cycle = state.serviceCycles.find(item => item.id === cycleId);
    if (!cycle) return { ok: false, error: 'Cycle not found.' };
    if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
    if (cycle.status === 'Cancelled') return { ok: false, error: 'This month has been removed.' };
    if (isMonthEditLocked(cycle, getBillingToday(), canEditPastMonths(state.currentUser, state.rolePermissions))) return { ok: false, error: MONTH_EDIT_LOCKED_MESSAGE };
    if (state.serviceCyclePayments.some(payment => payment.cycleId === cycleId && !payment.voidedAt)) {
      return { ok: false, error: 'This month has a payment recorded. Void the payment before removing the month.' };
    }
    const lineage = planLineage(state.clientPlans, cycle.planId);
    const target = moveToCycleId ? state.serviceCycles.find(item => item.id === moveToCycleId) : undefined;
    if (moveToCycleId && (!target || target.id === cycleId || !lineage.has(target.planId) || target.status === 'Cancelled' || target.status === 'Completed')) {
      return { ok: false, error: 'Choose an open month of this plan to keep.' };
    }
    if (target && isMonthEditLocked(target, getBillingToday(), canEditPastMonths(state.currentUser, state.rolePermissions))) {
      return { ok: false, error: MONTH_EDIT_LOCKED_MESSAGE };
    }
    const hasWork = state.deliverables.some(item => item.cycleId === cycleId)
      || state.cycleComments.some(item => item.cycleId === cycleId)
      || state.tasks.some(item => item.serviceCycleId === cycleId);
    if (!target && hasWork) return { ok: false, error: "Choose the month that keeps this month's deliveries and tasks." };
    if (shouldUseSecureSupabase()) {
      const result = await removeSecureServiceMonth(cycleId, target?.id);
      if (!result.ok) return result;
      await get().pullBackendNow({ force: true, silent: true });
      return { ok: true };
    }
    const now = new Date().toISOString();
    set(current => realignNextMonth({
      ...current,
      serviceCycles: current.serviceCycles.map(item => item.id === cycleId ? { ...item, status: 'Cancelled' as const, updatedAt: now } : item),
      deliverables: target ? current.deliverables.map(item => item.cycleId === cycleId ? { ...item, cycleId: target.id, updatedAt: now } : item) : current.deliverables,
      cycleComments: target ? current.cycleComments.map(item => item.cycleId === cycleId ? { ...item, cycleId: target.id, updatedAt: now } : item) : current.cycleComments,
      tasks: target ? current.tasks.map(item => item.serviceCycleId === cycleId ? { ...item, serviceCycleId: target.id, updatedAt: now } : item) : current.tasks,
    }, cycle.planId));
    return { ok: true };
  },

  editRunningPlan: async (planId, edit) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!plan) return { ok: false, error: 'Plan not found.' };
    if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
    const now = new Date().toISOString();
    const checked = editRunningPlanState(state, planId, edit, getBillingToday(), now);
    if (!checked.ok) return checked;
    if (shouldUseSecureSupabase()) {
      const result = await editSecureRunningPlan(planId, edit);
      if (!result.ok) return result;
      await get().pullBackendNow({ force: true, silent: true });
      const month = result.data?.month;
      const nextPlan = result.data?.nextPlan;
      return { ok: true, outcome: {
        month: month === 'updated' || month === 'paid' || month === 'kept' ? month : 'none',
        monthId: typeof result.data?.monthId === 'string' ? result.data.monthId : undefined,
        nextPlan: nextPlan === 'kept' ? nextPlan : 'none',
      } };
    }
    set(checked.value.state);
    return { ok: true, outcome: checked.value.outcome };
  },

  editMonthServices: async (cycleId, edit, expectedVersion) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
    const cycle = state.serviceCycles.find(value => value.id === cycleId);
    if (!cycle) return { ok: false, error: 'Month not found.' };
    if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
    const checked = editMonthServicesState(state, cycleId, edit.serviceItems, edit, new Date().toISOString());
    if (!checked.ok) return checked;
    if (shouldUseSecureSupabase()) {
      const result = await editSecureMonthServices(cycleId, edit, expectedVersion);
      if (!result.ok) return result;
      await get().pullBackendNow({ force: true, silent: true });
      return { ok: true };
    }
    set(checked.value);
    return { ok: true };
  },

  deleteClientPlan: async (planId) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!plan) return { ok: false, error: 'Plan not found.' };
    if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
    const checked = deleteClientPlanState(state, planId);
    if (!checked.ok) return checked;
    if (shouldUseSecureSupabase()) {
      const result = await deleteSecureClientPlan(planId);
      if (!result.ok) return result;
      await get().pullBackendNow({ force: true, silent: true });
      return { ok: true };
    }
    set(checked.value);
    return { ok: true };
  },

  addMonthAddon: async (cycleId, item) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
    const cycle = state.serviceCycles.find(value => value.id === cycleId);
    if (!cycle) return { ok: false, error: 'Month not found.' };
    if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
    const addon = { ...item, id: item.id || `ADDON-${crypto.randomUUID().replace(/-/g, '')}`, oneOff: true };
    const checked = addMonthAddonState(state, cycleId, addon, new Date().toISOString());
    if (!checked.ok) return checked;
    if (shouldUseSecureSupabase()) {
      const result = await addSecureMonthAddon(cycleId, addon);
      if (!result.ok) return result;
      await get().pullBackendNow({ force: true, silent: true });
      return { ok: true };
    }
    set(checked.value);
    return { ok: true };
  },

  removeMonthAddon: async (cycleId, itemId) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canEditClientPlans(state.currentUser, state.rolePermissions)) return { ok: false, error: PLAN_EDIT_ROLE_MESSAGE };
    const cycle = state.serviceCycles.find(value => value.id === cycleId);
    if (!cycle) return { ok: false, error: 'Month not found.' };
    if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
    const checked = removeMonthAddonState(state, cycleId, itemId, new Date().toISOString());
    if (!checked.ok) return checked;
    if (shouldUseSecureSupabase()) {
      const result = await removeSecureMonthAddon(cycleId, itemId);
      if (!result.ok) return result;
      await get().pullBackendNow({ force: true, silent: true });
      return { ok: true };
    }
    set(checked.value);
    return { ok: true };
  },

  activateClientPlan: (planId) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const actor = state.currentUser;
    if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot activate client plans.' };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!plan) return { ok: false, error: 'Plan not found.' };
    if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
    if (plan.status !== 'Draft' && plan.status !== 'Paused') return { ok: false, error: 'Only draft or paused plans can be activated.' };
    if (plan.status === 'Draft' && plan.supersedesPlanId) {
      const sourcePlan = state.clientPlans.find(item => item.id === plan.supersedesPlanId && item.clientId === plan.clientId);
      if (sourcePlan?.status !== 'Ended') return { ok: false, error: 'Review and schedule this revision for next month.' };
    }
    if (state.clientPlans.some(item => item.clientId === plan.clientId && item.id !== plan.id && item.status === 'Active')) {
      return { ok: false, error: 'This client already has a running plan.' };
    }
    const periodStart = plan.status === 'Paused' ? nextBillingDate(getBillingToday(), plan.billingDay) : plan.startDate;
    const existing = state.serviceCycles.find(cycle => cycle.planId === plan.id && cycle.periodStart === periodStart && cycle.status !== 'Cancelled');
    const records = existing ? null : makeCycleRecords(plan, periodStart, nowId);
    const now = new Date().toISOString();
    const cyclePricing = records ? makePricingSnapshot({
      id: nowId('PRICE'), clientId: plan.clientId, parentType: 'service_cycle', parentId: records.cycle.id,
      items: records.cycle.serviceItems, discountType: plan.discountType, discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
    }) : undefined;
    if (records && cyclePricing) records.cycle.pricingSnapshotId = cyclePricing.id;
    set(current => ({
      clientPlans: current.clientPlans.map(item => item.id === plan.id ? {
        ...item,
        status: 'Active',
        nextCycleStart: nextBillingDate(periodStart, item.billingDay),
        updatedAt: now,
      } : item),
      serviceCycles: records ? [...current.serviceCycles, records.cycle] : current.serviceCycles,
      deliverables: records ? [...current.deliverables, ...records.deliverables] : current.deliverables,
      servicePricingSnapshots: cyclePricing ? [...current.servicePricingSnapshots, cyclePricing] : current.servicePricingSnapshots,
    }));
    useToastStore.getState().addToast(msg('plan.activated', { name: plan.name }), 'success');
    return { ok: true, cycleId: existing?.id || records?.cycle.id };
  },

  generateDueLocalServiceCycles: () => {
    const state = get();
    // Shared workspaces use the database's scheduled, transactional generator.
    if (state.backend.mode !== 'local' || state.backend.isLoading || isWorkspaceMutationLocked(state)
      || !canManageClientPlans(state.currentUser, state.rolePermissions)) return;
    const today = getBillingToday();
    const now = new Date().toISOString();
    const plans = [...state.clientPlans];
    // A next-month plan that starts early ends the running month the day before.
    let existingCycles = state.serviceCycles;
    const cycles: ServiceCycle[] = [];
    const deliverables: Deliverable[] = [];
    const prices: ServicePricingSnapshot[] = [];
    let changed = false;
    for (const source of state.clientPlans.filter(plan => plan.status === 'Active' && isServiceClientInScope(state, plan.clientId))) {
      let plan = source;
      let start = plan.nextCycleStart || plan.startDate;
      if (!isValidIsoDate(start)) continue;
      const earliest = earliestRevisionStart(plan, existingCycles, today);
      const early = plans.filter(item => item.status === 'Draft' && item.revisionScheduleStatus === 'scheduled' && item.supersedesPlanId === plan.id
        && item.effectiveFromCycleStart && item.effectiveFromCycleStart <= today && isEarlyRevisionStart(plan, item.effectiveFromCycleStart, today, earliest))
        .sort((a, b) => b.revision - a.revision)[0];
      if (early) {
        const earlyStart = early.effectiveFromCycleStart!;
        const end = new Date(`${earlyStart}T00:00:00.000Z`); end.setUTCDate(end.getUTCDate() - 1);
        const periodEnd = end.toISOString().slice(0, 10);
        existingCycles = existingCycles.map(cycle => (cycle.planId === plan.id && cycle.periodStart < earlyStart && cycle.periodEnd >= earlyStart
          ? { ...cycle, periodEnd, updatedAt: now } : cycle));
        start = earlyStart;
        changed = true;
      }
      while (start <= today) {
        // A new month starts only from a next-month plan someone wrote and
        // scheduled; prices and scope may change, and some clients stop.
        // A plan scheduled for a later date skips the months before it.
        const revision = plans.filter(item => item.status === 'Draft' && item.revisionScheduleStatus === 'scheduled' && item.supersedesPlanId === plan.id
          && item.effectiveFromCycleStart && item.effectiveFromCycleStart <= today)
          .sort((a, b) => b.revision - a.revision)[0];
        if (!revision) break;
        if (revision.effectiveFromCycleStart! > start) start = revision.effectiveFromCycleStart!;
        plans[plans.findIndex(item => item.id === plan.id)] = { ...plan, status: 'Ended', updatedAt: now };
        plan = { ...revision, status: 'Active', updatedAt: now };
        if (!Number.isInteger(plan.billingDay) || plan.billingDay < 1 || plan.billingDay > 31) break;
        // Match the database uniqueness rule: one open month per client and start date.
        if (![...existingCycles, ...cycles].some(cycle => cycle.clientId === plan.clientId && cycle.periodStart === start && cycle.status !== 'Cancelled')) {
          const records = makeCycleRecords(plan, start, nowId, now);
          const price = makePricingSnapshot({
            id: nowId('PRICE'), clientId: plan.clientId, parentType: 'service_cycle', parentId: records.cycle.id,
            items: records.cycle.serviceItems, discountType: plan.discountType,
            discountValue: plan.discountValue, taxRateBps: plan.taxRateBps, now,
          });
          records.cycle.pricingSnapshotId = price.id;
          cycles.push(records.cycle); deliverables.push(...records.deliverables); prices.push(price);
        }
        start = nextBillingDate(start, plan.billingDay);
        plan = { ...plan, nextCycleStart: start, updatedAt: now };
        plans[plans.findIndex(item => item.id === plan.id)] = plan;
        changed = true;
      }
    }
    if (!changed) return;
    set({
      clientPlans: plans,
      serviceCycles: [...existingCycles, ...cycles],
      deliverables: [...state.deliverables, ...deliverables],
      servicePricingSnapshots: [...state.servicePricingSnapshots, ...prices],
    });
  },

  setClientPlanStatus: (planId, status) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const actor = state.currentUser;
    if (!canManageClientPlans(actor, state.rolePermissions)) return { ok: false, error: 'You cannot change plan status.' };
    const plan = state.clientPlans.find(item => item.id === planId);
    if (!plan) return { ok: false, error: 'Plan not found.' };
    if (!isServiceClientInScope(state, plan.clientId)) return { ok: false, error: serviceClientScopeError };
    if (status === 'Active') return { ok: false, error: 'Use Activate to start or resume this plan.' };
    if (plan.status === 'Ended') return { ok: false, error: 'Ended plans cannot be reopened.' };
    const hasStartedCycle = state.serviceCycles.some(cycle => cycle.planId === plan.id && cycle.status !== 'Draft');
    if (plan.status === 'Active' && status === 'Draft' && hasStartedCycle) {
      return { ok: false, error: 'A running plan with started months cannot go back to Draft.' };
    }
    set(current => ({ clientPlans: current.clientPlans.map(item => item.id === planId ? { ...item, status, updatedAt: new Date().toISOString() } : item) }));
    return { ok: true };
  },

  setServiceCycleStatus: (cycleId, status) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const cycle = state.serviceCycles.find(item => item.id === cycleId);
    const actor = state.currentUser;
    if (!cycle || !actor) return { ok: false, error: 'Cycle not found.' };
    if (!isServiceClientInScope(state, cycle.clientId)) return { ok: false, error: serviceClientScopeError };
    if (!canManageServiceCycles(actor, state.rolePermissions)) return { ok: false, error: 'You do not have permission to manage service cycles.' };
    if (status === cycle.status) return { ok: true };
    if (!allowedServiceCycleTransitions[cycle.status].includes(status)) {
      return { ok: false, error: 'This month’s status can’t change that way.' };
    }
    if (status === 'Completed') {
      const cycleDeliverables = state.deliverables.filter(item => item.cycleId === cycle.id && item.clientId === cycle.clientId);
      if (cycle.serviceItems?.some(service=>cycleDeliverables.filter(d=>d.serviceItemId===service.id).length<service.quantity)) {
        return {ok:false,error:'Missing purchased deliveries. Review the service month before closing.'};
      }
      const allDelivered = cycleDeliverables.length > 0 && cycleDeliverables.every(
        deliverable => resolveDeliverableStatus(deliverable, state.tasks, state.serviceCycles) === 'Delivered',
      );
      if (!allDelivered) return { ok: false, error: 'Complete every required delivery before closing this month.' };
    }
    const now = new Date().toISOString();
    set(current => ({ serviceCycles: current.serviceCycles.map(item => item.id === cycleId ? { ...item, status, publishedAt: status === 'Published' ? item.publishedAt || now : item.publishedAt, updatedAt: now } : item) }));
    return { ok: true };
  },

  remindClientReview: (taskId) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const actor = state.currentUser;
    const task = state.tasks.find(item => item.id === taskId);
    if (!actor || !task) return { ok: false, error: 'Task not found.' };
    if (!(isBossKoo(actor) || actor.role === 'Project Manager') || !canEditTask(actor, task, state.rolePermissions, { users: state.users, clients: state.clients, projects: state.projects })) {
      return { ok: false, error: 'You do not have permission to remind this client.' };
    }
    // The server accepts client notices only for a client-visible task of that client.
    if (!isAwaitingClientReview(task) || task.visibility !== 'client-visible') return { ok: false, error: 'This delivery is not waiting for the client.' };
    const last = lastClientReminderAt(taskId, state.notifications);
    if (last !== undefined && Date.now() - last < CLIENT_REMINDER_COOLDOWN_MS) return { ok: false, error: 'The client was already reminded today.' };
    const notification = makeNotification({
      targetClient: task.clientName,
      title: CLIENT_REMINDER_TITLE,
      message: `"${task.title}" is waiting for your review. Please approve it or ask for changes.`,
      route: { page: 'tasks', entityId: taskId },
      iconType: 'alert',
      category: 'review',
      importance: 'action',
    });
    if (!notification) return { ok: false, error: 'Unable to remind the client.' };
    set(current => ({ notifications: [...current.notifications, notification] }));
    return { ok: true };
  },

  updateDeliverableStatus: (deliverableId, status) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const deliverable = state.deliverables.find(item => item.id === deliverableId);
    const actor = state.currentUser;
    if (!deliverable || !actor) return { ok: false, error: 'Deliverable not found.' };
    if (!isServiceClientInScope(state, deliverable.clientId)) return { ok: false, error: serviceClientScopeError };
    const authorized = canManageServiceCycles(actor, state.rolePermissions) || (['Staff', 'HOD'].includes(actor.role) && state.tasks.some(task => (task.deliverableId === deliverable.id || deliverable.taskIds.includes(task.id)) && isTaskAssignee(task,actor.id) && (task.assignedTo===actor.id || (status!=='Delivered' && deliverable.status!=='Delivered'))));
    if (!authorized || (!canManageServiceCycles(actor, state.rolePermissions) && !canOpenServiceClient(actor, deliverable.clientName, state.tasks, state.rolePermissions, state.clients, state.projects, deliverable.clientId))) return { ok: false, error: 'You do not have access to this deliverable.' };
    if (!canSetDeliverableStatus(deliverable, status, state.tasks, state.serviceCycles, state.backend.mode === 'supabase')) return { ok: false, error: 'Deliverable status must match the progress of its required tasks.' };
    set(current => {
      const now = new Date().toISOString();
      const deliverables = current.deliverables.map(item => item.id === deliverableId ? {
        ...item,
        status,
        deliveredAt: status === 'Delivered' ? item.deliveredAt || now : undefined,
        updatedAt: now,
      } : item);
      const derived = deriveServiceProgress(current.tasks, deliverables, current.serviceCycles);
      return derived;
    });
    return { ok: true };
  },

  correctDeliverableName: (deliverableId, title) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    const deliverable = state.deliverables.find(item => item.id === deliverableId);
    const actor = state.currentUser;
    if (!deliverable || !actor) return { ok: false, error: 'Deliverable not found.' };
    if (actor.role === 'Client' || !canManageServiceCycles(actor, state.rolePermissions)) return { ok: false, error: "Only the Boss or the client's project manager can correct a published month." };
    if (!isServiceClientInScope(state, deliverable.clientId)) return { ok: false, error: serviceClientScopeError };
    const cycle = state.serviceCycles.find(item => item.id === deliverable.cycleId);
    if (!cycle || !['Published', 'Completed'].includes(cycle.status)) return { ok: false, error: 'Only deliverables in a published month are corrected here.' };
    const clean = title.trim().slice(0, 200);
    if (!clean) return { ok: false, error: 'Enter a name.' };
    if (clean === deliverable.title) return { ok: false, error: 'The name is unchanged.' };
    const now = new Date().toISOString();
    set(current => ({ deliverables: current.deliverables.map(item => item.id === deliverableId ? { ...item, title: clean, updatedAt: now } : item) }));
    return { ok: true, previousTitle: deliverable.title ?? '' };
  },
});
