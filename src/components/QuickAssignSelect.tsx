import React from 'react';
import type { Task } from '../types';
import type { QuickAssign } from '../hooks/useQuickAssign';
import type { AssigneeWorkload } from '../hooks/useAssigneeWorkload';
import { assigneeLabelWithLoad } from '../lib/staffWorkload';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';

/** "Assign to…" for an HOD: choosing a name hands the task over, with each person's load beside it. */
const QuickAssignSelect: React.FC<{ task: Task; quickAssign: QuickAssign; workload?: AssigneeWorkload; className?: string }> = ({ task, quickAssign, workload, className }) => {
  const { t } = useI18n();
  return (
    <select
      aria-label={`${t('Assign to…')}: ${task.title}`}
      value=""
      disabled={quickAssign.busy}
      onChange={event => { if (event.target.value) void quickAssign.assign(event.target.value); }}
      className={cn('min-h-9 min-w-0 flex-1 rounded-control border border-line bg-surface px-2.5 text-sm font-medium text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-60', className)}
    >
      <option value="">{quickAssign.busy ? t('Saving…') : t('Assign to…')}</option>
      {quickAssign.options.map(member => <option key={member.id} value={member.id} data-i18n-skip>{assigneeLabelWithLoad(member.name, workload?.get(member.id), count => t('ui.openCount', { count }), count => t('ui.overdueCount', { count }))}</option>)}
    </select>
  );
};

export default QuickAssignSelect;
