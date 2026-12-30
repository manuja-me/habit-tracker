'use client';

import React from 'react';

export interface ErrorBoundaryFallbackProps {
  error: Error;
  reset: () => void;
}

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  description?: string;
  variant?: 'panel' | 'compact' | 'modal';
  returnLabel?: string;
  onReturn?: () => void;
  onReset?: () => void;
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
  fallback?: React.ReactNode | ((props: ErrorBoundaryFallbackProps) => React.ReactNode);
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
  }

  handleReset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  handleReturn = (): void => {
    this.setState({ error: null });
    this.props.onReturn?.();
  };

  render(): React.ReactNode {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    const {
      fallback,
      title = 'This view could not load',
      description = 'Something unexpected happened while displaying this section. Your habit data is safe.',
      variant = 'panel',
      returnLabel = 'Back to Today',
      onReturn,
    } = this.props;

    if (typeof fallback === 'function') {
      return fallback({ error, reset: this.handleReset });
    }

    if (fallback !== undefined) {
      return fallback;
    }

    if (variant === 'modal') {
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--scrim)' }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="modal-error-title"
            className="w-full max-w-[400px] bg-card border border-main rounded-[12px] p-6 shadow-dialog"
          >
            <h2
              id="modal-error-title"
              className="font-serif text-xl leading-[1.25] tracking-[-0.015em] font-medium text-main"
            >
              {title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-sub">{description}</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button type="button" onClick={this.handleReset} className="btn-primary">
                Try again
              </button>
              {onReturn && (
                <button type="button" onClick={this.handleReturn} className="btn-secondary">
                  {returnLabel}
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (variant === 'compact') {
      return (
        <div role="alert" className="bg-card border border-main rounded-[12px] p-5 space-y-3">
          <h2 className="font-serif text-lg leading-[1.25] tracking-[-0.015em] font-medium text-main">
            {title}
          </h2>
          <p className="text-sm leading-relaxed text-sub">{description}</p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button type="button" onClick={this.handleReset} className="btn-primary">
              Try again
            </button>
            {onReturn && (
              <button type="button" onClick={this.handleReturn} className="btn-secondary">
                {returnLabel}
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-8">
        <div
          role="alert"
          className="w-full max-w-[460px] mx-auto bg-card border border-main rounded-[12px] p-6 sm:p-8"
        >
          <div className="pb-4 border-b border-subtle">
            <span className="font-serif text-lg font-semibold tracking-[-0.02em] leading-none text-main">
              Zenith
            </span>
          </div>

          <div className="pt-5 pb-6">
            <h2 className="font-serif text-2xl leading-[1.2] tracking-[-0.02em] font-medium text-main">
              {title}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-sub">{description}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={this.handleReset} className="btn-primary">
              Try again
            </button>
            {onReturn && (
              <button type="button" onClick={this.handleReturn} className="btn-secondary">
                {returnLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
