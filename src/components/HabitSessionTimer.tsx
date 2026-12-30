'use client';

import React, { useEffect, useState } from 'react';
import { Pause, Play, X } from 'lucide-react';
import type { Habit } from '../lib/types';
import {
  formatTimerClock,
  formatTimerDeltaLabel,
  getSessionElapsedMs,
  getTimedUnitKind,
  type TimerDisplayState,
  type TimerSession,
} from '../lib/utils/session-timer';
import { Progress } from './ui/progress';
import { PopoverDialog } from './ui/PopoverDialog';
import type { FocusTarget } from './ui/focusManagement';

export function useLiveTimerElapsedMs(session: TimerSession | null | undefined): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const isRunning = session?.status === 'running';

  useEffect(() => {
    if (!isRunning) return;

    const syncNow = () => {
      setNowMs(Date.now());
    };

    const initialSync = window.setTimeout(syncNow, 0);
    const intervalId = window.setInterval(syncNow, 250);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', syncNow);

    return () => {
      window.clearTimeout(initialSync);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', syncNow);
    };
  }, [isRunning]);

  if (!session) return 0;
  return getSessionElapsedMs(session, nowMs);
}

interface HabitSessionTimerPillProps {
  habit: Habit;
  session: TimerSession | null;
  display: TimerDisplayState;
  isPopoverOpen: boolean;
  popoverId: string;
  onClick: (e: React.MouseEvent) => void;
  ref?: React.Ref<HTMLButtonElement>;
}

export function HabitSessionTimerPill({
  habit,
  session,
  display,
  isPopoverOpen,
  popoverId,
  onClick,
  ref,
}: HabitSessionTimerPillProps) {
  const isRunning = session?.status === 'running';
  const isPaused = session?.status === 'paused';
  const formattedClock = formatTimerClock(display.displaySeconds, display.isCountingUp);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-expanded={isPopoverOpen}
      aria-controls={popoverId}
      aria-label={
        isRunning
          ? `${habit.title} timer running: ${formattedClock}. Toggle focus timer controls`
          : isPaused
            ? `${habit.title} timer paused at ${formattedClock}. Toggle focus timer controls`
            : `Start focus timer for ${habit.title}`
      }
      className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-[8px] inline-flex items-center justify-center gap-1.5 transition-colors touch-manipulation shrink-0 ${
        isRunning
          ? 'bg-accent text-(--accent-fg) hover:bg-(--accent-hover) font-mono text-xs sm:text-[13px] font-medium tabular-nums'
          : isPaused
            ? 'border border-accent-soft bg-accent-soft text-accent hover:border-accent font-mono text-xs sm:text-[13px] font-medium tabular-nums'
            : 'border border-main bg-subtle/75 text-sub hover:border-strong hover:text-main hover:bg-subtle text-xs font-medium'
      }`}
    >
      {isRunning ? (
        <>
          <Pause className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{formattedClock}</span>
        </>
      ) : isPaused ? (
        <>
          <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{formattedClock}</span>
        </>
      ) : (
        <>
          <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Timer</span>
        </>
      )}
    </button>
  );
}

interface HabitFocusTimerPopoverProps {
  habit: Habit;
  session: TimerSession | null;
  display: TimerDisplayState;
  isCompleted: boolean;
  popoverId: string;
  isOpen?: boolean;
  returnFocusTo?: FocusTarget;
  ignoreOutsideRefs?: readonly FocusTarget[];
  onStartOrResume: () => void;
  onPause: () => void;
  onReset: () => void;
  onFinishAndLog: () => void;
  onClose: () => void;
}

export function HabitFocusTimerPopover({
  habit,
  session,
  display,
  isCompleted,
  popoverId,
  isOpen = true,
  returnFocusTo,
  ignoreOutsideRefs,
  onStartOrResume,
  onPause,
  onReset,
  onFinishAndLog,
  onClose,
}: HabitFocusTimerPopoverProps) {
  const unitKind = session?.unitKind ?? getTimedUnitKind(habit.target_unit) ?? 'minutes';
  const isRunning = session?.status === 'running';
  const isPaused = session?.status === 'paused';
  const formattedClock = formatTimerClock(display.displaySeconds, display.isCountingUp);
  const canCommit = display.pendingDelta > 0;
  const headingId = `${popoverId}-heading`;

  const statusSubtitle = !session
    ? display.isCountingUp
      ? 'Ready to time bonus session'
      : 'Ready to start'
    : display.isCountingUp
      ? isRunning
        ? 'Goal reached · counting up'
        : 'Paused · overtime elapsed'
      : isRunning
        ? 'Time remaining'
        : 'Paused · time remaining';

  const primaryToggleLabel = isRunning ? 'Pause' : isPaused ? 'Resume' : 'Start';

  return (
    <PopoverDialog
      isOpen={isOpen}
      onClose={onClose}
      id={popoverId}
      aria-labelledby={headingId}
      returnFocusTo={returnFocusTo}
      ignoreOutsideRefs={ignoreOutsideRefs}
      onClick={(e) => e.stopPropagation()}
      className="mt-3 ml-auto w-full sm:w-80 rounded-[10px] border border-main bg-subtle/45 p-4"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-subtle">
        <h3 id={headingId} className="text-sm font-medium text-main truncate">
          {habit.title}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close timer for ${habit.title}`}
          className="flex h-11 w-11 sm:h-8 sm:w-8 min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors touch-manipulation"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Center Clock Readout */}
      <div className="py-5 text-center">
        <div
          className="font-mono text-2xl font-medium text-main tabular-nums tracking-tight"
          aria-live="off"
        >
          {formattedClock}
        </div>
        <p className="text-xs text-sub mt-1">{statusSubtitle}</p>
      </div>

      {/* Progress Bar */}
      <div className="mb-4">
        <Progress
          value={display.progressSeconds}
          max={display.targetSeconds}
          size="sm"
          label={`${habit.title} session progress`}
          indicatorColor={
            isCompleted || display.progressPercent >= 100 ? 'var(--positive)' : 'var(--accent)'
          }
        />
      </div>

      {/* Action Buttons */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={isRunning ? onPause : onStartOrResume}
          className="btn-secondary flex-1 min-h-[44px] px-3 py-2 text-xs sm:text-sm"
        >
          {primaryToggleLabel}
        </button>
        <button
          type="button"
          disabled={!canCommit}
          onClick={onFinishAndLog}
          className="btn-primary flex-[1.5] min-h-[44px] px-3 py-2 text-xs sm:text-sm whitespace-nowrap"
        >
          {canCommit
            ? `Finish & log (${formatTimerDeltaLabel(display.pendingDelta, unitKind)})`
            : 'Finish & log'}
        </button>
      </div>

      {/* Reset Action */}
      <div className="mt-2 text-center">
        <button
          type="button"
          disabled={!session}
          onClick={onReset}
          className="inline-flex items-center justify-center min-h-[44px] sm:min-h-[34px] px-3 rounded-[8px] text-xs font-medium text-sub hover:text-main hover:bg-subtle disabled:opacity-40 transition-colors touch-manipulation"
        >
          Reset
        </button>
      </div>
    </PopoverDialog>
  );
}
