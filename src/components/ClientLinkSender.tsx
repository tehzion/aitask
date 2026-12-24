import '../lib/pageCopy';
import React from 'react';
import { Check, Copy, MessageCircle } from 'lucide-react';
import type { Task } from '../types';
import { createClientLink, whatsAppUrl, type CreatedClientLink } from '../lib/clientLink';
import { formatLocalizedDate } from '../lib/i18n';
import { msg } from '../lib/messages';
import { useI18n } from './I18nProvider';
import { Button } from './ui';

interface ClientLinkSenderProps {
  clientId: string;
  companyName: string;
  /** Opens this delivery instead of the company's home page. */
  task?: Pick<Task, 'id' | 'title'>;
  onCreated?: () => void;
  className?: string;
}

/**
 * "Send on WhatsApp": makes a private link and opens a ready message to the
 * company's saved number. The link is shown once more here for copying; it is
 * never stored, so a new one is made each time.
 */
const ClientLinkSender: React.FC<ClientLinkSenderProps> = ({ clientId, companyName, task, onCreated, className }) => {
  const { locale, t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [created, setCreated] = React.useState<Extract<CreatedClientLink, { ok: true }> | null>(null);
  const [copied, setCopied] = React.useState(false);

  const message = (link: Extract<CreatedClientLink, { ok: true }>) => {
    const values = { company: companyName, link: link.url, date: formatLocalizedDate(new Date(link.expiresAt), locale) };
    return t(task ? msg('clientLink.deliveryMessage', { ...values, delivery: task.title }) : msg('clientLink.message', values));
  };

  const create = async (open: boolean) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setCopied(false);
    // Opened inside the click, or the browser blocks it as a pop-up.
    const tab = open ? window.open('', '_blank') : null;
    if (tab) tab.opener = null;
    const result = await createClientLink(clientId, task?.id);
    setBusy(false);
    if (result.ok === false) {
      tab?.close();
      setCreated(null);
      setError(t(result.error));
      return;
    }
    setCreated(result);
    onCreated?.();
    if (tab) tab.location.href = whatsAppUrl(result.phone, message(result));
  };

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setCopied(true);
    } catch {
      setError(t('Copying was blocked. Select the link and copy it.'));
    }
  };

  return (
    <div className={className} data-testid="client-link-sender">
      {!created ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void create(true)} disabled={busy} aria-busy={busy}>
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> {busy ? t('Preparing...') : t('Send on WhatsApp')}
          </Button>
          <Button variant="secondary" onClick={() => void create(false)} disabled={busy}>{t('Get link')}</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-muted">{t('Private link')}
            <input readOnly value={created.url} data-i18n-skip onFocus={event => event.currentTarget.select()} className="mt-1 w-full rounded-control border border-field bg-inset px-2.5 py-2 font-mono text-xs text-ink" />
          </label>
          <div className="flex flex-wrap gap-2">
            <a href={whatsAppUrl(created.phone, message(created))} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line px-3 py-2 text-sm font-semibold text-ink hover:bg-inset">
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t('Open WhatsApp')}
            </a>
            <Button variant="secondary" onClick={() => void copy()}>
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />} {copied ? t('Copied') : t('Copy link')}
            </Button>
          </div>
          <p className="text-xs leading-5 text-muted">{t('Copy it now. For safety it is not shown again.')}</p>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-medium text-[rgb(var(--calm-danger))]">{error}</p>}
    </div>
  );
};

export default ClientLinkSender;
