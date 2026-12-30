import { stages, type Entry, type useRenewals } from '../hooks/useRenewals';
import { useState } from 'react';
import { useStore } from '../store';
import { dayGap } from '../lib/paymentAttention';
import { formatMoney } from '../lib/serviceManagement';
import type { ClientServicePlan } from '../types';
import { useI18n } from './I18nProvider';
import { inputBase } from './uiTokens';

type Feed=ReturnType<typeof useRenewals>;

export function RenewalTracker({feed,plans,today,horizon=30}:{feed:Feed;plans:ClientServicePlan[];today:string;horizon?:30|90}) {
  const {t}=useI18n();
  const listed=plans.filter(p=>p.status==='Active' && p.contractEndDate && dayGap(today,p.contractEndDate)<=horizon)
    .sort((a,b)=>a.contractEndDate!.localeCompare(b.contractEndDate!));
  if (!listed.length && !feed.rows.length && !feed.failed) return null;
  if (!feed.ready && !feed.failed) return <p role="status">{t('Loading...')}</p>;
  const visible=[...listed,...plans.filter(p=>!listed.includes(p) && feed.rows.some(r=>r.plan_id===p.id && r.client_id===p.clientId))];
  return <details className="min-w-0 break-words text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('Renewal tracker')} · {visible.length}</summary>
    {feed.failed && <p role="alert">{t('Renewal history unavailable')}</p>}
    <button type="button" className="min-h-11 text-accent" onClick={feed.refresh}>{t('Refresh renewals')}</button>
    <p className="text-xs text-muted">{t('Tracking updates do not change contract dates or invoices.')}</p>
    {visible.map(plan=>{
      const entries=feed.rows.filter(r=>r.plan_id===plan.id && r.client_id===plan.clientId);
      return <RenewalRow key={JSON.stringify([plan.id,plan.contractEndDate])} plan={plan} entries={entries} save={feed.save} ready={feed.ready}/>;
    })}
  </details>;
}

function RenewalRow({plan,entries,save,ready}:{ready:boolean;plan:ClientServicePlan;entries:Entry[];save:Feed['save']}) {
  const {t,locale}=useI18n();
  const users=useStore(s=>s.users);
  const last=entries.find(r=>r.term_end===plan.contractEndDate);
  const next=(entries[0]?.revision||0)+1;
  const [draft,setDraft]=useState<{revision:number;stage:Entry['stage'];amount:string;reason:string}>();
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const stale=draft && draft.revision!==next;
  return <details className="border-t border-line py-2">
    <summary className="cursor-pointer py-2"><span data-i18n-skip>{plan.clientName} · {plan.name} · {plan.contractEndDate}</span> · {t(last?stages[last.stage]:'Not started')}</summary>
    {entries.map(entry=><p key={entry.id} className="py-1">
      {entry.term_end} · {t(stages[entry.stage])} · {entry.expected_minor===null?'':formatMoney(entry.expected_minor,'MYR',locale)}
      <span data-i18n-skip>{entry.reason} · {users.find(u=>u.id===entry.actor_id)?.name || t('Unavailable member')} · {new Date(entry.created_at).toLocaleString()}</span>
    </p>)}
    {plan.status==='Active' && plan.contractEndDate && ready && !draft && <button className="min-h-11 text-accent" onClick={()=>setDraft({
      revision:next,stage:last?.stage||'review',amount:last?.expected_minor==null?'':(last.expected_minor/100).toFixed(2),reason:last?.reason||''
    })}>{t('Update renewal')}</button>}
    {draft && <form className="grid gap-2 py-2 sm:grid-cols-2" onSubmit={async e=>{
      e.preventDefault();
      if (!ready || busy || stale || (draft.stage==='declined' && !draft.reason.trim())) return;
      setBusy(true);
      const ok=await save(plan,draft.revision,draft.stage,draft.stage==='declined'||!draft.amount?null:Math.round(Number(draft.amount)*100),draft.stage==='declined'?draft.reason.trim():'');
      setBusy(false); setFailed(!ok);
      if (ok) setDraft(undefined);
    }}>
      <label>{t('Renewal status')}<select className={inputBase} value={draft.stage} disabled={busy} onChange={e=>setDraft({...draft,stage:e.target.value as Entry['stage']})}>
        {Object.entries(stages).map(([id,label])=><option key={id} value={id}>{t(label)}</option>)}
      </select></label>
      {draft.stage==='declined'?<label>{t('Reason for non-renewal')}<input className={inputBase} required maxLength={500} disabled={busy} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>:
        <label>{t('Expected renewal value (MYR)')}<input className={inputBase} type="number" min="0" max="999999999.99" step="0.01" disabled={busy} value={draft.amount} onChange={e=>setDraft({...draft,amount:e.target.value})}/></label>}
      <button className="min-h-11 rounded-control bg-inset font-semibold" disabled={!ready || busy || stale || (draft.stage==='declined' && !draft.reason.trim())}>{t('Save renewal')}</button>
      <button type="button" disabled={busy} onClick={()=>{setDraft(undefined);setFailed(false);}}>{t('Cancel')}</button>
      {(failed || stale) && <p role="alert">{t('Check the latest renewal history before retrying.')}</p>}
    </form>}
  </details>;
}
