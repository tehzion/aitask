import type { ClientProfile, Deliverable, Project, ServiceCyclePayment, Task, User } from '../types';
import { getBillingTotals, type BillingRow } from './billingReports';
import { dayGap, paymentAttention, type Followup } from './paymentAttention';
import { getBillingToday } from './monthlyRecords';
import { managerPortfolios } from './managerPortfolio';
import { completionDate } from './influencerMonth';
import { isTaskOverdue } from './taskReporting';
import { parseISO } from 'date-fns/parseISO';
import { projectStatus } from './projectManagement';

export const ageBands = ['Due today', '1–7 days', '8–14 days', '15–30 days', '31+ days'] as const;
export const bandFor = (days: number) => days < 0 ? -1 : days === 0 ? 0 : days <= 7 ? 1 : days <= 14 ? 2 : days <= 30 ? 3 : 4;

export function collections(rows: BillingRow[], notes: Followup[], today: string) {
  const latest = new Map<string, Followup>();
  for (const note of notes) {
    const key = JSON.stringify([note.client_id, note.cycle_id]);
    const previous = latest.get(key);
    if (!previous || Date.parse(previous.created_at) < Date.parse(note.created_at)) latest.set(key, note);
  }
  return rows.filter(r => r.verified && r.outstanding > 0 && r.dueDate && r.dueDate <= today).map(row => {
    const days = dayGap(row.dueDate!, today);
    const last = latest.get(JSON.stringify([row.clientId, row.cycleId]));
    return { row, days, band: bandFor(days), last, action: paymentAttention(row, today, last) };
  }).sort((a,b) => b.days - a.days || b.row.outstanding - a.row.outstanding);
}

// Monthly cash uses receipt dates, including receipts against earlier bills.
export function cashTrend(rows: BillingRow[], payments: ServiceCyclePayment[], endMonth: string, count: 6 | 12) {
  const clients = new Map(rows.map(r => [r.cycleId,r.clientId]));
  const valid = payments.filter(p => !p.voidedAt && clients.get(p.cycleId) === p.clientId);
  const [year, month] = endMonth.split('-').map(Number);
  return Array.from({length: count}, (_,i) => {
    const key = new Date(Date.UTC(year, month - count + i, 1)).toISOString().slice(0,7);
    const billed = getBillingTotals(rows.filter(r => r.billingDate.startsWith(key + '-'))).total;
    const receipts = valid.filter(p => p.paymentDate.startsWith(key + '-'));
    return { key, billed, cash: receipts.reduce((sum,p) => sum + p.amountMinor,0), receipts };
  });
}

export function managerPerformance(users: User[], clients: ClientProfile[], projects: Project[], tasks: Task[], rows: BillingRow[], month: string, today: string, deliverables: Deliverable[]) {
  const managers = users.filter(u => u.role === 'Project Manager' && !u.isSuperAdmin && !u.directoryOnly);
  const portfolio = managerPortfolios(clients, projects);
  const deliveries = deliverables.filter(d => d.status === 'Delivered' && d.deliveredAt && Number.isFinite(Date.parse(d.deliveredAt))
    && getBillingToday(new Date(d.deliveredAt)).startsWith(month + '-'));
  const now = parseISO(today);
  return managers.map(member => {
    const { owned, companies, clientIds, includesTask } = portfolio(member);
    const work = tasks.filter(includesTask);
    return {
      member, companies, active: owned.filter(p => projectStatus(p) === 'Active').length,
      delivered: deliveries.filter(d => clientIds.has(d.clientId)).length,
      completed: work.filter(task => completionDate(task)?.startsWith(month + '-')).length,
      late: work.filter(task => isTaskOverdue(task, now)).length,
      ...getBillingTotals(rows.filter(row => clientIds.has(row.clientId) && row.billingDate.startsWith(month + '-'))),
    };
  }).sort((a,b) => b.outstanding - a.outstanding || b.late - a.late || a.member.name.localeCompare(b.member.name));
}
