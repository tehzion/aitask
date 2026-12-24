import React from 'react';
import type { AppNotification } from '../types';
import { findClientDelivery } from '../lib/clientDeliveries';
import { useClientDeliveries } from './useClientDeliveries';

/**
 * A message about one step names that step. A client reads the name of the
 * finished item instead, as on every other page. Unchanged for the team.
 */
export const useClientNotificationText = () => {
  const deliveries = useClientDeliveries();
  return React.useCallback(<T extends AppNotification>(notification: T): T => {
    const stepId = notification.route.page === 'tasks' ? notification.route.entityId : undefined;
    const delivery = findClientDelivery(deliveries, stepId);
    const stepTitle = delivery?.deliverable && delivery.steps.find(step => step.id === stepId)?.title;
    if (!delivery || !stepTitle) return notification;
    return { ...notification, message: notification.message.split(`"${stepTitle}"`).join(`"${delivery.title}"`) };
  }, [deliveries]);
};
