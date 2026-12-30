import React from 'react';
import { useStore } from '../store';
import { SECURE_WORKSPACE_ID } from '../lib/secureWorkspaceIds';
import { supabase } from '../lib/supabaseClient';
import { formatMoney } from '../lib/serviceManagement';
import { useI18n } from './I18nProvider';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';

const labels = {
  assignedTo: 'Assignee', secondaryAssigneeId: 'Second assignee', startDate: 'Start date',
  dueDate: 'Due date', status: 'Status', name: 'Plan name', sourcePackageId: 'Package',
  projectName: 'Project name', deadline: 'Deadline', isInfluencerProject: 'Influencer project',
  totalMinor: 'Billed',
};
type Change = {field: keyof typeof labels; before: string | null; after: string | null};
type Event = {id: string; name: string; actor: string; at: string; changes: Change[]};

export default function CompanyChangeLog({ clientId }: {clientId: string}) {
  const { t, locale } = useI18n();
  const users = useStore(s => s.users);
  const packages = useStore(s => s.servicePackages);
  const version = useStore(s => s.backend.workspaceVersion);
  const [events, setEvents] = React.useState<Event[] | null>();
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const session = captureWorkspaceSession();
    async function load() {
      let result = null;
      try {
        const {data,error} = await supabase.rpc('aitask_get_pm_changes', {
          p_workspace_id: SECURE_WORKSPACE_ID, p_client_id: clientId,
        }).abortSignal(controller.signal);
        if (!error && Array.isArray(data)) result = data;
      } catch { result = null; }
      if (!controller.signal.aborted && isWorkspaceSessionCurrent(session)) setEvents(result);
    }
    void load();
    return () => controller.abort();
  }, [open, version, clientId]);

  const value = (field: Change['field'], raw: string | null) => {
    if (!raw) return '—';
    if (field === 'assignedTo' || field === 'secondaryAssigneeId') return users.find(u => u.id === raw)?.name || t('Unavailable member');
    if (field === 'sourcePackageId') return packages.find(p => p.id === raw)?.name || t('Package unavailable');
    if (field === 'totalMinor') return formatMoney(Number(raw), 'MYR', locale);
    if (field === 'isInfluencerProject') return t(raw === 'true' ? 'Yes' : 'No');
    return field === 'status' ? t(raw) : raw;
  };
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="rounded-control border border-line p-4 text-sm">
    <summary className="cursor-pointer font-semibold">{t('Latest 100 company changes')}</summary>
    {events === undefined ? t('Loading...') : events === null ? t('Change history unavailable') :
      !events.length ? t('No matching items') : events.map(event => <div key={event.id} className="mt-2 break-words border-t border-line pt-2">
        <p data-i18n-skip>{event.name} · {event.actor} · {new Date(event.at).toLocaleString()}</p>
        {event.changes.map(item => <p key={item.field}>{t(labels[item.field])} <span data-i18n-skip>{value(item.field,item.before)} → {value(item.field,item.after)}</span></p>)}
      </div>)}
  </details>;
}
