import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import { useBillingToday } from '../hooks/useBillingToday';
import { getTodayInputDate } from '../lib/utils';
import { getBillingRows } from '../lib/billingReports';
import { clientStatement, statementTable } from '../lib/clientStatement';
import { createCsvBlob } from '../lib/csv';
import { formatMoney } from '../lib/serviceManagement';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase } from './uiTokens';

export function ClientStatement({clientId}: {clientId:string}) {
  const {t,locale}=useI18n();
  const today=getTodayInputDate(useBillingToday());
  const [from,setFrom]=React.useState('');
  const [to,setTo]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  const [failed,setFailed]=React.useState(false);
  const s=useStore(useShallow(state=>({
    client:state.clients.find(c=>c.id===clientId),cycles:state.serviceCycles,plans:state.clientPlans,
    prices:state.servicePricingSnapshots,payments:state.serviceCyclePayments,
  })));
  const feed=useInvoiceReviews(true);
  if(!s.client) return null;
  if(!feed.ready) return <p role="status">{t(feed.failed?'Invoice reviews unavailable':'Loading...')}</p>;
  const company=s.client.clientName;
  const rows=getBillingRows([s.client],s.cycles,s.plans,s.prices,s.payments,feed.rows);
  const statement=clientStatement(rows,clientId,from,to,today);
  const table=statementTable(statement,t);
  const totals=statement.metrics.map(([key,value])=>[t(key),formatMoney(value,'MYR',locale)]);
  const period=(from||'…')+' – '+(to||'…')+' · '+t('Balances as of')+' '+today;
  const invalid=!!(from && to && from>to);
  const download=async (format:'csv'|'pdf')=>{
    const session=captureWorkspaceSession();
    setBusy(true);
    setFailed(false);
    try {
      const blob=format==='csv' ? createCsvBlob([[company,period,'MYR'],...totals,[],...table]) :
        await (await import('../lib/statementPdf')).statementPdf(t('Client statement'),company,period,totals,table);
      if(!isWorkspaceSessionCurrent(session)) return;
      const a=document.createElement('a');
      a.download='statement-'+clientId+'-'+today+'.'+format;
      a.href=URL.createObjectURL(blob);
      a.click();
      window.setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <details className="rounded-control border border-line px-3 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('Client statement')} · {company}</summary>
    <p className="text-muted">{t('Filter by invoice date or service start for unissued records. Includes later receipts.')} {t('Balances as of')} {today}</p>
    <div className="my-3 flex flex-wrap items-end gap-3">
      <label>{t('Statement start')}<input type="date" className={inputBase} value={from} max={to} onChange={e=>setFrom(e.target.value)}/></label>
      <label>{t('Statement end')}<input type="date" className={inputBase} value={to} min={from} onChange={e=>setTo(e.target.value)}/></label>
      {(['csv','pdf'] as const).map(format=><Button variant="secondary" key={format} disabled={busy || !statement.selected.length || invalid} onClick={()=>void download(format)}>
        {t(format==='csv'?'Download CSV':'Download PDF')}
      </Button>)}
    </div>
    {failed && <p role="alert">{t('Download failed')}</p>}
    {invalid ? <p role="alert">{t('Check the statement dates.')}</p> : !statement.selected.length ? <p className="pb-3">{t('No matching records.')}</p> : <>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">{totals.map(([key,value])=><div className="rounded-control bg-inset p-3" key={key}>
        <dt className="text-xs text-muted">{key}</dt><dd className="break-words font-semibold tabular-nums">{value}</dd>
      </div>)}</dl>
      <div className="my-3 max-h-96 overflow-auto">
        <table className="w-full whitespace-nowrap text-right tabular-nums">
          <thead className="sticky top-0 bg-surface"><tr>{table[0].map(label=><th className="p-2" scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{table.slice(1).map((values,i)=><tr key={statement.selected[i].cycleId} className="border-t border-line">{values.map((value,j)=><td data-i18n-skip className="p-2" key={j}>{value||'—'}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>}
  </details>;
}
