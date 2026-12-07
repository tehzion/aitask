import React from 'react';
import '../lib/pageCopy';
import type { Task, TaskComment, User } from '../types';
import { canMessageClient, isClientFacingTask, isTeamOnlyComment, type CommentAudience } from '../lib/clientMessages';
import { useI18n } from './I18nProvider';

type TaskScope = Pick<Task, 'visibility' | 'clientName' | 'clientId'>;

/**
 * Who a team member's comment goes to. On a client's task it is a team note
 * unless the PM, Boss or HOD switches to "Message client".
 */
export const CommentAudiencePicker: React.FC<{
  task: TaskScope;
  user: Pick<User, 'role'> | null | undefined;
  audience: CommentAudience;
  onChange: (audience: CommentAudience) => void;
  className?: string;
}> = ({ task, user, audience, onChange, className = '' }) => {
  const { t } = useI18n();
  const name = React.useId();
  if (!user || user.role === 'Client' || !isClientFacingTask(task)) return null;
  if (!canMessageClient(user, task)) {
    return <p className={`text-xs text-muted ${className}`}>{t('Team note. The client does not see it.')}</p>;
  }
  const option = (value: CommentAudience, label: string) => (
    <label className={`inline-flex min-h-9 cursor-pointer items-center rounded-control px-3 text-xs font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/40 ${audience === value ? (value === 'client' ? 'bg-amber-100 text-amber-900' : 'bg-surface text-ink shadow-sm') : 'text-muted hover:text-ink'}`}>
      <input type="radio" name={name} value={value} checked={audience === value} onChange={() => onChange(value)} className="sr-only" />
      {t(label)}
    </label>
  );
  return (
    <div className={className}>
      <div role="radiogroup" aria-label={t('Send to')} className="inline-flex rounded-control border border-line bg-inset p-0.5">
        {option('team', 'Team note')}
        {option('client', 'Message client')}
      </div>
      <p className={`mt-1 text-xs ${audience === 'client' ? 'font-medium text-amber-700' : 'text-muted'}`}>
        {t(audience === 'client' ? 'The client will see this message.' : 'Only the team sees this note.')}
      </p>
    </div>
  );
};

/** Marks each comment on a client's task with who could read it. */
export const CommentAudienceBadge: React.FC<{ comment: TaskComment; task: TaskScope; users: readonly Pick<User, 'id' | 'role'>[] }> = ({ comment, task, users }) => {
  const { t } = useI18n();
  if (!isClientFacingTask(task)) return null;
  const fromClient = users.find(user => user.id === comment.userId)?.role === 'Client';
  const [label, tone] = fromClient
    ? ['From client', 'bg-sky-50 text-sky-800']
    : isTeamOnlyComment(comment)
      ? ['Team only', 'bg-inset text-muted']
      : ['Sent to client', 'bg-amber-50 text-amber-800'];
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{t(label)}</span>;
};
