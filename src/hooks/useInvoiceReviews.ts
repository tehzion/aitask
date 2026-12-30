import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { SECURE_WORKSPACE_ID as workspace } from '../lib/secureWorkspaceIds';
import { supabase } from '../lib/supabaseClient';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import type { InvoiceReview, ReviewInput } from '../lib/reconciliation';

const table = 'aitask_invoice_reviews';
const changed = 'aitask-invoice-reviews-changed';
const empty: InvoiceReview[] = [];
export function useInvoiceReviews(enabled: boolean) {
  const actor = useStore(s => s.currentUser?.id);
  const secure = useStore(s => s.backend.mode === 'supabase');
  const key = enabled && actor ? JSON.stringify([table,secure,actor]) : '';
  const [result,setResult] = useState<{key: string; rows: InvoiceReview[]; failed?: boolean}>();
  useEffect(() => {
    if (!key) return;
    const session = captureWorkspaceSession();
    let request = 0;
    async function reload() {
      const n = ++request;
      const rows: InvoiceReview[] = [];
      try {
        if (!secure) rows.push(...JSON.parse(localStorage.getItem(key) || '[]'));
        else for (;;) {
          const {data,error} = await supabase.from(table).select('*').eq('workspace_id',workspace)
            .order('created_at',{ascending:false}).order('id').range(rows.length,rows.length+199);
          if (error) throw error;
          rows.push(...data);
          if (data.length < 200 || request !== n) break;
        }
        if (n===request && isWorkspaceSessionCurrent(session)) setResult({key,rows});
      } catch {
        if (n===request && isWorkspaceSessionCurrent(session)) setResult({key,rows:[],failed:true});
      }
    }
    const refresh = () => { if (!document.hidden) void reload(); };
    void reload();
    const timer = window.setInterval(refresh,45000);
    window.addEventListener(changed,refresh);
    window.addEventListener('focus',refresh);
    window.addEventListener('online',refresh);
    document.addEventListener('visibilitychange',refresh);
    return () => {
      request++;
      clearInterval(timer);
      window.removeEventListener(changed,refresh);
      window.removeEventListener('focus',refresh);
      window.removeEventListener('online',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  }, [key, secure]);

  async function save(id: string, input: ReviewInput) {
    const session = captureWorkspaceSession();
    if (!actor || !key || useStore.getState().currentUser?.id !== actor) return 'FORBIDDEN';
    try {
      if (secure) {
        for (let attempt=0; attempt<2; attempt++) {
          if (!isWorkspaceSessionCurrent(session)) return 'FORBIDDEN';
          const { data, error } = await supabase.rpc('aitask_review_invoice',{w:workspace,request_id:id,input});
          if (error && (!error.code || ['40001','40P01','57014'].includes(error.code)) && !attempt) {
            await new Promise(resolve => setTimeout(resolve,700));
            continue;
          }
          if (error) return 'FAILED';
          if (data?.id !== id || data.actor_id !== actor || data.revision !== input.revision ||
            data.client_id !== input.client_id || data.cycle_id !== input.cycle_id) return data?.code || 'FAILED';
          break;
        }
      } else {
        const rows: InvoiceReview[] = JSON.parse(localStorage.getItem(key) || '[]');
        if (rows.some(r => r.id===id)) return 'OK';
        if (rows.some(r => r.cycle_id !== input.cycle_id && r.invoice_no.toLowerCase()===input.invoice_no.toLowerCase())) return 'DUPLICATE';
        if (rows.some(r => r.cycle_id===input.cycle_id && r.revision>=input.revision)) return 'CONFLICT';
        localStorage.setItem(key,JSON.stringify([{...input,id,actor_id:actor,created_at:new Date().toISOString()},...rows]));
      }
      return 'OK';
    } catch { return 'FAILED'; }
    finally { if (isWorkspaceSessionCurrent(session)) window.dispatchEvent(new Event(changed)); }
  }
  return { rows: result?.key === key ? result.rows : empty, ready: result?.key === key && !result.failed, failed: result?.key === key && result.failed, save, secure };
}
