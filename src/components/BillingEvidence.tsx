import React from 'react';
import { bucket } from '../lib/billingEvidence';
import { supabase } from '../lib/supabaseClient';
import { useI18n } from './I18nProvider';
import { captureWorkspaceSession, isWorkspaceSessionCurrent } from '../lib/workspaceSession';

export function BillingEvidence({path}: {path: string}) {
  const {t} = useI18n();
  const [failed,setFailed] = React.useState(false);
  return <><button type="button" className="min-h-10 text-accent underline" onClick={async () => {
    const session = captureWorkspaceSession();
    setFailed(false);
    const {data,error} = await supabase.storage.from(bucket).download(path);
    if (!isWorkspaceSessionCurrent(session)) return;
    if (error || !data) return setFailed(true);
    const a = document.createElement('a');
    a.download = path.split('/').pop() || 'document';
    a.href = URL.createObjectURL(data);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href),30000);
  }}>{t('Download evidence')}</button>{failed && <span role="alert">{t('Download failed')}</span>}</>;
}
