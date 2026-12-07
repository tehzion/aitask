import type { Deliverable } from '../types';

const DAY = 24 * 60 * 60 * 1000;

export interface ReadyDelivery {
  deliverable: Deliverable;
  /** Whole days since the work became ready (its last change). */
  waitingDays: number;
}

/**
 * Deliverables whose work is finished but which the PM has not yet delivered
 * to the client, oldest first, limited to the companies the caller manages.
 */
export const getReadyDeliveries = (
  deliverables: readonly Deliverable[],
  isInScope: (deliverable: Deliverable) => boolean,
  now = new Date(),
): ReadyDelivery[] => deliverables
  .filter(item => item.status === 'Ready' && isInScope(item))
  .map(deliverable => {
    const since = Date.parse(deliverable.updatedAt || deliverable.createdAt || '');
    return { deliverable, waitingDays: Number.isFinite(since) ? Math.max(0, Math.floor((now.getTime() - since) / DAY)) : 0 };
  })
  .sort((left, right) => right.waitingDays - left.waitingDays || left.deliverable.title.localeCompare(right.deliverable.title));
