import { askConfirm, confirmDiscard } from '../lib/askConfirm';
import '../lib/pageCopy';
import React from 'react';
import { X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import ModalShell from './ModalShell';
import SystemMessage from './SystemMessage';
import { Button } from './ui';
import { inputBase, modalFooter } from './uiTokens';
import { useStore } from '../store';
import { useToastStore } from '../store/useToastStore';
import { useI18n } from './I18nProvider';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { formatLocalizedDate } from '../lib/i18n';
import { parseOptionalDate } from '../lib/utils';
import type { ServiceCycle } from '../types';

type Props = {
  cycle: ServiceCycle;
  /** Other open months of this plan that can keep the removed month's work. */
  otherMonths: ServiceCycle[];
  onClose: () => void;
};

/** Corrects one Plan History month: its dates, or removing it. */
const EditPlanMonthModal: React.FC<Props> = ({ cycle, otherMonths, onClose }) => {
  const { t, locale } = useI18n();
  const titleId = React.useId();
  const { updateServiceMonthDates, removeServiceMonth, hasPayment, workCount } = useStore(useShallow(state => ({
    updateServiceMonthDates: state.updateServiceMonthDates,
    removeServiceMonth: state.removeServiceMonth,
    hasPayment: state.serviceCyclePayments.some(payment => payment.cycleId === cycle.id && !payment.voidedAt),
    workCount: state.deliverables.filter(item => item.cycleId === cycle.id).length
      + state.cycleComments.filter(item => item.cycleId === cycle.id).length
      + state.tasks.filter(item => item.serviceCycleId === cycle.id).length,
  })));
  const [periodStart, setPeriodStart] = React.useState(cycle.periodStart);
  const [periodEnd, setPeriodEnd] = React.useState(cycle.periodEnd);
  const [removing, setRemoving] = React.useState(false);
  const keepable = otherMonths.filter(item => item.status !== 'Completed');
  const [keepId, setKeepId] = React.useState(keepable[0]?.id || '');
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const mounted = React.useRef(false);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dirty = removing || periodStart !== cycle.periodStart || periodEnd !== cycle.periodEnd;
  useUnsavedChanges(saving || dirty);
  const requestClose = async () => { if (!saving && (!dirty || await confirmDiscard(t))) onClose(); };
  const dateLabel = (value: string) => {
    const date = parseOptionalDate(value);
    return date ? formatLocalizedDate(date, locale) : value;
  };
  const monthLabel = (item: ServiceCycle) => `${dateLabel(item.periodStart)} – ${dateLabel(item.periodEnd)}`;

  const run = async (action: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      const result = await action();
      if (!mounted.current) return;
      if (!result.ok) { setError(t(result.error || 'Unable to save this change.')); return; }
      useToastStore.getState().addToast(t(success), 'success');
      onClose();
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (removing) {
      if (hasPayment) { setError(t('This month has a payment recorded. Void the payment before removing the month.')); return; }
      if (workCount > 0 && !keepId) { setError(t("Choose the month that keeps this month's deliveries and tasks.")); return; }
      if (!await askConfirm({ title: t('Remove this month from Plan History?'), confirmLabel: 'Remove month' })) return;
      void run(() => removeServiceMonth(cycle.id, keepId || undefined), 'Month removed from Plan History.');
      return;
    }
    if (periodEnd < periodStart) { setError(t('The month cannot end before it starts.')); return; }
    void run(() => updateServiceMonthDates(cycle.id, periodStart, periodEnd), 'Month dates updated.');
  };

  return (
    <ModalShell labelledBy={titleId} onClose={requestClose} panelClassName="max-w-md">
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 pb-5 pt-6 sm:px-6">
        <div>
          <p className="calm-eyebrow">{t('Plan History')}</p>
          <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-tight text-ink">{t('Edit month')}</h2>
          <p className="mt-1 text-sm text-muted" data-i18n-skip>{monthLabel(cycle)}</p>
        </div>
        <button type="button" aria-label={t('Close')} onClick={requestClose} disabled={saving} className="flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink disabled:cursor-wait disabled:opacity-50"><X className="h-5 w-5" /></button>
      </header>
      <form onSubmit={save} className="space-y-4 p-5 sm:p-6">
        {!removing && <>
          <label className="block text-sm font-medium text-ink">{t('Month starts')}
            <input type="date" required disabled={saving} value={periodStart} onChange={event => setPeriodStart(event.target.value)} className={`${inputBase} mt-1.5`} />
          </label>
          <label className="block text-sm font-medium text-ink">{t('Month ends')}
            <input type="date" required disabled={saving} min={periodStart || undefined} value={periodEnd} onChange={event => setPeriodEnd(event.target.value)} className={`${inputBase} mt-1.5`} />
          </label>
          <p className="text-xs leading-5 text-muted">{t('The month keeps its price, tasks and deliveries. Months of this plan cannot overlap.')}</p>
        </>}
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" className="mt-1" checked={removing} disabled={saving} onChange={event => { setRemoving(event.target.checked); setError(''); }} />
          <span>{t('Remove this month from Plan History')}</span>
        </label>
        {removing && <div className="space-y-3 rounded-control bg-inset px-3 py-3 text-sm">
          {hasPayment
            ? <p className="text-red-700">{t('This month has a payment recorded. Void the payment before removing the month.')}</p>
            : <>
              <p className="leading-6 text-muted">{t('The month is hidden from Plan History and kept in the records.')}</p>
              {keepable.length > 0 && <label className="block font-medium text-ink">{t('Move its deliveries, tasks and comments to')}
                <select value={keepId} disabled={saving} onChange={event => setKeepId(event.target.value)} className={`${inputBase} mt-1.5`}>
                  {workCount === 0 && <option value="">{t('Do not move anything')}</option>}
                  {keepable.map(item => <option key={item.id} value={item.id}>{monthLabel(item)}</option>)}
                </select>
              </label>}
              {keepable.length === 0 && workCount > 0 && <p className="text-red-700">{t("Choose the month that keeps this month's deliveries and tasks.")}</p>}
            </>}
        </div>}
        {error && <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900" role="alert" aria-live="assertive"><p><SystemMessage message={error} /></p></div>}
        <div className={modalFooter}>
          <Button type="button" variant="secondary" disabled={saving} onClick={requestClose}>{t('Cancel')}</Button>
          <Button type="submit" variant={removing ? 'danger' : 'primary'} disabled={saving || (removing && (hasPayment || (workCount > 0 && !keepId)))}>
            {t(saving ? 'Saving…' : removing ? 'Remove month' : 'Save dates')}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};

export default EditPlanMonthModal;
