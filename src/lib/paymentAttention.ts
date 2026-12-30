import type { ServiceCyclePayment } from '../types';

import type { BillingRow } from './billingReports';

export interface Followup {
  id: string;
  client_id: string;
  cycle_id: string;
  actor_id: string;
  created_at: string;
  next_date: string | null;
  promised_on?: string | null;
  note: string;
}

export const dayGap = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86400000;

export function paymentAttention(row: BillingRow, today: string, last?: Followup) {
  if (!row.verified || !row.dueDate || row.outstanding <= 0) return null;
  if (row.lastVoid && (!last || Date.parse(row.lastVoid) > Date.parse(last.created_at))) return 'Payment voided';
  if (last?.promised_on && last.promised_on <= today) return 'Payment promise due';
  if (last?.next_date) return last.next_date > today ? null : 'Follow-up due';
  if (last?.promised_on) return null;
  if (last && new Date(last.created_at).getTime() >= Date.parse(today + 'T00:00:00+08:00')) return null;
  const days = dayGap(row.dueDate, today);
  if (days < -3) return null;
  if (days < 0) return 'Due soon';
  if (days === 0) return 'Due today';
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
    ...notes.map(n => ({ id: n.id, cycle: n.cycle_id, client: n.client_id, actor: n.actor_id, at: n.created_at, label: 'Payment follow-up', amount: null, detail: [n.note,n.next_date,n.promised_on].filter(Boolean).join(' · ') })),
  ].sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
}

export const queueLabels = {
  all: 'All periods', pending: 'Unverified', disputed: 'Disputed', today: 'Due today',
  overdue: 'Overdue', promise: 'Payment promise due', promisedToday: 'Promised today', missed: 'Past promise date', activity: 'Receipts and voids',
};

export function billingQueues(rows: BillingRow[], today: string, notes: Followup[]) {
  const latest = new Map<string, Followup>();
  const key = (client: string, cycle: string) => JSON.stringify([client, cycle]);
  for (const note of notes) {
    const id = key(note.client_id, note.cycle_id);
    const previous = latest.get(id);
    if (!previous || Date.parse(note.created_at) > Date.parse(previous.created_at)) latest.set(id, note);
  }
  const promised = (row: BillingRow) => latest.get(key(row.clientId, row.cycleId))?.promised_on;
  const due = rows.filter(r => r.verified && r.outstanding > 0 && r.dueDate);
  const promise = due.filter(row => {
    const date = promised(row);
    return !!date && date <= today;
  })
    .sort((a,b) => promised(a)!.localeCompare(promised(b)!));
  return {
    all: rows,
    pending: rows.filter(r => r.status === 'pending'),
    disputed: rows.filter(r => r.status === 'disputed'),
    today: due.filter(r => r.dueDate === today),
    overdue: due.filter(r => r.dueDate! < today).sort((a,b)=>a.dueDate!.localeCompare(b.dueDate!)),
    promise,
    promisedToday: promise.filter(row => promised(row) === today),
    missed: promise.filter(row => promised(row)! < today),
    activity: rows.filter(r => r.receipts.length).sort((a,b)=>latestReceipt(b)-latestReceipt(a)),
  };
}

function latestReceipt(row: BillingRow) {
  return Math.max(...row.receipts.map(r=>Date.parse(r.voidedAt || r.createdAt)));
}
