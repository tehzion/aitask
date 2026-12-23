import { canManageServiceCatalog, canManageTaskTemplates } from '../lib/access';
import type { ServicePackage, ServiceWorkflowTemplate } from '../types';
import { allowedDepartments, cleanProfileText, nowId, pendingMutationMessage } from './storeRules';
import type { StoreState } from './index';

// Service packages and workflow templates. Moved out of index.ts unchanged. The store passes in what it
// keeps to itself, so this file never loads the store.
export type ServiceCatalogActions = Pick<StoreState,
  | 'saveServicePackage'
  | 'saveWorkflowTemplate'
  | 'deleteServicePackage'
  | 'deleteWorkflowTemplate'
>;

export const createServiceCatalogActions = ({ set, get, isWorkspaceMutationLocked }: {
  set: (patch: Partial<StoreState> | ((state: StoreState) => Partial<StoreState>)) => void;
  get: () => StoreState;
  isWorkspaceMutationLocked: (state: StoreState) => boolean;
}): ServiceCatalogActions => ({
  saveServicePackage: (data) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canManageServiceCatalog(state.currentUser, state.rolePermissions)) {
      return { ok: false, error: 'Only Project Managers or Boss Koo can manage service packages.' };
    }
    const name = data.name.trim().slice(0, 160);
    if (!name) return { ok: false, error: 'Package name is required.' };
    const serviceItems = data.serviceItems.map(item => ({
      ...item,
      id: item.id || nowId('SI'),
      name: item.name.trim().slice(0, 160),
      platforms: item.platforms.map(value => value.trim()).filter(Boolean).slice(0, 20),
      unit: item.unit.trim().slice(0, 80) || 'item',
      quantity: Math.max(1, Math.trunc(item.quantity)),
      unitPriceMinor: Math.max(0, Math.trunc(item.unitPriceMinor)),
      description: cleanProfileText(item.description, 2000),
      workflow: item.workflow ? {
        ...item.workflow,
        steps: item.workflow.steps.map(step => ({ ...step })).sort((left, right) => left.order - right.order),
      } : undefined,
    })).filter(item => item.name);
    if (serviceItems.length === 0) return { ok: false, error: 'Add at least one service item.' };
    if (serviceItems.reduce((sum, item) => sum + item.quantity, 0) > 400) return { ok: false, error: 'A package can generate at most 400 deliverables per cycle.' };
    const existing = data.id ? state.servicePackages.find(item => item.id === data.id) : undefined;
    if (data.id && !existing) return { ok: false, error: 'Package not found.' };
    const now = new Date().toISOString();
    const item: ServicePackage = {
      id: existing?.id || nowId('PKG'),
      name,
      description: cleanProfileText(data.description, 2000),
      revision: existing ? existing.revision + 1 : 1,
      currency: 'MYR',
      serviceItems,
      discountType: data.discountType,
      discountValue: Math.max(0, Math.trunc(data.discountValue)),
      taxRateBps: Math.min(10_000, Math.max(0, Math.trunc(data.taxRateBps))),
      isActive: data.isActive,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    set(current => ({
      servicePackages: existing
        ? current.servicePackages.map(pkg => pkg.id === existing.id ? item : pkg)
        : [...current.servicePackages, item],
    }));
    return { ok: true, id: item.id };
  },

  saveWorkflowTemplate: (data) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canManageTaskTemplates(state.currentUser, state.rolePermissions)) return { ok: false, error: 'You cannot manage task workflow templates.' };
    const name = data.name.trim().slice(0, 160);
    if (!name) return { ok: false, error: 'Template name is required.' };
    const steps = data.steps
      .map((step, index) => ({
        ...step,
        id: step.id || nowId('WFS'),
        order: index + 1,
        title: step.title.trim().slice(0, 160),
        description: cleanProfileText(step.description, 2000),
        dueOffsetDays: step.dueOffsetDays === undefined ? undefined : Math.max(0, Math.min(365, Math.trunc(step.dueOffsetDays))),
        clientVisible: Boolean(step.clientVisible),
        required: step.required !== false,
      }))
      .filter(step => step.title)
      .slice(0, 50);
    if (!steps.length) return { ok: false, error: 'Add at least one workflow step.' };
    if (steps.some(step => !allowedDepartments.has(step.department))) return { ok: false, error: 'Every workflow step needs a valid department.' };
    const existing = data.id ? state.serviceWorkflowTemplates.find(item => item.id === data.id) : undefined;
    if (data.id && !existing) return { ok: false, error: 'Workflow template not found.' };
    const now = new Date().toISOString();
    const item: ServiceWorkflowTemplate = {
      id: existing?.id || nowId('SWT'),
      name,
      description: cleanProfileText(data.description, 2000),
      serviceTypes: data.serviceTypes.map(value => value.trim()).filter(Boolean).slice(0, 30),
      revision: existing ? existing.revision + 1 : 1,
      isActive: data.isActive,
      steps,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    set(current => ({
      serviceWorkflowTemplates: existing
        ? current.serviceWorkflowTemplates.map(template => template.id === existing.id ? item : template)
        : [...current.serviceWorkflowTemplates, item],
    }));
    return { ok: true, id: item.id };
  },

  deleteServicePackage: (id) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canManageServiceCatalog(state.currentUser, state.rolePermissions)) {
      return { ok: false, error: 'Only Project Managers or Boss Koo can manage service packages.' };
    }
    const existing = state.servicePackages.find(item => item.id === id);
    if (!existing) return { ok: false, error: 'Package not found.' };
    set(current => ({
      servicePackages: current.servicePackages.filter(item => item.id !== id),
    }));
    return { ok: true };
  },

  deleteWorkflowTemplate: (id) => {
    const state = get();
    if (isWorkspaceMutationLocked(state)) return { ok: false, error: pendingMutationMessage };
    if (!canManageTaskTemplates(state.currentUser, state.rolePermissions)) {
      return { ok: false, error: 'You cannot manage task workflow templates.' };
    }
    const existing = state.serviceWorkflowTemplates.find(item => item.id === id);
    if (!existing) return { ok: false, error: 'Workflow template not found.' };
    const frozenWorkflows = [
      ...state.servicePackages.flatMap(pkg => pkg.serviceItems.map(item => item.workflow)),
      ...state.clientPlans.flatMap(plan => plan.serviceItems.map(item => item.workflow)),
      ...state.serviceCycles.flatMap(cycle => cycle.serviceItems.map(item => item.workflow)),
    ];
    const referenced = frozenWorkflows.some(workflow => workflow?.templateId === id);
    if (referenced) {
      return { ok: false, error: 'This workflow is frozen into existing packages or plans. Deactivate it instead of deleting.' };
    }
    set(current => ({
      serviceWorkflowTemplates: current.serviceWorkflowTemplates.filter(item => item.id !== id),
    }));
    return { ok: true };
  },
});
