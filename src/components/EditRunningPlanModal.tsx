import { confirmDiscard } from '../lib/askConfirm';
import '../lib/pageCopy';
import React from 'react';
import { Plus, X } from 'lucide-react';
import ModalShell from './ModalShell';
import SystemMessage from './SystemMessage';
import ServiceItemFields from './ServiceItemFields';
import { Button } from './ui';
import { inputBase, modalFooter } from './uiTokens';
import { useStore } from '../store';
import { useToastStore } from '../store/useToastStore';
import { useI18n } from './I18nProvider';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { calculatePlanTotalMinor, formatMoney } from '../lib/serviceManagement';
import { checkPlanPricing, cleanServiceItems, monthForPlanEdit, monthHasOwnTerms, MONTH_CHANGED_MESSAGE, newServiceItem, PLAN_CHANGED_MESSAGE, termsChangedElsewhere } from '../lib/planEdits';
import { getBillingToday } from '../lib/monthlyRecords';
import { formatLocalizedDate, formatLocalizedDateRange } from '../lib/i18n';
import { parseOptionalDate } from '../lib/utils';
import type { ClientServicePlan, ServiceCycle, ServiceItem } from '../types';

type Props = { onClose: () => void } & ({ plan: ClientServicePlan; onlyMonth?: undefined } | { onlyMonth: ServiceCycle; plan?: undefined });

/** Edits the services and price of a running plan, from this month, or of one month only. */
const EditRunningPlanModal: React.FC<Props> = ({ plan, onlyMonth, onClose }) => {
  const source: ServiceCycle | ClientServicePlan = onlyMonth || plan!;
  // What this window opened with: a change saved by someone else meanwhile must not be overwritten.
  const [opened] = React.useState(source);
  const planName = plan?.name || '';
  const { t, locale } = useI18n();
  const titleId = React.useId();
  const editRunningPlan = useStore(state => state.editRunningPlan);
  const editMonthServices = useStore(state => state.editMonthServices);
  const month = useStore(state => plan && monthForPlanEdit(state.serviceCycles, plan.id, getBillingToday()));
  const monthPaid = useStore(state => Boolean(month) && state.serviceCyclePayments.some(payment => payment.cycleId === month!.id && !payment.voidedAt));
  const monthOwn = Boolean(plan && month && !monthPaid && monthHasOwnTerms(month, plan));
  const [name, setName] = React.useState(planName);
  const [items, setItems] = React.useState<ServiceItem[]>(() => source.serviceItems.map(item => ({ ...item, platforms: [...item.platforms] })));
  const [discountType, setDiscountType] = React.useState(source.discountType);
  const [discountValue, setDiscountValue] = React.useState(source.discountValue);
  const [taxRateBps, setTaxRateBps] = React.useState(source.taxRateBps);
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const mounted = React.useRef(false);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dirty = name !== planName || JSON.stringify(items) !== JSON.stringify(source.serviceItems)
    || discountType !== source.discountType || discountValue !== source.discountValue || taxRateBps !== source.taxRateBps;
  useUnsavedChanges(saving || dirty);
  const requestClose = async () => { if (!saving && (!dirty || await confirmDiscard(t))) onClose(); };
  const dateLabel = (value: string) => { const date = parseOptionalDate(value); return date ? formatLocalizedDate(date, locale) : value; };
  const before = calculatePlanTotalMinor(source.serviceItems, source.discountType, source.discountValue, source.taxRateBps).total;
  const after = calculatePlanTotalMinor(items, discountType, discountType === 'none' ? 0 : discountValue, taxRateBps).total;
  const updateItem = (id: string, patch: Partial<ServiceItem>) => setItems(current => current.map(item => item.id === id ? { ...item, ...patch } : item));

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const checked = cleanServiceItems(items);
    const problem = plan && !name.trim() ? 'Give the plan a name.' : checked.error || checkPlanPricing({ discountType, discountValue, taxRateBps });
    if (problem) { setError(t(problem)); return; }
    const terms = { serviceItems: items, discountType, discountValue: discountType === 'none' ? 0 : discountValue, taxRateBps };
    const latest = onlyMonth ? useStore.getState().serviceCycles.find(value => value.id === opened.id) : useStore.getState().clientPlans.find(value => value.id === opened.id);
    if (termsChangedElsewhere(opened, latest, terms)) { setError(t(onlyMonth ? MONTH_CHANGED_MESSAGE : PLAN_CHANGED_MESSAGE)); return; }
    setError('');
    setSaving(true);
    try {
      if (onlyMonth) {
        const saved = await editMonthServices(onlyMonth.id, terms, latest?.version);
        if (!mounted.current) return;
        if (!saved.ok) { setError(t(saved.error || 'Unable to save this change.')); return; }
        useToastStore.getState().addToast(t('This month was updated. Other months were not changed.'), 'success');
        onClose();
        return;
      }
      const result = await editRunningPlan(plan.id, { name, ...terms });
      if (!mounted.current) return;
      if (!result.ok) { setError(t(result.error || 'Unable to save this change.')); return; }
      const outcome = result.outcome;
      const note = outcome?.month === 'paid'
        ? 'Plan updated. This month has a payment recorded, so it keeps its price; the change starts next month.'
        : outcome?.month === 'kept' ? 'Plan updated. This month has its own services and price, so it was not changed.'
        : outcome?.month === 'updated' ? 'Plan updated, including this month.' : 'Plan updated.';
      useToastStore.getState().addToast(t(note), 'success');
      if (outcome?.nextPlan === 'kept') useToastStore.getState().addToast(t('Next month’s plan was not changed. Check it before it starts.'), 'info');
      onClose();
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <ModalShell labelledBy={titleId} onClose={requestClose} panelClassName="max-w-3xl">
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 pb-5 pt-6 sm:px-6">
        <div>
          <p className="calm-eyebrow">{t(onlyMonth ? 'One month only' : 'Running plan')}</p>
          <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-tight text-ink">{t(onlyMonth ? 'Edit services and price' : 'Edit plan')}</h2>
          <p className="mt-1 max-w-prose text-sm leading-6 text-muted">
            {onlyMonth
              ? <><span data-i18n-skip>{formatLocalizedDateRange(onlyMonth.periodStart, onlyMonth.periodEnd, locale)}</span> · {t('Only this month changes. The plan and other months stay as they are.')}</>
              : month
              ? monthOwn
                ? <>{t('This month has its own services and price, so it stays as it is. Edit that month to change it.')}</>
                : monthPaid
                ? <>{t('This month has a payment recorded, so it keeps its price. The change starts next month.')}</>
                : <>{t('The change applies from this month')} (<span data-i18n-skip>{dateLabel(month.periodStart)} – {dateLabel(month.periodEnd)}</span>). {t('Earlier months keep their price.')}</>
              : t('The change applies from the next month. Earlier months keep their price.')}
          </p>
        </div>
        <button type="button" aria-label={t('Close')} onClick={requestClose} disabled={saving} className="flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink disabled:cursor-wait disabled:opacity-50"><X className="h-5 w-5" /></button>
      </header>
      <form onSubmit={event => void save(event)}>
        <div className="space-y-5 p-5 sm:p-6">
          {plan && <label className="block text-sm font-medium text-ink">{t('Plan name')}
            <input required maxLength={160} data-i18n-skip disabled={saving} className={`${inputBase} mt-1.5`} value={name} onChange={event => setName(event.target.value)} />
          </label>}
          <div className="divide-y divide-line rounded-control border border-line">
            {items.map((item, index) => (
              <fieldset key={item.id} className="space-y-3 p-4" aria-label={`${t('Service item')} ${index + 1}`}>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold text-ink">{t('Service item')} {index + 1}{item.oneOff && <> · {t('Add-on')}</>}</p>
                  <Button variant="secondary" disabled={saving || items.length === 1} onClick={() => setItems(current => current.filter(value => value.id !== item.id))} aria-label={`${t('Remove service')}: ${item.name || index + 1}`}>{t('Remove')}</Button>
                </div>
                <ServiceItemFields item={item} disabled={saving} onChange={patch => updateItem(item.id, patch)} />
              </fieldset>
            ))}
          </div>
          <Button variant="secondary" disabled={saving} onClick={() => setItems(current => [...current, newServiceItem()])}><Plus className="h-4 w-4" />{t('Add service')}</Button>
          <p className="text-xs leading-5 text-muted">{t('A lower quantity or a removed service removes only deliveries that have not started.')}</p>
          <div className="grid gap-3 rounded-control bg-inset p-4 sm:grid-cols-3">
            <label className="block text-sm font-medium text-ink">{t('Discount type')}
              <select disabled={saving} className={`${inputBase} mt-1.5`} value={discountType} onChange={event => { setDiscountType(event.target.value as ClientServicePlan['discountType']); setDiscountValue(0); }}>
                <option value="none">{t('None')}</option><option value="percent">{t('Percent')}</option><option value="fixed">{t('Fixed MYR')}</option>
              </select>
            </label>
            <label className="block text-sm font-medium text-ink">{t('Discount value')}
              <input type="number" min="0" max={discountType === 'percent' ? 100 : undefined} step="0.01" disabled={saving || discountType === 'none'} className={`${inputBase} mt-1.5`} value={discountValue / 100} onChange={event => setDiscountValue(Math.round(Number(event.target.value) * 100))} />
            </label>
            <label className="block text-sm font-medium text-ink">{t('Tax rate (%)')}
              <input required type="number" min="0" max="100" step="0.01" disabled={saving} className={`${inputBase} mt-1.5`} value={taxRateBps / 100} onChange={event => setTaxRateBps(Math.round(Number(event.target.value) * 100))} />
            </label>
          </div>
          <p className="text-sm font-semibold text-ink">{t('Monthly total')}: <span data-i18n-skip>{formatMoney(before, 'MYR', locale)}{before !== after && <> → {formatMoney(after, 'MYR', locale)}</>}</span></p>
          {error && <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900" role="alert" aria-live="assertive"><p><SystemMessage message={error} /></p></div>}
        </div>
        <div className={`${modalFooter} px-5 pb-5 sm:px-6`}>
          <Button type="button" variant="secondary" disabled={saving} onClick={requestClose}>{t('Cancel')}</Button>
          <Button type="submit" disabled={saving || !dirty}>{t(saving ? 'Saving…' : onlyMonth ? 'Save this month' : 'Save plan')}</Button>
        </div>
      </form>
    </ModalShell>
  );
};

export default EditRunningPlanModal;
