import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useStore} from '../store';
import {hasPermission} from '../lib/access';
import {supabase} from '../lib/supabaseClient';
import {SECURE_WORKSPACE_ID as w} from '../lib/secureWorkspaceIds';
import {captureWorkspaceSession,isWorkspaceSessionCurrent} from '../lib/workspaceSession';
import {bankCheck,batches,invoiceLink} from '../lib/financeChecks';
import type {BillingRow} from '../lib/billingReports';
import {receiptSet,type InvoiceReview} from '../lib/reconciliation';
import {formatMoney} from '../lib/serviceManagement';
import {useI18n} from './I18nProvider';
import {inputBase} from './uiTokens';
import {Button} from './ui';

type Entry={actor:string;note:string;at:string;revision:number};
type Snapshot={revision:number;rows:Record<string,[string|null,number,Record<string,boolean>]>};
type Review={expected:Snapshot;history:Entry[];ready:boolean;current:boolean};

function MonthSignoff({period,rows,today}:{period:string;rows:BillingRow[];today:string}){
  const {t}=useI18n();
  const s=useStore();
  const actor=s.currentUser!.id;
  const secure=s.backend.mode==='supabase';
  const [review,setReview]=useState<Review>();
  const [note,setNote]=useState('');
  const [error,fail]=useState(false);
  const [busy,setBusy]=useState(false);
  const [version,reload]=useState(0);
  const attempt=useRef({id:'',key:''});
  const month=rows.filter(r=>r.periodStart.startsWith(period+'-'));
  const verified=month.filter(r=>r.verified).length;
  const complete=month.length>0 && verified===month.length;
  const key=JSON.stringify(['finance-close',actor,period]);
  const signature=JSON.stringify(Object.fromEntries(month.map(r=>[r.cycleId,[r.review?.id||null,r.gross,receiptSet(r.receipts)]])));
  useEffect(()=>{
    let gone=false;
    setReview(undefined);
    async function load(){
      try{
        if(secure){
          const {data,error}=await supabase.rpc('aitask_finance_month',{w,period_key:period,request_id:null,expected:null,note_text:null});
          if(error || !data?.ok) throw Error();
          if(!gone) setReview(data);
        }else{
          const saved=JSON.parse(localStorage.getItem(key)||'{}');
          if(!gone) setReview({history:saved.history||[],expected:{revision:saved.history?.length||0,rows:JSON.parse(signature)},current:complete && signature===saved.signature,ready:complete && period<today.slice(0,7)});
        }
      }catch{if(!gone)fail(true);}
    }
    void load();
    return ()=>{gone=true;};
  },[secure,key,period,version,signature,complete,today]);
  const matches=review && Object.keys(review.expected.rows).length===month.length && month.every(r=>{
    const row=review.expected.rows[r.cycleId];
    return row && row[0]===(r.review?.id||null) && row[1]===r.gross && Object.keys(row[2]).length===r.receipts.length &&
      r.receipts.every(p=>row[2][p.id]===!!p.voidedAt);
  });
  const allowed=complete && matches && review?.ready && !review.current && !busy && note.trim() && !s.backend.hasLocalChanges && !s.backend.pendingMutations;
  async function sign(){
    if(!review || !allowed || actor!==useStore.getState().currentUser?.id) return;
    setBusy(true);fail(false);
    const token=captureWorkspaceSession();
    const fingerprint=JSON.stringify([review.expected,note]);
    if(fingerprint!==attempt.current.key) attempt.current={key:fingerprint,id:crypto.randomUUID()};
    const id=attempt.current.id;
    try{
      if(secure){
        const {data,error}=await supabase.rpc('aitask_finance_month',{w,period_key:period,request_id:id,expected:review.expected,note_text:note.trim()});
        if(error || data?.id!==id || !data?.ok) throw Error();
      }else{
        const saved=JSON.parse(localStorage.getItem(key)||'{}');
        if((saved.history?.length||0)!==review.expected.revision) throw Error();
        localStorage.setItem(key,JSON.stringify({signature,history:[{actor,note,at:new Date().toISOString(),revision:review.expected.revision+1},...review.history]}));
      }
      if(isWorkspaceSessionCurrent(token)) setNote('');
    }catch{if(isWorkspaceSessionCurrent(token))fail(true);}
    finally{if(isWorkspaceSessionCurrent(token)){setBusy(false);reload(n=>n+1);}}
  }
  return <section className="grid gap-2 border-t border-line py-3">
    <strong>{t('Finance month close')} · {period} · {verified}/{month.length}</strong>
    <p>{t('All companies by service month. Sign after month end and verification. Later changes require another review. This does not lock payments.')}</p>
    {review && <p role="status">{t(!matches?'Refresh required':review.current?'Signed off':review.history.length?'Review again':review.ready?'Ready for sign-off':'Not ready')}</p>}
    {month.filter(r=>!r.verified).map(r=><Link className="underline" key={r.cycleId} to={invoiceLink(r)}>{r.clientName} · {r.periodStart} · {t('Unverified')}</Link>)}
    {review?.ready && !review.current && <><label>{t('Closing note')}<input className={inputBase} maxLength={500} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>
      <Button disabled={!allowed} onClick={()=>void sign()}>{t('Confirm month review')}</Button></>}
    {error && <p role="alert">{t('Check access and reload the latest records before retrying.')}</p>}
    <button className="justify-self-start underline" disabled={busy} onClick={()=>{fail(false);reload(n=>n+1);window.dispatchEvent(new Event('aitask-invoice-reviews-changed'));if(secure)void s.pullBackendNow({force:true,silent:true});}}>{t('Refresh')}</button>
    {review?.history.map(h=><p key={h.revision}>#{h.revision} · {new Date(h.at).toLocaleString()} · {s.users.find(u=>u.id===h.actor)?.name||t('Unavailable member')} · {h.note}</p>)}
  </section>;
}

export function FinanceWorkbench({rows,scope,reviews,today}:{rows:BillingRow[];scope:BillingRow[];reviews:InvoiceReview[];today:string}){
  const {t,locale}=useI18n();
  const s=useStore();
  const [text,setText]=useState('');
  const [period,setPeriod]=useState(today.slice(0,7));
  const [open,setOpen]=useState(false);
  const money=(v:number)=>formatMoney(v,'MYR',locale);
  const member=(id?:string)=>s.users.find(u=>u.id===id)?.name||t('Unavailable member');
  const {checks,unmatched}=bankCheck(scope,text);
  const groups=batches(scope,reviews);
  const canSign=s.currentUser?.isSuperAdmin || (s.currentUser?.role==='Staff' && hasPermission(s.currentUser,'viewAllServiceClients',s.rolePermissions));
  return <div className="grid min-w-0 gap-3 break-words">
    <details><summary className="cursor-pointer py-2 font-semibold">{t('Import history')} · {groups.length}</summary>
      {groups.map(([id,g])=><details key={id}><summary className="cursor-pointer py-2">{new Date(g.at).toLocaleString()} · {member(g.actor)} · {g.rows.length} · {t('Gross charge')} {money(g.gross)} · {t('Credit')} {money(g.credit)}</summary>
        <p>{id}</p>{g.rows.map(r=><Link key={r.cycleId} className="block py-2 underline" to={invoiceLink(r)}>{r.clientName} · {r.periodStart}</Link>)}</details>)}
    </details>
    <details><summary className="cursor-pointer py-2 font-semibold">{t('Ledger and void history')} · {scope.length}</summary>
      <div className="max-h-96 overflow-auto">{scope.map(r=><div key={r.cycleId} className="border-t border-line py-2">
        <Link className="underline" to={invoiceLink(r)}>{r.clientName} · {r.periodStart} · {r.review?.invoice_no||t('No invoice recorded')}</Link>
        <p>{t('Gross charge')} {money(r.gross)} · {t('Credit')} {money(r.credit)} · {t('Received')} {money(r.received)} · {r.verified?t('Outstanding')+' '+money(r.outstanding):t(r.status==='disputed'?'Disputed':'Unverified')}</p>
        {r.receipts.map(p=><p key={p.id}>{p.paymentDate} · {member(p.createdBy)} · {p.reference} · {money(p.amountMinor)} {p.voidedAt && <strong>{t('Payment voided')} · {new Date(p.voidedAt).toLocaleString()} · {member(p.voidedBy)} · {p.voidReason}</strong>}</p>)}
      </div>)}</div>
    </details>
    <details><summary className="cursor-pointer py-2 font-semibold">{t('Bank matching')}</summary>
      <label>{t('Paste three columns from Excel, without headers. Payment date (YYYY-MM-DD), amount (MYR), reference. Only filtered records are compared. Nothing is posted.')}
        <textarea className={inputBase} maxLength={100000} value={text} onChange={e=>setText(e.target.value)}/></label>
      {!!text.trim() && <div className="max-h-80 overflow-auto">
        {checks.map(c=><p key={c.number}>#{c.number} · {t(c.status)} · {c.date} · {c.amount} · {c.ref} {c.item && <Link className="underline" to={invoiceLink(c.item.row)}>{c.item.row.clientName} · {c.item.row.periodStart}</Link>}</p>)}
        <strong>{t('Receipts without a bank match')} · {unmatched.length}</strong>
        {unmatched.map(({row,p})=><Link key={p.id} className="block py-2 underline" to={invoiceLink(row)}>{row.clientName} · {p.paymentDate} · {money(p.amountMinor)} · {p.reference}</Link>)}
      </div>}
    </details>
    {canSign && <details onToggle={e=>setOpen(e.currentTarget.open)}><summary className="cursor-pointer py-2 font-semibold">{t('Finance month close')}</summary>
      <label>{t('Service month to review')}<input type="month" className={inputBase} value={period} onChange={e=>setPeriod(e.target.value)}/></label>
      {open && /^\d{4}-(0[1-9]|1[012])$/.test(period) && <MonthSignoff key={period} rows={rows} period={period} today={today}/>}
    </details>}
  </div>;
}
