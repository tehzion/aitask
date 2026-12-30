import '../lib/pageCopy';
import { reconciliation } from '../lib/reconciliation';
import type { useInvoiceReviews } from '../hooks/useInvoiceReviews';
import { uploadEvidence } from '../lib/billingEvidence';
import { BillingEvidence } from './BillingEvidence';
import React from 'react';
import { useStore } from '../store';
import { canRecordPayments, canOpenServiceClient, canViewServicePrices } from '../lib/access';
import { isPendingMutationResolution, isWorkspaceMutationLocked } from '../store';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import BackendFreshness from './BackendFreshness';
import { useI18n } from './I18nProvider';
import ModalShell from './ModalShell';
import { Button } from './ui';
import { inputBase } from './uiTokens';
import type { ServiceCycle } from '../types';
import { cyclePaymentSummary, halfPaymentMinor } from '../lib/cyclePayments';
import { getBillingToday } from '../lib/monthlyRecords';
import { formatMoney } from '../lib/serviceManagement';
import { formatLocalizedDate, formatLocalizedDateTime } from '../lib/i18n';
import { canRetrySave } from '../lib/actionFeedback';

export default function CyclePaymentControl({ cycle, invoices }: { cycle: ServiceCycle; invoices: ReturnType<typeof useInvoiceReviews> }) {
  const store = useStore();
  const { t, locale } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [amount, setAmount] = React.useState('');
  const [date, setDate] = React.useState(getBillingToday);
  const [voidId, setVoidId] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const guard = React.useRef(false);
  const pending = React.useRef<{ type: 'service_cycle_payment.record' | 'service_cycle_payment.void'; id: string } | null>(null);
  const titleId = React.useId();
  const canSee = canViewServicePrices(store.currentUser, store.rolePermissions) && store.currentUser?.role !== 'Client';
  const canManage = canSee && canRecordPayments(store.currentUser, store.rolePermissions) && canOpenServiceClient(store.currentUser, cycle.clientName, store.tasks, store.rolePermissions, store.clients, store.projects, cycle.clientId);
  const base = cyclePaymentSummary(cycle, store.servicePricingSnapshots, store.serviceCyclePayments);
  const {credit,verified,decision} = reconciliation(cycle.clientId,cycle.id,base.total,base.receipts,invoices.rows);
  const summary = {...base,total:base.total-credit,remaining:Math.max(0,base.remaining-credit)};
  const unavailable = !invoices.ready || !['Published','Completed'].includes(cycle.status) || summary.remaining<=0;
  const form = React.useRef<HTMLFormElement>(null);
  const proof = React.useRef('');
  const needsResolution = isPendingMutationResolution(store.backend);
  const blocked = needsResolution || isWorkspaceMutationLocked(store) || store.backend.upgradeRequired === true || store.backend.status === 'upgrade_required';
  const canRetry = canRetrySave(store.backend) && !store.backend.upgradeRequired && store.backend.status !== 'upgrade_required' && !store.backend.isRestoring;
  const money = (value: number) => formatMoney(value, 'MYR', locale);
  const day = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return match ? formatLocalizedDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])), locale) : value;
  };
  const stamp = (value?: string) => (value ? formatLocalizedDateTime(new Date(value), locale) || value : '');
  const memberName = (id?: string) => store.users.find(user => user.id === id)?.name || t('Team member');
  if (!canSee) return null;
  if (cycle.status==='Draft' && !base.receipts.length) return <span className="text-xs text-muted">{t('Publish this month before recording a payment.')}</span>;
  const choose = (half: boolean) => {
    setAmount(((half ? halfPaymentMinor(summary) : summary.remaining) / 100).toFixed(2));
    setDate(getBillingToday()); setVoidId(''); setReason(''); setError(''); setOpen(true);
  };
  const save = async (retry = false) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError('');
    const session = captureWorkspaceSession();
    try {
      let submission = pending.current;
      if (!retry) {
        if (!voidId && !/^\d+(\.\d{1,2})?$/.test(amount)) { setError(t('Enter a positive amount in MYR.')); return; }
        if (!voidId && (unavailable || Math.round(Number(amount)*100)>summary.remaining)) { setError(t('Check the remaining balance.')); return; }
        const fields = new FormData(form.current!);
        const file = fields.get('proof');
        if (!voidId && file instanceof File && file.size && !proof.current) proof.current = await uploadEvidence(file,cycle.clientId,cycle.id);
        if (!isWorkspaceSessionCurrent(session)) return;
        const result = voidId ? store.voidServiceCyclePayment(voidId, reason) : store.recordServiceCyclePayment(cycle.id, Math.round(Number(amount) * 100), date, {
          method: String(fields.get('method') || '') || undefined,
          reference: String(fields.get('reference') || '').trim() || undefined,
          proofPath: proof.current || undefined,
        });
        if (!result.ok) { setError(result.error || 'Unable to save payment.'); return; }
        const id = voidId || ('id' in result && typeof result.id === 'string' ? result.id : '');
        submission = { type: voidId ? 'service_cycle_payment.void' : 'service_cycle_payment.record', id };
        pending.current = submission;
      }
      if (!submission) return;
      const result = retry ? await store.retryPendingSave(submission.type) : await store.commitPendingMutation(submission.type);
      if (!isWorkspaceSessionCurrent(session)) return;
      if (!result.ok) { setError(result.error || 'Unable to save payment.'); return; }
      const saved = useStore.getState().serviceCyclePayments.find(item => item.id === submission.id);
      if (!saved || (submission.type.endsWith('.void') && !saved.voidedAt)) { pending.current = null; setError(t('Payment was not saved. Review and try again.')); return; }
      pending.current = null; proof.current=''; form.current?.reset(); setVoidId(''); setReason(''); setAmount(''); setError('');
    } catch (failure) {
      if (isWorkspaceSessionCurrent(session)) setError(failure instanceof Error ? failure.message : 'Unable to save payment.');
    } finally { guard.current = false; if (isWorkspaceSessionCurrent(session)) setBusy(false); }
  };
  const restoreSaved = async () => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError('');
    const session = captureWorkspaceSession();
    try {
      await store.discardMutation();
      if (!isWorkspaceSessionCurrent(session)) return;
      const latest = useStore.getState();
      if (isWorkspaceMutationLocked(latest) || isPendingMutationResolution(latest.backend) || latest.backend.error) {
        setError(latest.backend.error || t('Unable to reload saved data. Try again.')); return;
      }
      pending.current = null; proof.current=''; form.current?.reset(); setVoidId(''); setReason(''); setAmount('');
    } catch (failure) {
      if (isWorkspaceSessionCurrent(session)) setError(failure instanceof Error ? failure.message : t('Unable to reload saved data. Try again.'));
    } finally { guard.current = false; if (isWorkspaceSessionCurrent(session)) setBusy(false); }
  };
  return <div className="min-w-48 space-y-1 text-xs">
    <p className="font-medium text-ink">{t(decision==='waived' ? 'Waived' : decision==='disputed' ? 'Disputed' : verified && !summary.remaining ? 'Paid in full' : summary.status)}{!verified && decision==='pending' && <> · {t(invoices.failed?'Invoice reviews unavailable':'Unverified')}</>}</p>
    {summary.receipts.filter(item => !item.voidedAt).map(item => <p key={item.id} data-i18n-skip>{money(item.amountMinor)} · {day(item.paymentDate)}</p>)}
    <p>{t('Total received')}: {money(summary.received)}</p><p>{t('Remaining balance')}: {money(summary.remaining)}</p>
    {canManage && <div className="flex flex-wrap gap-2 pt-1"><Button variant="secondary" disabled={blocked || busy || unavailable} onClick={() => choose(true)}>{t('Half payment')}</Button><Button variant="secondary" disabled={blocked || busy || unavailable} onClick={() => choose(false)}>{t('Full payment')}</Button></div>}
    {(canManage || summary.receipts.length > 0) && <button type="button" className="min-h-9 text-accent underline" onClick={() => setOpen(true)}>{t('Payment records')}</button>}
    {open && <ModalShell labelledBy={titleId} onClose={() => { if (!busy) { proof.current=''; setOpen(false); } }} panelClassName="max-w-lg">
      <div className="p-5"><h2 id={titleId} className="text-lg font-semibold">{t('Payment records')}</h2><p className="mt-2 text-sm" data-i18n-skip>{cycle.periodStart} – {cycle.periodEnd}</p>
        <p className="mt-2 text-sm">{t('Monthly total')}: {money(summary.total)} · {t('Total received')}: {money(summary.received)} · {t('Remaining balance')}: {money(summary.remaining)}</p>
        <ul className="my-4 divide-y divide-line">{summary.receipts.map(item => <li key={item.id} className="py-3 text-sm"><p data-i18n-skip>{money(item.amountMinor)} · {day(item.paymentDate)}</p><p className="break-words">{item.method && t(item.method)} <span data-i18n-skip>{item.reference}</span></p>{item.proofPath && <BillingEvidence path={item.proofPath}/>}<p className="text-xs text-muted">{t('Recorded by')} <span data-i18n-skip>{memberName(item.createdBy)} · {stamp(item.createdAt)}</span></p>{item.voidedAt ? <><p>{t('Voided')}</p><p className="text-xs text-muted">{t('Voided by')} <span data-i18n-skip>{memberName(item.voidedBy)} · {stamp(item.voidedAt)}</span></p>{item.voidReason && <p className="text-xs text-muted" data-i18n-skip>{item.voidReason}</p>}</> : canManage && <Button variant="secondary" disabled={busy || blocked || Boolean(pending.current)} onClick={() => { proof.current=''; setVoidId(item.id); setReason(''); }}>{t('Void receipt')}</Button>}</li>)}</ul>
        {canManage && <form ref={form} onSubmit={event => { event.preventDefault(); void save(); }}><fieldset disabled={busy || blocked || Boolean(pending.current)} className="space-y-3">
          {voidId ? <label className="block text-sm">{t('Reason for voiding')}<input required maxLength={1000} className={inputBase} value={reason} onChange={event => setReason(event.target.value)} /></label> : <><div className="flex gap-2"><Button variant="secondary" disabled={unavailable} onClick={() => choose(true)}>{t('Half payment')}</Button><Button variant="secondary" disabled={unavailable} onClick={() => choose(false)}>{t('Full payment')}</Button></div><label className="block text-sm">{t('Amount (MYR)')}<input required type="number" min="0.01" max={summary.remaining / 100} step="0.01" inputMode="decimal" className={inputBase} value={amount} onChange={event => setAmount(event.target.value)} /></label><label className="block text-sm">{t('Payment date')}<input required type="date" max={getBillingToday()} className={inputBase} value={date} onChange={event => setDate(event.target.value)} /></label>
            <label className="block text-sm">{t('Payment method')}<select name="method" className={inputBase}>
              <option value="">{t('Not recorded')}</option>
              {['Bank transfer','Cash','Cheque','Card','Other'].map(method=><option key={method} value={method}>{t(method)}</option>)}
            </select></label>
            <label className="block text-sm">{t('Payment reference')}<input className={inputBase} name="reference" maxLength={120} /></label>
            {invoices.secure && <label className="block text-sm">{t('Proof of payment (PDF, PNG, JPG up to 5 MB)')}<input className="block w-full py-2" type="file" name="proof" accept="image/jpeg,image/png,application/pdf" onChange={()=>{proof.current='';}} /></label>}
          </>}
          <Button type="submit" disabled={!voidId && unavailable}>{t(voidId ? 'Void receipt' : 'Record payment')}</Button>{voidId && <Button variant="secondary" onClick={() => setVoidId('')}>{t('Cancel')}</Button>}
        </fieldset></form>}
        {error && <p role="alert" className="mt-3 text-sm">{t(error)}</p>}
        {blocked && <div className="mt-3"><BackendFreshness compact onRetry={() => save(true)} onDiscard={restoreSaved} /></div>}
        {store.backend.error && <p role="alert" className="mt-2 text-sm text-red-700">{t(store.backend.error)}</p>}
        {canRetry && pending.current && !blocked && <Button variant="secondary" className="mt-3" disabled={busy} onClick={() => void save(true)}>{t('Retry saved change')}</Button>}
        <Button className="mt-4" variant="secondary" disabled={busy} onClick={() => {proof.current='';setOpen(false);}}>{t('Close')}</Button>
      </div>
    </ModalShell>}
  </div>;
}
