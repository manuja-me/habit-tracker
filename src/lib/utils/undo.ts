import type { Habit, HabitLog, HabitLogStatus } from '../types';
import { getHabitCreatedDateString, getTodayDateString } from './date';
import { isHabitSkipped } from './habit-input';

export const UNDO_TOAST_DURATION_MS = 6000;

export interface UndoToastEntry {
  id: number;
  message: string;
  undo: () => void;
}

export interface HabitLogUndoSnapshot {
  completed: boolean;
  value: number;
  status: HabitLogStatus;
}

export interface HabitToggleUndoInput {
  habit: Habit;
  dateStr: string;
  priorLog?: HabitLog;
  completed?: boolean;
  value?: number;
  status?: HabitLogStatus;
  todayStr?: string;
}

/**
 * Captures the state to pass back to raw `toggleHabit` when undoing a log mutation.
 * When no prior log exists, falls back to the default state from `habit-input.ts`:
 * - Quit (`dont`) habits default to clean (`completed: true, value: 0, status: 'completed'`).
 * - Build (`do`) habits default to incomplete (`completed: false, value: 0, status: 'incomplete'`).
 */
export function getHabitLogUndoSnapshot(habit: Habit, priorLog?: HabitLog): HabitLogUndoSnapshot {
  if (priorLog) {
    const status: HabitLogStatus =
      priorLog.status ?? (priorLog.completed ? 'completed' : 'incomplete');
    return {
      completed: status === 'skipped' ? false : priorLog.completed,
      value: status === 'skipped' ? 0 : priorLog.value,
      status,
    };
  }

  if (habit.nature === 'dont') {
    return {
      completed: true,
      value: 0,
      status: 'completed',
    };
  }

  return {
    completed: false,
    value: 0,
    status: 'incomplete',
  };
}

/**
 * Returns false when `store.ts` would ignore the skip mutation due to date bounds.
 */
export function isHabitLogMutationAllowed(
  habit: Habit,
  dateStr: string,
  status?: HabitLogStatus,
  todayStr: string = getTodayDateString()
): boolean {
  if (status !== 'skipped') return true;
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  return dateStr <= todayStr && dateStr >= createdDateStr;
}

export function formatArchiveUndoMessage(habitTitle: string): string {
  return `Archived "${habitTitle}"`;
}

export function formatHabitToggleUndoMessage({
  habit,
  priorLog,
  completed,
  value,
  status,
}: Omit<HabitToggleUndoInput, 'dateStr' | 'todayStr'>): string {
  const isSkippedNext = status === 'skipped';
  const wasSkipped = isHabitSkipped(priorLog);

  if (isSkippedNext) {
    return `Skipped "${habit.title}"`;
  }

  if (wasSkipped) {
    return `Unskipped "${habit.title}"`;
  }

  const nextCompleted = completed ?? !priorLog?.completed;

  if (habit.nature === 'dont') {
    if (!nextCompleted) {
      return `Logged slip-up for "${habit.title}"`;
    }
    return `Marked "${habit.title}" clean`;
  }

  if (habit.type === 'number' && value !== undefined) {
    if (nextCompleted) {
      return `Completed "${habit.title}"`;
    }
    if (value > 0) {
      return `Updated "${habit.title}" (${value}/${habit.target_value})`;
    }
    return `Marked "${habit.title}" incomplete`;
  }

  return nextCompleted ? `Completed "${habit.title}"` : `Marked "${habit.title}" incomplete`;
}

export interface UndoTimerDeps {
  setTimeoutFn?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  nowFn?: () => number;
}

export interface UndoAutoDismissController {
  start: (paused?: boolean) => void;
  pause: () => void;
  resume: () => void;
  clear: () => void;
  getRemainingMs: () => number;
  isPaused: () => boolean;
}

export function createUndoAutoDismissController(
  onDismiss: () => void,
  durationMs: number = UNDO_TOAST_DURATION_MS,
  deps: UndoTimerDeps = {}
): UndoAutoDismissController {
  const setTimeoutFn = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimeoutFn = deps.clearTimeoutFn ?? ((id) => clearTimeout(id));
  const nowFn = deps.nowFn ?? (() => Date.now());

  let timerId: ReturnType<typeof setTimeout> | null = null;
  let remainingMs = durationMs;
  let startedAt: number | null = null;
  let paused = false;
  let active = false;

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
  };

  const schedule = () => {
    clearTimer();
    if (!active || paused) return;
    const delay = Math.max(0, remainingMs);
    startedAt = nowFn();
    timerId = setTimeoutFn(() => {
      timerId = null;
      startedAt = null;
      active = false;
      remainingMs = 0;
      onDismiss();
    }, delay);
  };

  return {
    start(initialPaused = false) {
      clearTimer();
      active = true;
      paused = initialPaused;
      remainingMs = durationMs;
      startedAt = null;
      if (!paused) {
        schedule();
      }
    },
    pause() {
      if (!active || paused) return;
      paused = true;
      if (startedAt !== null) {
        const elapsed = Math.max(0, nowFn() - startedAt);
        remainingMs = Math.max(0, remainingMs - elapsed);
        startedAt = null;
      }
      clearTimer();
    },
    resume() {
      if (!active || !paused) return;
      paused = false;
      schedule();
    },
    clear() {
      active = false;
      paused = false;
      startedAt = null;
      clearTimer();
    },
    getRemainingMs() {
      if (!active) return remainingMs;
      if (paused || startedAt === null) return remainingMs;
      return Math.max(0, remainingMs - Math.max(0, nowFn() - startedAt));
    },
    isPaused() {
      return paused;
    },
  };
}
