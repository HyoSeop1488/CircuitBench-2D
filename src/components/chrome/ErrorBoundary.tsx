import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null, componentStack: null };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null });
    console.error('[CircuitBench 2D] Unhandled UI runtime error:', error, info.componentStack);
  }

  private handleReset = (): void => {
    try {
      this.props.onReset?.();
    } catch {
      // Ignore reset errors and fall through to clearing boundary state.
    }
    this.setState({ error: null, componentStack: null });
  };

  render(): React.ReactNode {
    const { error, componentStack } = this.state;
    if (!error) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="flex h-full w-full items-center justify-center bg-canvas p-6 text-textPrimary"
        style={{ backgroundColor: '#111113', color: '#F4F4F6' }}
      >
        <div
          className="w-full max-w-xl rounded-chassis border border-structural bg-chassis p-5 shadow-chassis"
          style={{
            backgroundColor: '#1C1B20',
            borderColor: '#363445',
          }}
        >
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-card border border-status-danger/50 bg-status-danger/15 text-status-danger">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-base font-semibold tracking-tight text-textPrimary">
                CircuitBench 2D encountered a runtime error
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-textSecondary">
                The workbench halted safely instead of rendering a blank screen. You can reset to
                the default sandbox or reload the page.
              </p>
            </div>
          </div>

          <div
            className="mt-4 overflow-x-auto rounded-card border border-subtle bg-screen p-3 font-mono-tabular text-[11px] leading-relaxed text-status-danger"
            style={{ backgroundColor: '#0B0B0E', borderColor: '#272633' }}
          >
            <div className="font-semibold">
              {error.name}: {error.message}
            </div>
            {componentStack && (
              <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-[10px] text-textSecondary">
                {componentStack.trim()}
              </pre>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-control border border-structural bg-bezel px-3 py-1.5 text-xs font-medium text-textPrimary transition-colors hover:border-accent-hover"
            >
              Reload Page
            </button>
            <button
              type="button"
              onClick={this.handleReset}
              className="flex items-center gap-1.5 rounded-control border border-accent-hover bg-accent px-3 py-1.5 text-xs font-semibold text-textPrimary transition-colors hover:bg-accent-hover"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Workbench</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
