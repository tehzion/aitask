import React from 'react';
import '../lib/pageCopy';
import { CalendarClock } from 'lucide-react';
import type { Task } from '../types';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import type { AppLocale } from '../lib/i18n';
import { canMessageClient, hasClientAccount } from '../lib/clientMessages';
import { MAX_EXTENSION_REASON_LENGTH, pendingExtension } from '../lib/deadlineExtension';
import { formatLocalizedDate } from '../lib/i18n';
import { isTaskOpen } from '../lib/taskCompletion';
import { parseOptionalDate } from '../lib/utils';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { inputBase } from './uiTokens';

const dayLabel = (value: string, locale: AppLocale) => {
  const date = parseOptionalDate(value);
  return date ? formatLocalizedDate(date, locale) : value;
};

/** The client's side: accept the new date or keep the current one. */
export const ClientExtensionCard: React.FC<{ task: Task }> = ({ task }) => {
  const { locale, t } = useI18n();
  const decide = useStore(state => state.decideDeadlineExtension);
  const [busy, setBusy] = React.useState<'accept' | 'decline' | null>(null);
  const [error, setError] = React.useState('');
  const request = pendingExtension(task);
  if (!request || !isTaskOpen(task)) return null;
  const answer = async (accept: boolean) => {
    setBusy(accept ? 'accept' : 'decline');
    setError('');
    const result = await decide(task.id, accept);
    setBusy(null);
    if (!result.ok) setError(result.error || "We couldn't save your answer. Please try again.");
  };
  return (
    <div data-testid="client-extension-request" className="mt-3 rounded-control border border-amber-200 bg-amber-50 px-3 py-3 text-sm leading-6 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100">
      <p className="flex items-center gap-2 font-semibold"><CalendarClock aria-hidden="true" className="h-4 w-4" />{t('The team asked for a new date')}</p>
      <p className="mt-1">{t('ui.extensionMove', { from: dayLabel(request.fromDueDate, locale), to: dayLabel(request.proposedDueDate, locale) })}</p>
      <p data-i18n-skip className="mt-1 text-amber-900 dark:text-amber-100">{request.reason}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button aria-busy={busy === 'accept'} onClick={() => void answer(true)} disabled={busy !== null}>{busy === 'accept' ? t('Saving…') : t('Accept new date')}</Button>
        <Button aria-busy={busy === 'decline'} variant="secondary" onClick={() => void answer(false)} disabled={busy !== null}>{busy === 'decline' ? t('Saving…') : t('Keep current date')}</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{t(error)}</p>}
    </div>
  );
};

/** The team's side: ask the client for more time, or see the answer. */
export const TeamExtensionControl: React.FC<{ task: Task; className?: string }> = ({ task, className = '' }) => {
  const { locale, t } = useI18n();
  const { currentUser, users, requestExtension, withdrawExtension, commit } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    users: state.users,
    requestExtension: state.requestDeadlineExtension,
    withdrawExtension: state.withdrawDeadlineExtension,
    commit: state.commitPendingMutation,
  })));
  const [open, setOpen] = React.useState(false);
  const [date, setDate] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const request = task.extensionRequest;
  const pending = pendingExtension(task);
  const canAsk = canMessageClient(currentUser, task) && hasClientAccount(users, task) && isTaskOpen(task) && Boolean(task.dueDate);
  if (!canAsk && !request) return null;

  const save = async (action: () => { ok: boolean; error?: string }) => {
    setError('');
    const result = action();
    if (!result.ok) { setError(result.error || 'Unable to save.'); return; }
    setBusy(true);
    const saved = await commit();
    setBusy(false);
    if (!saved.ok) { setError(saved.error || 'Unable to save.'); return; }
    setOpen(false);
    setDate('');
    setReason('');
  };

  return (
    <div className={className}>
      {pending ? (
        <div className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="font-semibold">{t('ui.extensionWaiting', { date: dayLabel(pending.proposedDueDate, locale) })}</p>
          <p data-i18n-skip className="mt-0.5 text-xs">{pending.reason}</p>
          {canMessageClient(currentUser, task) && <button type="button" onClick={() => void save(() => withdrawExtension(task.id))} disabled={busy} className="mt-1 min-h-9 text-xs font-semibold underline underline-offset-2">{t('Withdraw request')}</button>}
        </div>
      ) : request && request.status !== 'pending' ? (
        <p className="text-xs text-muted">{t(request.status === 'accepted' ? 'ui.extensionAccepted' : 'ui.extensionDeclined', { date: dayLabel(request.proposedDueDate, locale) })}</p>
      ) : null}
      {canAsk && !pending && (open ? (
        <form onSubmit={event => { event.preventDefault(); void save(() => requestExtension(task.id, date, reason)); }} className="mt-2 space-y-2 rounded-control border border-line p-3">
          <label className="block text-xs font-semibold text-ink">{t('New date')}
            <input type="date" required min={task.dueDate} value={date} onChange={event => setDate(event.target.value)} className={`${inputBase} mt-1 px-2.5 py-2`} />
          </label>
          <label className="block text-xs font-semibold text-ink">{t('Reason for the client')}
            <textarea required rows={2} maxLength={MAX_EXTENSION_REASON_LENGTH} value={reason} onChange={event => setReason(event.target.value)} className={`${inputBase} mt-1 resize-none px-2.5 py-2`} />
          </label>
          <p className="text-xs text-amber-700">{t('The client will see this reason and decide.')}</p>
          <div className="flex gap-2">
            <Button aria-busy={busy} type="submit" disabled={busy || !date || !reason.trim()}>{busy ? t('Saving…') : t('Send request')}</Button>
            <Button type="button" variant="secondary" onClick={() => { setOpen(false); setError(''); }}>{t('Cancel')}</Button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="mt-1 min-h-9 text-sm font-semibold text-accent hover:underline">{t('Ask client for more time')}</button>
      ))}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{t(error)}</p>}
    </div>
  );
};
