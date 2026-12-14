import '../lib/pageCopy';
import React from 'react';
import { useStore } from '../store';
import { snapshotWorkflow } from '../lib/serviceManagement';
import type { ServiceItem } from '../types';
import { useI18n } from './I18nProvider';
import { inputBase } from './uiTokens';

/** Name, platforms, unit, quantity, price and task workflow of one service. */
const ServiceItemFields: React.FC<{
  item: ServiceItem;
  disabled?: boolean;
  onChange: (patch: Partial<ServiceItem>) => void;
}> = ({ item, disabled, onChange }) => {
  const { t } = useI18n();
  const templates = useStore(state => state.serviceWorkflowTemplates);
  const field = `${inputBase} mt-1.5`;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm font-medium text-ink">{t('Service name')}
        <input required maxLength={160} data-i18n-skip disabled={disabled} className={field} value={item.name} onChange={event => onChange({ name: event.target.value })} />
      </label>
      <label className="block text-sm font-medium text-ink">{t('Platforms')}
        <input data-i18n-skip disabled={disabled} className={field} value={item.platforms.join(', ')} onChange={event => onChange({ platforms: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })} />
        <span className="mt-1 block text-xs font-normal text-muted">{t('Separate platforms with commas.')}</span>
      </label>
      <label className="block text-sm font-medium text-ink">{t('Unit')}
        <input required maxLength={80} data-i18n-skip disabled={disabled} className={field} value={item.unit} onChange={event => onChange({ unit: event.target.value })} />
      </label>
      <label className="block text-sm font-medium text-ink">{t('Quantity')}
        <input required type="number" min={1} max={400} step={1} inputMode="numeric" disabled={disabled} className={field} value={item.quantity || ''} onChange={event => onChange({ quantity: Number(event.target.value) })} />
      </label>
      <label className="block text-sm font-medium text-ink">{t('Unit price (MYR)')}
        <input required type="number" min="0" step="0.01" inputMode="decimal" disabled={disabled} className={field} value={item.unitPriceMinor / 100} onChange={event => onChange({ unitPriceMinor: Math.round(Number(event.target.value) * 100) })} />
      </label>
      <label className="block text-sm font-medium text-ink">{t('Task workflow')}
        <select disabled={disabled} className={field} value={item.workflow?.templateId || ''} onChange={event => {
          const template = templates.find(value => value.id === event.target.value);
          onChange({ workflow: template ? snapshotWorkflow(template) : undefined });
        }}>
          <option value="">{t('No task workflow')}</option>
          {item.workflow && !templates.some(value => value.id === item.workflow!.templateId && value.isActive) && <option value={item.workflow.templateId} data-i18n-skip>{item.workflow.name}</option>}
          {templates.filter(value => value.isActive).map(template => <option key={template.id} value={template.id} data-i18n-skip>{template.name} · {t('rev')} {template.revision}</option>)}
        </select>
      </label>
    </div>
  );
};

export default ServiceItemFields;
