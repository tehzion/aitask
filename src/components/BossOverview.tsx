import { usePageMemory } from '../hooks/usePageMemory';
import '../lib/pageCopy';
import React from 'react';
import { ArrowRight, CheckCircle2, ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { getVisibleProjects, getVisibleTasks, isBossKoo } from '../lib/access';
import { getOverdueDeliverables, getManagementSnapshot } from '../lib/managementIntelligence';
import { getPortfolioReviewQueues } from '../lib/pmDashboard';
import { getProjectsWithoutPm } from '../lib/opsSignals';
import { getNextMonthPlansNeeded } from '../lib/nextMonthPlans';
import { getBillingToday } from '../lib/monthlyRecords';
import { buildManageWork } from '../lib/manageWork';
import { isTaskAtRisk } from '../lib/taskRisk';
import { formatLocalizedDate } from '../lib/i18n';
import { cn, parseOptionalDate } from '../lib/utils';
import type { Deliverable } from '../types';
import { useI18n } from './I18nProvider';
import { useLocalToday } from '../hooks/useLocalToday';
import { cardBase } from './uiTokens';
import { MetricStrip } from './ui';
import MarkDelivered from './MarkDelivered';
import NextMonthPlansPanel from './NextMonthPlansPanel';
import ProjectsWithoutPmPanel from './ProjectsWithoutPmPanel';

const TROUBLE_LIMIT = 5;
const LATE_DELIVERY_LIMIT = 10;
const rowClass = 'flex min-h-12 w-full items-center gap-4 px-5 py-3 text-left transition-colors hover:bg-inset/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/35';

interface LateDelivery { deliverable: Deliverable; monthEnd?: string }

interface Decision {
  label: string;
  count: number;
  action: string;
  to?: string;
  urgent?: boolean;
  /** Opens in place instead of leaving the page. */
  panel?: React.ReactNode;
}

const DecisionRow: React.FC<{ decision: Decision }> = ({ decision: { label, count, action, to, urgent, panel } }) => {
  const { t } = useI18n();
  const [open, setOpen] = usePageMemory(`decision-${label}`, false);
  const content = <>
    <span className={cn('calm-number w-10 shrink-0 text-right text-xl font-semibold', urgent ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{count}</span>
    <span className="min-w-0 flex-1 text-sm font-medium text-ink">{t(label)}</span>
    <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-accent">{t(action)}{panel
      ? <ChevronDown aria-hidden="true" className={cn('h-4 w-4 transition-transform duration-160 motion-reduce:transition-none', open && 'rotate-180')} />
      : <ArrowRight aria-hidden="true" className="h-4 w-4" />}</span>
  </>;
  if (!panel) return <li><Link to={to!} className={rowClass}>{content}</Link></li>;
  return <li>
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className={rowClass}>{content}</button>
    {open && <div className="bg-inset/50 p-3 sm:p-4">{panel}</div>}
  </li>;
};

/** Deliveries whose month has ended: each can be marked delivered without leaving the page. */
const LateDeliveries: React.FC<{ items: LateDelivery[] }> = ({ items }) => {
  const { t, locale } = useI18n();
  return <div className={cn(cardBase, 'overflow-hidden')}>
    <ul className="divide-y divide-line/60">{items.slice(0, LATE_DELIVERY_LIMIT).map(({ deliverable, monthEnd }) => {
      const ended = parseOptionalDate(monthEnd);
      const day = ended ? formatLocalizedDate(ended, locale) : '';
      return <li key={deliverable.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
        <Link to={`/clients/${encodeURIComponent(deliverable.clientId)}?tab=delivery&cycleId=${encodeURIComponent(deliverable.cycleId)}#cycle-${encodeURIComponent(deliverable.cycleId)}`} className="min-w-0 flex-1 basis-48 rounded-control hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">
          <span data-i18n-skip className="block truncate text-sm font-semibold text-ink">{deliverable.title}</span>
          <span data-i18n-skip className="block truncate text-xs text-muted">{deliverable.clientName}{day ? ` · ${day}` : ''}</span>
        </Link>
        <MarkDelivered deliverableId={deliverable.id} title={day ? `${deliverable.title} (${day})` : deliverable.title} />
      </li>;
    })}</ul>
    {items.length > LATE_DELIVERY_LIMIT && <p className="border-t border-line/60 px-5 py-3 text-xs text-muted">{t('ui.firstOf', { shown: LATE_DELIVERY_LIMIT, total: items.length })}</p>}
  </div>;
};

/** Boss Koo's home: what to decide, which projects are in trouble, then five figures. */
const BossOverview: React.FC = () => {
  const { t, locale } = useI18n();
  const now = useLocalToday();
  const { currentUser, rolePermissions, tasks, projects, clients, deliverables, clientPlans, serviceCycles, users, registrations } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    rolePermissions: state.rolePermissions,
    tasks: state.tasks,
    projects: state.projects,
    clients: state.clients,
    deliverables: state.deliverables,
    clientPlans: state.clientPlans,
    serviceCycles: state.serviceCycles,
    users: state.users,
    registrations: state.registrations,
  })));

  const view = React.useMemo(() => {
    if (!isBossKoo(currentUser)) return null;
    const visibleTasks = getVisibleTasks(currentUser, tasks, rolePermissions, { clients, projects });
    const visibleProjects = getVisibleProjects(currentUser, projects, tasks, rolePermissions, { clients, projects });
    const snapshot = getManagementSnapshot({ projects: visibleProjects, tasks: visibleTasks, deliverables, clientPlans, serviceCycles, users, now });
    // The same lists Manage work opens, so a count here always matches the page behind it.
    const work = buildManageWork(visibleTasks, { user: currentUser, users, roles: rolePermissions, scope: { clients, projects, users }, now: new Date(Math.max(Date.now(), now.getTime())) }).counts;
    const troubled = snapshot.projectRows
      .filter(row => row.health.health === 'atRisk')
      .sort((left, right) => right.health.overdueCount - left.health.overdueCount || left.project.projectName.localeCompare(right.project.projectName));
    const monthEnds = new Map(serviceCycles.map(cycle => [cycle.id, cycle.periodEnd]));
    const lateDeliveries = getOverdueDeliverables(deliverables, serviceCycles, now, tasks)
      .map(deliverable => ({ deliverable, monthEnd: monthEnds.get(deliverable.cycleId) }))
      .sort((left, right) => (left.monthEnd || '').localeCompare(right.monthEnd || ''));
    const decisions: Decision[] = [
      { label: 'People asking to join', count: (registrations || []).filter(item => item.status === 'Pending').length, action: 'Review', to: '/approvals' },
      { label: 'Projects without a Project Manager', count: getProjectsWithoutPm(projects, users).length, action: 'Assign', panel: <ProjectsWithoutPmPanel embedded /> },
      { label: 'Next month’s plans needed', count: getNextMonthPlansNeeded(clientPlans || [], getBillingToday(now)).length, action: 'Show', panel: <NextMonthPlansPanel embedded /> },
      { label: 'Contracts already ended', count: snapshot.overdueRenewals, action: 'Open', to: '/clients', urgent: true },
      { label: 'Tasks for you to review or close', count: work.review, action: 'Review', to: '/manage?tab=review' },
      { label: 'Ready to deliver', count: snapshot.readyToDeliver, action: 'Open', to: '/manage#ready-to-deliver' },
      { label: 'Month ended before delivery', count: lateDeliveries.length, action: 'Show', panel: <LateDeliveries items={lateDeliveries} />, urgent: true },
      { label: 'Tasks with no due date', count: snapshot.noDueDateTasks, action: 'Open', to: '/tasks?focus=nodue' },
    ].filter(item => item.count > 0);
    return {
      snapshot,
      troubled,
      decisions,
      atRiskTasks: visibleTasks.filter(task => isTaskAtRisk(task, now)).length,
      withReviewers: getPortfolioReviewQueues(visibleTasks).internal.length,
      withClient: work.client,
    };
  }, [clientPlans, clients, currentUser, deliverables, now, projects, registrations, rolePermissions, serviceCycles, tasks, users]);

  if (!view) return null;
  const { snapshot, troubled, decisions } = view;
  const managerNames = (ids: string[] | undefined) => (ids || []).map(id => users.find(user => user.id === id)?.name).filter(Boolean).join(', ');

  return <>
    <section className={cn(cardBase, 'overflow-hidden')} aria-labelledby="boss-decisions-title">
      <h2 id="boss-decisions-title" className="border-b border-line/70 px-5 py-4 text-base font-semibold text-ink">{t('Waiting for you')}</h2>
      {decisions.length > 0
        ? <ul className="divide-y divide-line/60">{decisions.map(decision => <DecisionRow key={decision.label} decision={decision} />)}</ul>
        : <p className="flex items-center gap-2 px-5 py-6 text-sm text-muted"><CheckCircle2 aria-hidden="true" className="h-5 w-5 text-emerald-600" />{t('Nothing is waiting for your decision.')}</p>}
    </section>

    {troubled.length > 0 && <section className={cn(cardBase, 'overflow-hidden')} aria-labelledby="boss-trouble-title">
      <div className="flex items-center justify-between gap-3 border-b border-line/70 px-5 py-2">
        <h2 id="boss-trouble-title" className="text-base font-semibold text-ink">{t('Projects in trouble')} <span className="calm-number font-normal text-muted">{troubled.length}</span></h2>
        <Link to="/?tab=portfolio" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">{t('See all projects')} <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
      </div>
      <ul className="divide-y divide-line/60">
        {troubled.slice(0, TROUBLE_LIMIT).map(({ project, health }) => {
          const managers = managerNames(project.projectManagerIds);
          return <li key={project.id}>
            <Link to={`/tasks?projectId=${encodeURIComponent(project.id)}`} className={rowClass}>
              <span className="min-w-0 flex-1">
                <span data-i18n-skip className="block truncate text-sm font-semibold text-ink">{project.projectName}</span>
                <span className="mt-0.5 block truncate text-xs text-muted"><span data-i18n-skip>{project.clientName}</span> · {managers ? <span data-i18n-skip>{managers}</span> : t('No Project Manager')}</span>
              </span>
              <span className={cn('calm-number shrink-0 text-sm font-semibold', health.overdueCount > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{health.overdueCount > 0 ? `${health.overdueCount} ${t('overdue')}` : t('At risk')}</span>
            </Link>
          </li>;
        })}
      </ul>
    </section>}

    <section className="space-y-3" aria-labelledby="management-overview-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="management-overview-title" className="text-lg font-semibold text-ink">{t('Company at a glance')}</h2>
        <Link to="/reports?view=monthly" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-accent hover:underline">{t('Open monthly report')} <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </div>
      <MetricStrip label={t('Company at a glance')} items={[
        { label: t('Overdue tasks'), value: snapshot.overdueTasks, to: '/tasks?focus=overdue', tone: 'danger' },
        { label: t('At-risk tasks'), value: view.atRiskTasks, to: '/manage?tab=active&filter=risk', tone: 'warning' },
        { label: t('With reviewers'), value: view.withReviewers, to: '/tasks?status=Waiting%20Approval&show=all' },
        { label: t('Waiting on the client'), value: view.withClient, to: '/manage?tab=client' },
        { label: t('Contracts ending in 30 days'), value: snapshot.upcomingRenewals, to: '/?tab=portfolio', tone: 'warning' },
      ]} />
      <p className="text-xs leading-5 text-muted">{t('As of')} {formatLocalizedDate(now, locale)}. {t('Counts cover every project, task, plan and delivery.')}</p>
    </section>
  </>;
};

export default BossOverview;
