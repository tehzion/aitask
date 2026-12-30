import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { getClientServicePlan } from '../lib/clientPortal';
import { getCurrentPlanCycle, isAwaitingPublication } from '../lib/dashboardData';
import { getCycleServiceProgress, isDeliverableWorkDone } from '../lib/serviceManagement';

/**
 * The signed-in client's current month: planned and finished deliverables.
 * Home and Deliveries both read it here, so they always show the same number.
 */
export const useClientMonthProgress = (today: Date) => {
  const { currentUser, clients, clientPlans, serviceCycles, deliverables } = useStore(useShallow(state => ({
    currentUser: state.currentUser, clients: state.clients, clientPlans: state.clientPlans, serviceCycles: state.serviceCycles, deliverables: state.deliverables,
  })));
  const clientKey = currentUser?.companyName?.trim().toLowerCase();
  const matches = clientKey ? clients.filter(item => item.clientName.trim().toLowerCase() === clientKey) : [];
  const client = matches.length === 1 ? matches[0] : undefined;
  const activePlan = getClientServicePlan(clientPlans, client?.id);
  const currentCycle = activePlan ? getCurrentPlanCycle(activePlan, serviceCycles, today) : undefined;
  const cycleDeliverables = currentCycle ? deliverables.filter(item => item.cycleId === currentCycle.id) : [];
  return {
    client,
    activePlan,
    currentCycle,
    total: cycleDeliverables.length,
    done: cycleDeliverables.filter(isDeliverableWorkDone).length,
    awaitingPublication: isAwaitingPublication(client, activePlan, serviceCycles, today),
    // Completed vs planned per service (Ready counts as completed).
    byService: currentCycle?.serviceItems?.length ? getCycleServiceProgress(currentCycle, deliverables).filter(item => item.included > 0) : [],
  };
};
