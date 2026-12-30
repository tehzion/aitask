import { useShallow } from 'zustand/react/shallow';
import React from 'react';
import { useLocation } from 'react-router-dom';
import type { usePaymentFollowups } from '../hooks/usePaymentFollowups';
import { useStore } from '../store';
import type { BillingRow } from '../lib/billingReports';
import { canOpenServiceClient } from '../lib/access';
import { isMemberInDepartment } from '../lib/departments';
import { contactLabels, paymentAttention, type Followup } from '../lib/paymentAttention';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase } from './uiTokens';

export function PaymentFollowup({ row, today, feed, editable }: {
  row: BillingRow; today: string; feed: ReturnType<typeof usePaymentFollowups>; editable: boolean;
}) {
  const { hash } = useLocation();
  const focus = hash === '#follow-' + encodeURIComponent(row.cycleId);
  const panel = React.useRef<HTMLDetailsElement>(null);
  React.useEffect(() => {
    if (focus && feed.ready) panel.current?.scrollIntoView({block: 'center'});
  }, [focus, feed.ready]);
  const { t } = useI18n();
  const {users,tasks,clients,projects,rolePermissions} = useStore(useShallow(s=>({
    users:s.users, tasks:s.tasks, clients:s.clients, projects:s.projects, rolePermissions:s.rolePermissions,
  })));
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const request = React.useRef('');
  const history = feed.rows.filter(item => item.cycle_id === row.cycleId && item.client_id === row.clientId);
  const last = history[0];
  const contact = history.find(item => item.contact_made);
  const eligible = users.filter(u => !u.directoryOnly && u.hasLogin !== false && !u.isSuperAdmin &&
    ((u.role === 'Project Manager' && canOpenServiceClient(u,row.clientName,tasks,rolePermissions,clients,projects,row.clientId)) || (u.role === 'Staff' && u.customRoleId !== 'builtin-hod' && isMemberInDepartment(u,'Account & Finance'))));
  const member = (id: string) => users.find(u=>u.id===id)?.name || t('Unavailable member');
  const label = paymentAttention(row, today, history[0]);
  if (!feed.ready) return null;
  return <details ref={panel} open={focus} className="min-w-0 text-sm lg:col-span-3">
    <summary className="cursor-pointer py-2 font-medium text-accent">
      {history[0]?.promised_on && <span>{t('Promised payment date')} {history[0].promised_on} · </span>}
      {t(label || 'Follow-up history')} {label !== 'Payment voided' && history[0]?.next_date && <> · {t('Next reminder')} {history[0].next_date}</>}
    </summary>
    {last && <p className="break-words">{t('Collection PIC')} · {last.pic_id ? member(last.pic_id) : t('Unassigned')} · {t(contactLabels[last.contact_status || (last.promised_on ? 'promised' : 'contacted')])} · {t('Last follow-up')} · {member(last.actor_id)} · {new Date(last.created_at).toLocaleString()}</p>}
    {contact && <p className="mt-1 text-muted">{t('Last client contact')} · {member(contact.actor_id)} · {new Date(contact.created_at).toLocaleString()}</p>}
    {editable && <form className="flex flex-wrap items-end gap-3 py-2" onChange={() => { request.current = ''; setStatus(''); }} onSubmit={async event => {
      event.preventDefault();
      if (saving) return;
      const form = event.currentTarget;
      const data = new FormData(form);
      const pic = String(data.get('pic') || '');
      const state = data.get('state') as Followup['contact_status'];
      const promise = String(data.get('promise') || '');
      if (promise && (data.has('clearPromise') || (state && state !== 'promised')) ||
          (state === 'promised' && (!promise && !last?.promised_on || data.has('clearPromise'))) ||
          (data.has('clearReminder') && data.get('date'))) {
        setStatus('Check follow-up status and dates.');
        return;
      }
      setSaving(true);
      request.current ||= crypto.randomUUID();
      const ok = await feed.save(request.current, row.clientId, row.cycleId, String(data.get('note')), String(data.get('date')), promise, {
        pic_id: pic && pic !== '-' ? pic : null, clear_pic:pic === '-',
        contact_status:promise ? 'promised' : state || null,
        clear_promise:data.has('clearPromise') || state==='uncontacted' || state==='disputed',
        clear_reminder:data.has('clearReminder'),
      });
      setSaving(false);
      setStatus(ok ? 'Follow-up saved' : 'Could not save follow-up');
      if (ok) { form.reset(); request.current = ''; }
    }}>
      <label className="min-w-0">{t('Collection PIC')}<select name="pic" className={inputBase} disabled={saving}>
        <option value="">{t('Keep current')}</option><option value="-">{t('Unassigned')}</option>
        {eligible.map(u=><option key={u.id} value={u.id} data-i18n-skip>{u.name}</option>)}
      </select></label>
      <label>{t('Contact status')}<select name="state" className={inputBase} disabled={saving}>
        <option value="">{t('Keep current')}</option>
        {Object.entries(contactLabels).map(([k,v])=><option key={k} value={k}>{t(v)}</option>)}
      </select></label>
      <label className="min-w-0 flex-auto">{t('Internal follow-up note')}
        <input name="note" disabled={saving} maxLength={1000} className={inputBase} />
      </label>
      <label>{t('Next reminder')}<input name="date" disabled={saving} type="date" min={today} className={inputBase} /></label>
      <label>{t('Promised payment date')}<input name="promise" disabled={saving} type="date" min={today} className={inputBase} /></label>
      {last?.promised_on && <label><input type="checkbox" name="clearPromise" disabled={saving}/> {t('Cancel promise')}</label>}
      {last?.next_date && <label><input type="checkbox" name="clearReminder" disabled={saving}/> {t('Clear reminder')}</label>}
      <Button type="submit"  disabled={saving}>{t('Mark followed up')}</Button>
      <span role="status">{status && t(status)}</span>
    </form>}
    <ol>{history.map(item => <li key={item.id} className="break-words border-t border-line py-2">
      <span data-i18n-skip>{users.find(u => u.id === item.actor_id)?.name || item.actor_id} · {new Date(item.created_at).toLocaleString()} · {item.note}</span>
      {item.contact_made && <> · {t('Client contact')}</>}
      {item.pic_id && <> · {t('Collection PIC')} {member(item.pic_id)}</>}
      {item.contact_status && <> · {t(contactLabels[item.contact_status])}</>}
      {item.clear_pic && <> · {t('Unassigned')}</>}
      {item.clear_promise && <> · {t('Promise cancelled')}</>}
      {item.clear_reminder && <> · {t('Reminder cleared')}</>}
      {item.promised_on && <> · {t('Promised payment date')} {item.promised_on}</>}
      {item.next_date && <> · {t('Next reminder')} {item.next_date}</>}
    </li>)}</ol>
  </details>;
}
