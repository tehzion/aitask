import type { Followup } from '../lib/paymentAttention';
import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { SECURE_WORKSPACE_ID } from '../lib/secureWorkspaceIds';
import { supabase } from '../lib/supabaseClient';

const table = 'aitask_payment_followups';
const changed = 'aitask-payment-followups-changed';

export function usePaymentFollowups(enabled: boolean) {
  const actor = useStore(s => s.currentUser?.id);
  const secure = useStore(s => s.backend.mode === 'supabase');
  const key = enabled && actor ? JSON.stringify([table, secure, actor]) : '';
  const [result, setResult] = useState<{key: string; rows: Followup[]; failed?: boolean}>();
  useEffect(() => {
    if (!key) return;
    let request = 0;
    async function load() {
      const current = ++request;
      try {
        const rows: Followup[] = [];
        if (secure) {
          for (;;) {
            const { data, error } = await supabase.from(table).select('*').eq('workspace_id', SECURE_WORKSPACE_ID)
              .order('created_at', { ascending: false }).order('id').range(rows.length, rows.length + 199);
            if (error) throw error;
            rows.push(...data);
            if (data.length < 200 || current !== request) break;
          }
        } else rows.push(...JSON.parse(localStorage.getItem(key) || '[]'));
        if (current === request) setResult({ key, rows });
      } catch {
        if (current === request) setResult({ key, rows: [], failed: true });
      }
    }
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60000);
    window.addEventListener(changed, load);
    window.addEventListener('focus', load);
    return () => {
      request++;
      window.clearInterval(timer);
      window.removeEventListener(changed, load);
      window.removeEventListener('focus', load);
    };
  }, [key, secure]);

  async function save(id: string, clientId: string, cycleId: string, note: string, nextDate: string, promise: string) {
    if (!actor || !key) return false;
    const entry = { id, client_id: clientId, cycle_id: cycleId, note: note.trim(), promised_on: promise || null, next_date: nextDate || null, actor_id: actor };
    try {
      if (secure) {
        const { error } = await supabase.from(table).insert({ ...entry, workspace_id: SECURE_WORKSPACE_ID }).select('id').single();
        if (error) {
          if (error.code !== '23505') throw error;
          const { data } = await supabase.from(table).select('*').eq('workspace_id', SECURE_WORKSPACE_ID).eq('id', id).maybeSingle();
          if (!data || Object.entries(entry).some(([field, value]) => data[field] !== value)) throw error;
        }
      } else {
        const rows: Followup[] = JSON.parse(localStorage.getItem(key) || '[]');
        if (!rows.some(row => row.id === id)) localStorage.setItem(key, JSON.stringify([{ ...entry, created_at: new Date().toISOString() }, ...rows]));
      }
      window.dispatchEvent(new Event(changed));
      return true;
    } catch { return false; }
  }
  return { rows: result?.key === key ? result.rows : [], failed: result?.key === key && result.failed, ready: result?.key === key && !result.failed, save };
}
