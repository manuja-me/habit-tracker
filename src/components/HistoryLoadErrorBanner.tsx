'use client';

import { AlertCircle, RotateCw } from 'lucide-react';

interface HistoryLoadErrorBannerProps {
  message: string;
  isRetrying: boolean;
  onRetry: () => void;
}

export function HistoryLoadErrorBanner({
  message,
  isRetrying,
  onRetry,
}: HistoryLoadErrorBannerProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-xs sm:text-sm text-destructive"
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="min-w-0 leading-snug">{message}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        disabled={isRetrying}
        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-[8px] border border-destructive/40 bg-card text-xs font-medium text-destructive hover:bg-subtle transition-colors disabled:opacity-60 shrink-0 touch-manipulation cursor-pointer disabled:cursor-not-allowed"
      >
        <RotateCw
          className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <span>{isRetrying ? 'Retrying...' : 'Retry'}</span>
      </button>
    </div>
  );
}
