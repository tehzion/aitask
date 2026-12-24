import React from 'react';
import { askToInstall, hasInstallPrompt, isAppleTouchDevice } from '../lib/installApp';
import { useI18n } from './I18nProvider';
import ModalShell from './ModalShell';
import { Button } from './ui';

const APPLE_STEPS = ['Tap the Share button in your browser.', 'Choose "Add to Home Screen".', 'Tap "Add".'];
const ANDROID_STEPS = ['Tap the browser menu (three dots).', 'Choose "Add to Home screen" or "Install app".', 'Confirm to add it.'];

const HomeScreenGuide: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const titleId = React.useId();
  const [canAsk, setCanAsk] = React.useState(hasInstallPrompt);
  const steps = isAppleTouchDevice() ? APPLE_STEPS : ANDROID_STEPS;

  const install = async () => {
    const added = await askToInstall().catch(() => false);
    if (added) onClose();
    else setCanAsk(false);
  };

  return (
    <ModalShell labelledBy={titleId} onClose={onClose} panelClassName="max-w-md">
      <div className="p-5">
        <h2 id={titleId} className="text-lg font-semibold text-ink">{t('Add AiTask to your Home Screen')}</h2>
        <p className="mt-2 text-sm leading-6 text-muted">{t('Open AiTask from its own icon, in a full screen like other apps.')}</p>
        {!canAsk && <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-6 text-ink">
          {steps.map(step => <li key={step}>{t(step)}</li>)}
        </ol>}
        <p className="mt-4 text-sm leading-6 text-muted">{t('Sign in once more when you open it from the icon.')}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{t('Close')}</Button>
          {canAsk && <Button onClick={() => void install()}>{t('Add to Home Screen')}</Button>}
        </div>
      </div>
    </ModalShell>
  );
};

export default HomeScreenGuide;
