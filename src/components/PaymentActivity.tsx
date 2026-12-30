import { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { formatMoney } from '../lib/serviceManagement';
import { useStore } from '../store';
import { paymentEvents } from '../lib/paymentAttention';
import { useI18n } from './I18nProvider';

export default function PaymentActivity({ clientId, cycleId }: {clientId: string; cycleId: string}) {
  const { t, locale } = useI18n();
  const payments = useStore(s => s.serviceCyclePayments);
  const users = useStore(s => s.users);
  const feed = usePaymentFollowups(true);
  const events = paymentEvents(payments.filter(p => p.clientId === clientId && p.cycleId === cycleId),
    feed.rows.filter(n => n.client_id === clientId && n.cycle_id === cycleId));
  if (!events.length && !feed.failed) return null;
  return <details className="rounded-control border border-line p-4 text-sm">
    <summary className="cursor-pointer font-semibold">{t('Payment activity')} ({events.length})</summary>
    {feed.failed && <p>{t('Follow-up history unavailable')}</p>}
    {events.map(event => <p key={event.id} className="mt-2 break-words">
      {t(event.label)} {event.amount !== null && formatMoney(event.amount, 'MYR', locale)}
      <span data-i18n-skip> · {users.find(user => user.id === event.actor)?.name || event.actor} · {new Date(event.at).toLocaleString()} · {event.detail}</span>
    </p>)}
  </details>;
}
