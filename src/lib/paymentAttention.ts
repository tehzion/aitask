import type { ServiceCyclePayment } from '../types';

import { getBillingToday } from './monthlyRecords';
import type { BillingRow } from './billingReports';

export const contactLabels = {
  uncontacted: 'Not contacted', contacted: 'Contacted', promised: 'Payment promised', disputed: 'Disputed',
};
export interface Followup {
  previous_pic_id?: string;
  pic_id?: string | null;
  contact_made?: boolean;
  contact_status?: keyof typeof contactLabels | null;
  clear_pic?: boolean;
  clear_promise?: boolean;
  clear_reminder?: boolean;
  id: string;
  client_id: string;
  cycle_id: string;
  actor_id: string;
  created_at: string;
  next_date: string | null;
  promised_on?: string | null;
  note: string;
}

// Resolve the current assignment without rewriting the immutable history.
export function activeAssignments(rows: Followup[], eligible:(member:string, client:string)=>boolean) {
  const seen = new Set<string>();
  return [...rows].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(row=>{
    const key=JSON.stringify([row.client_id,row.cycle_id]);
    if (seen.has(key)) return row;
    seen.add(key);
    return row.pic_id && !eligible(row.pic_id,row.client_id)
      ? {...row,previous_pic_id:row.pic_id,pic_id:null} : row;
  });
}

export const dayGap = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86400000;

export function paymentAttention(row: BillingRow, today: string, last?: Followup) {
  if (!row.verified || !row.dueDate || row.outstanding <= 0) return null;
  if (last?.contact_status === 'disputed') return null;
  if (row.lastVoid && (!last || Date.parse(row.lastVoid) > Date.parse(last.created_at))) return 'Payment voided';
  if (last?.promised_on && last.promised_on <= today) return 'Payment promise due';
  if (last?.next_date) return last.next_date > today ? null : 'Follow-up due';
  if (last?.promised_on) return null;
  if (last && last.contact_made !== false && new Date(last.created_at).getTime() >= Date.parse(today + 'T00:00:00+08:00')) return null;
  const days = dayGap(row.dueDate, today);
  if (days < -3) return null;
  if (days < 0) return 'Due soon';
  if (days === 0) return 'Due today';
  if (days >= 14) return 'Urgent follow-up';
  if (days >= 7) return 'Priority follow-up';
  if (days >= 1) return 'Payment follow-up';
  return null;
}

export type Audience = 'finance' | 'pm' | 'boss';
export function collectionAlert(row: BillingRow, today: string, last: Followup | undefined, audience: Audience, actor: string) {
  if (!row.verified || !row.dueDate || row.outstanding <= 0 || last?.contact_status === 'disputed') return null;
  const days = dayGap(row.dueDate, today);
  if (audience === 'boss') {
    if (days >= 30) return 'Critical collection';
    if (days >= 14) return 'Urgent follow-up';
    return null;
  }
  const action = paymentAttention(row,today,last);
  if (action === 'Payment promise due' && last?.pic_id && last.pic_id !== actor) return null;
  if (audience === 'pm' && action === 'Due soon') return null;
  return action;
}

export function alertDate(row: BillingRow, label: ReturnType<typeof collectionAlert>, last?: Followup) {
  if (label === 'Payment promise due' && last?.promised_on) return last.promised_on;
  if (label === 'Follow-up due' && last?.next_date) return last.next_date;
  if (label === 'Payment voided' && row.lastVoid && Number.isFinite(Date.parse(row.lastVoid))) {
    return getBillingToday(new Date(row.lastVoid));
  }
  return row.dueDate || row.billingDate;
}

export function reminderLink(row: BillingRow) {
  return '/reports?view=billing&billingView=reminders&billingMonth=' + row.billingDate.slice(0,7)
    + '&billingCompany=' + encodeURIComponent(row.clientId) + '#follow-' + encodeURIComponent(row.cycleId);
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
  advance: 'Receipts before invoicing',
  mine: 'My open collections', unassigned: 'Unassigned collections',
  open: 'All open bills', actions: 'Follow up today', forecast: 'Expected in 7 days', missing: 'No follow-up yet',
  unissued: 'Unissued', unmatched: 'Receipts awaiting verification', longOverdue: '31+ days',
  all: 'All periods', pending: 'Unverified', disputed: 'Disputed', today: 'Due today',
  overdue: 'Overdue', promise: 'Payment promise due', promisedToday: 'Promised today', missed: 'Past promise date', activity: 'Receipts and voids',
};

export const queuesNeedingFollowups = new Set<keyof typeof queueLabels>([
  'mine', 'unassigned', 'missing', 'actions', 'forecast', 'promise', 'promisedToday', 'missed', 'disputed',
]);

export function billingQueues(rows: BillingRow[], today: string, notes: Followup[], actor = '') {
  const latest = new Map<string, Followup>();
  const key = (client: string, cycle: string) => JSON.stringify([client, cycle]);
  for (const note of notes) {
    const id = key(note.client_id, note.cycle_id);
    const previous = latest.get(id);
    if (!previous || Date.parse(note.created_at) > Date.parse(previous.created_at)) latest.set(id, note);
  }
  const last = (row: BillingRow) => latest.get(key(row.clientId, row.cycleId));
  const promised = (row: BillingRow) => last(row)?.promised_on;
  const due = rows.filter(r => r.verified && r.outstanding > 0 && r.dueDate);
  const open = due.filter(row => last(row)?.contact_status !== 'disputed');
  const promise = open.filter(row => {
    const date = promised(row);
    return !!date && date <= today;
  })
    .sort((a,b) => promised(a)!.localeCompare(promised(b)!));
  return {
    advance: rows.filter(r=>!r.review && r.received>0),
    open: due,
    mine: open.filter(row => !!actor && last(row)?.pic_id === actor),
    unassigned: open.filter(row => !last(row)?.pic_id),
    actions: open.filter(row => collectionAlert(row,today,last(row),'finance',actor)),
    forecast: open.filter(row => {
      const days = dayGap(today, promised(row) || row.dueDate!);
      return days >= 0 && days < 7;
    }),
    missing: open.filter(row => row.dueDate! <= today && (!last(row) || last(row)?.contact_status === 'uncontacted')),
    unissued: rows.filter(row => !row.review && row.gross > 0),
    unmatched: rows.filter(row => !row.verified && row.received > 0),
    longOverdue: due.filter(row => dayGap(row.dueDate!, today) > 30),
    all: rows,
    pending: rows.filter(r => r.status === 'pending'),
    disputed: rows.filter(r => r.status === 'disputed' || (r.outstanding > 0 && last(r)?.contact_status === 'disputed')),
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
