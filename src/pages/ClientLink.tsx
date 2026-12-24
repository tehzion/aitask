import '../lib/pageCopy';
import React from 'react';
import { KeyRound, Link2Off } from 'lucide-react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { LanguageSwitcher, useI18n } from '../components/I18nProvider';
import { Button } from '../components/ui';
import { inputBase } from '../components/uiTokens';
import { CLIENT_LINK_DIGITS, clearClientLinkTab, clientLinkTokenFromHash, lastPhoneDigits } from '../lib/clientLink';
import { msg } from '../lib/messages';
import { notificationRouteToPath } from '../lib/security';
import { cn } from '../lib/utils';
import { useStore } from '../store';

/** Where a client lands from the private link their Project Manager sent. */
const ClientLink: React.FC = () => {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const signIn = useStore(state => state.loginWithClientLink);
  const currentUserId = useStore(state => state.currentUser?.id);
  const isLoading = useStore(state => state.backend.isLoading);
  const [token, setToken] = React.useState(() => clientLinkTokenFromHash(location.hash));
  const [digits, setDigits] = React.useState('');
  const [error, setError] = React.useState<React.ReactNode>(null);
  const [closed, setClosed] = React.useState<'unavailable' | 'locked' | null>(null);
  const [isOpening, setIsOpening] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Keep the secret out of the address bar, history and screenshots. Also
  // covers a second link opened in the same tab.
  React.useEffect(() => {
    if (!location.hash) return;
    const next = clientLinkTokenFromHash(location.hash);
    setToken(next);
    setClosed(null);
    setError(null);
    setDigits('');
    navigate('/client-link', { replace: true });
  }, [location.hash, navigate]);

  if (!token && !location.hash && !isOpening && !isLoading && currentUserId) return <Navigate to="/" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isOpening) return;
    if (digits.length !== CLIENT_LINK_DIGITS) {
      setError(t('Enter the last 6 digits.'));
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setIsOpening(true);
    // Fetch the workspace frame while the link is checked. A failed early download is reported when it opens.
    void import('../components/Layout').catch(() => undefined);
    const result = await signIn(token, digits);
    if (result.ok) {
      navigate(result.taskId ? notificationRouteToPath({ page: 'tasks', entityId: result.taskId }) : '/', { replace: true });
      return;
    }
    setIsOpening(false);
    if (result.ok === false && (result.reason === 'unavailable' || result.reason === 'locked')) {
      setClosed(result.reason);
      return;
    }
    if (result.ok === false && result.reason === 'wrong_digits') {
      setDigits('');
      setError(t(msg('clientLink.wrongDigits', { count: result.attemptsLeft ?? 0 })));
    } else {
      setError(t("We couldn't open your work. Check your connection and try again."));
    }
    inputRef.current?.focus();
  };

  const showForm = Boolean(token) && !closed;
  const Icon = showForm ? KeyRound : Link2Off;
  return (
    <main className="auth-page relative flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 sm:px-6">
      <LanguageSwitcher compact className="fixed right-4 top-4 z-10 rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm hover:bg-slate-100 hover:text-slate-950 focus:ring-blue-500" />
      <section className="auth-card w-full max-w-md px-5 py-8 sm:px-10" aria-labelledby="client-link-title">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-brand text-white">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </div>
        {showForm ? (
          <form className="mt-6 space-y-5" onSubmit={event => void submit(event)} noValidate>
            <div className="text-center">
              <h1 id="client-link-title" className="text-xl font-semibold text-slate-950">{t('Open your work')}</h1>
              <p id="client-link-help" className="mt-2 text-sm leading-6 text-slate-600">{t('Enter the last 6 digits of the phone number your Project Manager has for your company.')}</p>
            </div>
            <div>
              <label htmlFor="client-link-digits" className="block text-sm font-medium text-slate-700">{t('Last 6 digits')}</label>
              <input
                ref={inputRef}
                id="client-link-digits"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={digits}
                disabled={isOpening}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'client-link-error client-link-help' : 'client-link-help'}
                onChange={event => { setDigits(lastPhoneDigits(event.target.value)); setError(null); }}
                className={cn(inputBase, 'mt-2 px-4 py-3 text-center font-mono text-2xl tracking-[0.35em]')}
              />
            </div>
            {error && <p id="client-link-error" className="text-sm font-medium text-red-600" role="alert">{error}</p>}
            <Button type="submit" className="w-full py-3" disabled={isOpening} aria-busy={isOpening}>
              {isOpening ? t('Opening...') : t('Open')}
            </Button>
          </form>
        ) : (
          <div className="py-6 text-center" role={closed ? 'alert' : undefined}>
            <h1 id="client-link-title" className="text-xl font-semibold text-slate-950">
              {closed === 'locked' ? t('This link is locked') : closed ? t('This link no longer works') : t('Open the link you were sent')}
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {closed === 'locked'
                ? t('The digits were wrong too many times. We told your Project Manager. Ask them for a new link.')
                : closed
                  ? t('It has ended or was replaced. Ask your Project Manager for a new link.')
                  : t('Open the private link from your Project Manager again to see your work.')}
            </p>
            {!closed && (
              <button type="button" onClick={() => { clearClientLinkTab(); navigate('/login', { replace: true }); }} className="mt-6 text-sm font-medium text-slate-600 underline underline-offset-4 hover:text-slate-950">
                {t('I have an email and password')}
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  );
};

export default ClientLink;
