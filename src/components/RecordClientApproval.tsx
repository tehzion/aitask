import React from 'react';
import '../lib/pageCopy';
import { CheckCircle2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { Task } from '../types';
import { useStore } from '../store';
import { canRecordClientApproval } from '../lib/access';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase } from './uiTokens';

/**
 * Clients often approve by phone or message. The PM who manages the work, or
 * Boss Koo, records that approval here; it also completes approved work.
 */
const RecordClientApproval: React.FC<{ task: Task; className?: string }> = ({ task, className = '' }) => {
  const { t } = useI18n();
  const { currentUser, users, clients, projects, rolePermissions, record, commit } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    users: state.users,
    clients: state.clients,
    projects: state.projects,
    rolePermissions: state.rolePermissions,
    record: state.recordClientApproval,
    commit: state.commitPendingMutation,
  })));
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  if (!canRecordClientApproval(currentUser, task, rolePermissions, { users, clients, projects })) return null;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    const result = record(task.id, note);
    if (!result.ok) { setError(String(t(result.error || 'Unable to save.'))); return; }
    setBusy(true);
    const saved = await commit();
    setBusy(false);
    if (!saved.ok) { setError(String(t(saved.error || 'Unable to save.'))); return; }
    setOpen(false);
    setNote('');
  };

  return (
    <div className={className}>
      {open ? (
        <form onSubmit={event => void save(event)} className="space-y-2 rounded-control border border-line p-3" aria-label={t('Record client approval')}>
          <label className="block text-xs font-semibold text-ink">{t('How did the client approve?')}
            <textarea
              required
              rows={2}
              maxLength={2000}
              value={note}
              onChange={event => setNote(event.target.value)}
              placeholder={t('For example: approved by phone on 6 Dec')}
              className={`${inputBase} mt-1 resize-none px-2.5 py-2`}
            />
          </label>
          <p className="text-xs text-muted">{task.status === 'Completed' || task.isCompleted ? t('The work is marked as approved by the client.') : t('The work is marked as approved by the client and completed.')}</p>
          <div className="flex gap-2">
            <Button aria-busy={busy} type="submit" disabled={busy || !note.trim()}>{busy ? t('Saving…') : t('Record approval')}</Button>
            <Button type="button" variant="secondary" onClick={() => { setOpen(false); setError(''); }}>{t('Cancel')}</Button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-emerald-700 hover:underline">
          <CheckCircle2 aria-hidden="true" className="h-4 w-4" />{t('Record client approval')}
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
};

export default RecordClientApproval;
