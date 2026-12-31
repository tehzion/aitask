import { stages, type Entry, type useRenewals } from '../hooks/useRenewals';
import { Link,useSearchParams } from 'react-router-dom';
import { useState,useEffect,useRef } from 'react';
import { useStore } from '../store';
import { dayGap } from '../lib/paymentAttention';
import { formatMoney } from '../lib/serviceManagement';
import type { ClientServicePlan } from '../types';
import { useI18n } from './I18nProvider';
import { inputBase } from './uiTokens';

type Feed=ReturnType<typeof useRenewals>;

export function RenewalTracker({feed,plans,today,horizon=30}:{feed:Feed;plans:ClientServicePlan[];today:string;horizon?:30|90}) {
  const {t}=useI18n();
  const [params,setParams]=useSearchParams();
  const target=horizon===90?params.get('renewalPlan'):null;
  const queue=horizon===90?params.get('renewalQueue'):null;
  const filter=queue||'';
  const box=useRef<HTMLDetailsElement>(null);
  const setFilter=(value:string)=>setParams(p=>{
    p.delete('renewalPlan');p.set('renewalQueue',value);return p;
  },{replace:true,preventScrollReset:true});
  useEffect(()=>{
    const root=box.current;
    if(!root || (target===null && queue===null)) return;
    root.open=true;
    const row=root.querySelector<HTMLDetailsElement>('details[data-target]');
    if(row) row.open=true;
    const id=requestAnimationFrame(()=>(row||root).scrollIntoView({block:'center'}));
    return ()=>cancelAnimationFrame(id);
  },[feed.ready,target,queue]);
  const owner=horizon===90?params.get('renewalOwner')||'':'';
  const setOwner=(id:string)=>setParams(p=>{
    p.delete('renewalPlan');p.set('renewalQueue',filter);
    if(id) p.set('renewalOwner',id); else p.delete('renewalOwner');
    return p;
  },{replace:true,preventScrollReset:true});
  const users=useStore(s=>s.users);
  const listed=plans.filter(p=>p.status==='Active' && p.contractEndDate && dayGap(today,p.contractEndDate)<=horizon)
    .sort((a,b)=>a.contractEndDate!.localeCompare(b.contractEndDate!));
  if (!(horizon===90?plans:listed).length && !feed.rows.length && !feed.failed) return null;
  if (!feed.ready && !feed.failed) return <p role="status">{t('Loading...')}</p>;
  const visible=[...listed,...plans.filter(p=>!listed.includes(p) && (horizon===90 || feed.rows.some(r=>r.plan_id===p.id && r.client_id===p.clientId)))];
  const matches=visible.filter(p=>{
    const entry=feed.rows.find(r=>r.plan_id===p.id && r.client_id===p.clientId && r.term_end===p.contractEndDate);
    if(owner && owner!==entry?.pic_id) return false;
    if(filter==='ending') return p.status==='Active' && p.contractEndDate && p.contractEndDate>=today && dayGap(today,p.contractEndDate)<=30 && (!entry || !['renewed','declined'].includes(entry.stage));
    if(filter==='due') return p.status==='Active' && entry?.next_date && entry.next_date<=today;
    if(filter==='expired') return p.status==='Active' && p.contractEndDate && p.contractEndDate<today;
    return !filter || filter===p.status || entry?.stage===filter;
  });
  return <details ref={box} className="min-w-0 break-words text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('Renewal tracker')} · {visible.length}</summary>
    {feed.failed && <p role="alert">{t('Renewal history unavailable')}</p>}
    <button type="button" className="min-h-11 text-accent" onClick={feed.refresh}>{t('Refresh renewals')}</button>
    <p className="text-xs text-muted">{t('Tracking updates do not change contract dates or invoices.')}</p>
    {horizon===90 && <div className="flex flex-wrap items-end gap-3 py-2">
      <label>{t('Contract filter')}<select className={inputBase} value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">{t('All')}</option>
        {Object.entries({ending:'Ending within 30 days',due:'Follow-up due',expired:'Expired',...stages,...Object.fromEntries(visible.map(p=>[p.status,p.status]))}).map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}
      </select></label>
      <label>{t('Filter by owner')}<select className={inputBase} value={owner} onChange={e=>setOwner(e.target.value)}><option value="">{t('All')}</option>
        {users.filter(u=>feed.rows.some(r=>r.pic_id===u.id)).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
      </select></label>
      <span>{matches.length}/{visible.length}</span>
    </div>}
    {(!matches.length || (target && !matches.some(p=>p.id===target))) && <p role="status">{t('No matching records.')}</p>}
    {matches.map(plan=>{
      const entries=feed.rows.filter(r=>r.plan_id===plan.id && r.client_id===plan.clientId);
      return <RenewalRow targeted={plan.id===target} today={today} key={JSON.stringify([plan.id,plan.contractEndDate])} plan={plan} entries={entries} save={feed.save} ready={feed.ready}/>;
    })}
  </details>;
}

function RenewalRow({plan,entries,save,ready,today,targeted}:{targeted:boolean;today:string;ready:boolean;plan:ClientServicePlan;entries:Entry[];save:Feed['save']}) {
  const {t,locale}=useI18n();
  const users=useStore(s=>s.users);
  const last=entries.find(r=>r.term_end===plan.contractEndDate);
  const next=(entries[0]?.revision||0)+1;
  const [draft,setDraft]=useState<{revision:number;stage:Entry['stage'];amount:string;reason:string;owner:string;date:string}>();
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const stale=draft && draft.revision!==next;
  return <details data-target={targeted||undefined} className="border-t border-line py-2">
    <summary className="cursor-pointer py-2"><span data-i18n-skip>{plan.clientName} · {plan.name} · {plan.contractEndDate}</span> · {t(plan.status)} · {t(last?stages[last.stage]:'Not started')}
      {last?.pic_id && <span> · {users.find(u=>u.id===last.pic_id)?.name || t('Unavailable member')}</span>}
      {plan.status==='Active' && last?.next_date && <strong> · {t(last.next_date<=today?'Follow-up due':'Next follow-up')} {last.next_date}</strong>}
    </summary>
    {plan.status==='Active' && (last?.stage==='renewed' || last?.stage==='declined') && <p role="status" className="rounded-control bg-inset p-2">{t(last.stage==='renewed'?'Renewed, check contract dates':'Not renewing, check plan status')} · {plan.contractEndDate}</p>}
    <Link className="block py-2 underline" to={'/clients/'+encodeURIComponent(plan.clientId)+'?settingsPlan='+encodeURIComponent(plan.id)}>{t(plan.status==='Active'||plan.status==='Paused'?'Open plan settings':'Open company')}</Link>
    {entries.map(entry=><p key={entry.id} className="py-1">
      {entry.pic_id && <span>{users.find(u=>u.id===entry.pic_id)?.name || t('Unavailable member')} · </span>}{entry.next_date && <span>{t('Next follow-up')} {entry.next_date} · </span>}
      {entry.term_end} · {t(stages[entry.stage])} · {entry.expected_minor===null?'':formatMoney(entry.expected_minor,'MYR',locale)}
      <span data-i18n-skip>{entry.reason} · {users.find(u=>u.id===entry.actor_id)?.name || t('Unavailable member')} · {new Date(entry.created_at).toLocaleString()}</span>
    </p>)}
    {plan.status==='Active' && plan.contractEndDate && ready && !draft && <button className="min-h-11 text-accent" onClick={()=>setDraft({
      owner:last?.pic_id||'',date:last?.next_date||'',revision:next,stage:last?.stage||'review',amount:last?.expected_minor==null?'':(last.expected_minor/100).toFixed(2),reason:last?.reason||''
    })}>{t('Update renewal')}</button>}
    {draft && <form className="grid gap-2 py-2 sm:grid-cols-2" onSubmit={async e=>{
      e.preventDefault();
      if (!ready || busy || stale || (draft.stage==='declined' && !draft.reason.trim())) return;
      setBusy(true);
      const ok=await save(plan,draft.revision,draft.stage,draft.stage==='declined'||!draft.amount?null:Math.round(Number(draft.amount)*100),draft.stage==='declined'?draft.reason.trim():'',draft.owner,draft.date);
      setBusy(false); setFailed(!ok);
      if (ok) setDraft(undefined);
    }}>
      <label>{t('Renewal owner')}<select className={inputBase} disabled={busy} value={draft.owner} onChange={e=>setDraft({...draft,owner:e.target.value})}>
        <option value="">{t('Unassigned')}</option>{users.filter(u=>(u.isSuperAdmin || u.role==='Project Manager') && u.hasLogin!==false).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
      </select></label>
      {['review','negotiating'].includes(draft.stage) && <label>{t('Next follow-up')}<input className={inputBase} type="date" max="9999-12-31" min="0001-01-01" value={draft.date} disabled={busy} onChange={e=>setDraft({...draft,date:e.target.value})}/></label>}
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
