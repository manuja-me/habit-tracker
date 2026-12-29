export const MILESTONE_NOTIFICATIONS_STORAGE_KEY = 'zenith_milestone_notifications_v1';
export const LAST_CELEBRATED_DATE_STORAGE_KEY = 'zenith_last_celebrated_date';
export const PLAYER_LEVEL_STORAGE_KEY = 'zenith_player_level';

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
