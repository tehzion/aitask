import React from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';

/** One person per line: name, then open, overdue and due-this-week counts. */
const WorkloadLine: React.FC<{ name: string; detail?: string; open: number; overdue: number; dueThisWeek: number; to?: string }> = ({ name, detail, open, overdue, dueThisWeek, to }) => {
  const { t } = useI18n();
  const content = <>
    <span className="min-w-0 flex-1 basis-40">
      <span data-i18n-skip className="block truncate font-semibold text-ink">{name}</span>
      {detail && <span data-i18n-skip className="block truncate text-xs text-muted">{detail}</span>}
    </span>
    <dl className="flex shrink-0 gap-5 text-right sm:gap-8">
      {([['Active tasks', open], ['Overdue', overdue], ['Due this week', dueThisWeek]] as const).map(([label, value]) => (
        <div key={label}><dt className="text-xs text-muted">{t(label)}</dt><dd className={cn('calm-number text-sm font-semibold', label === 'Overdue' && value > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink')}>{value}</dd></div>
      ))}
    </dl>
  </>;
  const className = 'flex min-h-14 flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3';
  return to
    ? <Link to={to} className={cn(className, 'transition-colors hover:bg-inset/65 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40')}>{content}</Link>
    : <div className={className}>{content}</div>;
};

export default WorkloadLine;
