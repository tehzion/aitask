import React from 'react';
import '../lib/pageCopy';
import type { ReviewHolder } from '../lib/reviewHolders';
import { useI18n } from './I18nProvider';
import { Surface } from './ui';

/** Boss view of who is holding internal reviews and how long they have waited. */
const ReviewHoldersPanel: React.FC<{ holders: ReviewHolder[] }> = ({ holders }) => {
  const { t } = useI18n();
  return (
    <Surface as="section" aria-labelledby="review-holders-title" className="overflow-hidden">
      <div className="border-b border-line/70 px-5 py-4">
        <h2 id="review-holders-title" className="text-base font-semibold text-ink">{t('Who is holding reviews')}</h2>
        <p className="mt-1 text-sm text-muted">{t('Internal reviews waiting now, by the people who can approve them.')}</p>
      </div>
      {holders.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted">{t('No internal reviews are waiting.')}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="bg-inset/60 text-xs text-muted">
            <tr>
              <th scope="col" className="px-5 py-2 font-semibold">{t('Reviewer')}</th>
              <th scope="col" className="px-3 py-2 text-center font-semibold">{t('Waiting')}</th>
              <th scope="col" className="px-3 py-2 text-center font-semibold">{t('Typical wait')}</th>
              <th scope="col" className="px-3 py-2 text-center font-semibold">{t('Oldest')}</th>
              <th scope="col" className="px-5 py-2 text-right font-semibold">{t('7+ days')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60">
            {holders.map(holder => (
              <tr key={holder.reviewer?.id || 'none'}>
                <td className="px-5 py-2.5 font-medium text-ink">
                  {holder.reviewer
                    ? <span data-i18n-skip>{holder.reviewer.name}</span>
                    : <span className="text-amber-700">{t('No reviewer set up')}</span>}
                </td>
                <td className="px-3 py-2.5 text-center calm-number">{holder.waiting}</td>
                <td className="px-3 py-2.5 text-center calm-number">{t('ui.daysShort', { count: holder.medianDays })}</td>
                <td className={`px-3 py-2.5 text-center calm-number ${holder.oldestDays > 7 ? 'font-semibold text-red-700' : ''}`}>{t('ui.daysShort', { count: holder.oldestDays })}</td>
                <td className={`px-5 py-2.5 text-right calm-number ${holder.stale > 0 ? 'font-semibold text-red-700' : 'text-muted'}`}>{holder.stale}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Surface>
  );
};

export default ReviewHoldersPanel;
