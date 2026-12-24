import React from 'react';
import type { AppNotification } from '../types';
import { useStore } from '../store';
import { getRevisionNoteAt } from '../lib/staffWorkspace';
import { findClientDelivery } from '../lib/clientDeliveries';
import { useClientDeliveries } from './useClientDeliveries';

/**
 * A message about one step names that step. A client reads the name of the
 * finished item instead, as on every other page. The team reads the reviewer's
 * reason in a "sent back" notice; it is an internal note, so clients never do.
 */
export const useClientNotificationText = () => {
  const deliveries = useClientDeliveries();
  const tasks = useStore(state => state.tasks);
  const isTeam = useStore(state => Boolean(state.currentUser) && state.currentUser?.role !== 'Client');
  return React.useCallback(<T extends AppNotification>(notification: T): T => {
    const stepId = notification.route.page === 'tasks' ? notification.route.entityId : undefined;
    if (isTeam && stepId && notification.title === 'Revision Requested') {
      const reason = getRevisionNoteAt(tasks.find(task => task.id === stepId), notification.createdAt);
      return reason ? { ...notification, message: `${notification.message} Reason: ${reason}` } : notification;
    }
    const delivery = findClientDelivery(deliveries, stepId);
    const stepTitle = delivery?.deliverable && delivery.steps.find(step => step.id === stepId)?.title;
    if (!delivery || !stepTitle) return notification;
    return { ...notification, message: notification.message.split(`"${stepTitle}"`).join(`"${delivery.title}"`) };
  }, [deliveries, isTeam, tasks]);
};
