'use client';

import React, { useEffect, useRef } from 'react';
import { Progress } from './ui/progress';

interface LoadingScreenProps {
  message?: string;
  statusText?: string;
  progress?: number;
  isReady?: boolean;
  onComplete?: () => void;
}

export function LoadingScreen({
  message = 'Loading your habits',
  statusText,
  progress: targetProgress,
  isReady = false,
  onComplete,
}: LoadingScreenProps) {
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
    if (isReady) {
      onCompleteRef.current?.();
    }
  }, [isReady, onComplete]);

  // When external targetProgress reaches 100, trigger completion
  useEffect(() => {
    if (targetProgress !== undefined && targetProgress >= 100) {
      onCompleteRef.current?.();
    }
  }, [targetProgress]);

  const hasDeterminateProgress = targetProgress !== undefined;
  const roundedPct = hasDeterminateProgress
    ? Math.min(100, Math.max(0, Math.round(targetProgress)))
    : isReady
      ? 100
      : null;

  const isDone = isReady || (roundedPct !== null && roundedPct >= 100);
  const displayMessage = isDone ? 'Ready' : message;
  const displaySubtitle = isDone ? 'Synced' : statusText || 'Preparing your workspace';

  return (
    <main className="min-h-[100dvh] bg-main text-main flex flex-col items-center justify-center p-6">
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center text-center gap-5 w-full max-w-xs"
      >
        <span className="font-serif text-2xl font-semibold tracking-[-0.02em] leading-none text-main">
          Zenith
        </span>

        <div className="w-full space-y-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-main truncate">{displayMessage}</span>
            {roundedPct !== null && (
              <span className="text-xs font-mono tabular-nums text-muted shrink-0">
                {roundedPct}%
              </span>
            )}
          </div>

          {roundedPct !== null ? (
            <Progress
              value={roundedPct}
              max={100}
              size="sm"
              indicatorColor="var(--accent)"
              label={displayMessage}
            />
          ) : (
            <div
              role="progressbar"
              aria-label={displayMessage}
              aria-valuemin={0}
              aria-valuemax={100}
              className="relative w-full h-1.5 overflow-hidden rounded-full bg-subtle"
            >
              <div
                className="h-full w-1/3 rounded-full animate-loading-bar"
                style={{ backgroundColor: 'var(--accent)' }}
              />
            </div>
          )}

          <p className="text-xs text-muted text-left">{displaySubtitle}</p>
        </div>
      </div>
    </main>
  );
}
