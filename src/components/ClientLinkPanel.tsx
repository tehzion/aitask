import '../lib/pageCopy';
import React from 'react';
import type { ClientProfile } from '../types';
import { cancelClientLinks, internationalPhoneDigits, loadClientLinkStatus, type ClientLinkStatus } from '../lib/clientLink';
import { formatLocalizedDate } from '../lib/i18n';
import { msg } from '../lib/messages';
import { formatLocalizedDistanceToNow } from '../lib/relativeTime';
import { shouldUseSecureSupabase } from '../lib/supabaseClient';
import { useStore } from '../store';
import ClientLinkSender from './ClientLinkSender';
import ConfirmDialog from './ConfirmDialog';
import { useI18n } from './I18nProvider';
import { Button, StatusChip, Surface } from './ui';

/** Send, check and cancel a company's private links. PM of the company and super admins only. */
const ClientLinkPanel = ({ client }: { client: ClientProfile }) => {
  const { locale, t } = useI18n();
  const mayManage = useStore(state => state.currentUser?.role === 'Project Manager');
  const enabled = mayManage && shouldUseSecureSupabase();
  const [status, setStatus] = React.useState<ClientLinkStatus | null>(null);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [cancelError, setCancelError] = React.useState('');
  const [senderKey, setSenderKey] = React.useState(0);
  const titleId = React.useId();
  const confirmId = React.useId();
  const request = React.useRef(0);
  const phoneReady = Boolean(internationalPhoneDigits(client.phone));

  const refresh = React.useCallback(async () => {
    const current = ++request.current;
    try {
      const next = await loadClientLinkStatus(client.id);
      if (current === request.current) { setStatus(next); setLoadFailed(false); }
    } catch {
      if (current === request.current) setLoadFailed(true);
    }
  }, [client.id]);

  // A changed phone number cancels links on the server, so check again.
  React.useEffect(() => {
    setStatus(null);
    setSenderKey(value => value + 1);
    if (enabled) void refresh();
    return () => { request.current += 1; };
  }, [enabled, refresh, client.phone]);

  if (!enabled || (!status && !loadFailed)) return null;

  const cancel = async () => {
    setCancelling(true);
    setCancelError('');
    const done = await cancelClientLinks(client.id);
    setCancelling(false);
    if (!done) { setCancelError("The links couldn't be cancelled. Please try again."); return; }
    setConfirming(false);
    setSenderKey(value => value + 1);
    await refresh();
  };

  return (
    <Surface className="p-6" aria-labelledby={titleId} data-testid="client-link-panel">
      <h2 id={titleId} className="calm-eyebrow">{t('Client link')}</h2>
      {loadFailed && !status ? (
        <div className="mt-3 text-sm text-muted">
          <p role="alert">{t("Client links couldn't be loaded.")}</p>
          <Button variant="secondary" className="mt-2" onClick={() => void refresh()}>{t('Try again')}</Button>
        </div>
      ) : status && (
        <>
          <p className="mt-2 text-sm leading-6 text-muted">{t('The client opens it, enters the last 6 digits of their phone number, and can review their work without a password.')}</p>
          {phoneReady
            ? <ClientLinkSender key={senderKey} clientId={client.id} companyName={client.clientName} onCreated={() => void refresh()} className="mt-4" />
            : <p className="mt-3 text-sm font-medium text-ink">{t("Add this company's phone number first. The client uses its last 6 digits to open the link.")}</p>}
          {(status.links.length > 0 || status.signedIn) && (
            <div className="mt-4 border-t border-line pt-3">
              <ul className="space-y-2">
                {status.links.map(link => (
                  <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink">
                    <span>{link.lastUsedAt
                      ? t(msg('clientLink.lastOpened', { time: formatLocalizedDistanceToNow(new Date(link.lastUsedAt), locale) }))
                      : t('Not opened yet')}</span>
                    {link.locked
                      ? <StatusChip tone="red">{t('Locked')}</StatusChip>
                      : <span className="text-xs text-muted">{t(msg('clientLink.worksUntil', { date: formatLocalizedDate(new Date(link.expiresAt), locale) }))}</span>}
                  </li>
                ))}
              </ul>
              <Button variant="ghost" className="mt-2 px-0" onClick={() => { setCancelError(''); setConfirming(true); }}>{t('Cancel links')}</Button>
            </div>
          )}
        </>
      )}
      {confirming && (
        <ConfirmDialog
          labelledBy={confirmId}
          title={t("Cancel this client's links?")}
          description={t('Every link you sent stops working and the client is signed out now. You can send a new link at any time.')}
          confirmLabel={t('Cancel links')}
          cancelLabel={t('Keep links')}
          error={cancelError ? t(cancelError) : undefined}
          busy={cancelling}
          onConfirm={cancel}
          onClose={() => setConfirming(false)}
        />
      )}
    </Surface>
  );
};

export default ClientLinkPanel;
