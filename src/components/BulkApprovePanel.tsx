import '../lib/pageCopy';
import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import type { Task } from '../types';
import { REJECTION_CODES, resolveQuickTaskAction } from '../hooks/useQuickTaskAction';
import { Button, StatusChip, Surface } from './ui';
import ConfirmDialog from './ConfirmDialog';
import { useI18n } from './I18nProvider';

/**
 * Bulk approve for PMs (role UX, 10 Nov 2026). Only work the PM could approve
 * with one click is offered; Return always needs a note, so it stays in the
 * task. Each approval is its own save, so one refusal does not undo the others.
 */
const BulkApprovePanel = ({ tasks, target = 'Approved' }: { tasks: readonly Task[]; target?: 'Approved' | 'Completed' }) => {
  const completing = target === 'Completed';
  const { t } = useI18n();
  const state = useStore(useShallow(store => ({
    currentUser: store.currentUser,
    taskStatuses: store.taskStatuses,
    rolePermissions: store.rolePermissions,
    users: store.users,
    clients: store.clients,
    projects: store.projects,
    tasks: store.tasks,
    serviceCycles: store.serviceCycles,
    deliverables: store.deliverables,
    backend: store.backend,
  })));
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  // The same tasks are in the list below, so they are only repeated here on request.
  const [open, setOpen] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const titleId = React.useId();

  const approvable = React.useMemo(
    () => tasks.filter(task => resolveQuickTaskAction(task, state, { ignoreSaveLocks: true })?.target === target),
    [state, tasks, target],
  );
  const chosen = approvable.filter(task => selected.has(task.id));
  // Approving a client-approval step shows it to the client, so say so first (gap audit).
  const toClient = chosen.filter(task => task.workflowStepKind === 'client_approval').length;
  const locked = state.backend.upgradeRequired === true || state.backend.isSaving || Boolean(state.backend.pendingMutations) || state.backend.hasLocalChanges;

  if (approvable.length < 2 && !result) return null;

  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allSelected = approvable.length > 0 && chosen.length === approvable.length;

  const approve = async () => {
    const targets = [...chosen];
    if (!targets.length || busy) return;
    setBusy(true);
    setResult(null);
    let saved = 0;
    let skipped = 0;
    let firstError = '';
    try {
      for (const task of targets) {
        // An earlier approval in this batch may have moved this task on. Check
        // it against the latest data and leave it alone, rather than report a refusal.
        const latest = useStore.getState();
        const fresh = latest.tasks.find(item => item.id === task.id);
        const stillApprovable = fresh && resolveQuickTaskAction(fresh, {
          currentUser: latest.currentUser, taskStatuses: latest.taskStatuses, rolePermissions: latest.rolePermissions, users: latest.users,
          clients: latest.clients, projects: latest.projects, tasks: latest.tasks, serviceCycles: latest.serviceCycles, deliverables: latest.deliverables, backend: latest.backend,
        }, { ignoreSaveLocks: true })?.target === target;
        if (!stillApprovable) { skipped += 1; continue; }
        const local = useStore.getState().updateTaskStatus(task.id, target);
        if (!local.ok) { firstError ||= t(local.error || 'Unable to update the task status.'); continue; }
        const committed = await useStore.getState().commitPendingMutation('task.update');
        if (committed.ok) { saved += 1; continue; }
        const code = committed.code || useStore.getState().backend.errorCode || '';
        firstError ||= committed.error || 'The change is waiting to be saved.';
        if (REJECTION_CODES.includes(code)) {
          // Refused for this task only: reload it and carry on with the rest.
          await useStore.getState().discardMutation();
          continue;
        }
        // Connection trouble: the workspace keeps retrying this one; stop here.
        break;
      }
    } finally {
      setBusy(false);
      setConfirming(false);
      setOpen(false);
      setSelected(new Set());
    }
    const skippedNote = skipped > 0 ? ` ${t(skipped === 1 ? 'ui.approvalSkippedOne' : 'ui.approvalSkipped', { count: skipped })}` : '';
    setResult(firstError
      ? { tone: 'error', text: `${t(completing ? 'ui.completedOf' : 'ui.approvedOf', { saved, total: targets.length })}${skippedNote} ${t(firstError)}` }
      : { tone: 'ok', text: `${t(completing ? 'ui.completedOf' : 'ui.approvedOf', { saved, total: targets.length })}${skippedNote}` });
  };

  // Approving several at once only helps with two or more tasks; keep the panel
  // mounted after a batch so its result message stays visible.
  if (tasks.length < 2 && !result && !confirming) return null;

  const showChoices = open && approvable.length > 0;
  return <Surface className="overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <h3 id={titleId} className="text-sm font-semibold text-ink">{t(completing ? 'Complete several at once' : 'Approve several at once')}</h3>
        <p className="mt-0.5 text-sm text-muted">{showChoices ? t(completing ? 'Approved work you can finish now. To return work with a note, open the task.' : 'Submitted work you can approve now. To return work with a note, open the task.') : t(completing ? 'ui.canCompleteNow' : 'ui.canApproveNow', { count: approvable.length })}</p>
      </div>
      {approvable.length > 1 && <Button variant="secondary" aria-expanded={showChoices} aria-describedby={titleId} disabled={busy} onClick={() => { setOpen(!open); setSelected(open ? new Set() : new Set(approvable.map(task => task.id))); }}>{t(open ? 'Close' : 'Choose tasks')}</Button>}
    </div>
    {showChoices && <div className="flex flex-wrap items-center gap-3 border-y border-line/70 px-5 py-3">
      <label className="inline-flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" className="h-4 w-4" checked={allSelected} disabled={busy} onChange={() => setSelected(allSelected ? new Set() : new Set(approvable.map(task => task.id)))} />
        {t('Select all')}
      </label>
      <Button className="min-h-9 px-3 py-1.5" disabled={busy || locked || chosen.length === 0} onClick={() => setConfirming(true)}>
        {t(completing ? 'Complete selected' : 'Approve selected')}{chosen.length > 0 ? ` (${chosen.length})` : ''}
      </Button>
    </div>}
    {result && <p role={result.tone === 'error' ? 'alert' : 'status'} className={`px-5 pb-3 text-sm ${result.tone === 'error' ? 'text-red-700 dark:text-red-300' : 'text-muted'}`}>{result.text}</p>}
    {showChoices && <ul className="divide-y divide-line/70" aria-labelledby={titleId}>
      {approvable.map(task => <li key={task.id} className="flex items-center gap-3 px-5 py-3">
        <input type="checkbox" className="h-4 w-4" checked={selected.has(task.id)} disabled={busy} aria-label={`${t('Select')}: ${task.title}`} onChange={() => toggle(task.id)} />
        <span className="min-w-0 flex-1 truncate text-sm">
          <span data-i18n-skip className="font-medium text-ink">{task.title}</span>
          <span data-i18n-skip className="text-muted"> · {task.clientName}{task.projectName ? ` · ${task.projectName}` : ''}</span>
        </span>
        {task.workflowStepKind === 'client_approval' && <StatusChip tone="amber" className="shrink-0">{t('Sends to client')}</StatusChip>}
      </li>)}
    </ul>}
    {confirming && <ConfirmDialog
      labelledBy={`${titleId}-confirm`}
      title={t(completing ? 'ui.completeTasks' : 'ui.approveTasks', { count: chosen.length })}
      description={`${toClient > 0 ? `${t(toClient === 1 ? '1 of these will be sent to the client.' : '{count} of these will be sent to the client.', { count: toClient })} ` : ''}${t(completing ? 'Each task is completed and saved on its own. Tasks that cannot be completed are left as they are.' : 'Each task is approved and saved on its own. Tasks that cannot be approved are left as they are.')}`}
      confirmLabel={t(completing ? 'Complete' : 'Approve')}
      cancelLabel={t('Cancel')}
      tone="primary"
      busy={busy}
      onConfirm={() => approve()}
      onClose={() => setConfirming(false)}
    />}
  </Surface>;
};

export default BulkApprovePanel;
