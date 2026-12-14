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
import { planDeletionScope } from '../lib/planEdits';
import type { ClientServicePlan } from '../types';

/** Deletes one plan (and its unstarted next-month plan), with its months and deliveries; refused when one of its months has a payment. */
const DeleteClientPlanModal: React.FC<{ plan: ClientServicePlan; onClose: () => void; onDeleted?: () => void }> = ({ plan, onClose, onDeleted }) => {
  const { t } = useI18n();
  const titleId = React.useId();
  const deleteClientPlan = useStore(state => state.deleteClientPlan);
  const scope = useStore(useShallow(state => {
    const found = planDeletionScope(state, plan.id);
    return { months: found.months, deliveries: found.deliveries, tasks: found.tasks, paid: found.paid };
  }));
  const [typed, setTyped] = React.useState('');
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const mounted = React.useRef(false);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const confirmed = typed.trim().toLocaleLowerCase() === plan.name.trim().toLocaleLowerCase();

  const remove = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || scope.paid || !confirmed) return;
    setError('');
    setSaving(true);
    try {
      const result = await deleteClientPlan(plan.id);
      if (!mounted.current) return;
      if (!result.ok) { setError(t(result.error || 'Unable to save this change.')); return; }
      useToastStore.getState().addToast(t('Plan deleted.'), 'success');
      onDeleted?.();
      onClose();
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <ModalShell labelledBy={titleId} onClose={() => { if (!saving) onClose(); }} panelClassName="max-w-md">
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 pb-5 pt-6 sm:px-6">
        <div>
          <p className="calm-eyebrow">{t('Delete plan')}</p>
          <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-[-0.03em] text-ink">{t('Delete this plan?')}</h2>
          <p className="mt-1 text-sm text-muted" data-i18n-skip>{plan.name}</p>
        </div>
        <button type="button" aria-label={t('Close')} onClick={onClose} disabled={saving} className="flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink disabled:cursor-wait disabled:opacity-50"><X className="h-5 w-5" /></button>
      </header>
      <form onSubmit={event => void remove(event)} className="space-y-4 p-5 sm:p-6">
        {scope.paid
          ? <p className="text-sm font-medium text-red-700">{t('This plan has a payment recorded. Void its payments before deleting the plan.')}</p>
          : <>
            <ul className="space-y-1 rounded-control bg-inset px-4 py-3 text-sm text-ink">
              <li>{t('Months removed from Plan History')}: {scope.months}</li>
              <li>{t('Deliveries removed')}: {scope.deliveries}</li>
              {scope.tasks > 0 && <li>{t('Tasks kept on the task board')}: {scope.tasks}</li>}
            </ul>
            <p className="text-sm leading-6 text-muted">{t('Only this plan, and next month’s plan made from it, are hidden from the app and kept in the change history. Earlier versions of the plan keep their months. This cannot be undone here.')}</p>
            <label className="block text-sm font-medium text-ink">{t('Type the plan name to confirm')}
              <input data-i18n-skip autoComplete="off" disabled={saving} className={`${inputBase} mt-1.5`} value={typed} onChange={event => setTyped(event.target.value)} />
            </label>
          </>}
        {error && <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900" role="alert" aria-live="assertive"><p><SystemMessage message={error} /></p></div>}
        <div className={modalFooter}>
          <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" variant="danger" disabled={saving || scope.paid || !confirmed}>{t(saving ? 'Saving…' : 'Delete plan')}</Button>
        </div>
      </form>
    </ModalShell>
  );
};

export default DeleteClientPlanModal;
