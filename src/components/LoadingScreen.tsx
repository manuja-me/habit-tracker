'use client';

import React, { useState, useEffect, useRef } from 'react';
import { ZenithLogo } from './ui/ZenithLogo';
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
  const [simulatedProgress, setSimulatedProgress] = useState(14);
  const [isFinishing, setIsFinishing] = useState(false);

  const isReadyRef = useRef(isReady);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    isReadyRef.current = isReady;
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

  useEffect(() => {
    if (targetProgress !== undefined || isReady) {
      return;
    }

    const startTimestamp = Date.now();

    const interval = setInterval(() => {
      setSimulatedProgress((prev) => {
        const elapsed = Date.now() - startTimestamp;

        if (isReadyRef.current) {
          if (prev >= 100) {
            clearInterval(interval);
            setIsFinishing(true);
            return 100;
          }
          const step = Math.max(3, (100 - prev) * 0.3);
          const next = Math.min(100, Number((prev + step).toFixed(1)));
          if (next >= 100) {
            clearInterval(interval);
            setIsFinishing(true);
          }
          return next;
        }

        // Fail-safe: after 6 seconds, proceed with local cache
        if (elapsed > 6000) {
          if (prev >= 100) {
            clearInterval(interval);
            setIsFinishing(true);
            return 100;
          }
          const step = Math.max(4, (100 - prev) * 0.35);
          const next = Math.min(100, Number((prev + step).toFixed(1)));
          if (next >= 100) {
            clearInterval(interval);
            setIsFinishing(true);
          }
          return next;
        }

        if (prev >= 90) return 90;
        const remaining = 90 - prev;
        const step = Math.max(0.4, remaining * 0.07 + Math.random() * 0.6);
        return Math.min(90, Number((prev + step).toFixed(1)));
      });
    }, 40);

    return () => clearInterval(interval);
  }, [targetProgress, isReady]);

  useEffect(() => {
    if (isFinishing && onComplete) {
      const timer = setTimeout(() => {
        onComplete();
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [isFinishing, onComplete]);

  const currentProgress = targetProgress !== undefined ? targetProgress : simulatedProgress;
  const roundedPct = Math.min(100, Math.max(0, Math.round(currentProgress)));

  const displayMessage = roundedPct >= 100 ? 'Ready' : message;
  const displaySubtitle =
    roundedPct >= 100
      ? isReady
        ? 'Synced'
        : 'Opening local copy'
      : statusText || 'Preparing your workspace';

  return (
    <main className="min-h-[100dvh] bg-main text-main flex flex-col items-center justify-center p-6">
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center text-center gap-5 w-full max-w-xs"
      >
        <div className="flex items-center gap-2.5">
          <ZenithLogo className="w-7 h-7 flex-shrink-0" />
          <span className="font-serif text-xl font-medium tracking-[-0.02em] text-main">
            Zenith
          </span>
        </div>

        <div className="w-full space-y-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-main truncate">
              {displayMessage}
            </span>
            <span className="text-xs font-mono tabular-nums text-muted shrink-0">
              {roundedPct}%
            </span>
          </div>

          <Progress
            value={roundedPct}
            max={100}
            size="sm"
            indicatorColor="var(--accent)"
            label={displayMessage}
          />

          <p className="text-xs text-muted text-left">
            {displaySubtitle}
          </p>
        </div>
      </div>
    </main>
  );
}
