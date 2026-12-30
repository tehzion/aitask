import { useShallow } from 'zustand/react/shallow';
import { canOpenServiceClient, canViewServicePrices, canAccessPath } from '../lib/access';
import { isMemberInDepartment } from '../lib/departments';
import { activeAssignments, type Followup } from '../lib/paymentAttention';
import { useEffect, useMemo, useState } from 'react';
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

  const scope=useStore(useShallow(s=>({users:s.users,roles:s.rolePermissions,clients:s.clients,projects:s.projects,tasks:s.tasks})));
  const collectors=useMemo(()=> {
    const clients=new Map(scope.clients.map(c=>[c.id,c.clientName]));
    const candidates=scope.users.filter(u=>!u.directoryOnly && u.hasLogin!==false && !u.isSuperAdmin &&
      (u.role==='Project Manager' || (u.role==='Staff' && u.customRoleId!=='builtin-hod' && isMemberInDepartment(u,'Account & Finance'))) &&
      canViewServicePrices(u,scope.roles) && canAccessPath(u,'/reports',scope.roles));
    const cache=new Map<string,typeof candidates>();
    return (id:string)=>{
      if (!cache.has(id)) cache.set(id,candidates.filter(u=>canOpenServiceClient(u,clients.get(id)||'',scope.tasks,scope.roles,scope.clients,scope.projects,id)));
      return cache.get(id)!;
    };
  },[scope]);
  const rows=useMemo(()=>activeAssignments(result?.key===key ? result.rows : [],
    (member,id)=>collectors(id).some(u=>u.id===member)),[result,key,collectors]);

  async function save(id: string, clientId: string, cycleId: string, note: string, nextDate: string, promise: string, changes: Pick<Followup, 'pic_id' | 'contact_status' | 'clear_pic' | 'clear_promise' | 'clear_reminder'>) {
    if (!actor || !key || actor !== useStore.getState().currentUser?.id) return false;
    const entry = { ...changes, id, client_id: clientId, cycle_id: cycleId, note: note.trim(), promised_on: promise || null, next_date: nextDate || null, actor_id: actor };
    try {
      if (secure) {
        const { error } = await supabase.from(table).insert({ ...entry, workspace_id: SECURE_WORKSPACE_ID }).select('id').single();
        if (error) {
          if (error.code !== '23505') throw error;
          const { data } = await supabase.from(table).select('*').eq('workspace_id', SECURE_WORKSPACE_ID).eq('id', id).maybeSingle();
          if (!data || Object.entries(entry).some(([field, value]) => value != null && data[field] !== value)) throw error;
        }
      } else {
        const rows: Followup[] = JSON.parse(localStorage.getItem(key) || '[]');
        const contact_made = !!promise || entry.contact_status==='contacted' || entry.contact_status==='promised';
        const previous = rows.find(r => r.client_id === clientId && r.cycle_id === cycleId);
        if (!changes.clear_pic) entry.pic_id ||= previous?.pic_id || null;
        if (!changes.clear_reminder) entry.next_date ||= previous?.next_date || null;
        if (!changes.clear_promise && !['uncontacted','disputed'].includes(entry.contact_status || '')) entry.promised_on ||= previous?.promised_on || null;
        entry.contact_status ||= previous?.contact_status || (previous ? 'contacted' : 'uncontacted');
        if (!entry.promised_on && entry.contact_status === 'promised') entry.contact_status = 'contacted';
        if (!rows.some(row => row.id === id)) localStorage.setItem(key, JSON.stringify([{ ...entry, contact_made, created_at: new Date().toISOString() }, ...rows]));
      }
      window.dispatchEvent(new Event(changed));
      return true;
    } catch { return false; }
  }
  return { rows, collectors, failed: result?.key === key && result.failed, ready: result?.key === key && !result.failed, save };
}
