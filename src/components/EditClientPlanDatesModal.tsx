import { confirmDiscard } from '../lib/askConfirm';
import '../lib/pageCopy';
import SystemMessage from './SystemMessage';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { cyclePeriodEnd, getPlanContractStartDate, latestMonthEnd, nextBillingDate } from '../lib/serviceManagement';
import React from 'react';
import { X } from 'lucide-react';
import ModalShell from './ModalShell';
import BackendFreshness from './BackendFreshness';
import { Button } from './ui';
import { inputBase, modalFooter } from './uiTokens';
import { isPendingMutationResolution, useStore } from '../store';
import { useToastStore } from '../store/useToastStore';
import { useShallow } from 'zustand/react/shallow';
import { useI18n } from './I18nProvider';
import type { ClientServicePlan } from '../types';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { canManageClientPlans } from '../lib/access';
import { getCurrentPlanCycle } from '../lib/dashboardData';

type Props = {
  plan: ClientServicePlan;
  onClose: () => void;
  /** Opens a month's own date editor; the plan's dates leave existing months as they are. */
  onEditMonth?: (cycleId: string) => void;
};

const EditClientPlanDatesModal: React.FC<Props> = ({ plan, onClose, onEditMonth }) => {
  const { updateDraftClientPlan, updateActivePlanDates, changeClientPlanDates, managesPlans, retryPendingSave, backend, clientPlans, serviceCycles } = useStore(useShallow(state => ({
    updateDraftClientPlan: state.updateDraftClientPlan,
    updateActivePlanDates: state.updateActivePlanDates,
    changeClientPlanDates: state.changeClientPlanDates,
    managesPlans: canManageClientPlans(state.currentUser, state.rolePermissions),
    retryPendingSave: state.retryPendingSave,
    backend: state.backend,
    clientPlans: state.clientPlans,
    serviceCycles: state.serviceCycles,
  })));
  const { t } = useI18n();
  const titleId = React.useId();
  const isDraft = plan.status === 'Draft';
  const [startDate, setStartDate] = React.useState(plan.startDate || '');
  const [billingDay, setBillingDay] = React.useState(String(plan.billingDay || 1));
  const [contractEndDate, setContractEndDate] = React.useState(plan.contractEndDate || '');
  const contractStartDate = getPlanContractStartDate({ ...plan, startDate }, clientPlans);
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const mounted = React.useRef(false);
  const currentPlanId = React.useRef(plan.id); currentPlanId.current = plan.id;
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  React.useEffect(() => {
    setStartDate(plan.startDate || ''); setBillingDay(String(plan.billingDay || 1));
    setContractEndDate(plan.contractEndDate || ''); setError(''); setSaving(false);
  // A different plan starts a new editor; updates to this plan retain its draft.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.id]);
  const dirty = startDate !== plan.startDate || Number(billingDay) !== plan.billingDay || contractEndDate !== (plan.contractEndDate || '');
  useUnsavedChanges(saving || dirty);
  const requestClose = async () => { if (!saving && (!dirty || await confirmDiscard(t))) onClose(); };
  const transitionStart = plan.nextCycleStart || '';
  const transitionEnd = transitionStart && Number(billingDay) >= 1 && Number(billingDay) <= 31 ? cyclePeriodEnd(transitionStart, Number(billingDay)) : '';
  const followingStart = transitionStart && transitionEnd ? nextBillingDate(transitionStart, Number(billingDay)) : '';
  const pendingResolution = isPendingMutationResolution(backend);
  const currentMonth = getCurrentPlanCycle(plan, serviceCycles, new Date(), { includeDraft: true });
  // A draft that restarts an ended plan may start on any date; warn when its
  // first month would overlap the company's last month.
  const restartsEndedPlan = isDraft && Boolean(plan.supersedesPlanId)
    && clientPlans.find(item => item.id === plan.supersedesPlanId && item.clientId === plan.clientId)?.status === 'Ended';
  const lastMonthEnd = restartsEndedPlan ? latestMonthEnd(serviceCycles, plan.clientId) : '';
  const overlapsLastMonth = Boolean(lastMonthEnd && startDate && startDate <= lastMonthEnd);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    const day = Number(billingDay);
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      setError(t('Billing day must be a whole number from 1 to 31.'));
      return;
    }
    if (contractEndDate && contractStartDate && contractEndDate < contractStartDate) {
      setError(t('Contract end date cannot be before the start date.'));
      return;
    }
    if (!isDraft && !managesPlans) {
      // An HOD changes only the dates; the server applies them and tells the PM.
      setSaving(true);
      try {
        const changed = await changeClientPlanDates(plan.id, { startDate, billingDay: day, contractEndDate });
        if (!mounted.current || currentPlanId.current !== plan.id) return;
        if (!changed.ok) {
          setError(t(changed.error || 'Unable to update the plan dates.'));
          return;
        }
        useToastStore.getState().addToast({ id: 'errors.planDatesUpdated', values: { name: plan.clientName } }, 'success');
        onClose();
      } finally {
        if (mounted.current && currentPlanId.current === plan.id) setSaving(false);
      }
      return;
    }
    const result = isDraft
      ? updateDraftClientPlan(plan.id, { startDate, billingDay: day, contractEndDate })
      : updateActivePlanDates(plan.id, { startDate, billingDay: day, contractEndDate });
    if (!result.ok) {
      setError(t(result.error || 'Unable to update the plan dates.'));
      return;
    }
    setSaving(true);
    const session = captureWorkspaceSession();
    const actorId = useStore.getState().currentUser?.id;
    const isCurrent = () => mounted.current && currentPlanId.current === plan.id
      && isWorkspaceSessionCurrent(session) && useStore.getState().currentUser?.id === actorId;
    try {
      const committed = await retryPendingSave('client_plan.manage');
      if (!isCurrent()) return;
      if (!committed.ok) {
        setError(t(committed.error || 'The plan date change is waiting to be saved.'));
        return;
      }
      useToastStore.getState().addToast({ id: 'errors.planDatesUpdated', values: { name: plan.clientName } }, 'success');
      onClose();
    } catch (error) {
      if (isCurrent()) setError(error instanceof Error ? error.message : t('Unable to save this change.'));
    } finally {
      if (mounted.current && currentPlanId.current === plan.id) setSaving(false);
    }
  };

  return (
    <ModalShell labelledBy={titleId} onClose={requestClose} panelClassName="max-w-md">
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 pb-5 pt-6 sm:px-6">
        <div>
          <p className="calm-eyebrow">{t('Service plan')}</p>
          <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-tight text-ink">{t('Edit plan dates')}</h2>
          <p className="mt-1 text-sm text-muted" data-i18n-skip>{plan.name}</p>
        </div>
        <button type="button" aria-label={t('Close')} onClick={requestClose} disabled={saving} className="flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink disabled:cursor-wait disabled:opacity-50"><X className="h-5 w-5" /></button>
      </header>
      <form onSubmit={save} className="space-y-4 p-5 sm:p-6">
        <label className="block text-sm font-medium text-ink">{t('Start date')}
          <input
            type="date"
            required
            disabled={saving}
            className={`${inputBase} mt-1.5 px-3 py-2.5 disabled:cursor-not-allowed disabled:bg-inset disabled:text-muted`}
            value={startDate}
            onChange={event => setStartDate(event.target.value)}
          />
        </label>
        {!isDraft && <p className="-mt-2 text-xs leading-5 text-muted">{t('Existing month dates stay the same.')}{onEditMonth && currentMonth && <> <button type="button" disabled={saving} className="font-medium text-accent underline-offset-2 hover:underline" onClick={async () => { if (!dirty || await confirmDiscard(t)) onEditMonth(currentMonth.id); }}>{t('Edit this month’s dates')}</button></>}</p>}
        <label className="block text-sm font-medium text-ink">{t('Monthly billing day')}
          <input
            type="number"
            min={1}
            max={31}
            disabled={saving}
            className={`${inputBase} mt-1.5 px-3 py-2.5`}
            value={billingDay}
            onChange={event => setBillingDay(event.target.value)}
          />
        </label>
        {plan.status !== 'Ended' && <p className="-mt-2 text-xs leading-5 text-muted">{t('Each billing day starts a new month with new deliverables. Shorter months use their last day.')}</p>}
        {isDraft && startDate && Number.isInteger(Number(billingDay)) && Number(billingDay) >= 1 && Number(billingDay) <= 31 && <div className="rounded-control border border-line bg-inset p-3 text-sm text-muted" role="status">
          <p>{t('First month')}: <span data-i18n-skip>{startDate} – {cyclePeriodEnd(startDate, Number(billingDay))}</span></p>
          <p>{t('Next monthly update')}: <span data-i18n-skip>{nextBillingDate(startDate, Number(billingDay))}</span></p>
        </div>}
        {overlapsLastMonth && <p className="-mt-2 border-l-2 border-amber-500 pl-3 text-sm leading-6 text-amber-700 dark:text-amber-300" role="alert">{t('This start date is before the last month ends, so the two months will overlap. Last month ends on')} <span data-i18n-skip>{lastMonthEnd}</span>.</p>}
        {plan.status === 'Active' && Number(billingDay) !== plan.billingDay && transitionEnd && <div className="rounded-control border border-line bg-inset p-3 text-sm text-muted" role="status">
          <p>{t('Transition month')}: <span data-i18n-skip>{transitionStart} – {transitionEnd}</span></p>
          <p>{t('Following billing date')}: <span data-i18n-skip>{followingStart}</span></p>
        </div>}
        <label className="block text-sm font-medium text-ink">{t('Contract end date (reminder only)')}
          <input
            type="date"
            min={contractStartDate || undefined}
            disabled={saving}
            className={`${inputBase} mt-1.5 px-3 py-2.5`}
            value={contractEndDate}
            onChange={event => setContractEndDate(event.target.value)}
          />
        </label>
        {plan.supersedesPlanId && <p className="-mt-2 text-xs leading-5 text-muted">{t('Original contract start')} <span data-i18n-skip>{contractStartDate}</span></p>}
        {(error || pendingResolution) && (
          <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900" role="alert" aria-live="assertive">
            <p><SystemMessage message={error || t('Your change is waiting to be saved. Use Retry my changes in the workspace banner.')} /></p>
            {pendingResolution && <BackendFreshness compact className="mt-3" />}
          </div>
        )}
        <div className={modalFooter}>
          <Button type="button" variant="secondary" onClick={requestClose} disabled={saving}>{t('Cancel')}</Button>
          <Button aria-busy={saving} type="submit" disabled={saving || pendingResolution || backend.isSaving || backend.isPulling}>{saving ? t('Saving…') : t('Save dates')}</Button>
        </div>
      </form>
    </ModalShell>
  );
};

export default EditClientPlanDatesModal;
