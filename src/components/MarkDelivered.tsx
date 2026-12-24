import '../lib/pageCopy';
import React from 'react';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';
import SystemMessage from './SystemMessage';
import { Button } from './ui';

/**
 * Marks a deliverable delivered in one step, from any list that shows it. Linking tasks is optional:
 * the PM's confirmation is what counts. A month that was never published is
 * published first, since only a published month can record a delivery.
 */
const MarkDelivered: React.FC<{ deliverableId: string; title: string }> = ({ deliverableId, title }) => {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      const store = useStore.getState();
      const deliverable = store.deliverables.find(item => item.id === deliverableId);
      const cycle = store.serviceCycles.find(item => item.id === deliverable?.cycleId);
      if (cycle?.status === 'Draft') {
        const published = store.setServiceCycleStatus(cycle.id, 'Published');
        if (!published.ok) { setError(published.error || 'Unable to start this month.'); return; }
        const saved = await useStore.getState().commitPendingMutation('service_cycle.manage');
        if (!saved.ok) { setError(saved.error || 'The month is waiting to start.'); return; }
      }
      const delivered = useStore.getState().updateDeliverableStatus(deliverableId, 'Delivered');
      if (!delivered.ok) { setError(delivered.error || 'Unable to mark this delivered.'); return; }
      const saved = await useStore.getState().commitPendingMutation('deliverable.manage');
      if (!saved.ok) setError(saved.error || 'The delivery is waiting to be saved.');
    } finally {
      setBusy(false);
    }
  };
  return <span className="flex shrink-0 flex-col items-end gap-1">
    <Button aria-busy={busy} variant="secondary" disabled={busy} onClick={() => void run()} aria-label={t('ui.markDelivered', { title })}>{busy ? t('Saving…') : t('Mark delivered')}</Button>
    {error && <span role="alert" className="max-w-56 text-right text-xs text-red-700"><SystemMessage message={t(error)} /></span>}
  </span>;
};

export default MarkDelivered;
