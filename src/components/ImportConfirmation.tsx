import { useRef,useState } from 'react';
import { useStore } from '../store';
import { canRecordPayments,canVerifyPayments } from '../lib/access';
import { supabase } from '../lib/supabaseClient';
import { SECURE_WORKSPACE_ID as workspace } from '../lib/secureWorkspaceIds';
import { captureWorkspaceSession,isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import type { preview } from '../lib/financePreview';
import type { InvoiceReview } from '../lib/reconciliation';
import type { ServiceCyclePayment } from '../types';
import { formatMoney } from '../lib/serviceManagement';
import { useI18n } from './I18nProvider';
import { Button } from './ui';

type Rows=ReturnType<typeof preview>;
type Item=NonNullable<Rows[number]['input']>;

function localImport(actor:string,batch:string,items:Item[]){
  const key=JSON.stringify(['aitask_invoice_reviews',false,actor]);
  const history:InvoiceReview[]=JSON.parse(localStorage.getItem(key)||'[]');
  const payments:ServiceCyclePayment[]=[];
  const at=new Date().toISOString();
  for(const item of items){
    if(history.some(r=>r.cycle_id===item.cycle_id || r.invoice_no.toLowerCase()===item.invoice_no.toLowerCase())) return false;
    const receipts={...item.receipts};
    if(item.cash_minor){
      const id=crypto.randomUUID();
      receipts[id]=false;
      payments.push({id,clientId:item.client_id,cycleId:item.cycle_id,amountMinor:item.cash_minor,
        reference:item.reference,paymentDate:item.payment_date,createdBy:actor,createdAt:at});
    }
    history.unshift({...item,receipts,id:crypto.randomUUID(),created_at:at,actor_id:actor,revision:1,decision:'verified',terms:'Import '+batch,document_path:''});
  }
  localStorage.setItem(key,JSON.stringify(history));
  useStore.setState(s=>({serviceCyclePayments:[...s.serviceCyclePayments,...payments]}));
  return true;
}

export function ImportConfirmation({rows,done,busy,setBusy}:{rows:Rows;done:(id:string)=>void;busy:boolean;setBusy:(v:boolean)=>void}){
  const {t,locale}=useI18n();
  const user=useStore(s=>s.currentUser);
  const roles=useStore(s=>s.rolePermissions);
  const [checked,setChecked]=useState('');
  const [failure,setFailure]=useState('');
  const request=useRef({key:'',id:''});
  const locked=useRef(false);
  const items=rows.flatMap(r=>r.input?[r.input]:[]);
  const signature=JSON.stringify(items);
  const cash=items.reduce((n,r)=>n+r.cash_minor,0);
  const credit=items.reduce((n,r)=>n+r.credit_minor,0);
  const canSave=!!items.length && items.length<=200 && !rows.some(r=>r.issues.length) &&
    canVerifyPayments(user,roles) && (!cash || canRecordPayments(user,roles));
  async function save(){
    const state=useStore.getState();
    if(busy || locked.current || !user || !canSave || checked!==signature || state.currentUser?.id!==user.id) return;
    if(state.backend.hasLocalChanges || state.backend.pendingMutations){setFailure(t('Save pending changes first.'));return;}
    const token=captureWorkspaceSession();
    if(request.current.key!==signature) request.current={key:signature,id:crypto.randomUUID()};
    const batch=request.current.id;
    setFailure('');setBusy(true);locked.current=true;
    try{
      if(state.backend.mode==='supabase'){
        const {data,error}=await supabase.rpc('aitask_import_invoices',{w:workspace,batch,items});
        if(!isWorkspaceSessionCurrent(token)) return;
        if(error || data?.batch!==batch || !data?.ok){
          const failed=rows.filter(r=>r.input)[Number(data?.row)-1];
          setFailure(data?.code ? [failed?'#'+failed.index:'',t(data.code==='DUPLICATE'?'Duplicate invoice or receipt':'Check access and reload the latest records before retrying.')].join(' ') : t('Import not confirmed. Retry the same batch.'));
          return;
        }
      }else if(!localImport(user.id,batch,items)){setFailure(t('Check access and reload the latest records before retrying.'));return;}
      done(batch);
    }catch{if(isWorkspaceSessionCurrent(token))setFailure(t('Import not confirmed. Retry the same batch.'));}
    finally{
      if(isWorkspaceSessionCurrent(token)){
        setBusy(false);
        window.dispatchEvent(new Event('aitask-invoice-reviews-changed'));
        if(state.backend.mode==='supabase')void useStore.getState().pullBackendNow({force:true,silent:true});
      }
      locked.current=false;
    }
  }
  return <div className="grid gap-2 rounded-control bg-inset p-3">
    <strong>{t('New invoices')} · {items.length} · {t('New cash')} {formatMoney(cash,'MYR',locale)} · {t('Credit')} {formatMoney(credit,'MYR',locale)}</strong>
    <p>{t('Only new invoices will be verified. Existing invoices are skipped. Resolve every error first. Limit 200 new invoices per batch.')}</p>
    {!!cash && !canRecordPayments(user,roles) && <p role="alert">{t('Payment recording access required.')}</p>}
    <label><input type="checkbox" disabled={!canSave || busy} checked={checked===signature} onChange={e=>setChecked(e.target.checked?signature:'')}/> {t('I checked the entire file, including cash and credits.')}</label>
    <Button disabled={busy || !canSave || checked!==signature} onClick={()=>void save()}>{t('Confirm and import')}</Button>
    {failure && <p role="alert">{failure}</p>}
  </div>;
}
