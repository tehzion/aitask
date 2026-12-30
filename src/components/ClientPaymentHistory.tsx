import { ClientStatement } from "./ClientStatement";
import { BillingEvidence } from './BillingEvidence';
import { Link, useLocation } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { reportAssigneeName } from '../lib/csv';
import { getClientPaymentRecords } from '../lib/billingReports';
import { formatLocalizedDate, formatLocalizedMonth } from '../lib/i18n';
import { formatMoney } from '../lib/serviceManagement';
import { parseOptionalDate } from '../lib/utils';
import { useStore } from '../store';
import type { ServiceCycle } from '../types';
import { useI18n } from './I18nProvider';
import { StatusChip } from './ui';
import { cardBase, fieldLabel, inputBase } from './uiTokens';

export default function ClientPaymentHistory({ clientId, cycles, selectedCycleId, onSelectCycle, canManagePayments }: {
  clientId: string;
  cycles: ServiceCycle[];
  selectedCycleId: string | null;
  onSelectCycle: (id: string | null) => void;
  canManagePayments: boolean;
}) {
  const { t, locale } = useI18n();
  const location = useLocation();
  const { payments, users } = useStore(useShallow(state => ({ payments: state.serviceCyclePayments, users: state.users })));
  const records = getClientPaymentRecords(clientId, cycles, payments);
  const shown = selectedCycleId ? records.filter(record => record.cycle.id === selectedCycleId) : records;
  const total = shown.reduce((sum, { payment }) => sum + (payment.voidedAt ? 0 : payment.amountMinor), 0);
  const dateLabel = (value: string) => {
    const date = parseOptionalDate(value);
    return date ? formatLocalizedDate(date, locale) : t('Not recorded');
  };
  const memberName = (id: string | undefined) => reportAssigneeName(id, users, { unassigned: t('Not recorded'), unavailable: t('Unavailable member') });
  const companyUrl = `/clients/${encodeURIComponent(clientId)}`;
  const selectedCycle = cycles.find(cycle => cycle.id === selectedCycleId);
  const canOpenPayments = selectedCycle && (selectedCycle.status === 'Published' || selectedCycle.status === 'Completed');

  return <section className={`${cardBase} min-w-0 space-y-4 p-4 sm:p-5`} aria-labelledby="client-payment-history-title">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="client-payment-history-title" className="font-semibold text-ink">{t('Payment records')}</h2>
        <p className="mt-1 text-sm text-muted">{t('Received')} <strong className="text-ink tabular-nums">{formatMoney(total, 'MYR', locale)}</strong></p>
      </div>
      <label className={`${fieldLabel} min-w-0 max-w-full`}>{t('Service month')}
        <select className={`${inputBase} mt-1 block max-w-full`} value={selectedCycleId || ''} onChange={event => onSelectCycle(event.target.value || null)}>
          <option value="">{t('All service months')}</option>
          {cycles.map(cycle => {
            const date = parseOptionalDate(cycle.periodStart);
            return <option key={cycle.id} value={cycle.id}>{date ? `${formatLocalizedMonth(date, locale)} · ${dateLabel(cycle.periodStart)}` : t('Not scheduled')}</option>;
          })}
        </select>
      </label>
      {canManagePayments && canOpenPayments && selectedCycle && <Link
        to={`${companyUrl}?cycleId=${encodeURIComponent(selectedCycle.id)}#payment-${encodeURIComponent(selectedCycle.id)}`}
        state={location.state}
        className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
      >{t('Manage month payments')}</Link>}
    </div>
    <ClientStatement key={clientId} clientId={clientId} />
    {shown.length === 0 ? <p className="text-sm text-muted">{t('No payment records for this selection.')}</p> : <ul className="divide-y divide-line/70">
      {shown.map(({ payment, cycle }) => <li key={payment.id} className="grid gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <div>
          <p className="font-semibold text-ink tabular-nums">{formatMoney(payment.amountMinor, 'MYR', locale)}</p>
          <p className="text-sm text-muted">{t('Payment date')} {dateLabel(payment.paymentDate)}</p>
        </div>
        <div className="min-w-0">
          <Link to={`${companyUrl}?cycleId=${encodeURIComponent(cycle.id)}`} state={location.state} className="inline-block min-h-8 text-sm font-medium text-accent hover:underline">{t('Service start')} {dateLabel(cycle.periodStart)}</Link>
          <p className="break-words text-sm text-muted">{t('Recorded by')} <span data-i18n-skip>{memberName(payment.createdBy)}</span></p>
          <p className="break-words text-sm">{payment.method && t(payment.method)} <span data-i18n-skip>{payment.reference}</span></p>
          {payment.proofPath && <BillingEvidence path={payment.proofPath}/>}
          {payment.voidedAt && <p className="mt-1 break-words text-sm text-muted">{t('Voided by')} <span data-i18n-skip>{memberName(payment.voidedBy)}</span> · {dateLabel(payment.voidedAt)}{payment.voidReason && <> · <span data-i18n-skip>{payment.voidReason}</span></>}</p>}
        </div>
        <div><StatusChip tone={payment.voidedAt ? 'slate' : 'emerald'}>{t(payment.voidedAt ? 'Voided' : 'Recorded')}</StatusChip></div>
      </li>)}
    </ul>}
  </section>;
}
