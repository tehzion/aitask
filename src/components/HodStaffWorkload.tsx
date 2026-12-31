import { getTaskAssigneeIds } from '../lib/taskAssignees';
import { isTaskOpen } from '../lib/taskReporting';
import React from 'react';
import { getLocalizedDepartment } from '../lib/localeLabels';
import type { CustomRole, Task, User } from '../types';
import { isHodUser } from '../lib/access';
import { getMemberDepartments } from '../lib/departments';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';
import { getTeamWorkloadSummaries } from '../lib/taskReporting';
import { getTodayInputDate } from '../lib/utils';
import { supabase } from '../lib/supabaseClient';
import { SECURE_WORKSPACE_ID } from '../lib/secureWorkspace';
import { parseWorkloadRows, type WorkloadRow } from '../lib/staffWorkload';
import { Surface } from './ui';
import { useI18n } from './I18nProvider';
import WorkloadLine from './WorkloadLine';

type Remote = { key: string; rows: WorkloadRow[] | null };

/** The server returns totals only; task access remains governed by normal visibility rules. */
const HodStaffWorkload = ({ userId, mode, tasks, visibleTasks, users, roles, today }: { userId: string; mode: 'local' | 'supabase'; tasks: Task[]; visibleTasks: Task[]; users: User[]; roles: CustomRole[]; today: Date }) => {
  const { locale, t } = useI18n();
  const todayKey = getTodayInputDate(today);
  const requestKey = `${userId}:${todayKey}`;
  const [remote, setRemote] = React.useState<Remote | null>(null);
  const localRows = React.useMemo(() => getTeamWorkloadSummaries(tasks, users.filter(user => user.role === 'Staff' && !isHodUser(user, roles)), 'overall', today)
    .map(({ member, open, overdue, dueThisWeek }) => ({ id: member.id, name: member.name, departments: getMemberDepartments(member), open, overdue, dueThisWeek })), [tasks, users, roles, today]);

  React.useEffect(() => {
    if (mode !== 'supabase') return;
    let active = true;
    const session = captureWorkspaceSession();
    let sequence = 0;
    let controller: AbortController | undefined;
    const refresh = async () => {
      const attempt = ++sequence;
      controller?.abort();
      controller = new AbortController();
      try {
        const { data, error } = await supabase.rpc('aitask_hod_staff_workload', { p_workspace_id: SECURE_WORKSPACE_ID, p_today: todayKey }).abortSignal(controller.signal);
        if (active && isWorkspaceSessionCurrent(session) && attempt === sequence) setRemote({ key: requestKey, rows: error ? null : parseWorkloadRows(data) });
      } catch {
        if (active && isWorkspaceSessionCurrent(session) && attempt === sequence) setRemote({ key: requestKey, rows: null });
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; controller?.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [mode, requestKey, todayKey]);

  const visibleCounts = new Map<string, number>();
  for (const task of visibleTasks.filter(isTaskOpen)) {
    for (const id of new Set(getTaskAssigneeIds(task))) visibleCounts.set(id, (visibleCounts.get(id) || 0) + 1);
  }
  const rows = mode === 'local' ? localRows : remote?.key === requestKey ? remote.rows : undefined;
  return <div>
    <p className="text-sm text-muted">{t('Workload totals across all departments. Task details remain limited to your access.')} {mode === 'supabase' && t('Updates about once a minute.')}</p>
    <Surface className="mt-4 divide-y divide-line/70 overflow-hidden">
      {rows === undefined ? <p role="status" className="px-5 py-6 text-sm text-muted">{t('Loading staff workload…')}</p>
        : rows === null ? <p role="status" className="px-5 py-6 text-sm text-muted">{t('Staff workload is unavailable. Try again shortly.')}</p>
          : rows.length === 0 ? <p className="px-5 py-6 text-sm text-muted">{t('No staff members available.')}</p>
            : [...rows].sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name)).map(row => <WorkloadLine key={row.id} name={row.name}
              to={visibleCounts.has(row.id) ? `/tasks?scope=department&assignee=${encodeURIComponent(row.id)}` : undefined}
              detail={[row.departments.map(item => getLocalizedDepartment(item, locale)).join(' · '), t('Visible active tasks') + ' ' + (visibleCounts.get(row.id) || 0)].filter(Boolean).join(' · ')} open={row.open} overdue={row.overdue} dueThisWeek={row.dueThisWeek} />)}
    </Surface>
  </div>;
};

export default HodStaffWorkload;
