import type { BillingRow } from './billingReports';
import { getBillingTotals } from './billingReports';
import { type Audience, collectionAlert, dayGap, type Followup } from './paymentAttention';
import { getBillingToday } from './monthlyRecords';
import type { ClientServicePlan, ServiceCycle } from '../types';

const active = (row: BillingRow) => row.receipts.filter(p => !p.voidedAt);
const settled = (row: BillingRow) => row.verified && row.total > 0 && !row.outstanding && row.received >= row.total
  ? active(row).map(p => p.paymentDate).sort().at(-1) : undefined;

export function monthPerformance(rows: BillingRow[], month: string) {
  const selected = rows.filter(r => r.review && r.billingDate.startsWith(month + '-'));
  const totals = getBillingTotals(selected);
  const durations = selected.flatMap(row => {
    const date = settled(row);
    return date ? [Math.max(0,dayGap(row.billingDate,date))] : [];
  });
  return {
    ...totals,
    cash: rows.flatMap(active).reduce((sum,p) => sum + (p.paymentDate.startsWith(month + '-') ? p.amountMinor : 0),0),
    average: durations.length ? durations.reduce((sum,d) => sum+d,0)/durations.length : null,
    rate: totals.total ? 100 * totals.received / totals.total : null,
  };
}

const levels = ['Critical risk','High risk','Medium risk','Insufficient data','Low risk'] as const;
export function collectionReview(rows: BillingRow[], notes: Followup[], cycles: ServiceCycle[], plans: ClientServicePlan[], today: string, actor: string, audience: Audience = 'finance') {
  const byPlan = new Map(plans.map(p => [p.id,p]));
  const byCycle = new Map(cycles.map(c => [c.id,c]));
  const history = new Map<string,Followup[]>();
  const key = (client:string,cycle:string) => JSON.stringify([client,cycle]);
  for (const n of [...notes].sort((a,b)=> b.created_at.localeCompare(a.created_at))) {
    const id = key(n.client_id,n.cycle_id);
    if (!history.has(id)) history.set(id,[]);
    history.get(id)!.push(n);
  }
  const fingerprints = new Map<string, number>();
  const fingerprint = (client:string,p:BillingRow['receipts'][number]) => JSON.stringify([client,p.paymentDate,p.amountMinor]);
  const numbers = new Map<string,number>();
  const references = new Map<string,number>();
  const invoice = (r:BillingRow) => r.review?.invoice_no.trim().toLowerCase();
  const reference = (p:BillingRow['receipts'][number]) => p.reference?.trim().toLowerCase();
  for (const row of rows) {
    const no = invoice(row);
    if (no) numbers.set(no,(numbers.get(no)||0)+1);
    for (const p of active(row)) {
      const signature=fingerprint(row.clientId,p);
      fingerprints.set(signature,(fingerprints.get(signature)||0)+1);
      const ref = reference(p);
      if (ref) references.set(ref,(references.get(ref)||0)+1);
    }
  }
  const clients = new Map<string,{name:string; overdue:number; missed:number; paid:number; late:number; balance:number; disputed:number}>();
  const daily: {row:BillingRow; label:string}[] = [];
  const exceptions: {row:BillingRow; flags:string[]}[] = [];
  const expired:BillingRow[]=[];
  let expected = 0, forecast = 0;
  for (const row of rows) {
    const entries = history.get(key(row.clientId,row.cycleId)) || [];
    const last = entries[0];
    const cycle = byCycle.get(row.cycleId);
    const plan = cycle?.clientId === row.clientId && byPlan.get(cycle.planId);
    const open = row.verified && row.outstanding > 0 && row.dueDate && last?.contact_status !== 'disputed';
    const flags:string[] = [];
    if ((numbers.get(invoice(row)||'')||0)>1) flags.push('Duplicate invoice number');
    if (active(row).some(p => (references.get(reference(p)||'')||0)>1)) flags.push('Repeated receipt reference');
    else if (active(row).some(p=>(fingerprints.get(fingerprint(row.clientId,p))||0)>1)) flags.push('Check same-day equal receipts');
    if (row.received > row.total) flags.push('Excess payment');
    if (row.received > 0 && !row.verified) flags.push('Receipts awaiting verification');
    if (open && row.dueDate! <= today && !last?.pic_id) flags.push('Due without collector');
    if (plan && plan.clientId === row.clientId && plan.contractEndDate && plan.contractEndDate < today) {
      if (row.outstanding) flags.push('Balance after contract end');
      else if (!row.verified && row.total>row.received) expired.push(row);
    }
    if (flags.length) exceptions.push({row,flags});
    const action = collectionAlert(row,today,last,audience,actor);
    if (!row.verified && row.received > 0) daily.push({row,label:'Receipts awaiting verification'});
    else if (action) daily.push({row,label:action});
    if (open) {
      const days = dayGap(today,last?.promised_on || row.dueDate!);
      if (days === 0) expected += row.outstanding;
      if (days >= 0 && days < 30) forecast += row.outstanding;
    }
    const stats = clients.get(row.clientId) || {name:row.clientName,overdue:0,missed:0,paid:0,late:0,balance:0,disputed:0};
    clients.set(row.clientId,stats);
    stats.balance += row.outstanding;
    if (last?.contact_status==='disputed' || row.status==='disputed') stats.disputed++;
    if (!row.verified || !row.dueDate || !row.total) continue;
    if (row.outstanding) stats.overdue = Math.max(stats.overdue,dayGap(row.dueDate,today));
    if (last?.contact_status==='disputed') continue;
    const paid = settled(row);
    if (paid) {
      stats.paid++;
      if (paid > row.dueDate) stats.late++;
    }
    const missed = new Set<string>();
    entries.forEach((entry,i)=>{
      const promise = entry.promised_on;
      if (!promise || promise >= today || (paid && paid <= promise)) return;
      // An earlier renegotiation or cancellation supersedes the old promise.
      if (i && getBillingToday(new Date(entries[i-1].created_at)) <= promise) return;
      missed.add(promise);
    });
    stats.missed += missed.size;
  }
  const risks = [...clients].map(([id,c])=>{
    const rank = c.overdue > 30 ? 0 : c.overdue > 14 || c.missed >= 2 ? 1
      : c.overdue || c.missed || (c.paid >= 3 && c.late * 2 >= c.paid) ? 2 : c.paid < 3 ? 3 : 4;
    return {id,...c,rank,level:levels[rank]};
  }).sort((a,b)=>a.rank-b.rank || b.balance-a.balance);
  return {daily,exceptions,risks,expected,forecast,expired};
}
