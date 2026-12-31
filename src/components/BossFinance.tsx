import { CollectionReview, MonthlyComparison } from './CollectionReview';
import { RenewalTracker } from './RenewalTracker';
import { useRenewals, decided } from '../hooks/useRenewals';
import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';
import { useBillingToday } from '../hooks/useBillingToday';
import { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { getBillingRows, getBillingTotals, type BillingRow } from '../lib/billingReports';
import { ageBands, cashTrend, collections, managerPerformance } from '../lib/bossFinance';
import { dayGap, paymentEvents, billingQueues } from '../lib/paymentAttention';
import { getTodayInputDate } from '../lib/utils';
import { formatMoney } from '../lib/serviceManagement';
import { isTaskOverdue } from '../lib/taskReporting';
import { getOverdueDeliverables } from '../lib/managementIntelligence';
import { cardBase, inputBase } from './uiTokens';
import CompanyChangeLog from './CompanyChangeLog';

const company = (id: string) => '/clients/' + encodeURIComponent(id);
const billing = (month: string) => '/reports?view=billing&billingMonth=' + month;
const invoice = (row: BillingRow) => company(row.clientId) + '?cycleId=' + encodeURIComponent(row.cycleId) + '#payment-' + encodeURIComponent(row.cycleId);
const link = 'font-medium text-accent hover:underline';
const heading = 'cursor-pointer py-4 font-semibold text-ink';
const hint = 'text-xs leading-5 text-muted';

export default function BossFinance({renewals}:{renewals:ReturnType<typeof useRenewals>}) {
  const { t, locale } = useI18n();
  const now = useBillingToday();
  const today = getTodayInputDate(now);
  const [params, setParams] = useSearchParams();
  const requested = params.get('financeMonth') || '';
  const month = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(requested) ? requested : today.slice(0,7);
  const [range, setRange] = React.useState<6 | 12>(6);
  const [receiptMonth,setReceiptMonth] = React.useState('');
  const queuePanel = React.useRef<HTMLDetailsElement>(null);
  const [manager, setManager] = React.useState('');
  const [age, setAge] = React.useState(-1);
  const [filter, setFilter] = React.useState('all');
  const [selected, setSelected] = React.useState('');
  const [activityCount, setActivityCount] = React.useState(10);
  const [collectionCount, setCollectionCount] = React.useState(10);
  const s = useStore(useShallow(state => ({
    clients: state.clients, cycles: state.serviceCycles, plans: state.clientPlans, payments: state.serviceCyclePayments,
    prices: state.servicePricingSnapshots, users: state.users, tasks: state.tasks, projects: state.projects,
    deliverables: state.deliverables, secure: state.backend.mode === 'supabase',
  })));
  const invoices = useInvoiceReviews(true);
  const feed = usePaymentFollowups(true);
  const money = (value: number) => formatMoney(value,'MYR',locale);
  const members = new Map(s.users.map(u => [u.id,u.name]));
  const clients = new Map(s.clients.map(c => [c.id,c.clientName]));
  const rows = React.useMemo(() => getBillingRows(s.clients,s.cycles,s.plans,s.prices,s.payments,invoices.rows), [invoices.rows,s.clients,s.cycles,s.plans,s.prices,s.payments]);
  const period=rows.filter(r=>r.billingDate.startsWith(month+'-'));
  const summary=getBillingTotals(period);
  const issued=period.some(r=>r.review);
  const service=rows.filter(r=>r.periodStart.startsWith(month+'-'));
  const trend = React.useMemo(() => cashTrend(rows,s.payments,month,range), [rows,s.payments,month,range]);
  const selectedReceipts = trend.find(p => p.key === receiptMonth)?.receipts;
  const peak = Math.max(1,...trend.flatMap(point => [point.billed,point.cash]));
  const team = React.useMemo(() => managerPerformance(s.users,s.clients,s.projects,s.tasks,rows,month,today,s.deliverables), [s,rows,month,today]);
  const owners = new Map<string,string[]>();
  for (const pm of team) for (const client of pm.companies) owners.set(client.id,[...(owners.get(client.id) || []),pm.member.name]);
  const queue = collections(rows,feed.rows,today);
  const queues = billingQueues(rows,today,feed.rows);
  const balances = new Map<string, number>();
  for (const row of rows) if (row.outstanding > 0) balances.set(row.clientId,(balances.get(row.clientId)||0)+row.outstanding);
  const top = [...balances.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10);
  const assigned = team.find(pm => pm.member.id === manager);
  const portfolioIds = new Set(assigned?.companies.map(c => c.id));
  const scopedQueue = queue.filter(({row}) => !manager || (manager === 'unassigned'
    ? !owners.has(row.clientId) : portfolioIds.has(row.clientId)));
  const pending = scopedQueue.filter(item => (age === -1 || item.band === age) &&
    (!feed.ready || filter === 'all' || (filter === 'missing' ? !item.last || item.last.contact_status==='uncontacted' : !!item.action)));
  const buckets = ageBands.map((label,index) => {
    const items = scopedQueue.filter(item => item.band === index);
    return { label, count: items.length, balance: getBillingTotals(items.map(item => item.row)).outstanding };
  });
  const alerts = [
    ...queue.filter(item => feed.ready && item.days >= 14 && item.last?.contact_status !== 'disputed').map(({row,days}) => ({ label: days>30?'31+ days':days===30?'Critical collection':'Urgent follow-up', name: row.clientName, date: row.dueDate!, value: money(row.outstanding), to: invoice(row) })),
    ...s.plans.filter(plan => clients.has(plan.clientId) && plan.status === 'Active' && plan.contractEndDate && dayGap(today,plan.contractEndDate) <= 30 && !decided(renewals.rows,plan))
      .map(plan => ({ label: plan.contractEndDate! < today ? 'Contract expired' : 'Renewal risk', name: plan.clientName, date: plan.contractEndDate!, value: plan.name, to: '/reports?view=operations&renewalPlan='+encodeURIComponent(plan.id) })),
    ...s.tasks.filter(task => isTaskOverdue(task,now) && dayGap(task.dueDate.slice(0,10),today) >= 7)
      .map(task => ({ label: 'Task late by 7+ days', name: task.clientName, date: task.dueDate.slice(0,10), value: task.title, to: '/tasks?taskId=' + encodeURIComponent(task.id) })),
    ...getOverdueDeliverables(s.deliverables,s.cycles,now,s.tasks).map(item => ({
      label: 'Late delivery', name: item.clientName, date: s.cycles.find(c => c.id === item.cycleId)?.periodEnd || '', value: item.title,
      to: company(item.clientId) + '?cycleId=' + encodeURIComponent(item.cycleId),
    })),
  ].sort((a,b) => a.date.localeCompare(b.date));
  const byCycle = new Map(rows.map(r => [r.cycleId,r]));
  const events = [
    ...paymentEvents(s.payments,feed.rows).flatMap(event => {
      const row = byCycle.get(event.cycle);
      if (!row || row.clientId !== event.client) return [];
      return [{ client: row.clientId, at: event.at, label: event.label,
        detail: [row.billingDate,event.amount === null ? '' : money(event.amount),members.get(event.actor || ''),event.detail].filter(Boolean).join(' · '),
        to: company(row.clientId) + '?tab=activity&cycleId=' + encodeURIComponent(row.cycleId) }];
    }),
    ...s.plans.filter(p => clients.has(p.clientId) && p.updatedAt && p.updatedAt !== p.createdAt).map(p => ({
      client: p.clientId, at: p.updatedAt, label: 'Plan updated', detail: p.name, to: company(p.clientId) + '?tab=activity',
    })),
    ...s.prices.flatMap(price => {
      const row = byCycle.get(price.parentId);
      if (price.parentType !== 'service_cycle' || !row || row.clientId !== price.clientId || !price.updatedAt || price.updatedAt === price.createdAt) return [];
      return [{client: row.clientId, at: price.updatedAt, label: 'Billing terms updated', detail: row.billingDate + ' · ' + money(row.total), to: company(row.clientId) + '?tab=activity&cycleId=' + encodeURIComponent(row.cycleId)}];
    }),
  ].filter(item => !selected || item.client === selected).sort((a,b) => Date.parse(b.at) - Date.parse(a.at));

  if (!invoices.ready) return <p role="status">{t(invoices.failed?'Invoice reviews unavailable. Collections paused.':'Loading...')}</p>;
  return <section aria-labelledby="boss-finance" className={cardBase + ' min-w-0 divide-y divide-line px-4 text-sm sm:px-5'}>
    <div className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="boss-finance" className="text-lg font-semibold">{t('Financial overview')}</h2>
        <input className={inputBase + ' max-w-48'} aria-label={t('Billing month')} type="month" value={month} onChange={e => {
          const next = new URLSearchParams(params);
          next.set('financeMonth',e.target.value);
          setReceiptMonth('');
          setParams(next,{replace:true});
        }} />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <details className="min-w-0 rounded-control bg-inset p-3">
          <summary className="cursor-pointer">{t('Actual cash received')} · {money(trend.at(-1)?.cash||0)}</summary>
          <p className={hint}>{t('Cash uses the payment date. Voided receipts are excluded.')}</p>
          {trend.at(-1)?.receipts.map(p=><Link key={p.id} className="block break-words py-2 underline" to={company(p.clientId)+'?tab=payments&cycleId='+encodeURIComponent(p.cycleId)}>{clients.get(p.clientId)} · {p.paymentDate} · {money(p.amountMinor)}</Link>)}
        </details>
        <Link className="rounded-control bg-inset p-3 underline" to={billing(month)+'&billingView=reconciliation&billingQueue=all&financePanel=1&financeFrom='+month+'&financeThrough='+month}>{t('Verified service months')} · {service.filter(r=>r.verified).length}/{service.length}</Link>
      </div>
      <Link className="block py-2 underline" to="/reports?view=operations&actionKind=">{t('Portfolio actions')}</Link>
      {period.some(r=>!r.verified) && <p role="status">{t('Outstanding excludes unverified and disputed invoices. A dash means there is no qualifying data.')}</p>}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          ['Billed',issued?money(summary.total):'—',''],
          ['Received',issued?money(summary.received):'—','&billingStatus=received'],
          ['Outstanding',period.some(r=>r.verified)?money(summary.outstanding):'—','&billingStatus=outstanding'],
          ['Unverified',money(summary.unverified),'&billingStatus=pending'],
          ['Disputed',money(summary.disputed),'&billingStatus=disputed'],
          ['Collection rate',summary.total ? (100 * summary.received / summary.total).toFixed(1) + '%' : '—',''],
        ].map(([label,value,query]) => <Link key={label} to={billing(month) + query} className="min-w-0 rounded-control bg-inset p-3 hover:underline">
          <span className={hint}>{t(label)}</span><strong className="block break-words text-base tabular-nums">{value}</strong>
        </Link>)}
      </div>
      <p className={hint}>{t('Payments against bills issued in the selected month, including later receipts.')}</p>
    </div>
    <MonthlyComparison rows={rows} month={month} previous={trend[trend.length-2].key}/>
    {feed.ready && <CollectionReview rows={rows} notes={feed.rows} today={today} boss/>}
    <RenewalTracker feed={renewals} plans={s.plans} today={today}/>
    <details>
      <summary className={heading}>{t('Collection priorities')} · {t('All periods')}</summary>
      {feed.ready && <div className="grid gap-2 sm:grid-cols-3">
        {([['forecast','Expected in 7 days'],['missed','Past promise date'],['missing','No follow-up yet']] as const).map(([key,label])=>
          <Link key={key} className="rounded-control bg-inset p-3 hover:underline" to={billing(month)+'&billingView=reconciliation&billingQueue='+key}>
            {t(label)} · {queues[key].length}<strong className="block">{money(getBillingTotals(queues[key]).outstanding)}</strong>
          </Link>)}
      </div>}
      <p className={hint}>{t('Forecast uses the latest promise or invoice due date, including today.')}</p>
      <h3 className="mt-4 font-semibold">{t('Top outstanding clients')}</h3>
      {top.map(([id,value])=><Link key={id} className="flex justify-between gap-3 py-2 hover:underline" to={billing(month)+'&billingView=reconciliation&billingQueue=open&billingCompany='+encodeURIComponent(id)}>
        <span className="break-words" data-i18n-skip>{clients.get(id)}</span><strong>{money(value)}</strong>
      </Link>)}
      {!top.length && <p>{t('No matching items')}</p>}
    </details>
    <details>
      <summary className={heading}>{t('Revenue trend')} · {range} {t('months')}</summary>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className={hint}>{t('Cash uses the payment date. Voided receipts are excluded.')}</span>
        <select aria-label={t('Trend period')} value={range} onChange={e => setRange(e.target.value === '12' ? 12 : 6)} className={inputBase + ' max-w-40'}>
          <option value="6">{t('6 months')}</option><option value="12">{t('12 months')}</option>
        </select>
      </div>
      <div className="mb-4 grid grid-cols-[auto_1fr_1fr] items-center gap-x-3 gap-y-2 text-xs tabular-nums sm:text-sm">
        <span>{t('Month')}</span><span>{t('Billed')}</span><span>{t('Cash received')}</span>
        {trend.map(point => <React.Fragment key={point.key}>
          <Link className={link + ' py-2'} to={billing(point.key)}>{point.key}</Link>
          {[point.billed,point.cash].map((value,i) => <div className="min-w-0 break-words" key={i}>
            {i && point.receipts.length ? <button className={link + ' text-left'} aria-label={t('Receipt details') + ' ' + point.key + ' ' + money(value)} aria-pressed={receiptMonth === point.key} onClick={() => setReceiptMonth(receiptMonth === point.key ? '' : point.key)}>{money(value)}</button> : money(value)}<div className="mt-1 h-1.5 rounded-full bg-inset"><div className={'h-full rounded-full ' + (i ? 'bg-emerald-600' : 'bg-accent')} style={{width: 100 * value / peak + '%'}} /></div>
          </div>)}
        </React.Fragment>)}
      </div>
      {selectedReceipts && <div className="mb-3 rounded-control bg-inset p-3">
        <h3 className="font-semibold">{t('Receipt details')} · {receiptMonth}</h3>
        {selectedReceipts.map(p => <Link key={p.id} className={link + ' flex flex-wrap justify-between gap-2 break-words py-2'} to={company(p.clientId) + '?tab=payments&cycleId=' + encodeURIComponent(p.cycleId)}>
          <span data-i18n-skip>{clients.get(p.clientId)} · {p.paymentDate}</span><span>{money(p.amountMinor)}</span>
        </Link>)}
      </div>}
    </details>
    <details>
      <summary className={heading}>{t('PM performance')} ({team.length})</summary>
      <p className={hint}>{t('Current portfolios and active projects. Task completions, client deliveries and bill balances use the selected month. Shared clients appear under each PM and count once overall.')}</p>
      {!team.length && <p className="py-3">{t('No matching items')}</p>}
      {team.map(pm => <div key={pm.member.id} className="my-3 grid items-center gap-2 border-t border-line pt-3 md:grid-cols-[1fr_3fr]">
        <Link className={link + ' break-words'} to={'/manage?owner=' + encodeURIComponent(pm.member.id)} data-i18n-skip>{pm.member.name}</Link>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {[['Companies',pm.companies.length],['Active projects',pm.active],['Tasks completed',pm.completed],['Delivered',pm.delivered],['Overdue now',pm.late],['Outstanding',money(pm.outstanding)],['Received',money(pm.received)],['Collection rate',pm.total?(100*pm.received/pm.total).toFixed(1)+'%':'—']].map(([label,value]) =>
            <div key={label}><dt className={hint}>{t(String(label))}</dt><dd className="break-words font-semibold">{value}</dd></div>)}
        </dl>
        <div className="flex flex-wrap gap-x-4 md:col-span-2">{pm.companies.map(c => <Link key={c.id} className={link + ' break-words py-1'} to={billing(month) + '&billingCompany=' + encodeURIComponent(c.id)} data-i18n-skip>{c.clientName}</Link>)}</div>
      </div>)}
    </details>
    <div className="py-4">
      <h3 className="font-semibold">{t('Outstanding aging')} · {money(buckets.reduce((sum,b) => sum + b.balance,0))}</h3>
      <p className={hint}>{t('Verified balances due through today, aged from due date.')} {today}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <select className={inputBase + ' max-w-full sm:max-w-60'} aria-label={t('Collection owner')} value={manager} onChange={event => {
          setManager(event.target.value); setCollectionCount(10);
          if (queuePanel.current) queuePanel.current.open = true;
        }}>
          <option value="">{t('All Project Managers')}</option>
          <option value="unassigned">{t('No Project Manager')}</option>
          {team.map(({member}) => <option key={member.id} value={member.id} data-i18n-skip>{member.name}</option>)}
        </select>
        <span className="break-words tabular-nums">{t('Matching balance')} · {money(getBillingTotals(pending.map(item => item.row)).outstanding)}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {buckets.map((item,index) => <button key={item.label} type="button" aria-pressed={age === index} onClick={() => {
          if (queuePanel.current) queuePanel.current.open = true;
          setAge(age === index ? -1 : index); setFilter('all'); setCollectionCount(10);
        }} className="min-w-0 rounded-control border border-line p-2 text-left hover:bg-inset aria-pressed:border-accent aria-pressed:bg-inset">
          <span className={hint}>{t(item.label)} ({item.count})</span><strong className="block break-words tabular-nums">{money(item.balance)}</strong>
        </button>)}
      </div>
      <details ref={queuePanel} className="mt-2">
        <summary className="cursor-pointer py-2 font-semibold">{t('Collection follow-up')} ({pending.length})</summary>
        {feed.failed && <p role="alert">{t('Follow-up history unavailable')}</p>}
        <select className={inputBase + ' max-w-60'} aria-label={t('Follow-up status')} value={filter} disabled={!feed.ready} onChange={e => {setFilter(e.target.value);setCollectionCount(10);}}>
          <option value="all">{t('All open bills')}</option><option value="missing">{t('No follow-up yet')}</option><option value="due">{t('Needs follow-up')}</option>
        </select>
        {age >= 0 && <button className={link + ' p-3'} onClick={() => {setAge(-1);setCollectionCount(10);}}>{t('All ages')}</button>}
        {!pending.length && <p className="py-2">{t('No matching items')}</p>}
        {pending.slice(0,collectionCount).map(({row,last,action}) => <div key={row.cycleId} className="mt-2 grid gap-1 border-t border-line py-2 md:grid-cols-[1fr_1fr_auto]">
          <div className="min-w-0 break-words"><Link className={link} to={invoice(row)} data-i18n-skip>{row.clientName} · {row.billingDate} · {row.review?.invoice_no}</Link>
            <p className={hint}>{t('Payment due date')} {row.dueDate}</p>
            <p className={hint}>{owners.get(row.clientId)?.join(', ') || t('No Project Manager')}</p></div>
          <div className="min-w-0 break-words">{feed.ready && <>
            <span>{last ? [members.get(last.actor_id) || t('Unavailable member'),new Date(last.created_at).toLocaleString()].join(' · ') : t('No follow-up yet')}</span>
            {action !== 'Payment voided' && last?.next_date && <p className={hint}>{t('Next reminder')} {last.next_date}</p>}
            {last?.pic_id && <p>{t('Collection PIC')} · {members.get(last.pic_id) || t('Unavailable member')}</p>}
            {last?.promised_on && <p className={hint}>{t('Promised payment date')} {last.promised_on}</p>}
            {action && <p className="font-medium">{t(action)}</p>}
          </>}</div>
          <Link className={link + ' break-words tabular-nums'} to={billing(row.billingDate.slice(0,7)) + '&billingView=reminders&billingCompany=' + encodeURIComponent(row.clientId) + '#follow-' + encodeURIComponent(row.cycleId)}>{money(row.outstanding)}</Link>
        </div>)}
        {collectionCount < pending.length && <button className={link + ' py-2'} onClick={() => setCollectionCount(n => n + 20)}>{t('Show more')}</button>}
      </details>
    </div>
    <details>
      <summary className={heading}>{t('Management alerts')} ({alerts.length})</summary>
      {!alerts.length && <p className="pb-3">{t('No matching items')}</p>}
      {alerts.map((item,i) => <Link key={i} className="grid gap-1 break-words border-t border-line py-3 hover:underline md:grid-cols-[12rem_1fr_auto]" to={item.to}>
        <span className="font-medium text-accent">{t(item.label)}</span><span data-i18n-skip>{item.name} · {item.value}</span><time>{item.date}</time>
      </Link>)}
    </details>
    <details>
      <summary className={heading}>{t('Management activity')}</summary>
      {feed.failed && <p role="alert">{t('Follow-up history unavailable')}</p>}
      <select className={inputBase + ' mb-3 max-w-80'} aria-label={t('Filter activity by company')} value={selected} onChange={e => {setSelected(e.target.value);setActivityCount(10);}}>
        <option value="">{t('All companies')}</option>
        {s.clients.map(c => <option key={c.id} value={c.id} data-i18n-skip>{c.clientName}</option>)}
      </select>
      {selected && s.secure && <CompanyChangeLog key={selected} clientId={selected} />}
      {!selected && s.secure && <p className={hint}>{t('Choose a company to compare changes to prices and packages.')}</p>}
      {!events.length && <p className="py-3">{t('No matching items')}</p>}
      {events.slice(0,activityCount).map((event,i) => <Link key={i} className="grid gap-1 break-words border-t border-line py-3 hover:underline md:grid-cols-[12rem_1fr_auto]" to={event.to}>
        <span className="font-medium text-accent">{t(event.label)}</span>
        <span data-i18n-skip>{clients.get(event.client)} · {event.detail}</span>
        <time>{new Date(event.at).toLocaleString()}</time>
      </Link>)}
      {activityCount < events.length && <button className={link + ' py-3'} onClick={() => setActivityCount(n => n + 20)}>{t('Show more')}</button>}
    </details>
  </section>;
}
