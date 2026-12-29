import { differenceInHours, differenceInCalendarDays, format, parseISO, subDays } from 'date-fns';
import type { PausePeriod } from '../types';
import { getTodayDateString } from './date';
import { isDateInPausePeriod } from './pause-periods';
import { recordAccountVisitAction } from '../server/actions';

export const LAST_VISIT_STORAGE_KEY = 'zenith_last_visit_at';
export const LAST_ACKNOWLEDGED_ABSENCE_KEY = 'zenith_last_ack_absence_at';

let lastServerVisitPingMs = 0;

export function getLastVisitKey(userId?: string): string {
  return userId ? `${LAST_VISIT_STORAGE_KEY}_${userId}` : LAST_VISIT_STORAGE_KEY;
}

function getLastAckKey(userId?: string): string {
  return userId ? `${LAST_ACKNOWLEDGED_ABSENCE_KEY}_${userId}` : LAST_ACKNOWLEDGED_ABSENCE_KEY;
}

export interface AbsenceDetectionResult {
  wasAway: boolean;
  hoursAway: number;
  daysAway: number;
  previousVisitIso: string | null;
  missedDates: string[];
}

export function checkInactivity(
  thresholdHours = 24,
  cloudLastActiveIso?: string | null,
  userId?: string,
  pausePeriods?: readonly PausePeriod[]
): AbsenceDetectionResult {
  if (typeof window === 'undefined' || !userId) {
    return {
      wasAway: false,
      hoursAway: 0,
      daysAway: 0,
      previousVisitIso: null,
      missedDates: [],
    };
  }

  const localVisit = localStorage.getItem(getLastVisitKey(userId));
  const localMs = localVisit ? Date.parse(localVisit) : 0;
  const cloudMs = cloudLastActiveIso ? Date.parse(cloudLastActiveIso) : 0;

  const effectiveVisit =
    cloudMs > (Number.isFinite(localMs) ? localMs : 0) ? cloudLastActiveIso! : localVisit;

  if (cloudMs > (Number.isFinite(localMs) ? localMs : 0) && cloudLastActiveIso) {
    try {
      localStorage.setItem(getLastVisitKey(userId), cloudLastActiveIso);
    } catch {}
  }

  if (!effectiveVisit) {
    recordCurrentVisit(userId, true);
    return {
      wasAway: false,
      hoursAway: 0,
      daysAway: 0,
      previousVisitIso: null,
      missedDates: [],
    };
  }

  try {
    const lastVisitDate = parseISO(effectiveVisit);
    const now = new Date();
    const hoursAway = differenceInHours(now, lastVisitDate);
    const daysAway = differenceInCalendarDays(now, lastVisitDate);

    const lastAck = localStorage.getItem(getLastAckKey(userId));
    if (lastAck && parseISO(lastAck) >= lastVisitDate) {
      return {
        wasAway: false,
        hoursAway,
        daysAway,
        previousVisitIso: effectiveVisit,
        missedDates: [],
      };
    }

    let wasAway = hoursAway >= thresholdHours;
    const missedDates: string[] = [];
    const todayStr = getTodayDateString();
    let rawMissedCount = 0;
    if (wasAway && daysAway >= 1) {
      for (let i = daysAway; i >= 1; i--) {
        const dStr = format(subDays(now, i), 'yyyy-MM-dd');
        if (dStr !== todayStr) {
          rawMissedCount++;
          if (!isDateInPausePeriod(dStr, pausePeriods)) {
            missedDates.push(dStr);
          }
        }
      }
    }

    if (
      wasAway &&
      ((rawMissedCount > 0 && missedDates.length === 0) ||
        (rawMissedCount === 0 && isDateInPausePeriod(todayStr, pausePeriods)))
    ) {
      wasAway = false;
    }

    return {
      wasAway,
      hoursAway,
      daysAway,
      previousVisitIso: effectiveVisit,
      missedDates,
    };
  } catch (e) {
    console.error('Error calculating visit inactivity', e);
    return {
      wasAway: false,
      hoursAway: 0,
      daysAway: 0,
      previousVisitIso: null,
      missedDates: [],
    };
  }
}

export function recordLocalVisit(userId?: string): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const nowIso = new Date().toISOString();
    localStorage.setItem(getLastVisitKey(userId), nowIso);
    lastServerVisitPingMs = Date.now();
  } catch (e) {
    console.error('Failed to record local visit timestamp', e);
  }
}

export function recordCurrentVisit(userId?: string, forceServer = false): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const nowIso = new Date().toISOString();
    localStorage.setItem(getLastVisitKey(userId), nowIso);
    const nowMs = Date.now();
    if (forceServer || nowMs - lastServerVisitPingMs > 5 * 60 * 1000) {
      lastServerVisitPingMs = nowMs;
      recordAccountVisitAction(userId).catch(() => {});
    }
  } catch (e) {
    console.error('Failed to record visit timestamp', e);
  }
}

export function acknowledgeAbsence(userId: string): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const nowIso = new Date().toISOString();
    localStorage.setItem(getLastAckKey(userId), nowIso);
    recordCurrentVisit(userId, true);
  } catch (e) {
    console.error('Failed to acknowledge absence', e);
  }
}

export function formatLastVisitReadable(isoString: string | null): string {
  if (!isoString) return 'First recorded session';
  try {
    const date = parseISO(isoString);
    return format(date, 'MMM d, yyyy · h:mm a');
  } catch {
    return 'Unknown';
  }
}
