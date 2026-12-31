import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import type { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import type { BillingRow } from '../lib/billingReports';
import { canVerifyPayments } from '../lib/access';
import { receiptSet, type ReviewInput } from '../lib/reconciliation';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { formatMoney } from '../lib/serviceManagement';
import { uploadEvidence } from '../lib/billingEvidence';
import { BillingEvidence } from './BillingEvidence';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase } from './uiTokens';

type Feed = ReturnType<typeof useInvoiceReviews>;
const decisions = { pending: 'Unverified', verified: 'Verified', disputed: 'Disputed', waived: 'Waived' };

const initialDecision = (row: BillingRow) => row.verified || row.status === 'disputed'
  ? row.review?.decision || 'pending' : 'pending';

function Editor({row,feed,today}: {row: BillingRow;feed: Feed;today: string}) {
  const { t } = useI18n();
  const review = row.review;
  const [baseline, setBaseline] = React.useState(row);
  const [decision,setDecision] = React.useState<ReviewInput['decision']>(initialDecision(row));
  const [message,setMessage] = React.useState('');
  const [busy,setBusy] = React.useState(false);
  const [issued,setIssued] = React.useState(review?.issued_on || '');
  const request = React.useRef('');
  const upload = React.useRef('');
  const locked = React.useRef(false);
  const changed = baseline.review?.id !== review?.id || row.gross !== baseline.gross ||
    JSON.stringify(receiptSet(row.receipts)) !== JSON.stringify(receiptSet(baseline.receipts));
  const max = Math.max(0,row.gross-row.received);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked.current || !feed.ready || changed) return;
    const fields = new FormData(event.currentTarget);
    const read = (key: string) => String(fields.get(key) || '').trim();
    const credit = decision === 'waived' ? max : Math.round(Number(read('credit'))*100);
    if (!read('number') || !Number.isSafeInteger(credit) || credit<0 || credit>max ||
        (decision === 'waived' && !credit) || ((credit || review?.credit_minor || decision === 'disputed') && !read('reason'))) {
      setMessage('Check invoice number, credit and reason.');
      return;
    }
    const session = captureWorkspaceSession();
    locked.current = true;
    setBusy(true);
    setMessage('');
    try {
      const file = fields.get('document');
      if (file instanceof File && file.size && !upload.current) upload.current = await uploadEvidence(file,row.clientId,row.cycleId);
      if (!isWorkspaceSessionCurrent(session)) return;
      request.current ||= crypto.randomUUID();
      const result = await feed.save(request.current,{
        cycle_id:row.cycleId, client_id:row.clientId, revision:(review?.revision || 0)+1,
        invoice_no:read('number'), issued_on:issued, due_on:read('due'), terms:read('terms'),
        reason:read('reason'), document_path:upload.current || review?.document_path || '',
        decision, gross_minor:row.gross, credit_minor:credit, receipts:receiptSet(row.receipts),
      });
      if (!isWorkspaceSessionCurrent(session)) return;
      if (result==='OK') {
        setMessage('Invoice review saved');
        request.current='';
        upload.current='';
      } else setMessage(result==='CONFLICT' ? 'Billing changed. Refresh before reviewing.' :
        result==='DUPLICATE' ? 'Invoice number already used.' : result==='FORBIDDEN' ? 'Invoice verification permission required.' :
        result==='VALIDATION' ? 'Check invoice number, credit and reason.' : 'Review not saved. Check your connection and retry.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Attachment upload failed. Try again.');
    } finally { setBusy(false); locked.current=false; }
  };
  return <form onSubmit={submit} onChange={() => {request.current='';setMessage('');}} className="py-3">
    <fieldset key={baseline.review?.id || 'new'} disabled={busy || !feed.ready || changed} className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label>{t('Invoice number')}<input className={inputBase} name="number" maxLength={100} required defaultValue={review?.invoice_no} /></label>
      <label>{t('Invoice date')}<input className={inputBase} type="date" required max={today} value={issued} onChange={e=>setIssued(e.target.value)} /></label>
      <label>{t('Payment due date')}<input className={inputBase} name="due" type="date" required min={issued} defaultValue={review?.due_on} /></label>
      <label>{t('Payment terms')}<input className={inputBase} name="terms" maxLength={200} defaultValue={review?.revision===1 && /^Import [a-f0-9-]{36}$/.test(review.terms)?'':review?.terms} /></label>
      <label>{t('Verification status')}<select className={inputBase} value={decision} onChange={e=>setDecision(e.target.value as ReviewInput['decision'])}>
        {Object.entries(decisions).map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}
      </select></label>
      {(decision==='pending' || decision==='disputed') && <p className="text-xs text-muted">{t('Proposed credits do not change the approved balance until verified.')}</p>}
      <label>{t('Credit amount (MYR)')}<input className={inputBase} type="number" min="0" max={max/100} step="0.01" name="credit" key={decision==='waived'?'waive':'credit'} readOnly={decision==='waived'} defaultValue={((decision==='waived' ? max : review?.gross_minor===row.gross ? Math.min(max,review.credit_minor) : row.credit)/100).toFixed(2)} /></label>
      <label>{t('Review note or adjustment reason')}<textarea className={inputBase} name="reason" defaultValue={review?.reason} maxLength={1000} /></label>
      {feed.secure && <label className="min-w-0">{t('Invoice file (PDF, PNG, JPG up to 5 MB)')}<input className="block w-full py-2" type="file" accept="application/pdf,image/png,image/jpeg" name="document" onChange={()=>{upload.current='';}} /></label>}
      <Button type="submit" className="self-end">{busy ? t('Saving...') : t('Save review')}</Button>
    </fieldset>
    {message && <p role="status" className="mt-2 font-medium">{t(message)}</p>}
    {changed && <Button type="button" variant="secondary" onClick={()=>{setBaseline(row);setIssued(review?.issued_on || '');setDecision(initialDecision(row));request.current='';upload.current='';setMessage('');}}>{t('Reload current invoice')}</Button>}
  </form>;
}

export function InvoiceReviewPanel({row,feed,today}: {row: BillingRow;feed: Feed;today: string}) {
  const {t,locale}=useI18n();
  const {users,user,roles}=useStore(useShallow(s=>({users:s.users,user:s.currentUser,roles:s.rolePermissions})));
  const [open,setOpen]=React.useState(false);
  const canVerify=canVerifyPayments(user,roles);
  const money=(amount:number)=>formatMoney(amount,'MYR',locale);
  if (!row.review && !canVerify && !row.receipts.length) return null;
  return <details className="min-w-0 break-words rounded-control bg-inset px-3 text-sm lg:col-span-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer py-3 font-medium">{t('Invoice and reconciliation')} · {row.review?.invoice_no || t('No invoice recorded')}</summary>
    {open && <>
      <p>{t('Service period')} {row.periodStart} – {row.periodEnd} · {t('Gross charge')} {money(row.gross)} · {t('Credit')} {money(row.credit)}</p>
      {row.receipts.map(r=><div key={r.id} className="flex flex-wrap items-center gap-2 py-1">
        {r.paymentDate} · {money(r.amountMinor)} · {r.voidedAt ? t('Voided') : t('Received')} {r.method && t(r.method)} <span data-i18n-skip>{r.reference}</span>
        {r.proofPath && <BillingEvidence path={r.proofPath} />}
      </div>)}
      {canVerify && <Editor row={row} feed={feed} today={today} />}
      {feed.rows.filter(r=>r.cycle_id===row.cycleId && r.client_id===row.clientId).map(r=><div key={r.id} className="border-t border-line py-3">
        <p>{t(decisions[r.decision])} · {users.find(u=>u.id===r.actor_id)?.name || t('Unavailable member')} · {new Date(r.created_at).toLocaleString()}</p>
        <p data-i18n-skip>{r.invoice_no} · {r.issued_on} → {r.due_on} · {r.revision===1 && /^Import [a-f0-9-]{36}$/.test(r.terms)?t('Imported batch')+' '+r.terms.slice(7):r.terms} · {money(r.gross_minor)} − {money(r.credit_minor)} · {r.reason}</p>
        {r.document_path && <BillingEvidence path={r.document_path}/>}
      </div>)}
    </>}
  </details>;
}
