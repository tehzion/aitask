import '../lib/pageCopy';
import React from 'react';
import { useSlowWait } from '../hooks/useSlowWait';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';

/**
 * A plain line for a save that is taking long. It offers no retry: the first
 * attempt may still go through, and sending it twice is not safe.
 */
const SlowSaveNotice: React.FC = () => {
  const { t } = useI18n();
  const saving = useStore(state => state.backend.isSaving);
  const slow = useSlowWait(saving);
  return (
    // The live region is always there, so the sentence is read out when it arrives.
    <div role="status" className="pointer-events-none fixed inset-x-4 top-[calc(4.75rem+env(safe-area-inset-top))] z-[120] flex justify-center">
      {slow && (
        <p className="animate-fade-in calm-raised max-w-md px-4 py-3 text-sm font-medium text-ink">
          {t('Still saving. This is taking longer than usual. Please keep this page open.')}
        </p>
      )}
    </div>
  );
};

export default SlowSaveNotice;
