export const MILESTONE_NOTIFICATIONS_STORAGE_KEY = 'zenith_milestone_notifications_v1';
export const MILESTONE_AUTO_DISMISS_STORAGE_KEY = 'zenith_milestone_auto_dismiss_v1';
export const LAST_CELEBRATED_DATE_STORAGE_KEY = 'zenith_last_celebrated_date';
export const PLAYER_LEVEL_STORAGE_KEY = 'zenith_player_level';

export const MILESTONE_TOAST_SHOW_DELAY_MS = 50;
export const MILESTONE_TOAST_AUTO_DISMISS_MS = 4550;

export type MilestoneToast =
  | {
      id: string;
      kind: 'daily-complete';
      eyebrow: string;
      title: string;
      completedCount: number;
    }
  | {
      id: string;
      kind: 'level-up';
      eyebrow: string;
      title: string;
      level: number;
      tierName: string;
    };

export interface CompletionBaseline {
  date: string;
  isAllDone: boolean;
}

export interface EvaluateDailyCompletionOptions {
  isUnlocked: boolean | null;
  isReady: boolean;
  selectedDate: string;
  todayDate: string;
  completedCount: number;
  totalCount: number;
  previousBaseline: CompletionBaseline | null;
  lastCelebratedDate: string | null;
  notificationsEnabled: boolean;
}

export interface EvaluateDailyCompletionResult {
  nextBaseline: CompletionBaseline | null;
  shouldRecordCelebratedDate: boolean;
  shouldShowToast: boolean;
}

export function readMilestoneNotificationsEnabled(
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return true;
  try {
    const raw = resolvedStorage.getItem(MILESTONE_NOTIFICATIONS_STORAGE_KEY);
    if (raw === 'false' || raw === '0') return false;
    if (raw === 'true' || raw === '1') return true;
    return true;
  } catch {
    return true;
  }
}

export function writeMilestoneNotificationsEnabled(
  enabled: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return;
  try {
    resolvedStorage.setItem(MILESTONE_NOTIFICATIONS_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore restricted storage environments (e.g. private browsing / quota errors)
  }
}

export function readMilestoneAutoDismissEnabled(
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return true;
  try {
    const raw = resolvedStorage.getItem(MILESTONE_AUTO_DISMISS_STORAGE_KEY);
    if (raw === 'false' || raw === '0') return false;
    if (raw === 'true' || raw === '1') return true;
    return true;
  } catch {
    return true;
  }
}

export function writeMilestoneAutoDismissEnabled(
  enabled: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return;
  try {
    resolvedStorage.setItem(MILESTONE_AUTO_DISMISS_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore restricted storage environments (e.g. private browsing / quota errors)
  }
}

export function formatMilestoneToastAnnouncement(toast: MilestoneToast): string {
  return `${toast.eyebrow}. ${toast.title}.`;
}

export interface MilestoneToastTimerDeps {
  setTimeoutFn?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  nowFn?: () => number;
}

export interface MilestoneToastTimerController {
  start: (options?: { paused?: boolean; autoDismiss?: boolean }) => void;
  pause: () => void;
  resume: () => void;
  setAutoDismiss: (enabled: boolean) => void;
  clear: () => void;
  getRemainingMs: () => number;
  isPaused: () => boolean;
  isAutoDismissEnabled: () => boolean;
}

export function createMilestoneToastTimerController(
  onDismiss: () => void,
  durationMs: number = MILESTONE_TOAST_AUTO_DISMISS_MS,
  deps: MilestoneToastTimerDeps = {}
): MilestoneToastTimerController {
  const setTimeoutFn = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimeoutFn = deps.clearTimeoutFn ?? ((id) => clearTimeout(id));
  const nowFn = deps.nowFn ?? (() => Date.now());

  let timerId: ReturnType<typeof setTimeout> | null = null;
  let remainingMs = durationMs;
  let startedAt: number | null = null;
  let paused = false;
  let autoDismiss = true;
  let active = false;

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
  };

  const commitElapsed = () => {
    if (startedAt !== null) {
      const elapsed = Math.max(0, nowFn() - startedAt);
      remainingMs = Math.max(0, remainingMs - elapsed);
      startedAt = null;
    }
  };

  const schedule = () => {
    clearTimer();
    if (!active || paused || !autoDismiss) return;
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
    start(options = {}) {
      clearTimer();
      active = true;
      paused = options.paused ?? false;
      autoDismiss = options.autoDismiss ?? true;
      remainingMs = durationMs;
      startedAt = null;
      if (!paused && autoDismiss) {
        schedule();
      }
    },
    pause() {
      if (!active || paused) return;
      paused = true;
      commitElapsed();
      clearTimer();
    },
    resume() {
      if (!active || !paused) return;
      paused = false;
      if (autoDismiss) {
        schedule();
      }
    },
    setAutoDismiss(enabled: boolean) {
      if (autoDismiss === enabled) return;
      autoDismiss = enabled;
      if (!active) return;
      if (!enabled) {
        commitElapsed();
        clearTimer();
      } else if (!paused) {
        schedule();
      }
    },
    clear() {
      active = false;
      paused = false;
      startedAt = null;
      clearTimer();
    },
    getRemainingMs() {
      if (!active) return remainingMs;
      if (paused || !autoDismiss || startedAt === null) return remainingMs;
      return Math.max(0, remainingMs - Math.max(0, nowFn() - startedAt));
    },
    isPaused() {
      return paused;
    },
    isAutoDismissEnabled() {
      return autoDismiss;
    },
  };
}

export function readLastCelebratedDate(storage?: Pick<Storage, 'getItem'> | null): string | null {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return null;
  try {
    const raw = resolvedStorage.getItem(LAST_CELEBRATED_DATE_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export function writeLastCelebratedDate(
  dateStr: string,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return;
  try {
    resolvedStorage.setItem(LAST_CELEBRATED_DATE_STORAGE_KEY, dateStr);
  } catch {
    // Ignore restricted storage environments (e.g. private browsing / quota errors)
  }
}

export function evaluateDailyCompletionTransition({
  isUnlocked,
  isReady,
  selectedDate,
  todayDate,
  completedCount,
  totalCount,
  previousBaseline,
  lastCelebratedDate,
  notificationsEnabled,
}: EvaluateDailyCompletionOptions): EvaluateDailyCompletionResult {
  if (!isUnlocked || !isReady) {
    return {
      nextBaseline: null,
      shouldRecordCelebratedDate: false,
      shouldShowToast: false,
    };
  }

  const isAllDone = totalCount > 0 && completedCount === totalCount;
  const nextBaseline: CompletionBaseline = {
    date: selectedDate,
    isAllDone,
  };

  // Re-baseline without firing on initial hydration or when switching dates
  if (previousBaseline === null || previousBaseline.date !== selectedDate) {
    return {
      nextBaseline,
      shouldRecordCelebratedDate: false,
      shouldShowToast: false,
    };
  }

  const transitionedToComplete = isAllDone && !previousBaseline.isAllDone;
  const isToday = selectedDate === todayDate;
  const alreadyCelebratedToday = lastCelebratedDate === todayDate;

  if (!transitionedToComplete || !isToday || alreadyCelebratedToday) {
    return {
      nextBaseline,
      shouldRecordCelebratedDate: false,
      shouldShowToast: false,
    };
  }

  return {
    nextBaseline,
    shouldRecordCelebratedDate: true,
    shouldShowToast: notificationsEnabled,
  };
}
