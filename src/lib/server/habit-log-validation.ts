import { isValidUuid } from '../auth/validation';
import type { HabitLog, HabitLogStatus } from '../types';
import { DATE_RE, isValidCalendarDate } from '../utils/export-import';
import { MAX_HABIT_LOG_NOTE_LENGTH, normalizeHabitLogNote } from '../utils/habit-input';

export { MAX_HABIT_LOG_NOTE_LENGTH, normalizeHabitLogNote };
export const VALID_LOG_STATUSES = new Set<HabitLogStatus>(['completed', 'incomplete', 'skipped']);

export type HabitLogDateValidationMode = 'format' | 'calendar';

export type HabitLogValidationResult = { valid: true } | { valid: false; error: string };

export interface HabitLogUpsertRow {
  habit_id: string;
  user_id: string;
  date: string;
  completed: boolean;
  value: number;
  status: HabitLogStatus;
  note?: string | null;
  updated_at: string;
}

export function validateHabitLogInput(
  log: Partial<HabitLog> | null | undefined,
  dateMode: HabitLogDateValidationMode = 'format'
): HabitLogValidationResult {
  if (!log || typeof log !== 'object' || !isValidUuid(log.habit_id)) {
    return { valid: false, error: 'Invalid habit ID.' };
  }
  const isValidDate =
    typeof log.date === 'string' &&
    (dateMode === 'calendar' ? isValidCalendarDate(log.date) : DATE_RE.test(log.date));
  if (!log.date || !isValidDate) {
    return { valid: false, error: 'Invalid date format.' };
  }
  if (
    typeof log.value !== 'number' ||
    !Number.isFinite(log.value) ||
    log.value < 0 ||
    log.value > 1_000_000
  ) {
    return { valid: false, error: 'Invalid log value.' };
  }
  if (log.status !== undefined && !VALID_LOG_STATUSES.has(log.status)) {
    return { valid: false, error: 'Invalid log status.' };
  }
  if (log.note !== undefined && log.note !== null) {
    if (typeof log.note !== 'string') {
      return { valid: false, error: 'Invalid log note.' };
    }
    if (log.note.length > MAX_HABIT_LOG_NOTE_LENGTH) {
      return { valid: false, error: 'Log note must be 2,000 characters or fewer.' };
    }
  }
  return { valid: true };
}

export function buildHabitLogUpsertRow(
  log: Pick<HabitLog, 'habit_id' | 'date' | 'completed' | 'value' | 'status' | 'note'>,
  userId: string,
  updatedAt: string = new Date().toISOString()
): HabitLogUpsertRow {
  const resolvedStatus: HabitLogStatus =
    log.status === 'skipped' ? 'skipped' : log.completed ? 'completed' : 'incomplete';

  return {
    habit_id: log.habit_id,
    user_id: userId,
    date: log.date,
    completed: resolvedStatus === 'skipped' ? false : Boolean(log.completed),
    value: resolvedStatus === 'skipped' ? 0 : log.value,
    status: resolvedStatus,
    ...(log.note !== undefined ? { note: normalizeHabitLogNote(log.note) } : {}),
    updated_at: updatedAt,
  };
}
