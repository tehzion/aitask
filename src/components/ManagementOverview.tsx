import '../lib/pageCopy';
import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { getVisibleProjects, getVisibleTasks, isBossKoo } from '../lib/access';
import { getManagementSnapshot } from '../lib/managementIntelligence';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';
import { useLocalToday } from '../hooks/useLocalToday';
import { cardBase } from './uiTokens';

const ManagementOverview: React.FC = () => {
  const { t } = useI18n();
  const now = useLocalToday();
  const {
    currentUser,
    rolePermissions,
    tasks,
    projects,
    clients,
    deliverables,
    clientPlans,
    serviceCycles,
    users,
  } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    tasks: state.tasks,
    projects: state.projects,
    clients: state.clients,
    deliverables: state.deliverables,
    clientPlans: state.clientPlans,
    serviceCycles: state.serviceCycles,
    users: state.users,
  })));

  const snapshot = React.useMemo(() => {
    if (!isBossKoo(currentUser)) return null;
    const visibleTasks = getVisibleTasks(currentUser, tasks, rolePermissions, { clients, projects });
    const visibleProjects = getVisibleProjects(currentUser, projects, tasks, rolePermissions, { clients, projects });
    return getManagementSnapshot({
      projects: visibleProjects,
      tasks: visibleTasks,
      deliverables,
      clientPlans,
      serviceCycles,
      users,
      now,
    });
  }, [clientPlans, clients, currentUser, deliverables, now, projects, rolePermissions, serviceCycles, tasks, users]);

  if (!snapshot) return null;

  const healthRows = snapshot.projectRows
    .filter(row => row.health.health !== 'onTrack')
    .sort((left, right) => right.health.overdueCount - left.health.overdueCount)
    .slice(0, 6);

  return (
    <section className="space-y-4" aria-labelledby="management-portfolio-title">
      <div>
        <h2 id="management-portfolio-title" className="text-lg font-semibold text-ink">{t('Projects and owners')}</h2>
        <p className="mt-1 text-sm text-muted">{snapshot.activeProjects} {t('active projects')} · {snapshot.completedProjects} {t('completed or closed')} · {snapshot.activeMonthlyPlans} {t('active monthly plans')}</p>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
        <section className={cn(cardBase, 'overflow-hidden')} aria-labelledby="management-health-title">
          <div className="flex items-center justify-between gap-3 border-b border-line/70 px-5 py-4">
            <div>
              <h3 id="management-health-title" className="font-semibold text-ink">{t('Projects needing attention')}</h3>
              <p className="mt-1 text-sm text-muted">{t('Open the relevant work instead of scanning every project.')}</p>
            </div>
            <span className="calm-number text-sm font-semibold text-muted">{snapshot.atRiskProjects + snapshot.projectRows.filter(row => row.health.health === 'attentionRequired').length}</span>
          </div>
          <div className="divide-y divide-line/60">
            {healthRows.map(row => {
              const isRisk = row.health.health === 'atRisk';
              return (
                <Link key={row.project.id} to={`/tasks?projectId=${encodeURIComponent(row.project.id)}`} className="group flex items-center justify-between gap-4 px-5 py-3 transition hover:bg-inset/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/35">
                  <div className="min-w-0">
                    <p data-i18n-skip className="truncate text-sm font-semibold text-ink">{row.project.projectName}</p>
                    <p className="mt-1 truncate text-xs text-muted"><span data-i18n-skip>{row.project.clientName}</span> · {row.health.overdueCount} {t('overdue')} · {row.health.pendingApprovalCount} {t('waiting review')}</p>
                  </div>
                  <span className={cn('shrink-0 rounded-md px-2 py-1 text-xs font-semibold', isRisk ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700')}>{t(isRisk ? 'At risk' : 'Attention required')}</span>
                </Link>
              );
            })}
            {healthRows.length === 0 && <div className="px-5 py-10 text-center"><CheckCircle2 className="mx-auto h-6 w-6 text-emerald-600" aria-hidden="true" /><p className="mt-2 text-sm font-semibold text-ink">{t('Everything is on track')}</p><p className="mt-1 text-xs text-muted">{t('No project risks are currently flagged.')}</p></div>}
          </div>
        </section>

        <section className={cn(cardBase, 'overflow-hidden')} aria-labelledby="management-pm-title">
          <div className="flex items-center justify-between gap-3 border-b border-line/70 px-5 py-4">
            <div>
              <h3 id="management-pm-title" className="font-semibold text-ink">{t('Project Manager overview')}</h3>
              <p className="mt-1 text-sm text-muted">{t('Operational signals, not performance scores.')}</p>
            </div>
          </div>
          <div className="divide-y divide-line/60">
            {snapshot.projectManagers.slice(0, 6).map(row => (
              <Link key={row.member.id} to={`/manage?tab=active&owner=${encodeURIComponent(row.member.id)}`} aria-label={`${row.member.name}: ${t('Open their work')}`} className="grid grid-cols-[minmax(0,1fr)_repeat(3,auto)] items-center gap-3 px-5 py-3 transition hover:bg-inset/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/35">
                <div className="min-w-0"><p data-i18n-skip className="truncate text-sm font-semibold text-ink">{row.member.name}</p><p className="mt-1 text-xs text-muted">{row.projects} {t('projects')} · {row.openTasks} {t('open')}{row.openTasks > 0 && <> · <span className={row.overdueTasks / row.openTasks >= 0.5 ? 'font-semibold text-red-700' : ''}>{Math.round((row.overdueTasks / row.openTasks) * 100)}% {t('overdue')}</span></>}</p></div>
                <div className="text-right"><p className={cn('calm-number text-sm font-semibold', row.overdueTasks > 0 ? 'text-red-700' : 'text-ink')}>{row.overdueTasks}</p><p className="text-xs text-muted">{t('overdue')}</p></div>
                <div className="text-right"><p className={cn('calm-number text-sm font-semibold', row.pendingReviews > 0 ? 'text-amber-700' : 'text-ink')}>{row.pendingReviews}</p><p className="text-xs text-muted">{t('approvals')}</p></div>
                <div className="text-right"><p className={cn('calm-number text-sm font-semibold', row.atRiskProjects > 0 ? 'text-red-700' : 'text-ink')}>{row.atRiskProjects}</p><p className="text-xs text-muted">{t('at risk')}</p></div>
              </Link>
            ))}
            {snapshot.projectManagers.length === 0 && <p className="px-5 py-10 text-center text-sm text-muted">{t('No Project Managers available.')}</p>}
          </div>
        </section>
      </div>

    </section>
  );
};

export default ManagementOverview;

