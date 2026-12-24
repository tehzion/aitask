import '../lib/pageCopy';
import React from 'react';
import { Link } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useStore, isServiceClientInScope } from '../store';
import { canManageClientPlans } from '../lib/access';
import { formatLocalizedDate } from '../lib/i18n';
import { getBillingToday } from '../lib/monthlyRecords';
import { getNextMonthPlansNeeded, NEXT_MONTH_PLAN_HORIZON_DAYS } from '../lib/nextMonthPlans';
import { cn, parseOptionalDate } from '../lib/utils';
import { useLocalToday } from '../hooks/useLocalToday';
import { useI18n } from './I18nProvider';
import { CountLabel, Surface } from './ui';
import PhoneFold from './PhoneFold';

const VISIBLE_ROWS = 10;

/**
 * Companies whose next month has no scheduled plan. A month starts only from
 * a plan the team writes and schedules, so PMs and the Boss need to see the
 * ones coming due, and any that already missed their start.
 */
const NextMonthPlansPanel = ({ embedded = false }: { embedded?: boolean }) => {
  const { t, locale } = useI18n();
  const localToday = useLocalToday();
  const { currentUser, clientPlans, clients, tasks, projects, rolePermissions } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    clientPlans: state.clientPlans,
    clients: state.clients,
    tasks: state.tasks,
    projects: state.projects,
    rolePermissions: state.rolePermissions,
  })));
  const [showAll, setShowAll] = React.useState(false);
  const canManage = canManageClientPlans(currentUser, rolePermissions) && currentUser?.role !== 'Client';
  const today = getBillingToday(localToday);
  const rows = React.useMemo(() => {
    if (!canManage) return [];
    const scope = { currentUser, clients, tasks, projects, rolePermissions };
    return getNextMonthPlansNeeded(clientPlans || [], today)
      .filter(row => isServiceClientInScope(scope, row.plan.clientId));
  }, [canManage, clientPlans, clients, currentUser, projects, rolePermissions, tasks, today]);
  if (!canManage || rows.length === 0) return null;
  const missed = rows.filter(row => row.daysLeft < 0).length;
  const shown = showAll ? rows : rows.slice(0, VISIBLE_ROWS);
  const dateLabel = (value: string) => {
    const date = parseOptionalDate(value);
    return date ? formatLocalizedDate(date, locale) : value;
  };
  const panel = <Surface className="overflow-hidden" aria-labelledby="next-month-plans-title" data-next-month-plans>
    <div className="flex items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
      <div>
        <h2 id="next-month-plans-title" className={embedded ? 'sr-only' : 'text-base font-semibold text-ink max-sm:sr-only'}>{t('Next month’s plans needed')}</h2>
        <p className="mt-1 text-sm text-muted">
          {t('Running plans due in the next {days} days with no next month scheduled. A month starts only after its plan is scheduled.').replace('{days}', String(NEXT_MONTH_PLAN_HORIZON_DAYS))}
        </p>
        {missed > 0 && <p className="mt-1 text-sm font-semibold text-red-700">{missed} {t(missed === 1 ? 'company has not started its month.' : 'companies have not started their month.')}</p>}
      </div>
      {!embedded && <CountLabel className="max-sm:hidden">{rows.length}</CountLabel>}
    </div>
    <ul className="divide-y divide-line/60">
      {shown.map(row => (
        <li key={row.plan.id} className="flex items-start justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <Link to={`/clients/${encodeURIComponent(row.plan.clientId)}?tab=plan`} className="block min-h-6 truncate text-sm font-semibold leading-6 text-ink hover:text-accent">
              <span data-i18n-skip>{row.plan.clientName}</span>
            </Link>
            <p className="truncate text-xs text-muted">
              <span data-i18n-skip>{row.plan.name}</span> · {t(row.draft ? 'Draft written, not scheduled' : 'No plan written yet')}
            </p>
            {row.contractEnded && <p className="text-xs text-muted">{t('Contract ended')} <span data-i18n-skip>{dateLabel(row.contractEnded)}</span> · {t('renew or stop?')}</p>}
          </div>
          <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold', row.daysLeft <= 2 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700')}>
            {row.daysLeft < 0
              ? <>{t('Month not started')} · <span data-i18n-skip>{dateLabel(row.dueDate)}</span></>
              : row.daysLeft === 0
                ? t('Due today')
                : <><span data-i18n-skip>{dateLabel(row.dueDate)}</span> · {row.daysLeft} {t(row.daysLeft === 1 ? 'day left' : 'days left')}</>}
          </span>
        </li>
      ))}
    </ul>
    {rows.length > VISIBLE_ROWS && (
      <button type="button" onClick={() => setShowAll(value => !value)} className="w-full border-t border-line/70 px-5 py-3 text-left text-sm font-semibold text-accent hover:bg-inset/50">
        {showAll ? t('Show fewer') : `${t('Show all')} (${rows.length})`}
      </button>
    )}
  </Surface>;
  if (embedded) return panel;
  return <PhoneFold
    title={t('Next month’s plans needed')}
    note={missed > 0 ? <span className="font-medium text-red-700">{missed} {t(missed === 1 ? 'company has not started its month.' : 'companies have not started their month.')}</span> : rows.length}
    remember="next-month-plans"
  >{panel}</PhoneFold>;
};

export default NextMonthPlansPanel;
