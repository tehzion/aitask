import { reportClientError } from '../lib/errorReporting';
import React from 'react';
import { settleBootScreen } from '../lib/bootScreen';
import { isChunkLoadError, recoverFromChunkLoadError } from '../lib/chunkRecovery';
import { hasUnsavedChanges } from '../lib/unsavedChanges';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  label?: string;
  /** Fills only the page area, so the menu stays usable. */
  inPage?: boolean;
  /** Going to another page tries again. */
  resetKey?: string;
}

interface LocalizedErrorBoundaryProps extends ErrorBoundaryProps {
  t: (value: string) => string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class ErrorBoundaryImpl extends React.Component<LocalizedErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: LocalizedErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  componentDidMount() { window.addEventListener('online', this.reopenOnline); }

  componentWillUnmount() { window.removeEventListener('online', this.reopenOnline); }

  componentDidUpdate(previous: LocalizedErrorBoundaryProps) {
    if (this.state.hasError && previous.resetKey !== this.props.resetKey) this.setState({ hasError: false, errorMessage: '' });
  }

  /** A page that could not load without a connection opens by itself when it is back. */
  reopenOnline = () => {
    if (this.state.hasError && isChunkLoadError(this.state.errorMessage) && !hasUnsavedChanges()) window.location.reload();
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: unknown, info?: { componentStack?: string | null }) {
    settleBootScreen();
    const message = error instanceof Error ? error.message : String(error);
    // A newer deploy removed the chunk this tab is trying to load. Reload once
    // into the new bundle instead of stranding the user on the error screen.
    if (isChunkLoadError(message) && recoverFromChunkLoadError()) {
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('aitask:uncaught-render-error', { detail: String(error) }));
    }
    const reported = error instanceof Error && info?.componentStack
      ? Object.assign(new Error(error.message), { name: error.name, stack: `${error.stack || ''}\n--- component stack ---${info.componentStack}` })
      : error;
    reportClientError('render', reported);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    const offline = isChunkLoadError(this.state.errorMessage) && navigator.onLine === false;
    return (
      <div className={cn('flex items-center justify-center px-4 py-10', this.props.inPage ? 'min-h-[60vh]' : 'min-h-screen bg-canvas')}>
        <section
          className="calm-raised w-full max-w-md px-6 py-8 text-center"
          role="alert"
          aria-live="assertive"
        >
          <h1 className="text-xl font-semibold text-ink">{this.props.t(offline ? 'You are offline' : 'errors.unexpected')}</h1>
          <p className="mt-2 text-sm leading-6 text-muted">
            {this.props.t(offline
              ? 'This page needs a connection to open. It opens by itself when you are back online.'
              : 'This page could not be displayed. Reload to try again. Changes that were not saved may need to be re-entered.')}
          </p>
          {/* Both open AiTask again, which cannot work without a connection. */}
          {!offline && <><button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 inline-flex min-h-10 items-center justify-center rounded-control bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand/90"
          >
            {this.props.t('Reload AiTask')}
          </button>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, errorMessage: '' });
              window.history.replaceState(null, '', '/');
              window.location.assign('/');
            }}
            className="mt-3 inline-flex min-h-10 w-full items-center justify-center rounded-control px-4 text-sm font-semibold text-muted transition-colors hover:bg-inset"
          >
            {this.props.t('Go to Dashboard')}
          </button></>}
        </section>
      </div>
    );
  }
}

const ErrorBoundary: React.FC<ErrorBoundaryProps> = props => {
  const { t } = useI18n();
  return <ErrorBoundaryImpl {...props} t={t} />;
};

export default ErrorBoundary;
