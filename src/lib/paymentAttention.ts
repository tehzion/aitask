import type { ServiceCyclePayment } from '../types';

import type { BillingRow } from './billingReports';

export interface Followup {
  id: string;
  client_id: string;
  cycle_id: string;
  actor_id: string;
  created_at: string;
  next_date: string | null;
  note: string;
}

export const dayGap = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86400000;

export function paymentAttention(row: BillingRow, today: string, last?: Followup) {
  if (row.outstanding <= 0) return null;
  if (row.lastVoid && (!last || Date.parse(row.lastVoid) > Date.parse(last.created_at))) return 'Payment voided';
  if (last?.next_date) return last.next_date > today ? null : 'Follow-up due';
  if (last && new Date(last.created_at).getTime() >= Date.parse(today + 'T00:00:00+08:00')) return null;
  const days = dayGap(row.billingDate, today);
  if (days < -3) return null;
  if (days < 0) return 'Upcoming billing';
  if (days === 0) return 'Billing today';
  if (days >= 14) return 'Urgent follow-up';
  if (days >= 7) return 'Priority follow-up';
  if (days >= 3) return 'Payment follow-up';
  return null;
}

export function paymentEvents(payments: ServiceCyclePayment[], notes: Followup[]) {
  return [
    ...payments.flatMap(p => {
      const base = { cycle: p.cycleId, client: p.clientId, amount: p.amountMinor };
      return [
        { ...base, id: p.id, at: p.createdAt, actor: p.createdBy, label: 'Payment received', detail: p.paymentDate },
        ...(p.voidedAt ? [{ ...base, id: 'void-' + p.id, at: p.voidedAt, actor: p.voidedBy, label: 'Payment voided', detail: p.voidReason }] : []),
      ];
    }),
    ...notes.map(n => ({ id: n.id, cycle: n.cycle_id, client: n.client_id, actor: n.actor_id, at: n.created_at, label: 'Payment follow-up', amount: null, detail: [n.note,n.next_date].filter(Boolean).join(' · ') })),
  ].sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
}
