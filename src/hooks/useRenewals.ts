import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { supabase } from '../lib/supabaseClient';
import { SECURE_WORKSPACE_ID } from '../lib/secureWorkspaceIds';
import type { ClientServicePlan } from '../types';

import type { Entry } from '../lib/renewalTypes';
export { stages, type Entry } from '../lib/renewalTypes';

const table='aitask_plan_renewals';

export function useRenewals(enabled:boolean) {
  const actor=useStore(s=>s.currentUser?.id);
  const secure=useStore(s=>s.backend.mode==='supabase');
  const key=enabled && actor ? JSON.stringify([table,secure,actor]) : '';
  const [result,setResult]=useState<{key:string;rows:Entry[];failed?:boolean}>();
  const [version,reload]=useState(0);
  useEffect(()=>{
    if (!key) return;
    let cancelled=false;
    async function load(){
      try {
        const rows:Entry[]=[];
        if (secure) {
          for (;;) {
            const {data,error}=await supabase.from(table).select('*').eq('workspace_id',SECURE_WORKSPACE_ID)
              .order('revision',{ascending:false}).order('id').range(rows.length,rows.length+199);
            if (cancelled) return;
            if (error) throw error;
            rows.push(...data);
            if (data.length<200) break;
          }
        } else rows.push(...JSON.parse(localStorage.getItem(key)||'[]'));
        if (!cancelled) setResult({key,rows});
      } catch { if (!cancelled) setResult(old=>({key,rows:old?.key===key?old.rows:[],failed:true})); }
    }
    void load();
    const refresh=()=>{if (!document.hidden) reload(n=>n+1);};
    const timer=window.setInterval(refresh,45000);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('online',refresh);
    window.addEventListener('focus',refresh);
    return ()=>{
      cancelled=true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('online',refresh);
      window.removeEventListener('focus',refresh);
    };
  },[key,secure,version]);
  const current=key && result?.key===key ? result : undefined;
  const rows=current?.rows || [];
  async function save(plan:ClientServicePlan,revision:number,stage:Entry['stage'],amount:number|null,reason:string,pic='',date=''){
    if (!actor || !current || current.failed || actor!==useStore.getState().currentUser?.id) return false;
    const latest=useStore.getState().clientPlans.find(p=>p.id===plan.id && p.clientId===plan.clientId);
    if (!latest || latest.status!=='Active' || !latest.contractEndDate || latest.contractEndDate!==plan.contractEndDate ||
        (amount!==null && (!Number.isSafeInteger(amount) || amount<0 || amount>99999999999)) ||
        reason.length>500 || (stage==='declined' ? !reason.trim() || amount!==null : !!reason)) return false;
    const entry={id:crypto.randomUUID(),workspace_id:SECURE_WORKSPACE_ID,actor_id:actor,client_id:plan.clientId,
      plan_id:plan.id,term_end:plan.contractEndDate,revision,stage,expected_minor:amount,reason,
      pic_id:pic||null,next_date:stage==='declined'||stage==='renewed'?null:date||null};
    try {
      if (secure) {
        const {error}=await supabase.from(table).insert(entry).select('id').single();
        if (error) throw error;
      } else {
        const saved:Entry[]=JSON.parse(localStorage.getItem(key)||'[]');
        if (saved.some(r=>r.plan_id===plan.id && r.revision>=revision)) throw Error();
        localStorage.setItem(key,JSON.stringify([{...entry,created_at:new Date().toISOString()},...saved]));
      }
      return true;
    } catch {return false;}
    finally {reload(n=>n+1);}
  }
  return {rows,refresh:()=>reload(n=>n+1),ready:!!current && !current.failed,failed:current?.failed,save};
}
export function decided(entries:Entry[],plan:ClientServicePlan) {
  const latest=entries.find(r=>r.plan_id===plan.id && r.client_id===plan.clientId && r.term_end===plan.contractEndDate);
  return !!latest && ['renewed','declined'].includes(latest.stage);
}
