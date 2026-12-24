import '../lib/pageCopy';
import React from 'react';
import { useSlowWait } from '../hooks/useSlowWait';
import { useI18n } from './I18nProvider';

/**
 * File storage does not report how much has been sent, so this shows that the
 * upload is running and never a percentage.
 */
const UploadProgress: React.FC<{ label: string; showLabel?: boolean }> = ({ label, showLabel = false }) => {
  const { t } = useI18n();
  const slow = useSlowWait(true);
  return (
    <div className="space-y-2">
      <div className="wait-bar" role="progressbar" aria-label={label} aria-valuetext={label} />
      <p role="status" className="text-sm text-muted">
        {slow ? t('Still uploading. Large files can take a few minutes. Please keep this page open.') : showLabel && label}
      </p>
    </div>
  );
};

export default UploadProgress;
