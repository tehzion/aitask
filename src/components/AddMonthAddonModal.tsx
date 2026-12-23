import { confirmDiscard } from '../lib/askConfirm';
import '../lib/pageCopy';
import React from 'react';
import { X } from 'lucide-react';
import ModalShell from './ModalShell';
import SystemMessage from './SystemMessage';
import ServiceItemFields from './ServiceItemFields';
import { Button } from './ui';
import { modalFooter } from './uiTokens';
import { useStore } from '../store';
import { useToastStore } from '../store/useToastStore';
import { useI18n } from './I18nProvider';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { cleanServiceItems, newServiceItem } from '../lib/planEdits';
import { formatMoney } from '../lib/serviceManagement';
import { formatLocalizedDateRange } from '../lib/i18n';
import type { ServiceCycle, ServiceItem } from '../types';

/** Adds a one-off extra service to one month, with its deliveries and price. */
const AddMonthAddonModal: React.FC<{ cycle: ServiceCycle; onClose: () => void }> = ({ cycle, onClose }) => {
  const { t, locale } = useI18n();
  const titleId = React.useId();
  const addMonthAddon = useStore(state => state.addMonthAddon);
  const [item, setItem] = React.useState<ServiceItem>(() => newServiceItem('ADDON'));
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const mounted = React.useRef(false);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dirty = Boolean(item.name || item.unit || item.unitPriceMinor);
  useUnsavedChanges(saving || dirty);
  const requestClose = async () => { if (!saving && (!dirty || await confirmDiscard(t))) onClose(); };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const checked = cleanServiceItems([item]);
    if (checked.error) { setError(t(checked.error)); return; }
    setError('');
    setSaving(true);
    try {
      const result = await addMonthAddon(cycle.id, item);
      if (!mounted.current) return;
      if (!result.ok) { setError(t(result.error || 'Unable to save this change.')); return; }
      useToastStore.getState().addToast(t('Add-on added to this month.'), 'success');
      onClose();
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <ModalShell labelledBy={titleId} onClose={requestClose} panelClassName="max-w-2xl">
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 pb-5 pt-6 sm:px-6">
        <div>
          <p className="calm-eyebrow">{t('Add-on')}</p>
          <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-tight text-ink">{t('Add an add-on to this month')}</h2>
          <p className="mt-1 text-sm text-muted"><span data-i18n-skip>{formatLocalizedDateRange(cycle.periodStart, cycle.periodEnd, locale)}</span> · {t('For this month only. To add a service every month, edit the plan.')}</p>
        </div>
        <button type="button" aria-label={t('Close')} onClick={requestClose} disabled={saving} className="flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink disabled:cursor-wait disabled:opacity-50"><X className="h-5 w-5" /></button>
      </header>
      <form onSubmit={event => void save(event)}>
        <div className="space-y-4 p-5 sm:p-6">
          <ServiceItemFields item={item} disabled={saving} onChange={patch => setItem(current => ({ ...current, ...patch }))} />
          <p className="text-sm text-muted">{t('Adds')} {item.quantity || 0} {t('deliveries')} · <span data-i18n-skip>{formatMoney(Math.max(0, item.quantity) * Math.max(0, item.unitPriceMinor), 'MYR', locale)}</span> {t('to this month’s total.')}</p>
          {error && <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900" role="alert" aria-live="assertive"><p><SystemMessage message={error} /></p></div>}
        </div>
        <div className={`${modalFooter} px-5 pb-5 sm:px-6`}>
          <Button type="button" variant="secondary" disabled={saving} onClick={requestClose}>{t('Cancel')}</Button>
          <Button type="submit" disabled={saving}>{t(saving ? 'Saving…' : 'Add add-on')}</Button>
        </div>
      </form>
    </ModalShell>
  );
};

export default AddMonthAddonModal;
