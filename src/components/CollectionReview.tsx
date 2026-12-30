import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { getBillingTotals } from '../lib/billingReports';
import { useStore } from '../store';
import { collectionReview, monthPerformance } from '../lib/collectionReview';
import { reminderLink, type Followup } from '../lib/paymentAttention';
import type { BillingRow } from '../lib/billingReports';
import { formatMoney } from '../lib/serviceManagement';
import { useI18n } from './I18nProvider';

const headingClass = 'cursor-pointer py-3 font-semibold';
const line = 'flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-line py-2 hover:underline';
const reviewLink = (row:BillingRow) => '/reports?view=billing&billingView=reconciliation&billingQueue='+row.status+'&billingCompany='+encodeURIComponent(row.clientId)+'#invoice-'+encodeURIComponent(row.cycleId);
const record = (r:BillingRow) => '/clients/'+encodeURIComponent(r.clientId)+'?tab=payments&cycleId='+encodeURIComponent(r.cycleId);

export function MonthlyComparison({rows,month,previous}:{rows:BillingRow[];month:string;previous:string}) {
  const {t,locale}=useI18n();
  return <details>
    <summary className={headingClass}>{t('Monthly collection comparison')}</summary>
    <div className="grid grid-cols-2 gap-3 pb-3">
      {[month,previous].map(key=>{
        const m=monthPerformance(rows,key);
        return <dl key={key} className="min-w-0 break-words rounded-control bg-inset p-3 tabular-nums">
          <dt className="font-semibold">{key}</dt>
          <dd>{t('Cash received')} · {formatMoney(m.cash,'MYR',locale)}</dd>
          <dd>{t('Billed')} · {formatMoney(m.total,'MYR',locale)}</dd>
          <dd>{t('Collection rate')} · {m.rate===null?'—':m.rate.toFixed(1)+'%'}</dd>
          <dd>{t('Average days to settle')} · {m.average===null?'—':m.average.toFixed(1)}</dd>
        </dl>;
      })}
    </div>
    <p className="pb-3 text-xs text-muted">{t('Cash uses the payment date. Voided receipts are excluded.')} {t('Settlement days use the last receipt for verified invoices settled after approved credits.')}</p>
  </details>;
}

export function CollectionReview({rows,notes,today,boss=false,exceptionsOnly=false}:{rows:BillingRow[];notes:Followup[];today:string;boss?:boolean;exceptionsOnly?:boolean}) {
  const {t,locale}=useI18n();
  const cycles=useStore(s=>s.serviceCycles);
  const plans=useStore(s=>s.clientPlans);
  const actor=useStore(s=>s.currentUser?.id || '');
  const audience=useStore(s=>s.currentUser?.isSuperAdmin?'boss':s.currentUser?.role==='Project Manager'?'pm':'finance');
  const totals=getBillingTotals(rows);
  const verified=rows.filter(r=>r.verified).length;
  const review=useMemo(()=>collectionReview(rows,notes,cycles,plans,today,actor,audience),[rows,notes,cycles,plans,today,actor,audience]);
  const exceptions=<details>
      <summary className={headingClass}>{t('Billing exceptions')} · {review.exceptions.length}</summary>
      {review.exceptions.map(({row,flags})=><Link key={row.cycleId} className={line} to={record(row)}>
        <span data-i18n-skip>{row.clientName} · {row.review?.invoice_no || row.billingDate}</span>
        <span>{flags.map(f=>t(f)).join(' · ')}</span>
      </Link>)}
      {!review.exceptions.length && <p>{t('No matching items')}</p>}
    </details>;
  if(exceptionsOnly) return exceptions;
  const money=(value:number)=>formatMoney(value,'MYR',locale);
  return <section aria-label={t('Collection review')} className="min-w-0 divide-y divide-line break-words py-2 text-sm">
    <div className="flex flex-wrap justify-between gap-2 py-2">
      <strong>{t(boss?'Expected in 30 days':'Expected today')} · {money(boss?review.forecast:review.expected)}</strong>
      <time className="text-muted">{today}</time>
    </div>
    <p className="pb-2 text-xs text-muted">{t('Forecast uses the latest promise or invoice due date, including today.')}</p>
    {verified<rows.length && <div className="space-y-1 py-3">
      <Link className="block font-medium underline" to="/reports?view=billing&billingView=reconciliation&billingQueue=pending">
        {t('Verification coverage')} · {verified}/{rows.length} · {t('All periods')}
      </Link>
      <p>{t('Unverified')} · {money(totals.unverified)} · {t('Disputed')} · {money(totals.disputed)}</p>
      <Link className="block underline" to="/reports?view=billing&billingView=reconciliation&billingQueue=unissued">{t('Unissued')} · {money(totals.unissued)}</Link>
      <Link className="block underline" to="/reports?view=billing&billingView=reconciliation&billingQueue=advance">{t('Receipts before invoicing')} · {money(totals.unissuedReceived)}</Link>
      <p>{t('Verified outstanding')} · {money(totals.outstanding)}</p>
      <p className="text-xs text-muted">{t('Unissued charges overlap with unverified balances. Only verified balances enter collections.')}</p>
    </div>}
    {!!review.expired.length && <details>
      <summary className={headingClass}>{t('Expired contracts awaiting review')} · {review.expired.length} · {money(review.expired.reduce((n,r)=>n+r.total-r.received,0))}</summary>
      <p className="text-xs text-muted">{t('Check invoices and receipts before following up.')}</p>
      {review.expired.map(row=><Link key={row.cycleId} className={line} to={reviewLink(row)}>
        <span data-i18n-skip>{row.clientName} · {row.periodStart} · {row.packageName}</span><span>{money(row.total-row.received)}</span>
      </Link>)}
    </details>}
    {!boss && <details>
      <summary className={headingClass}>{t('Daily collection list')} · {review.daily.length}</summary>
      {review.daily.map(({row,label})=><Link key={row.cycleId} className={line} to={row.verified?reminderLink(row):reviewLink(row)}>
        <span data-i18n-skip>{row.clientName} · {row.review?.invoice_no || row.billingDate}</span>
        <span>{t(label)} · {money(row.verified?row.outstanding:row.received)}</span>
      </Link>)}
      {!review.daily.length && <p>{t('No matching items')}</p>}
    </details>}
    {exceptions}
    <details>
      <summary className={headingClass}>{t('Client payment risk')} · {review.risks.length}</summary>
      <p className="pb-2 text-xs text-muted">{t('Critical above 30 days overdue. High above 14 days or two missed promises. Low requires at least three settled invoices and a majority on time.')}</p>
      {review.risks.map(c=><Link key={c.id} className={line} to={'/clients/'+encodeURIComponent(c.id)+'?tab=payments'}>
        <span><strong data-i18n-skip>{c.name}</strong> · {t(c.level)} · {money(c.balance)}</span>
        <span className="text-xs text-muted">{c.disputed>0 && <>{t('Disputed')} {c.disputed} · </>}{t('Days overdue')} {c.overdue} · {t('Missed promises')} {c.missed} · {t('Late / settled')} {c.late}/{c.paid}</span>
      </Link>)}
    </details>
  </section>;
}
