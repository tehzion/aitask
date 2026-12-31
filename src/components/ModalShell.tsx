import React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/utils';

interface ModalShellProps {
  children: React.ReactNode;
  labelledBy: string;
  describedBy?: string;
  onClose: () => void;
  panelClassName?: string;
  overlayClassName?: string;
  closeOnBackdrop?: boolean;
  onEdit?: () => void;
  /** Stays above dialogs that open after it, whichever finishes loading first. */
  keepOnTop?: boolean;
}

// Backdrop clicks intentionally do NOT close modals by default: forms often hold
// unsaved data, and a stray click on the gray area should not discard it. Pass
// closeOnBackdrop to opt a simple, read-only modal back in.

const focusableSelector = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const modalStack: symbol[] = [];
const keptOnTop = new Set<symbol>();
let previousBodyOverflow = '';
let previousRootAriaHidden: string | null = null;
let rootWasInert = false;

const ModalShell: React.FC<ModalShellProps> = ({
  children,
  labelledBy,
  describedBy,
  onClose,
  panelClassName,
  overlayClassName,
  closeOnBackdrop = false,
  onEdit,
  keepOnTop = false,
}) => {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const tokenRef = React.useRef(Symbol('aitask-modal'));
  const onCloseRef = React.useRef(onClose);
  const [portalNode] = React.useState(() => {
    const node = document.createElement('div');
    node.dataset.aitaskModalPortal = keepOnTop ? 'top' : '';
    return node;
  });

  React.useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useLayoutEffect(() => {
    const token = tokenRef.current;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (modalStack.length === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const root = document.getElementById('root');
      if (root) {
        previousRootAriaHidden = root.getAttribute('aria-hidden');
        rootWasInert = root.hasAttribute('inert');
        root.setAttribute('inert', '');
        root.setAttribute('aria-hidden', 'true');
      }
    }
    const firstOnTop = keepOnTop ? -1 : modalStack.findIndex(item => keptOnTop.has(item));
    if (keepOnTop) keptOnTop.add(token);
    if (firstOnTop >= 0) modalStack.splice(firstOnTop, 0, token);
    else modalStack.push(token);

    const focusTimer = window.setTimeout(() => {
      if (modalStack.at(-1) !== token) return;
      // Coming back from a task puts the keyboard on that task first.
      if (panelRef.current?.contains(document.activeElement)) return;
      const initialTarget = panelRef.current?.querySelector<HTMLElement>('[autofocus], [data-autofocus]')
        ?? panelRef.current?.querySelector<HTMLElement>(focusableSelector);
      (initialTarget ?? panelRef.current)?.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (modalStack.at(-1) !== token) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(focusableSelector))
        .filter(element => (
          !element.hasAttribute('hidden') &&
          element.getAttribute('aria-hidden') !== 'true' &&
          element.getClientRects().length > 0
        ));

      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      const stackIndex = modalStack.lastIndexOf(token);
      if (stackIndex >= 0) modalStack.splice(stackIndex, 1);
      keptOnTop.delete(token);
      if (modalStack.length === 0) {
        document.body.style.overflow = previousBodyOverflow;
        const root = document.getElementById('root');
        if (root) {
          if (!rootWasInert) root.removeAttribute('inert');
          if (previousRootAriaHidden === null) root.removeAttribute('aria-hidden');
          else root.setAttribute('aria-hidden', previousRootAriaHidden);
        }
      }
      window.setTimeout(() => {
        // Return focus only when it was lost with the dialog. If the user has
        // already moved to another control, restoring would pull them back.
        const active = document.activeElement;
        if (active && active !== document.body && active.isConnected) return;
        previouslyFocused?.focus();
      }, 0);
    };
  }, [keepOnTop]);

  React.useLayoutEffect(() => {
    const portalRoot = document.getElementById('i18n-portals') || document.body;
    // The last dialog in the page is the one people see and can use.
    portalRoot.insertBefore(portalNode, keepOnTop ? null : portalRoot.querySelector(':scope > [data-aitask-modal-portal="top"]'));
    return () => portalNode.remove();
  }, [keepOnTop, portalNode]);

  return createPortal(
    <div
      className={cn('fixed inset-0 z-[100] flex items-center justify-center bg-scrim/60 p-3 backdrop-blur-[2px] sm:p-4', overlayClassName)}
      onMouseDown={event => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        onChangeCapture={onEdit}
        onClickCapture={event => {
          // Native fields are covered by onChangeCapture. Legacy modal editors
          // use buttons for draft fields, so treat non-submit buttons as draft
          // edits unless they are clearly Cancel, Close, navigation, or
          // recovery controls; those must not create a false dirty warning.
          const button = event.target instanceof Element ? event.target.closest('button') : null;
          if (!button || button.type === 'submit') return;
          const actionName = `${button.getAttribute('aria-label') || ''} ${button.textContent || ''}`.trim().toLowerCase();
          const isNonDraftAction = button.hasAttribute('data-draft-navigation')
            || /^(?:close|cancel|back|done|add client|new project|manage companies|add service plan|restore draft|discard draft)\b/.test(actionName);
          if (button.hasAttribute('data-draft-control') || !isNonDraftAction) onEdit?.();
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cn(
          'animate-modal-enter flex max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-y-auto overflow-x-hidden overscroll-contain rounded-panel border border-line bg-surface text-ink shadow-float outline-none sm:max-h-[90vh]',
          panelClassName,
        )}
      >
        {children}
      </div>
    </div>,
    portalNode,
  );
};

export default ModalShell;
