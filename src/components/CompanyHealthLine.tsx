import '../lib/pageCopy';
import React from 'react';
import type { CompanyHealth } from '../lib/companyHealth';
import { planStatusLabel } from '../lib/serviceStatusLabels';
import type { ClientServicePlan } from '../types';
import { useI18n } from './I18nProvider';
import { ProgressBar, StatusChip } from './ui';

/** One company at a glance: this month's progress, then only what needs attention. */
const CompanyHealthLine: React.FC<{ health: CompanyHealth; planStatus?: ClientServicePlan['status'] }> = ({ health, planStatus }) => {
  const { t } = useI18n();
  const planNote = planStatus && planStatus !== 'Active' ? `${t('Plan')}: ${t(planStatusLabel(planStatus))}` : '';
  return (
    <div className="space-y-2" data-testid="company-health">
      {health.total > 0
        ? <div className="max-w-xs"><p className="text-sm font-semibold text-ink">{t('clientPortal.doneOf', { done: health.done, total: health.total })}</p><ProgressBar className="mt-1.5" value={health.done} max={health.total} label={t('Month progress')} hideLabel /></div>
        : <p className="text-sm text-muted">{t(health.notStarted ? 'This month is not started yet' : planStatus ? 'No month running' : 'No plan')}</p>}
      {(planNote || health.late > 0 || health.unpaid > 0) && <div className="flex flex-wrap gap-2">
        {planNote && <StatusChip tone="slate">{planNote}</StatusChip>}
        {health.late > 0 && <StatusChip tone="red">{t('company.late', { count: health.late })}</StatusChip>}
        {health.unpaid > 0 && <StatusChip tone="amber">{t(health.unpaid === 1 ? 'company.unpaidOne' : 'company.unpaid', { count: health.unpaid })}</StatusChip>}
      </div>}
    </div>
  );
};

export default CompanyHealthLine;
