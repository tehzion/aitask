import { useEffect, useId, useState } from 'react';
import type { ClientServicePlan, PlanDateActivity } from '../types';
import { formatLocalizedDate, formatLocalizedDateTime } from '../lib/i18n';
import { SECURE_WORKSPACE_ID } from '../lib/secureWorkspace';
import { supabase } from '../lib/supabaseClient';
import { parseOptionalDate } from '../lib/utils';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { cardBase } from './uiTokens';

const dateFields = {
  startDate: 'Start date',
  billingDay: 'Monthly billing day',
  contractEndDate: 'Contract end date',
} as const;

export default function PlanDateActivityLog({ clientId, plans, mode, workspaceVersion }: {
  clientId: string;
  plans: ClientServicePlan[];
  mode: 'local' | 'supabase';
  workspaceVersion?: number;
}) {
  const { locale, t } = useI18n();
  const titleId = useId();
  const [result, setResult] = useState<PlanDateActivity[] | null>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (mode !== 'supabase') return;
    const controller = new AbortController();
    const session = captureWorkspaceSession();
    const load = async () => {
      try {
        const { data, error } = await supabase.rpc('aitask_get_plan_date_activity', {
          p_workspace_id: SECURE_WORKSPACE_ID,
          p_client_id: clientId,
        }).abortSignal(controller.signal);
        if (!controller.signal.aborted && isWorkspaceSessionCurrent(session)) {
          setResult(!error && data?.ok && Array.isArray(data.events) ? data.events : null);
        }
      } catch {
        if (!controller.signal.aborted && isWorkspaceSessionCurrent(session)) setResult(null);
      }
    };
    void load();
    return () => controller.abort();
  }, [clientId, mode, retry, workspaceVersion]);

  const entries = mode === 'local'
    ? plans.flatMap(plan => plan.localDateActivity || []).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    : result;
  const fieldValue = (field: keyof typeof dateFields, value: string | null) => {
    if (value === null) return t('Not set');
    const date = field === 'billingDay' ? null : parseOptionalDate(value);
    return date ? formatLocalizedDate(date, locale) : value;
  };

  return (
    <section aria-labelledby={titleId} className={`${cardBase} overflow-hidden`}>
      <h2 id={titleId} className="px-5 py-4 text-base font-semibold text-ink">{t('Plan date changes')}</h2>
      {entries === undefined ? (
        <p role="status" className="px-5 pb-4 text-sm text-muted">{t('Loading plan date changes…')}</p>
      ) : entries === null ? (
        <div className="flex flex-wrap items-center gap-3 px-5 pb-4">
          <p role="status" className="text-sm text-muted">{t('Plan date changes are unavailable.')}</p>
          <Button variant="secondary" onClick={() => { setResult(undefined); setRetry(value => value + 1); }}>{t('Retry')}</Button>
        </div>
      ) : entries.length === 0 ? (
        <p className="px-5 pb-4 text-sm text-muted">{t('No plan dates have been changed.')}</p>
      ) : (
        <ol className="divide-y divide-line/70 border-t border-line/70">
          {entries.map(entry => (
            <li key={entry.id} className="space-y-2 px-5 py-4">
              <p className="text-sm font-semibold text-ink" data-i18n-skip>{entry.planName}</p>
              <p className="text-xs text-muted">
                <span data-i18n-skip>{entry.actorName || t('Team member')}</span>
                {' · '}<time dateTime={entry.occurredAt}>{formatLocalizedDateTime(new Date(entry.occurredAt), locale)}</time>
              </p>
              <ul className="space-y-1 text-sm text-muted">
                {entry.changes.map(change => (
                  <li key={change.field} className="flex flex-wrap gap-x-2">
                    <span className="font-medium text-ink">{t(dateFields[change.field])}</span>
                    <span>{fieldValue(change.field, change.before)} → {fieldValue(change.field, change.after)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
