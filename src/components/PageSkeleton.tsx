import '../lib/pageCopy';
import React from 'react';
import { useSlowWait } from '../hooks/useSlowWait';
import type { PageKind } from '../lib/pageKind';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';
import { Button } from './ui';
import { cardBase } from './uiTokens';

const range = (count: number) => Array.from({ length: count }, (_, index) => index);

/** One grey block standing in for a line of text, a button or a picture. */
const Block: React.FC<{ className?: string }> = ({ className }) => <div className={cn('rounded-control bg-line/70', className)} />;

/** Matches PageHeader line for line, so the page's own header lands in the same place. */
const Header: React.FC<{ description?: boolean; meta?: boolean; action?: boolean; compact?: boolean; className?: string }> = ({ description = true, meta, action, compact, className }) => (
  <div className={cn('flex flex-col gap-5 border-b border-line/70 lg:flex-row lg:items-end lg:justify-between', compact ? 'pb-4' : 'pb-6', className)}>
    <div className="min-w-0 lg:flex-1">
      <div className="flex h-[34px] items-center sm:h-10"><Block className="h-6 w-44" /></div>
      {description && <div className="mt-1.5 flex h-12 flex-col justify-around sm:h-6"><Block className="h-3 w-full max-w-md" /><Block className="h-3 w-1/2 sm:hidden" /></div>}
      {meta && <div className="mt-3 flex h-4 items-center"><Block className="h-3 w-56" /></div>}
    </div>
    {action && <Block className="h-11 w-36 shrink-0" />}
  </div>
);

const Tabs: React.FC<{ count?: number }> = ({ count = 3 }) => (
  <div className="flex h-[45px] items-center gap-6 border-b border-line/70">{range(count).map(index => <Block key={index} className="h-3.5 w-20" />)}</div>
);

const Metrics: React.FC<{ count: number; className?: string }> = ({ count, className }) => (
  <div className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4', className)}>
    {range(count).map(index => <div key={index} className={cn(cardBase, 'h-[106px] p-5')}><Block className="h-3.5 w-24" /><Block className="mt-4 h-7 w-12" /></div>)}
  </div>
);

const Rows: React.FC<{ count?: number; className?: string }> = ({ count = 5, className }) => (
  <div className={cn(cardBase, 'divide-y divide-line/70 overflow-hidden', className)}>
    {range(count).map(index => (
      <div key={index} className="flex h-[72px] items-center gap-4 px-4 sm:px-5">
        <Block className="h-9 w-9 shrink-0" />
        <div className="min-w-0 flex-1 space-y-2.5"><Block className={cn('h-3.5', index % 2 ? 'w-1/2' : 'w-2/3')} /><Block className="h-3 w-1/3" /></div>
        <Block className="hidden h-6 w-20 shrink-0 sm:block" />
      </div>
    ))}
  </div>
);

const Card: React.FC<{ className?: string; lines?: number }> = ({ className, lines = 2 }) => (
  <div className={cn(cardBase, 'space-y-4 p-5', className)}><Block className="h-4 w-1/3" />{range(lines).map(index => <Block key={index} className={cn('h-3', index % 2 ? 'w-1/2' : 'w-4/5')} />)}</div>
);

/** Stands in for a chart card at the height of the real one. */
export const ChartSkeleton: React.FC = () => (
  <div className={cn(cardBase, 'p-4 sm:p-5')}>
    <Block className="h-4 w-1/3" /><Block className="mt-3 h-3 w-2/3" />
    <div className="mt-5 flex h-64 items-end gap-3">{['h-1/3', 'h-2/3', 'h-1/2', 'h-5/6'].map(height => <Block key={height} className={cn('flex-1', height)} />)}</div>
  </div>
);

const Month: React.FC = () => (
  <div className={cn(cardBase, 'grid grid-cols-7 overflow-hidden')}>
    {range(7).map(index => <div key={`day-${index}`} className="flex h-10 items-center justify-center bg-inset"><Block className="h-3 w-5" /></div>)}
    {range(35).map(index => <div key={index} className="h-16 border-r border-t border-line/70 p-2 lg:h-[153px] lg:p-3"><Block className="mx-auto h-4 w-4 lg:mx-0" /></div>)}
  </div>
);

const withAside = (main: React.ReactNode, aside: React.ReactNode) => (
  <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"><div className="min-w-0 space-y-6">{main}</div><div className="min-w-0 space-y-6">{aside}</div></div>
);

const layouts: Record<PageKind, (portfolio: boolean) => React.ReactNode> = {
  home: () => <><Header /><Metrics count={4} /><Rows count={4} /></>,
  tasks: portfolio => <><Header description={false} meta action className="min-h-[171px] lg:min-h-[137px]" />{portfolio
    ? <><div className={cn(cardBase, 'flex h-20 items-center gap-8 overflow-hidden px-5')}>{range(6).map(index => <Block key={index} className="h-8 w-24 shrink-0" />)}</div>{range(4).map(index => <Card key={index} className="h-28" lines={1} />)}</>
    : <><Block className="h-11 w-full" /><Rows count={7} /></>}</>,
  manage: () => <><Header compact action />{withAside(<><Card className="h-24" lines={1} /><Tabs count={5} /><Block className="h-11 w-full" /><Rows count={4} /></>, <><Card className="h-24" lines={1} /><Card className="h-24" lines={1} /></>)}</>,
  calendar: () => <>
    <div className="flex h-11 items-center justify-between gap-4 lg:h-16"><Block className="h-7 w-44" /><Block className="h-11 w-32" /></div>
    <div className="space-y-3"><Block className="h-11 w-full lg:w-2/3" /><Block className="h-11 w-3/4 lg:hidden" /><div className="flex gap-2">{range(4).map(index => <Block key={index} className="h-11 w-24 rounded-full" />)}</div></div>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"><Month /><Card className="hidden lg:block" lines={3} /></div>
  </>,
  clients: () => <><Header meta action /><div className="flex h-[50px] items-center gap-6 border-y border-line/70">{range(4).map(index => <Block key={index} className="h-3.5 w-16" />)}</div><Rows count={5} /></>,
  client: () => <><Header meta action /><Tabs count={4} />{withAside(<><Card lines={3} /><Rows count={3} /></>, <Card lines={4} />)}</>,
  clientReport: () => <><Header action /><Metrics count={4} /><Card lines={5} /></>,
  projects: () => <><Header meta action className="lg:min-h-[151px]" /><div className="grid gap-px lg:grid-cols-2">{range(4).map(index => <Card key={index} className="h-60" lines={4} />)}</div></>,
  reports: () => <><Header meta action /><Tabs /><Metrics count={8} /><div className="grid gap-6 lg:grid-cols-2"><ChartSkeleton /><ChartSkeleton /></div></>,
  approvals: () => <><Header action /><Card className="h-[152px]" lines={3} /><Tabs count={2} /><Rows count={4} /></>,
  notifications: () => <><Header /><div><div className={cn(cardBase, 'mb-4 flex h-[72px] items-center gap-3 px-4')}><Block className="h-10 w-full max-w-xs" /></div><Rows count={6} /></div></>,
  settings: () => <><Header /><Tabs count={4} /><Card className="h-80" lines={5} /></>,
  help: () => <><Header action /><div className="grid gap-6 lg:grid-cols-2"><Card className="h-64" lines={4} /><Card className="h-64" lines={4} /></div><Card className="h-72" lines={4} /></>,
};

/** Rows for a list inside a page that is already on screen. */
export const ListSkeleton: React.FC<{ count?: number }> = ({ count = 5 }) => (
  <div className="wait-appear"><div className="motion-safe:animate-pulse"><Rows count={count} className="rounded-none bg-transparent shadow-none" /></div></div>
);

/** A dialog on its way. It lets clicks through, so a slow one never traps anybody. */
export const DialogSkeleton: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="wait-appear pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-scrim/60 p-4">
      <p role="status" className="sr-only">{t('Loading…')}</p>
      <div className="w-full max-w-2xl rounded-panel border border-line bg-surface p-6 shadow-float" aria-busy="true">
        <div className="space-y-5 motion-safe:animate-pulse"><Block className="h-6 w-48" />{range(4).map(index => <Block key={index} className="h-11 w-full" />)}<Block className="ml-auto h-11 w-36" /></div>
      </div>
    </div>
  );
};

/**
 * Shown in the content area while a page's code arrives. The menu and header
 * stay where they are. It stays invisible for the first 200 ms, so a quick page
 * change shows no grey flash.
 */
const PageSkeleton: React.FC<{ kind: PageKind; portfolio?: boolean }> = ({ kind, portfolio = false }) => {
  const { t } = useI18n();
  const slow = useSlowWait(true);
  return (
    <div className={cn('relative mx-auto w-full max-w-workspace', (kind === 'tasks' || kind === 'manage') && 'max-w-6xl')} data-page-skeleton={kind}>
      <p role="status" className="sr-only">{t('Loading…')}</p>
      {/* Laid over the grey blocks, so nothing moves when it appears. */}
      <div role="status" className="absolute inset-x-0 top-28 z-10 flex justify-center">
        {slow && (
          <div className="animate-fade-in calm-raised flex flex-wrap items-center justify-center gap-3 px-5 py-3 text-sm font-medium text-ink">
            {t('This is taking longer than usual.')}
            <Button variant="secondary" onClick={() => window.location.reload()}>{t('Reload')}</Button>
          </div>
        )}
      </div>
      <div className="wait-appear" aria-busy="true"><div className="space-y-7 motion-safe:animate-pulse">{layouts[kind](portfolio)}</div></div>
    </div>
  );
};

export default PageSkeleton;
