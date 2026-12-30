import React from 'react';
import { useLocation } from 'react-router-dom';
import type { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { useStore } from '../store';
import type { BillingRow } from '../lib/billingReports';
import { paymentAttention } from '../lib/paymentAttention';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase } from './uiTokens';

export function PaymentFollowup({ row, today, feed, editable }: {
  row: BillingRow; today: string; feed: ReturnType<typeof usePaymentFollowups>; editable: boolean;
}) {
  const { hash } = useLocation();
  const focus = hash === '#follow-' + encodeURIComponent(row.cycleId);
  const panel = React.useRef<HTMLDetailsElement>(null);
  React.useEffect(() => {
    if (focus && feed.ready) panel.current?.scrollIntoView({block: 'center'});
  }, [focus, feed.ready]);
  const { t } = useI18n();
  const users = useStore(s => s.users);
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const request = React.useRef('');
  const history = feed.rows.filter(item => item.cycle_id === row.cycleId && item.client_id === row.clientId);
  const label = paymentAttention(row, today, history[0]);
  if (!feed.ready) return null;
  return <details ref={panel} open={focus} className="min-w-0 text-sm lg:col-span-3">
    <summary className="cursor-pointer py-2 font-medium text-accent">
      {history[0]?.promised_on && <span>{t('Promised payment date')} {history[0].promised_on} · </span>}
      {t(label || 'Follow-up history')} {label !== 'Payment voided' && history[0]?.next_date && <> · {t('Next reminder')} {history[0].next_date}</>}
    </summary>
    {editable && <form className="flex flex-wrap items-end gap-3 py-2" onChange={() => { request.current = ''; setStatus(''); }} onSubmit={async event => {
      event.preventDefault();
      if (saving) return;
      const form = event.currentTarget;
      const data = new FormData(form);
      setSaving(true);
      request.current ||= crypto.randomUUID();
      const ok = await feed.save(request.current, row.clientId, row.cycleId, String(data.get('note')), String(data.get('date')), String(data.get('promise')));
      setSaving(false);
      setStatus(ok ? 'Follow-up saved' : 'Could not save follow-up');
      if (ok) { form.reset(); request.current = ''; }
    }}>
      <label className="min-w-0 flex-auto">{t('Internal follow-up note')}
        <input name="note" disabled={saving} maxLength={1000} className={inputBase} />
      </label>
      <label>{t('Next reminder')}<input name="date" disabled={saving} type="date" min={today} className={inputBase} /></label>
      <label>{t('Promised payment date')}<input name="promise" disabled={saving} type="date" min={today} className={inputBase} /></label>
      <Button type="submit" disabled={saving}>{t('Mark followed up')}</Button>
      <span role="status">{status && t(status)}</span>
    </form>}
    <ol>{history.map(item => <li key={item.id} className="break-words border-t border-line py-2">
      <span data-i18n-skip>{users.find(u => u.id === item.actor_id)?.name || item.actor_id} · {new Date(item.created_at).toLocaleString()} · {item.note}</span>
      {item.promised_on && <> · {t('Promised payment date')} {item.promised_on}</>}
      {item.next_date && <> · {t('Next reminder')} {item.next_date}</>}
    </li>)}</ol>
  </details>;
}
