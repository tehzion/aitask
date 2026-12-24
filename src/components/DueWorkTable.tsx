import { usePageMemory } from '../hooks/usePageMemory';
import React from 'react';
import { ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Task } from '../types';
import { OUTCOME_LABELS, type DueWorkOutcome } from '../lib/taskReporting';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';
import { cardBase } from './uiTokens';

export interface DueWorkRow {
  id: string;
  name: string;
  items: Array<{ task: Task; outcome: DueWorkOutcome }>;
}

const OUTCOME_ORDER = Object.keys(OUTCOME_LABELS) as DueWorkOutcome[];
const TASK_LIMIT = 50;

/** One row per week or department. The three figures people ask about stay on a
 * phone; opening a row lists the tasks behind it, still-late work first. */
const DueWorkTable: React.FC<{ title: string; firstColumn: string; rows: DueWorkRow[]; skipTranslateNames?: boolean }> = ({ title, firstColumn, rows, skipTranslateNames }) => {
  const { t } = useI18n();
  const [openId, setOpenId] = usePageMemory<string | null>(`due-work-${title}`, null);
  const hasUntracked = rows.some(row => row.items.some(item => item.outcome === 'untracked'));
  const columns: Array<{ label: string; count: (row: DueWorkRow) => number; wide?: boolean; danger?: boolean }> = [
    { label: 'Due', count: row => row.items.length },
    { label: 'On time', count: row => row.items.filter(item => item.outcome === 'onTime').length },
    { label: 'Finished late', count: row => row.items.filter(item => item.outcome === 'late').length, wide: true },
    { label: 'Still late', count: row => row.items.filter(item => item.outcome === 'overdue').length, danger: true },
    { label: 'With reviewers', count: row => row.items.filter(item => item.outcome === 'withReviewer').length, wide: true },
    { label: 'Not due yet', count: row => row.items.filter(item => item.outcome === 'upcoming' || item.outcome === 'open').length, wide: true },
    ...(hasUntracked ? [{ label: 'No finish date', count: (row: DueWorkRow) => row.items.filter(item => item.outcome === 'untracked').length, wide: true }] : []),
  ];
  const cell = 'px-2 py-3 text-right calm-number sm:px-4';

  return (
    <section className={cn(cardBase, 'overflow-hidden')} aria-label={title}>
      <h2 className="px-4 py-4 text-base font-semibold text-ink sm:px-5">{title}</h2>
      <table className="w-full border-t border-line/70 text-left text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th scope="col" className="whitespace-nowrap px-4 py-2 font-semibold sm:px-5">{firstColumn}</th>
            {columns.map(column => <th key={column.label} scope="col" className={cn('whitespace-nowrap px-2 py-2 text-right font-semibold sm:px-4', column.wide && 'hidden md:table-cell')}>{t(column.label)}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {rows.map(row => {
            const open = openId === row.id;
            const items = open ? [...row.items].sort((left, right) => OUTCOME_ORDER.indexOf(left.outcome) - OUTCOME_ORDER.indexOf(right.outcome)) : [];
            return (
              <React.Fragment key={row.id}>
                <tr>
                  <th scope="row" className="px-2 py-1 font-medium text-ink sm:px-3">
                    {row.items.length === 0
                      ? <span data-i18n-skip={skipTranslateNames || undefined} className="flex min-h-11 items-center px-2">{row.name}</span>
                      : <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenId(open ? null : row.id)}
                        className="flex min-h-11 w-full items-center gap-2 rounded-control px-2 text-left hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                      >
                        <span data-i18n-skip={skipTranslateNames || undefined} className="min-w-0">{row.name}</span>
                        <ChevronDown aria-hidden="true" className={cn('h-4 w-4 shrink-0 text-muted transition-transform duration-160 motion-reduce:transition-none', open && 'rotate-180')} />
                      </button>}
                  </th>
                  {columns.map(column => {
                    const value = column.count(row);
                    return <td key={column.label} className={cn(cell, column.wide && 'hidden md:table-cell', column.danger && value > 0 ? 'font-semibold text-red-700 dark:text-red-300' : 'text-ink')}>{value}</td>;
                  })}
                </tr>
                {open && <tr>
                  <td colSpan={columns.length + 1} className="bg-inset/50 px-4 py-2 sm:px-5">
                    <ul className="divide-y divide-line/60">
                      {items.slice(0, TASK_LIMIT).map(({ task, outcome }) => (
                        <li key={task.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                          <Link data-i18n-skip to={`/tasks?taskId=${encodeURIComponent(task.id)}`} className="min-w-0 font-medium text-ink hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">{task.title}</Link>
                          <span className={cn('text-xs', outcome === 'overdue' ? 'font-semibold text-red-700 dark:text-red-300' : 'text-muted')}><span data-i18n-skip>{task.clientName}</span> · {t(OUTCOME_LABELS[outcome])}</span>
                        </li>
                      ))}
                    </ul>
                    {items.length > TASK_LIMIT && <p className="py-2 text-xs text-muted">{t('ui.firstOf', { shown: TASK_LIMIT, total: items.length })}</p>}
                  </td>
                </tr>}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
};

export default DueWorkTable;
