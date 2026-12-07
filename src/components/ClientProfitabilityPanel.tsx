import React from 'react';
import { Link } from 'react-router-dom';
import '../lib/pageCopy';
import type { ClientProfitabilityRow } from '../lib/clientProfitability';
import { formatMoney } from '../lib/serviceManagement';
import { useI18n } from './I18nProvider';
import { Surface } from './ui';

/** Boss view: this month's contract value per company against sized work hours. */
const ClientProfitabilityPanel: React.FC<{ rows: ClientProfitabilityRow[] }> = ({ rows }) => {
  const { locale, t } = useI18n();
  return (
    <Surface as="section" aria-labelledby="client-profitability-title" className="overflow-hidden">
      <div className="border-b border-line/70 px-5 py-4">
        <h2 id="client-profitability-title" className="text-base font-semibold text-ink">{t('Value against effort')}</h2>
        <p className="mt-1 text-sm text-muted">{t("This month's contract value per company against estimated work hours. Lowest return first. Hours come from task sizes, so size tasks to make this accurate.")}</p>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted">{t('No published monthly plans with a price this month.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="bg-inset/60 text-xs text-muted">
              <tr>
                <th scope="col" className="px-5 py-2 font-semibold">{t('Company')}</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">{t('This month')}</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Est. hours')}</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">{t('Per hour')}</th>
                <th scope="col" className="px-5 py-2 text-right font-semibold">{t('Not sized')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {rows.map(row => (
                <tr key={row.clientId}>
                  <td className="px-5 py-2.5 font-medium text-ink">
                    <Link data-i18n-skip to={`/clients/${encodeURIComponent(row.clientId)}`} className="hover:underline">{row.clientName}</Link>
                  </td>
                  <td className="px-3 py-2.5 text-right calm-number">{formatMoney(row.valueMinor, 'MYR', locale)}</td>
                  <td className="px-3 py-2.5 text-right calm-number">{row.hours}</td>
                  <td className="px-3 py-2.5 text-right calm-number">{row.valuePerHourMinor === null ? '–' : formatMoney(row.valuePerHourMinor, 'MYR', locale)}</td>
                  <td className={`px-5 py-2.5 text-right calm-number ${row.unsizedTasks > 0 ? 'text-amber-700' : 'text-muted'}`}>{row.unsizedTasks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Surface>
  );
};

export default ClientProfitabilityPanel;
