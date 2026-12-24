import React from 'react';
import { Link } from 'react-router-dom';
import '../lib/pageCopy';
import type { ReadyDelivery } from '../lib/readyToDeliver';
import MarkDelivered from './MarkDelivered';
import { useI18n } from './I18nProvider';
import { Surface } from './ui';
import PhoneFold from './PhoneFold';

/**
 * Finished deliverables the PM still has to hand to the client, oldest first.
 * It can be marked delivered here; the title opens the company for the details.
 */
const ReadyToDeliverPanel: React.FC<{ items: ReadyDelivery[]; canDeliver: boolean; limit?: number; open?: boolean }> = ({ items, canDeliver, limit = 6, open }) => {
  const { t } = useI18n();
  if (items.length === 0) return null;
  return (
    <PhoneFold title={t('Ready to deliver')} note={items.length} open={open} remember="ready-to-deliver">
    <Surface as="section" id="ready-to-deliver" aria-labelledby="ready-to-deliver-title" className="scroll-mt-24 p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-3 max-sm:sr-only">
        <h2 id="ready-to-deliver-title" className="text-sm font-semibold text-ink">{t('Ready to deliver')}</h2>
        <span className="text-xs text-muted">{t('ui.readyToDeliverCount', { count: items.length })}</span>
      </div>
      <p className="mt-0.5 text-xs text-muted">{t('Finished work. Mark it delivered once the client has it.')}</p>
      <ul className="mt-3 divide-y divide-line/60">
        {items.slice(0, limit).map(({ deliverable, waitingDays }) => (
          <li key={deliverable.id} className="flex flex-wrap items-center gap-x-3 sm:flex-nowrap">
            <Link
              to={`/clients/${encodeURIComponent(deliverable.clientId)}`}
              className="flex min-h-11 min-w-0 flex-1 basis-48 items-center justify-between gap-3 rounded-control py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
            >
              <span className="min-w-0">
                <span data-i18n-skip className="block truncate font-medium text-ink">{deliverable.title}</span>
                <span data-i18n-skip className="block truncate text-xs text-muted">{deliverable.clientName}</span>
              </span>
              <span className={`shrink-0 text-xs font-medium ${waitingDays >= 3 ? 'text-amber-700' : 'text-muted'}`}>
                {waitingDays === 0 ? t('Ready today') : t('ui.readyForDays', { count: waitingDays })}
              </span>
            </Link>
            {canDeliver && <MarkDelivered deliverableId={deliverable.id} title={deliverable.title || deliverable.clientName} />}
          </li>
        ))}
      </ul>
      {items.length > limit && <p className="mt-2 text-xs text-muted">{t('ui.showingOldest', { count: limit })}</p>}
    </Surface>
    </PhoneFold>
  );
};

export default ReadyToDeliverPanel;
