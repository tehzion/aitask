import { useState } from 'react';
import { ImportConfirmation } from './ImportConfirmation';
import { useStore } from '../store';
import { managerPortfolios } from '../lib/managerPortfolio';
import {FinanceWorkbench} from './FinanceWorkbench';
import type {InvoiceReview} from '../lib/reconciliation';
import { Link,useSearchParams } from 'react-router-dom';
import { preview,template } from '../lib/financePreview';
import type { BillingRow } from '../lib/billingReports';
import { captureWorkspaceSession,isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase } from './uiTokens';

export function FinanceCentre({rows,coverage,selection,today,reviews}:{reviews:InvoiceReview[];rows:BillingRow[];coverage:BillingRow[];selection:BillingRow[];today:string}){
  const {t}=useI18n();
  const [data,setData]=useState<string[][]>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [issuesOnly,setIssuesOnly]=useState(false);
  const [params,update]=useSearchParams();
  function field(key:string):[string,(value:string)=>void]{
    return [params.get(key)||'',value=>update(old=>{
      const next=new URLSearchParams(old);
      next.set('financePanel','1');
      if(value)next.set(key,value);else next.delete(key);
      return next;
    },{replace:true,preventScrollReset:true})];
  }
  const [query,setQuery]=field('financeSearch');
  const [from,setFrom]=field('financeFrom');
  const [through,setThrough]=field('financeThrough');
  const [saved,setSaved]=useState('');
  const [owner,setOwner]=field('financeOwner');
  const [pkg,setPkg]=field('financePkg');
  const s=useStore();
  const managers=s.users.filter(u=>u.role==='Project Manager' && !u.isSuperAdmin);
  const pm=managers.find(u=>u.id===owner);
  const ids=pm && managerPortfolios(s.clients,s.projects)(pm).clientIds;
  const matches=(r:BillingRow)=>(!owner || ids?.has(r.clientId)) && (!pkg || r.packageName===pkg) && (!from || r.periodStart.slice(0,7)>=from) && (!through || r.periodStart.slice(0,7)<=through) && [r.clientName,r.packageName,r.review?.invoice_no,r.periodStart].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const selected=selection.filter(matches);
  const scope=coverage.filter(matches);
  const priced=new Set(s.servicePricingSnapshots.filter(p=>p.parentType==='service_cycle').map(p=>p.parentId));
  const complete=scope.filter(r=>r.verified).length;
  const results=data?preview(data,rows,today):[];
  const problems=results.filter(item=>item.issues.length);
  async function processFile(file?:File){
    const session=captureWorkspaceSession();
    setBusy(true);setError(false);
    try{
      const excel=await import('../lib/portalWorkbook');
      if(file){
        setSaved('');
        const cells=await excel.readTemplate(file);
        preview(cells,rows,today);
        if(isWorkspaceSessionCurrent(session)){setIssuesOnly(false);setData(cells);}
      } else if(isWorkspaceSessionCurrent(session)) excel.download(excel.workbook(template(selected)),'AiTask-reconciliation-'+today+'.xlsx');
    }catch{setData(undefined);setError(true);}
    finally{setBusy(false);}
  }
  return <details open={params.has('financePanel')} className="min-w-0 rounded-control border border-line p-4 text-sm">
    <summary className="cursor-pointer font-semibold">{t('Finance reconciliation centre')} · {complete}/{scope.length} {t('Verified')}</summary>
    <div className="mt-3 grid gap-3">
      <p>{t('Coverage includes all queues for the selected companies, collector and service months.')}</p>
      <p>{t('Unverified')} · {scope.length-complete} · {t('Missing pricing snapshot')} · {scope.filter(r=>!priced.has(r.cycleId)).length}</p>
      <progress className="w-full accent-current" aria-label={t('Verification coverage')} value={complete} max={scope.length||1}/>
      <p>{t('Export the filtered queue, complete the invoice fields and preview one row per service month. Use YYYY-MM-DD and MYR. Preview only until confirmed.')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label>{t('Project Manager')}<select className={inputBase} value={owner} onChange={e=>setOwner(e.target.value)}><option value="">{t('All')}</option>{managers.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <label>{t('Package')}<select className={inputBase} value={pkg} onChange={e=>setPkg(e.target.value)}><option value="">{t('All')}</option>{[...new Set(coverage.map(r=>r.packageName))].sort().map(name=><option key={name}>{name}</option>)}</select></label>
        <label>{t('Search template rows')}<input type="search" className={inputBase} value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <label>{t('First service month')}<input type="month" className={inputBase} max={through||undefined} value={from} onChange={e=>setFrom(e.target.value)}/></label>
        <label>{t('Last service month')}<input type="month" className={inputBase} min={from||undefined} value={through} onChange={e=>setThrough(e.target.value)}/></label>
        <Button variant="secondary" disabled={busy || !selected.length} onClick={()=>void processFile()}>{t('Download Excel template')} · {selected.length}</Button>
        <label className="min-w-0">{t('Preview Excel file')}<input className="block max-w-full py-2" type="file" accept=".xlsx" disabled={busy} onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';
          if(file) void processFile(file);
        }}/></label>
      </div>
      <p className="text-xs text-muted">{t('One sheet, up to 2 MB and 5,000 rows. Formulas are not accepted. Preview checks the whole file against visible records.')}</p>
      <p>{t('Received MYR is read-only. Enter additional cash under New receipt MYR with date and reference. Include a reason for credits.')}</p>
      <FinanceWorkbench rows={rows} scope={scope} reviews={reviews} today={today}/>
      {saved && <p role="status" className="break-all">{t('Imported batch')} · {saved}</p>}
      {busy && <p role="status">{t('Loading...')}</p>}
      {error && <p role="alert">{t('Check the Excel template, format and size.')}</p>}
      {data && <>
        <div className="flex flex-wrap justify-between gap-2">
          <strong role="status">{t('Rows needing review')} · {problems.length}/{results.length}</strong>
          <label><input type="checkbox" checked={issuesOnly} onChange={e=>setIssuesOnly(e.target.checked)}/> {t('Only differences')}</label>
          <button disabled={busy} className="underline" onClick={()=>setData(undefined)}>{t('Clear preview')}</button>
        </div>
        <ul className="max-h-96 divide-y divide-line overflow-auto">
          {(issuesOnly?problems:results).map(item=><li key={item.index} className="flex flex-wrap justify-between gap-2 break-words py-3">
            <div className="min-w-0"><span data-i18n-skip>#{item.index} · {item.company} · {item.start} · {item.no} · {item.date} → {item.end}</span>
              <p>{t('Gross charge')} {item.gross} · {t('Received')} {item.paid}</p>
              <p>{t('New cash')} {item.cash||'—'} · {item.paymentDate} · {item.reference} · {t('Credit')} {item.credit||'—'} · {item.reason}</p>
              <strong>{item.issues.length?item.issues.map(v=>t(v)).join(' · '):t(item.input?'Ready for manual review':'Existing invoice, skipped')}</strong>
            </div>
            {item.row && <Link className="underline" to={'/reports?view=billing&billingView=reconciliation&billingQueue=all&billingCompany='+encodeURIComponent(item.row.clientId)+'#invoice-'+encodeURIComponent(item.row.cycleId)}>{t('Open billing record')}</Link>}
          </li>)}
        </ul>
        <ImportConfirmation rows={results} busy={busy} setBusy={setBusy} done={id=>{setSaved(id);setData(undefined);}}/>
      </>}
    </div>
  </details>;
}
