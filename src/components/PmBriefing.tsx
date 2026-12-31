import { CollectionReview } from './CollectionReview';
import { RenewalTracker } from './RenewalTracker';
import { ActionQueues } from './FinanceBriefing';
import { billingQueues } from '../lib/paymentAttention';
import { useRenewals, decided } from '../hooks/useRenewals';
import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { useBillingToday } from '../hooks/useBillingToday';
import { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { canAccessPath, canOpenServiceClient, canViewServicePrices, getVisibleProjects, getVisibleTasks } from '../lib/access';
import { getBillingRows, getBillingTotals, getBillingReminders } from '../lib/billingReports';
import { dayGap, alertDate, collectionAlert, paymentEvents } from '../lib/paymentAttention';
import { influencerMonthTasks } from '../lib/influencerMonth';
import { formatMoney } from '../lib/serviceManagement';
import { getTodayInputDate } from '../lib/utils';
import { getPlanDeliverySummary } from '../lib/dashboardData';
import { getCyclePace } from '../lib/opsSignals';
import { getMonthHousekeeping } from '../lib/monthHousekeeping';
import { isTaskAwaitingAcceptance, isTaskCompleted } from '../lib/taskCompletion';
import { isTaskOpen, isTaskOverdue, isTaskInRevision } from '../lib/taskReporting';
import { isAwaitingClientReview } from '../lib/clientPortal';
import { getTaskAssigneeIds } from '../lib/taskAssignees';

import { useI18n } from './I18nProvider';
import { cardBase, inputBase } from './uiTokens';

type Entry = { group: string; label: string; text: string; link: string; date: string };

export default function PmBriefing({ inbox = false }: {inbox?: boolean}) {
  const { t, locale } = useI18n();
  const now = useBillingToday();
  const today = getTodayInputDate(now);
  const [params, setParams] = useSearchParams();
  const requested = params.get('summaryMonth') || '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) ? requested : today.slice(0,7);
  const [group, setGroup] = React.useState('');
  const [limit, setLimit] = React.useState(6);
  const s = useStore(useShallow(state => ({
    user: state.currentUser, roles: state.rolePermissions, clients: state.clients, projects: state.projects,
    tasks: state.tasks, users: state.users, plans: state.clientPlans, cycles: state.serviceCycles,
    prices: state.servicePricingSnapshots, payments: state.serviceCyclePayments, deliverables: state.deliverables,
  })));
  const reports = canAccessPath(s.user, '/reports', s.roles);
  const finance = reports && canViewServicePrices(s.user, s.roles);
  const invoices = useInvoiceReviews(finance);
  const feed = usePaymentFollowups(finance);
  const renewals = useRenewals(finance);
  const renewalRows = renewals.rows;
  const notes = feed.rows;
  const data = React.useMemo(() => {
    const scope = { clients: s.clients, projects: s.projects };
    const tasks = getVisibleTasks(s.user, s.tasks, s.roles, scope);
    const projects = getVisibleProjects(s.user, s.projects, s.tasks, s.roles, scope);
    const creators = influencerMonthTasks(month, projects, tasks);
    const clients = s.clients.filter(c => canOpenServiceClient(s.user, c.clientName, s.tasks, s.roles, s.clients, s.projects, c.id));
    const names = new Map(clients.map(c => [c.id, c.clientName]));
    const members = new Map(s.users.map(u => [u.id, u.name]));
    const rows = finance ? getBillingRows(clients, s.cycles, s.plans, s.prices, s.payments, invoices.rows) : [];
    const selected = rows.filter(row => row.billingDate.startsWith(month + '-'));
    const totals = getBillingTotals(selected);
    const needsReview = selected.some(row=>row.status==='pending');
    const older = getBillingTotals(getBillingReminders(rows, month, today).older);
    const money = (value: number) => formatMoney(value, 'MYR', locale);
    const actions: Entry[] = [];
    const updates: Entry[] = [];
    const company = (id: string) => '/clients/' + encodeURIComponent(id);
    const byCycle = new Map(rows.map(r => [r.cycleId, r]));
    if (finance) {
      const last = new Map([...notes].reverse().map(n => [n.cycle_id,n]));
      for (const row of rows) {
        const latest = last.get(row.cycleId);
        const note = latest?.client_id === row.clientId ? latest : undefined;
        const label = collectionAlert(row, today, note, 'pm', s.user?.id || '');
        const date = alertDate(row, label, note);
        if (label && feed.ready) actions.push({ group: 'Payments', label, date,
          text: [row.clientName, row.packageName, money(row.outstanding)].filter(Boolean).join(' · '),
          link: '/reports?view=billing&billingView=reminders&billingMonth=' + row.billingDate.slice(0,7) + '&billingCompany=' + encodeURIComponent(row.clientId) + '#follow-' + encodeURIComponent(row.cycleId) });
      }
      for (const event of paymentEvents(s.payments, notes)) {
        const row = byCycle.get(event.cycle);
        if (!row || row.clientId !== event.client) continue;
        updates.push({ group: 'Payments', label: event.label, date: event.at,
          text: [row.clientName, row.billingDate, event.amount === null ? event.detail : money(event.amount), members.get(event.actor || '')].filter(Boolean).join(' · '),
          link: company(row.clientId) + '?tab=activity&cycleId=' + encodeURIComponent(row.cycleId) });
      }
    }
    for (const plan of s.plans) {
      if (!names.has(plan.clientId)) continue;
      const base = { group: 'Plans', text: names.get(plan.clientId) + ' · ' + plan.name, link: company(plan.clientId) };
      if (plan.updatedAt) updates.push({ ...base, label: 'Plan updated', date: plan.updatedAt, link: base.link + '?tab=activity' });
      if (plan.status !== 'Active') continue;
      const summary = getPlanDeliverySummary(plan, s.cycles, s.deliverables, tasks, now);
      const cycle = summary.currentCycle;
      if (cycle && getCyclePace(cycle, summary.delivered + summary.ready, summary.total, now) === 'atRisk') {
        actions.push({ ...base, label: 'Delivery behind schedule', date: cycle.periodEnd, link: base.link + '?cycleId=' + encodeURIComponent(cycle.id) });
      }
      if (!plan.contractEndDate) continue;
      if (decided(renewalRows,plan)) continue;
      const next=renewalRows.find(r=>r.plan_id===plan.id && r.client_id===plan.clientId && r.term_end===plan.contractEndDate)?.next_date;
      if(next && next<=today) actions.push({...base,label:'Follow-up due',date:next,link:'/reports?view=operations&renewalPlan='+encodeURIComponent(plan.id)});
      const days = dayGap(today, plan.contractEndDate);
      if (days <= 30) actions.push({ ...base, label: days < 0 ? 'Contract expired' : days <= 7 ? 'Ends within 7 days' : days <= 14 ? 'Ends within 14 days' : 'Ends within 30 days', date: plan.contractEndDate,link:finance?'/reports?view=operations&renewalPlan='+encodeURIComponent(plan.id):base.link });
    }
    for (const cycle of s.cycles) {
      if (!names.has(cycle.clientId)) continue;
      const kind = getMonthHousekeeping(cycle, s.deliverables, today).kind;
      const label = cycle.status === 'Draft' && cycle.periodStart <= today ? 'Pending publication' :
        kind === 'overdue' ? 'Incomplete deliveries' : kind === 'ready-to-close' ? 'Ready to close' : '';
      if (label) actions.push({ group: 'Plans', label, text: cycle.clientName, date: cycle.periodStart, link: company(cycle.clientId) + '?cycleId=' + encodeURIComponent(cycle.id) });
    }
    const influencerIds = new Set(projects.filter(p => p.isInfluencerProject).map(p => p.id));
    for (const project of projects) {
      if (project.updatedAt) updates.push({ group: 'Projects', label: 'Project updated', text: project.projectName,
        date: project.updatedAt, link: '/tasks?projectId=' + encodeURIComponent(project.id) });
    }
    for (const task of tasks) {
      const base = { group: 'Tasks', link: '/tasks?taskId=' + encodeURIComponent(task.id),
        text: [task.title, ...getTaskAssigneeIds(task).map(id => members.get(id))].filter(Boolean).join(' · ') };
      const completed = isTaskCompleted(task);
      const date = completed ? task.completedAt || task.updatedAt : task.updatedAt;
      if (date) updates.push({ ...base, label: completed ? 'Task completed' : 'Task updated', date });
      if (task.dateChange) updates.push({ ...base, label: 'Task rescheduled', date: task.dateChange.changedAt,
        text: [task.title, task.dateChange.from + ' → ' + task.dueDate, members.get(task.dateChange.changedBy || '')].filter(Boolean).join(' · ') });
      if (!isTaskOpen(task)) continue;
      const due = task.dueDate?.slice(0,10);
      const label = isTaskOverdue(task, now) ? (influencerIds.has(task.projectId || '') ? 'Influencer delay' : 'Overdue') :
        due === today ? 'Due today' : dayGap(today,due) === 1 ? 'Due tomorrow' :
        !task.assignedTo ? 'Unassigned' : isTaskInRevision(task) ? 'Revision required' :
        isTaskAwaitingAcceptance(task) ? 'Pending acceptance' : isAwaitingClientReview(task) ? 'Waiting for client' :
        task.status === 'Waiting Approval' ? 'Waiting for review' : !due ? 'Missing due date' : '';
      if (label) actions.push({ ...base, label, date: due || '' });
    }
    actions.sort((a,b) => (a.date || '9999').localeCompare(b.date || '9999'));
    updates.sort((a,b) => Date.parse(b.date) - Date.parse(a.date));
    return { rows, plans:s.plans.filter(p=>names.has(p.clientId)), totals, needsReview, older, money, actions, updates, creators };
  }, [s, now, month, today, finance, invoices.rows, notes, feed.ready, locale, renewalRows]);

  const billing = '/reports?view=billing&billingMonth=' + month;
  const metrics = [
    ['Billed', data.money(data.totals.total), billing],
    ['Received', data.money(data.totals.received), billing + '&billingStatus=received'],
    ['Outstanding', data.money(data.totals.outstanding), billing + '&billingStatus=outstanding'],
    ...(data.needsReview ? [['Unverified', data.money(data.totals.unverified), billing + '&billingStatus=pending']] : []),
    ['Earlier balances', data.money(data.older.outstanding), billing + '&billingView=reminders'],
  ];
  const list = (items: Entry[]) => <ul className="divide-y divide-line">
    {items.slice(0,limit).map((item,index) => <li key={index}>
      <Link className="grid gap-1 py-2 hover:underline sm:grid-cols-[11rem_1fr_auto]" to={item.link}>
        <span className="font-medium text-accent">{t(item.label)}</span>
        <span className="min-w-0 break-words" data-i18n-skip>{item.text}</span>
        <time className="text-xs text-muted">{item.date.includes('T') ? new Date(item.date).toLocaleString() : item.date}</time>
      </Link>
    </li>)}
    {items.length > limit && <li><button className="min-h-11 text-accent" onClick={() => setLimit(n => n + 20)}>{t('Show more')}</button></li>}
    {!items.length && <li className="py-2 text-muted">{t('No matching items')}</li>}
  </ul>;
  const matches = (item: Entry) => !group || item.group === group;
  const actions = data.actions.filter(matches);
  const updates = data.updates.filter(matches);
  return <section aria-label={t('Portfolio briefing')} className={cardBase + ' mb-4 min-w-0 space-y-3 p-4 text-sm'}>
    {inbox && finance && invoices.ready && feed.ready && <ActionQueues queues={billingQueues(data.rows,today,notes,s.user?.id)}/>}
    {!inbox && reports && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex flex-wrap items-center gap-2 font-semibold">{t('Reporting month')}
          <input type="month" className={inputBase + ' max-w-44'} value={month} onChange={e => {
            const next = new URLSearchParams(params);
            next.set('summaryMonth', e.target.value);
            setParams(next,{ replace: true });
          }} />
        </label>
        <Link to={'/reports?view=monthly&reportMonth=' + month + '#influencer-records'} className="break-words text-accent hover:underline">
          {t('Influencer tasks')} · {data.creators.length} · {t('Completed')} {data.creators.filter(isTaskCompleted).length} · {t('Overdue')} {data.creators.filter(task => isTaskOverdue(task, now)).length}
        </Link>
      </div>
      {finance && invoices.ready && <div className={'grid grid-cols-2 gap-2 ' + (metrics.length===5?'sm:grid-cols-5':'sm:grid-cols-4')}>
        {metrics.map(([name,value,url]) => <Link key={name} to={url} className="rounded-control bg-inset p-2 hover:underline">
          <span className="text-xs text-muted">{t(name)}</span>
          <strong className="block break-words tabular-nums">{value}</strong>
        </Link>)}
      </div>}
    </>}
    {finance && invoices.ready && feed.ready && <CollectionReview exceptionsOnly={inbox} rows={data.rows} notes={notes} today={today}/>}
    {reports && <Link className="block py-2 underline" to="/reports?view=operations&actionKind=">{t('Portfolio actions')}</Link>}
    {!inbox && finance && <RenewalTracker feed={renewals} plans={data.plans} today={today}/>}
    {finance && invoices.failed && <p role="alert">{t('Invoice reviews unavailable. Collections paused.')}</p>}
    {finance && feed.failed && <p role="alert">{t('Follow-up history unavailable')}</p>}
    <div className="flex flex-wrap items-center gap-3 border-t border-line pt-2">
      <strong>{t('Today’s follow-ups')} · {today}</strong>
      <select aria-label={t('Update category')} className={inputBase + ' max-w-44'} value={group} onChange={e => setGroup(e.target.value)}>
        <option value="">{t('All categories')}</option>
        {['Tasks','Projects','Plans',...(finance ? ['Payments'] : [])].map(name => <option key={name} value={name}>{t(name)}</option>)}
      </select>
      {finance && <Link className="text-accent hover:underline" to={'/reports?view=billing&billingView=reminders'}>{t('Payment reminders')}</Link>}
    </div>
    <details><summary className="cursor-pointer py-1 font-medium">{t('Needs follow-up')} ({actions.length})</summary>{list(actions)}</details>
    <details><summary className="cursor-pointer py-1 font-medium">{t('Recent updates')} ({updates.length})</summary>{list(updates)}</details>
  </section>;
}
