import React from 'react';
import { createPortal } from 'react-dom';
import SystemMessage from './SystemMessage';
import { useToastStore, Toast as ToastType } from '../store/useToastStore';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';

const iconMap = {
  success: <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />,
  warning: <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />,
  error: <XCircle className="w-5 h-5 text-red-600 shrink-0" />,
  info: <Info className="w-5 h-5 text-blue-700 shrink-0" />,
};

const bgClasses = {
  success: 'bg-white border border-emerald-100 shadow-emerald-50/40 text-slate-800',
  warning: 'bg-white border border-amber-100 shadow-amber-50/40 text-slate-800',
  error: 'bg-white border border-red-100 shadow-red-50/40 text-slate-800',
  info: 'bg-white border border-blue-100 shadow-blue-50/40 text-slate-800',
};

const ToastItem: React.FC<{ toast: ToastType }> = ({ toast }) => {
  const removeToast = useToastStore((state) => state.removeToast);
  const { t } = useI18n();

  return (
    <div
      role={toast.type === 'error' ? 'alert' : 'status'}
      aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
      className={cn(
        // Clicks pass through the message to the page below (a toast often sits over
        // a dialog's action buttons); only its close button takes the pointer.
        'flex w-full min-w-0 items-center gap-3 rounded-lg p-4 shadow-[0_10px_24px_rgba(15,23,42,0.12)] pointer-events-none animate-fade-in md:w-auto md:min-w-[300px] md:max-w-sm',
        bgClasses[toast.type]
      )}
    >
      <span aria-hidden="true">{iconMap[toast.type]}</span>
      <p className="min-w-0 flex-1 break-words pr-2 text-sm font-semibold leading-5"><SystemMessage message={toast.message} /></p>
      <button
        onClick={() => removeToast(toast.id)}
        data-draft-navigation
        className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center text-slate-400 hover:text-slate-600 p-0.5 rounded-lg hover:bg-slate-100 transition-colors"
        aria-label={t('common.closeNotification')}
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
};

const findFeedbackTarget = () => {
  if (typeof document === 'undefined') return null;
  const dialogs = document.querySelectorAll<HTMLElement>('[data-aitask-modal-portal] [role="dialog"]');
  return dialogs[dialogs.length - 1] || document.getElementById('i18n-portals') || document.body;
};

export const ToastContainer: React.FC = () => {
  const toasts = useToastStore((state) => state.toasts);
  const [target, setTarget] = React.useState<HTMLElement | null>(findFeedbackTarget);
  React.useLayoutEffect(() => {
    const update = () => setTarget(findFeedbackTarget());
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.getElementById('i18n-portals') || document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  if (!target) return null;
  return createPortal(
    // In a dialog it sits above the footer, so the next step stays readable.
    <div className={cn('pointer-events-none fixed left-4 right-4 top-[calc(5rem+env(safe-area-inset-top))] z-[130] flex select-none flex-col items-end gap-2.5 desk:left-auto desk:right-5 desk:top-auto', target.getAttribute('role') === 'dialog' ? 'desk:bottom-24 desk:right-10' : 'desk:bottom-5')}>
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>, target,
  );
};
