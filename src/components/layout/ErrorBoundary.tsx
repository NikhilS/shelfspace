import {Component, type ErrorInfo, type ReactNode} from 'react';
import {RefreshCcw} from 'lucide-react';
import {Button} from '../ui/button';
import {FallenBookendIllustration} from '../ui/empty-state-illustrations';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  name?: string;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): State {
    return {hasError: true, error};
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    const boundaryName = this.props.name || 'Root Application View';
    console.error(
      `[ErrorBoundary] Caught render error in "${boundaryName}":`,
      error,
      errorInfo,
    );
    try {
      const reportFn =
        typeof window !== 'undefined'
          ? window.__BOOKISH_REPORT_LOG__
          : undefined;
      if (typeof reportFn === 'function') {
        reportFn(
          'error',
          `[ErrorBoundary:${boundaryName}] ${error.message}`,
          error.stack,
          {componentStack: errorInfo.componentStack},
        );
      }
    } catch {
      // Ignore reporting errors
    }
  }

  private readonly handleReset = () => {
    try {
      sessionStorage.removeItem('chunk_retry_reloaded');
    } catch {
      // Ignore storage errors in restricted contexts
    }
    if (this.props.onReset) {
      try {
        this.props.onReset();
      } catch (err) {
        console.error('Error boundary onReset callback failed:', err);
      }
    }
    this.setState({hasError: false, error: null});
  };

  private isOfflineChunkError(): boolean {
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    if (!isOffline) {
      return false;
    }
    const msg = (this.state.error?.message || '').toLowerCase();
    return (
      msg.includes('dynamically imported module') ||
      msg.includes('importing a module script') ||
      msg.includes('failed to fetch') ||
      msg.includes('load failed') ||
      msg.includes('chunk')
    );
  }

  private readonly handleFullReload = () => {
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      // Never wipe SW or CacheStorage while offline — that would brick the PWA until reconnect
      if (window.history.length > 1) {
        window.history.back();
        return;
      }
      this.handleReset();
      return;
    }
    try {
      sessionStorage.removeItem('chunk_retry_reloaded');
      const hardReset =
        typeof window !== 'undefined'
          ? window.__BOOKISH_HARD_RESET__
          : undefined;
      if (typeof hardReset === 'function') {
        hardReset();
        return;
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
    window.location.reload();
  };

  override render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      const offlineChunk = this.isOfflineChunkError();
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;

      return (
        <div className="flex flex-col items-center justify-center min-h-[60vh] w-full p-8 text-center bg-surface rounded-xl border border-outline-variant/60 my-8 architectural-shadow">
          <FallenBookendIllustration className="w-20 h-16 mb-4" />
          <h2 className="font-display text-2xl font-semibold text-primary mb-2">
            {offlineChunk
              ? 'Not Available Offline Yet'
              : 'Something went wrong'}
          </h2>
          <p className="font-sans text-sm text-on-surface-variant max-w-md mb-6 leading-relaxed">
            {offlineChunk ? (
              "This view hasn't been saved to your device yet. Reconnect once to open and cache it for offline browsing."
            ) : (
              <>
                {this.props.name
                  ? `The ${this.props.name} failed to render.`
                  : 'An unexpected error occurred while rendering this part of the application.'}{' '}
                {this.state.error?.message ? (
                  <span className="block mt-3 font-mono text-xs text-error bg-error/5 border border-error/15 p-3 rounded-lg text-left break-words">
                    Ref: {this.state.error.message.substring(0, 240)}
                  </span>
                ) : (
                  'We have been notified and are looking into it.'
                )}
              </>
            )}
          </p>
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <Button
              onClick={this.handleReset}
              className="flex items-center gap-2 rounded-lg"
            >
              <RefreshCcw size={16} />
              Try Again
            </Button>
            <Button
              onClick={this.handleFullReload}
              variant="outline"
              className="flex items-center gap-2 rounded-lg"
            >
              <RefreshCcw size={16} />
              {isOffline ? 'Go Back' : 'Reload Page'}
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
