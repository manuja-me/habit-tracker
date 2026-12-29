import { addDays, differenceInCalendarDays, format, parseISO, subDays } from 'date-fns';
import type { PausePeriod } from '../types';

export const MAX_PAUSE_PERIODS = 50;
export const MAX_PAUSE_LABEL_LENGTH = 60;
const PAUSE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAUSE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Validates that a string is a real YYYY-MM-DD calendar date.
 */
export function isValidPauseDate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string' || !PAUSE_DATE_RE.test(dateStr)) return false;
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function generateFallbackPauseId(startDate: string, endDate: string, index: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pause-${startDate}-${endDate}-${index}`;
}

export function sortPausePeriods(periods: readonly PausePeriod[]): PausePeriod[] {
  return [...periods].sort(
    (a, b) =>
      a.start_date.localeCompare(b.start_date) ||
      a.end_date.localeCompare(b.end_date) ||
      a.id.localeCompare(b.id)
  );
}

/**
 * Validates a single pause period input. Returns normalized period or error string.
 */
export function validatePausePeriodInput(
  raw: unknown,
  fallbackIndex = 0
): { valid: true; period: PausePeriod } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Pause period must be an object.' };
  }

  const obj = raw as Record<string, unknown>;
  const startDate = typeof obj.start_date === 'string' ? obj.start_date.trim() : '';
  const endDate = typeof obj.end_date === 'string' ? obj.end_date.trim() : '';

  if (!isValidPauseDate(startDate)) {
    return { valid: false, error: 'Start date must be a valid YYYY-MM-DD calendar date.' };
  }
  if (!isValidPauseDate(endDate)) {
    return { valid: false, error: 'End date must be a valid YYYY-MM-DD calendar date.' };
  }
  if (startDate > endDate) {
    return { valid: false, error: 'End date must be on or after the start date.' };
  }

  let label: string | undefined;
  if (obj.label !== undefined && obj.label !== null) {
    if (typeof obj.label !== 'string') {
      return { valid: false, error: 'Pause label must be text.' };
    }
    const trimmed = obj.label.trim().slice(0, MAX_PAUSE_LABEL_LENGTH);
    if (trimmed) {
      label = trimmed;
    }
  }

  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  const id =
    rawId && PAUSE_ID_RE.test(rawId)
      ? rawId
      : generateFallbackPauseId(startDate, endDate, fallbackIndex);

  return {
    valid: true,
    period: {
      id,
      start_date: startDate,
      end_date: endDate,
      ...(label ? { label } : {}),
    },
  };
}

/**
 * Strictly validates an array of pause periods (used on server actions and form saves).
 */
export function validatePausePeriodsList(
  raw: unknown
): { valid: true; periods: PausePeriod[] } | { valid: false; error: string } {
  if (!Array.isArray(raw)) {
    return { valid: false, error: 'Pause periods must be an array.' };
  }
  if (raw.length > MAX_PAUSE_PERIODS) {
    return {
      valid: false,
      error: `You can store up to ${MAX_PAUSE_PERIODS} pause periods.`,
    };
  }

  const seenIds = new Set<string>();
  const periods: PausePeriod[] = [];
  for (let i = 0; i < raw.length; i++) {
    const checked = validatePausePeriodInput(raw[i], i);
    if (!checked.valid) {
      return checked;
    }
    let period = checked.period;
    if (seenIds.has(period.id)) {
      period = { ...period, id: generateFallbackPauseId(period.start_date, period.end_date, i) };
    }
    seenIds.add(period.id);
    periods.push(period);
  }

  return { valid: true, periods: sortPausePeriods(periods) };
}

/**
 * Leniently sanitizes untrusted JSONB/localStorage data into valid PausePeriod[].
 */
export function sanitizePausePeriods(raw: unknown): PausePeriod[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const periods: PausePeriod[] = [];
  for (let i = 0; i < raw.length && periods.length < MAX_PAUSE_PERIODS; i++) {
    const checked = validatePausePeriodInput(raw[i], i);
    if (!checked.valid) continue;
    let period = checked.period;
    if (seenIds.has(period.id)) {
      period = { ...period, id: generateFallbackPauseId(period.start_date, period.end_date, i) };
    }
    seenIds.add(period.id);
    periods.push(period);
  }
  return sortPausePeriods(periods);
}

/**
 * Merges incoming pause periods with existing ones, deduplicating by (start_date, end_date, label)
 * or ID and respecting MAX_PAUSE_PERIODS.
 */
export function mergePausePeriods(
  existing: readonly PausePeriod[],
  incoming: readonly PausePeriod[]
): { merged: PausePeriod[]; addedCount: number } {
  const byId = new Map<string, PausePeriod>();
  const signatureSet = new Set<string>();

  const makeSignature = (p: PausePeriod) =>
    `${p.start_date}|${p.end_date}|${(p.label ?? '').trim().toLowerCase()}`;

  for (const period of existing) {
    byId.set(period.id, period);
    signatureSet.add(makeSignature(period));
  }

  let addedCount = 0;
  for (const period of incoming) {
    if (byId.size >= MAX_PAUSE_PERIODS) break;
    const sig = makeSignature(period);
    if (byId.has(period.id) || signatureSet.has(sig)) continue;
    byId.set(period.id, period);
    signatureSet.add(sig);
    addedCount++;
  }

  return { merged: sortPausePeriods([...byId.values()]), addedCount };
}

/**
 * Returns the first pause period covering dateStr (inclusive), or null.
 */
export function getActivePausePeriod(
  dateStr: string,
  pausePeriods?: readonly PausePeriod[] | null
): PausePeriod | null {
  if (!pausePeriods || pausePeriods.length === 0 || !dateStr) return null;
  for (const period of pausePeriods) {
    if (dateStr >= period.start_date && dateStr <= period.end_date) {
      return period;
    }
  }
  return null;
}

/**
 * Returns true if dateStr falls inside any pause period (inclusive).
 */
export function isDateInPausePeriod(
  dateStr: string,
  pausePeriods?: readonly PausePeriod[] | null
): boolean {
  return getActivePausePeriod(dateStr, pausePeriods) !== null;
}

/**
 * Ends any pause period covering referenceDateStr starting from referenceDateStr onward:
 * - If a covering period starts on referenceDateStr, it is removed (cancelled).
 * - If a covering period started earlier, its end_date is truncated to the day before referenceDateStr
 *   so earlier paused days stay neutral and streak-preserving.
 */
export function resumeEarlyFromPausePeriods(
  pausePeriods: readonly PausePeriod[],
  referenceDateStr: string
): PausePeriod[] {
  if (!isValidPauseDate(referenceDateStr) || pausePeriods.length === 0) {
    return [...pausePeriods];
  }

  const yesterdayStr = format(subDays(parseISO(referenceDateStr), 1), 'yyyy-MM-dd');
  const next: PausePeriod[] = [];

  for (const period of pausePeriods) {
    if (referenceDateStr >= period.start_date && referenceDateStr <= period.end_date) {
      if (period.start_date < referenceDateStr) {
        next.push({
          ...period,
          end_date: yesterdayStr,
        });
      }
      // If period.start_date === referenceDateStr, omit it completely to cancel.
    } else {
      next.push(period);
    }
  }

  return sortPausePeriods(next);
}

/**
 * Formats a pause period date range concisely in tabular-friendly format (e.g. "Dec 26 - Dec 30").
 */
export function formatPauseDateRange(startDate: string, endDate: string): string {
  if (!isValidPauseDate(startDate) || !isValidPauseDate(endDate)) {
    return `${startDate} - ${endDate}`;
  }
  const start = parseISO(startDate);
  const end = parseISO(endDate);
  const sameYear = start.getFullYear() === end.getFullYear();
  if (startDate === endDate) {
    return format(start, 'MMM d');
  }
  if (!sameYear) {
    return `${format(start, 'MMM d, yyyy')} - ${format(end, 'MMM d, yyyy')}`;
  }
  return `${format(start, 'MMM d')} - ${format(end, 'MMM d')}`;
}

/**
 * Returns the formatted date when habits resume automatically (day after endDate), e.g. "Dec 31".
 */
export function getPauseResumeDateLabel(endDate: string): string {
  if (!isValidPauseDate(endDate)) return endDate;
  return format(addDays(parseISO(endDate), 1), 'MMM d');
}

/**
 * Returns inclusive number of days in a pause period.
 */
export function getPauseDurationDays(startDate: string, endDate: string): number {
  if (!isValidPauseDate(startDate) || !isValidPauseDate(endDate)) return 0;
  return Math.max(1, differenceInCalendarDays(parseISO(endDate), parseISO(startDate)) + 1);
}
