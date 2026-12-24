import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { getClientKey, getVisibleTasks } from '../lib/access';
import { buildClientDeliveries, type ClientDelivery } from '../lib/clientDeliveries';
import { isDeliverableWorkDone } from '../lib/serviceManagement';
import { useLocalToday } from './useLocalToday';

const NONE: ClientDelivery[] = [];

/**
 * Everything the signed-in client is getting, each item once. Home, Deliveries,
 * the services page, the schedule and the inbox all read it here, so they
 * always agree. Empty for anyone who is not a client.
 */
export const useClientDeliveries = (): ClientDelivery[] => {
  const today = useLocalToday();
  const { currentUser, tasks, deliverables, serviceCycles, rolePermissions, clients, projects } = useStore(useShallow(state => ({
    currentUser: state.currentUser, tasks: state.tasks, deliverables: state.deliverables, serviceCycles: state.serviceCycles,
    rolePermissions: state.rolePermissions, clients: state.clients, projects: state.projects,
  })));
  return React.useMemo(() => {
    if (currentUser?.role !== 'Client') return NONE;
    const key = getClientKey(currentUser.companyName);
    const cycleStatus = new Map(serviceCycles.map(cycle => [cycle.id, cycle.status]));
    return buildClientDeliveries(
      getVisibleTasks(currentUser, tasks, rolePermissions, { clients, projects }),
      deliverables.filter(item => getClientKey(item.clientName) === key),
      today,
    ).filter(item => {
      if (item.steps.length > 0 || !item.deliverable) return true;
      // Nothing shared yet: listed in a published month, and in a closed one only when it was done.
      const status = cycleStatus.get(item.deliverable.cycleId);
      return status === 'Published' || (status === 'Completed' && isDeliverableWorkDone(item.deliverable));
    });
  }, [clients, currentUser, deliverables, projects, rolePermissions, serviceCycles, tasks, today]);
};
