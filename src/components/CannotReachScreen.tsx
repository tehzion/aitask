import React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { STARTUP_RETRY_DELAYS_MS } from '../lib/startupConnection';
import { useStore } from '../store';
import { useI18n } from './I18nProvider';
import { Button } from './ui';

/**
 * Shown instead of the sign-in page when a signed-in person opens AiTask and
 * the server cannot be reached. It keeps trying, so the page opens by itself.
 */
const CannotReachScreen: React.FC = () => {
  const { t } = useI18n();
  const isTrying = useStore(state => state.backend.isLoading);
  const initializeBackend = useStore(state => state.initializeBackend);
  const attempt = React.useRef(0);

  const tryAgain = React.useCallback(() => {
    if (!useStore.getState().backend.isLoading) void initializeBackend();
  }, [initializeBackend]);

  React.useEffect(() => {
    if (isTrying) return;
    const delay = STARTUP_RETRY_DELAYS_MS[Math.min(attempt.current, STARTUP_RETRY_DELAYS_MS.length - 1)];
    const timer = window.setTimeout(() => { attempt.current += 1; tryAgain(); }, delay);
    return () => window.clearTimeout(timer);
  }, [isTrying, tryAgain]);

  React.useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') tryAgain(); };
    window.addEventListener('online', tryAgain);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', tryAgain);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tryAgain]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 py-10 text-center">
      <WifiOff className="h-8 w-8 text-muted" aria-hidden="true" />
      <h1 className="mt-4 text-xl font-semibold text-ink">{t('shell.cannotReachTitle')}</h1>
      <p className="mt-2 max-w-sm text-sm leading-6 text-muted">{t('shell.cannotReachDescription')}</p>
      <Button className="mt-6 min-w-40" onClick={tryAgain} disabled={isTrying} aria-busy={isTrying}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        {t(isTrying ? 'shell.cannotReachTrying' : 'shell.cannotReachRetry')}
      </Button>
    </main>
  );
};

export default CannotReachScreen;
