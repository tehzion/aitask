import '../lib/pageCopy';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SECURE_WORKSPACE_ID } from '../lib/secureWorkspaceIds';
import { shouldUseSecureSupabase, supabase } from '../lib/supabaseClient';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { cardBase } from './uiTokens';

export interface CrashReport {
  id: number;
  kind: 'render' | 'error' | 'rejection';
  message: string;
  stack: string;
  route: string;
  app_version: string;
  user_agent: string;
  occurrences: number;
  first_seen_at: string;
  last_seen_at: string;
  member_name: string | null;
  member_role: string | null;
}

export const CRASH_REPORTS_ANCHOR = 'crash-reports';

const formatWhen = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/** Crash reports from members' screens, for super admins (kept 90 days). */
export default function CrashReportsPanel() {
  const { t } = useI18n();
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && window.location.hash === `#${CRASH_REPORTS_ANCHOR}`);
  const [reports, setReports] = useState<CrashReport[] | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const secure = shouldUseSecureSupabase();

  const load = useCallback(async () => {
    setError('');
    const { data, error: rpcError } = await supabase.rpc('aitask_list_client_errors', { p_workspace_id: SECURE_WORKSPACE_ID, p_limit: 200 });
    if (rpcError) {
      setError(t('Crash reports could not be loaded. Please try again.'));
      return;
    }
    setReports((data ?? []) as CrashReport[]);
  }, [t]);

  useEffect(() => {
    if (open && secure && reports === null) void load();
  }, [open, secure, reports, load]);

  // A notification link opens the panel and brings it into view.
  useEffect(() => {
    const reveal = () => {
      if (window.location.hash !== `#${CRASH_REPORTS_ANCHOR}`) return;
      setOpen(true);
      ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, []);

  const dismiss = async (id: number) => {
    setBusyId(id);
    const { error: rpcError } = await supabase.rpc('aitask_dismiss_client_errors', { p_workspace_id: SECURE_WORKSPACE_ID, p_ids: [id] });
    setBusyId(null);
    if (rpcError) {
      setError(t('The crash report could not be dismissed. Please try again.'));
      return;
    }
    setReports(current => (current ?? []).filter(report => report.id !== id));
  };

  return <details
    id={CRASH_REPORTS_ANCHOR}
    ref={ref}
    open={open}
    onToggle={event => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    className={`${cardBase} scroll-mt-20 p-5`}
  >
    <summary className="cursor-pointer font-semibold text-ink">
      {t('Crash reports')}{reports && reports.length > 0 ? ` (${reports.length})` : ''}
    </summary>
    <p className="mt-2 text-sm text-muted">{t("Errors that appeared on members' screens. Repeats of the same error on the same page within a day are counted once. Kept for 90 days.")}</p>
    {!secure && <p className="mt-3 text-sm text-muted">{t('Crash reports are only recorded for secure hosted accounts.')}</p>}
    {secure && <div className="mt-3 space-y-3">
      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={() => void load()}>{t('Refresh')}</Button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {reports === null && !error && <p className="text-sm text-muted">{t('Loading...')}</p>}
      {reports && reports.length === 0 && <p className="text-sm text-muted">{t('No crash reports.')}</p>}
      {reports && reports.length > 0 && <ul className="divide-y divide-slate-200 rounded-md border border-slate-200">
        {reports.map(report => <li key={report.id} className="space-y-1 p-3 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-0 flex-1 break-words font-medium text-ink">{report.message}</p>
            <Button variant="secondary" className="px-2.5 py-1 text-xs" disabled={busyId === report.id} onClick={() => void dismiss(report.id)}>{t('Dismiss')}</Button>
          </div>
          <p className="text-xs text-muted">
            {t('ui.crashTimes', { count: report.occurrences })} · {t('ui.crashLastSeen', { date: formatWhen(report.last_seen_at) })}
            {' · '}{report.route || '/'}
            {' · '}{report.member_name || report.member_role || t('Unknown member')}
            {report.app_version ? ` · ${report.app_version}` : ''}
          </p>
          {report.stack && <details>
            <summary className="cursor-pointer text-xs text-muted">{t('Technical details')}</summary>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-2 text-xs text-slate-700">{report.stack}{report.user_agent ? `\n\n${report.user_agent}` : ''}</pre>
          </details>}
        </li>)}
      </ul>}
    </div>}
  </details>;
}
