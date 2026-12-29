import type {
  Habit,
  HabitCategory,
  HabitFrequency,
  HabitLog,
  HabitLogStatus,
  HabitNature,
  HabitType,
  PausePeriod,
  WeaningConfig,
} from '../types';
import { isValidUuid } from '../auth/validation';
import { parseHabitDescription, serializeHabitDescription } from './habit-serialization';
import { isPlannerNoteExpired } from './date';
import { normalizeHabitLogNote } from './habit-input';
import { MAX_PAUSE_PERIODS, sanitizePausePeriods, validatePausePeriodInput } from './pause-periods';
import { generateId } from './storage';
import { normalizeHabitTimeOfDay } from './time-of-day';

export const EXPORT_SCHEMA_VERSION = 1 as const;
export const EXPORT_APP_ID = 'zenith-habit-tracker' as const;

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_IMPORT_HABITS = 500;
export const MAX_IMPORT_LOG_ROWS = 50_000;
export const MAX_IMPORT_DAY_NOTES = 200;

export const VALID_HABIT_CATEGORIES = new Set<HabitCategory>([
  'productivity',
  'health',
  'fitness',
  'mindfulness',
  'learning',
  'finance',
  'lifestyle',
]);

export const VALID_HABIT_FREQUENCIES = new Set<HabitFrequency>([
  'daily',
  'weekdays',
  'weekends',
  'custom',
  'weekly',
]);

export const VALID_LOG_STATUSES = new Set<HabitLogStatus>(['completed', 'incomplete', 'skipped']);

export const VALID_WEANING_PROTOCOLS = new Set<WeaningConfig['protocol']>([
  'exponential',
  'linear',
  'rapid',
  'custom',
  'none',
]);

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
export const ICON_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ZenithBackupV1 {
  version: typeof EXPORT_SCHEMA_VERSION;
  app: typeof EXPORT_APP_ID;
  exportedAt: string;
  habits: Habit[];
  logs: HabitLog[];
  dayNotes: Record<string, string>;
  pausePeriods?: PausePeriod[];
}

export type ImportDuplicateMode = 'skip' | 'overwrite';

export type BulkImportStatus = 'completed' | 'partial' | 'failed';

export function classifyImportOutcome(
  counts: {
    habitsCreated: number;
    habitsUpdated: number;
    logsImported: number;
    dayNotesImported: number;
    pausePeriodsImported?: number;
  },
  batchErrors: readonly string[]
): { success: boolean; status: BulkImportStatus } {
  if (batchErrors.length === 0) {
    return { success: true, status: 'completed' };
  }
  const totalWritten =
    counts.habitsCreated +
    counts.habitsUpdated +
    counts.logsImported +
    counts.dayNotesImported +
    (counts.pausePeriodsImported ?? 0);
  return {
    success: false,
    status: totalWritten > 0 ? 'partial' : 'failed',
  };
}

export function normalizeLogStatus(
  status: HabitLogStatus | null | undefined,
  completed: boolean
): HabitLogStatus {
  if (status === 'skipped') return 'skipped';
  return completed ? 'completed' : 'incomplete';
}

export interface ImportRowError {
  row: number;
  message: string;
}

export interface CsvColumnMapping {
  title: string | null;
  date: string | null;
  completed: string | null;
  status: string | null;
  value: string | null;
  habitId: string | null;
  category: string | null;
  type: string | null;
  nature: string | null;
  frequency: string | null;
  weeklyTarget: string | null;
  targetValue: string | null;
  targetUnit: string | null;
  archived: string | null;
  note: string | null;
}

export interface MatchedHabitSummary {
  importedTitle: string;
  existingHabit: Habit;
  matchBy: 'id' | 'title';
}

export interface ImportPreviewResult {
  format: 'json' | 'csv';
  totalRows: number;
  validLogCount: number;
  invalidRows: ImportRowError[];
  newHabits: Habit[];
  matchedHabits: MatchedHabitSummary[];
  duplicateLogCount: number;
  intraFileDuplicateCount: number;
  dayNotesCount: number;
  pausePeriodsCount: number;
  habitsToImport: Habit[];
  logsToImport: HabitLog[];
  dayNotesToImport: Record<string, string>;
  pausePeriodsToImport: PausePeriod[];
  existingLogKeys: string[];
}

export const CSV_EXPORT_HEADERS = [
  'habit_id',
  'habit_title',
  'category',
  'type',
  'nature',
  'frequency',
  'target_value',
  'target_unit',
  'archived',
  'date',
  'completed',
  'value',
  'weekly_target',
  'status',
  'note',
] as const;

/**
 * Validates that a YYYY-MM-DD string represents a real calendar date.
 */
export function isValidCalendarDate(dateStr: string): boolean {
  if (typeof dateStr !== 'string' || !DATE_RE.test(dateStr)) return false;
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/**
 * Normalizes common date strings from Zenith, Streaks, Loop Habit Tracker, and spreadsheets
 * into YYYY-MM-DD format, returning null if invalid.
 */
export function normalizeImportedDate(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // YYYY-MM-DD or ISO timestamp starting with YYYY-MM-DD
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s].*)?$/);
  if (isoMatch) {
    return isValidCalendarDate(isoMatch[1]) ? isoMatch[1] : null;
  }

  // YYYY/MM/DD or YYYY.MM.DD
  const ymdSlash = trimmed.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})(?:\s.*)?$/);
  if (ymdSlash) {
    const candidate = `${ymdSlash[1]}-${ymdSlash[2].padStart(2, '0')}-${ymdSlash[3].padStart(2, '0')}`;
    return isValidCalendarDate(candidate) ? candidate : null;
  }

  // MM/DD/YYYY
  const mdySlash = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdySlash) {
    const candidate = `${mdySlash[3]}-${mdySlash[1].padStart(2, '0')}-${mdySlash[2].padStart(2, '0')}`;
    return isValidCalendarDate(candidate) ? candidate : null;
  }

  return null;
}

/**
 * Neutralizes CSV formula injection (Excel/Sheets/Calc) by prefixing text cells
 * that start with =, +, -, or @ (optionally preceded by tab/CR) with an apostrophe.
 */
export function neutralizeCsvFormula(value: string): string {
  if (/^[\t\r]*[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Escapes a single cell according to RFC 4180, neutralizing formula injection on text cells.
 */
export function escapeCsvCell(
  value: string | number | boolean | null | undefined,
  isText: boolean = typeof value === 'string'
): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (isText) {
    str = neutralizeCsvFormula(str);
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds a clean, versioned JSON backup object.
 */
export function buildJsonBackup(params: {
  habits: Habit[];
  logs: HabitLog[] | Record<string, HabitLog>;
  dayNotes: Record<string, string>;
  pausePeriods?: PausePeriod[];
  exportedAt?: string;
}): ZenithBackupV1 {
  const cleanHabits: Habit[] = params.habits.map((h) => {
    const parsed = parseHabitDescription(h.description);
    const nature: HabitNature = h.nature ?? (parsed.isDont ? 'dont' : 'do');
    const weaning =
      h.weaning ??
      parsed.weaningConfig ??
      (nature === 'dont' ? { enabled: true, protocol: 'exponential' as const } : undefined);
    const replacement_habit_id =
      nature === 'dont'
        ? h.replacement_habit_id || parsed.replacement_habit_id || undefined
        : undefined;

    return {
      id: h.id,
      title: h.title,
      description: parsed.cleanDescription,
      category: h.category,
      time_of_day: normalizeHabitTimeOfDay(h.time_of_day),
      color: h.color,
      icon: h.icon,
      type: h.type,
      nature,
      ...(weaning ? { weaning } : {}),
      ...(replacement_habit_id ? { replacement_habit_id } : {}),
      target_value: Number(h.target_value) || 1,
      target_unit: h.target_unit || '',
      frequency: h.frequency,
      custom_days: Array.isArray(h.custom_days) ? [...h.custom_days] : [],
      ...(h.frequency === 'weekly' &&
      typeof h.weekly_target === 'number' &&
      Number.isInteger(h.weekly_target) &&
      h.weekly_target >= 1 &&
      h.weekly_target <= 7
        ? { weekly_target: h.weekly_target }
        : {}),
      archived: Boolean(h.archived),
      order: Number.isFinite(h.order) ? Math.trunc(h.order) : 0,
      created_at: h.created_at,
      ...(h.updated_at ? { updated_at: h.updated_at } : {}),
    };
  });

  const rawLogsList = Array.isArray(params.logs) ? params.logs : Object.values(params.logs || {});
  const logsList: HabitLog[] = rawLogsList
    .map((log) => {
      const status = normalizeLogStatus(log.status, Boolean(log.completed));
      return {
        ...log,
        completed: status === 'skipped' ? false : Boolean(log.completed),
        value: status === 'skipped' ? 0 : Number(log.value) || 0,
        status,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.habit_id.localeCompare(b.habit_id));

  const cleanNotes: Record<string, string> = {};
  for (const [dateStr, content] of Object.entries(params.dayNotes || {})) {
    if (
      isValidCalendarDate(dateStr) &&
      typeof content === 'string' &&
      content.trim() !== '' &&
      !isPlannerNoteExpired(dateStr)
    ) {
      cleanNotes[dateStr] = content;
    }
  }

  const cleanPausePeriods = sanitizePausePeriods(params.pausePeriods ?? []);

  return {
    version: EXPORT_SCHEMA_VERSION,
    app: EXPORT_APP_ID,
    exportedAt: params.exportedAt || new Date().toISOString(),
    habits: cleanHabits,
    logs: logsList,
    dayNotes: cleanNotes,
    pausePeriods: cleanPausePeriods,
  };
}

/**
 * Builds an RFC 4180 CSV export with one row per habit log.
 */
export function buildCsvExport(
  habits: Habit[],
  logs: HabitLog[] | Record<string, HabitLog>
): string {
  const habitById = new Map(habits.map((h) => [h.id, h]));
  const logsList = Array.isArray(logs) ? [...logs] : Object.values(logs || {});

  logsList.sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;
    const titleA = habitById.get(a.habit_id)?.title || '';
    const titleB = habitById.get(b.habit_id)?.title || '';
    return titleA.localeCompare(titleB) || a.habit_id.localeCompare(b.habit_id);
  });

  const lines: string[] = [CSV_EXPORT_HEADERS.join(',')];

  for (const log of logsList) {
    const habit = habitById.get(log.habit_id);
    if (!habit) continue;
    const status = normalizeLogStatus(log.status, Boolean(log.completed));
    const completed = status === 'skipped' ? false : Boolean(log.completed);
    const value = status === 'skipped' ? 0 : Number(log.value) || 0;
    const weeklyTargetCell =
      habit.frequency === 'weekly' &&
      typeof habit.weekly_target === 'number' &&
      Number.isInteger(habit.weekly_target) &&
      habit.weekly_target >= 1 &&
      habit.weekly_target <= 7
        ? habit.weekly_target
        : '';
    const row = [
      escapeCsvCell(habit.id, true),
      escapeCsvCell(habit.title, true),
      escapeCsvCell(habit.category, true),
      escapeCsvCell(habit.type, true),
      escapeCsvCell(habit.nature || 'do', true),
      escapeCsvCell(habit.frequency, true),
      escapeCsvCell(Number(habit.target_value) || 1, false),
      escapeCsvCell(habit.target_unit || '', true),
      escapeCsvCell(Boolean(habit.archived), false),
      escapeCsvCell(log.date, false),
      escapeCsvCell(completed, false),
      escapeCsvCell(value, false),
      escapeCsvCell(weeklyTargetCell, false),
      escapeCsvCell(status, true),
      escapeCsvCell(log.note ?? '', true),
    ];
    lines.push(row.join(','));
  }

  return lines.join('\r\n');
}

export function getExportFilename(format: 'json' | 'csv', now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const datePart = `${y}-${m}-${d}`;
  return format === 'json' ? `zenith-backup-${datePart}.json` : `zenith-habits-${datePart}.csv`;
}

/**
 * RFC 4180 compliant CSV parser supporting UTF-8 BOM, CRLF/LF, quoted fields,
 * escaped double quotes (""), and embedded newlines inside quoted fields.
 */
export function parseCsv(input: string): { headers: string[]; rows: string[][] } {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      records.push(row);
    }
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0].map((h) => h.trim());
  const rows = records.slice(1);
  return { headers, rows };
}

function normalizeHeaderName(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function findMatchingHeader(headers: string[], candidates: readonly string[]): string | null {
  const normalizedMap = new Map<string, string>();
  for (const h of headers) {
    const norm = normalizeHeaderName(h);
    if (!normalizedMap.has(norm)) normalizedMap.set(norm, h);
  }
  for (const candidate of candidates) {
    const exact = normalizedMap.get(candidate);
    if (exact) return exact;
  }
  return null;
}

/**
 * Auto-detects CSV column assignments for Zenith, Streaks, Loop Habit Tracker (uhabits),
 * and generic habit tracker exports.
 */
export function detectCsvColumnMapping(headers: string[]): CsvColumnMapping {
  return {
    title: findMatchingHeader(headers, [
      'habit_title',
      'habit_name',
      'habit',
      'task_title',
      'task_name',
      'task',
      'title',
      'name',
      'goal',
    ]),
    date: findMatchingHeader(headers, [
      'date',
      'entry_date',
      'log_date',
      'day',
      'timestamp',
      'completed_at',
    ]),
    completed: findMatchingHeader(headers, [
      'completed',
      'status',
      'entry_type',
      'done',
      'is_completed',
      'checked',
      'checkmarks',
      'result',
    ]),
    status: findMatchingHeader(headers, ['status', 'log_status', 'entry_status']),
    value: findMatchingHeader(headers, [
      'value',
      'quantity',
      'count',
      'amount',
      'numrepetitions',
      'repetitions',
      'progress',
      'score',
    ]),
    habitId: findMatchingHeader(headers, ['habit_id', 'task_id', 'id']),
    category: findMatchingHeader(headers, ['category', 'group', 'tag']),
    type: findMatchingHeader(headers, ['type', 'habit_type', 'tracking_type']),
    nature: findMatchingHeader(headers, ['nature', 'habit_nature', 'polarity']),
    frequency: findMatchingHeader(headers, ['frequency', 'schedule', 'cadence']),
    weeklyTarget: findMatchingHeader(headers, [
      'weekly_target',
      'weekly_quota',
      'weekly_goal',
      'times_per_week',
      'days_per_week',
      'weekly_frequency',
    ]),
    targetValue: findMatchingHeader(headers, ['target_value', 'target', 'goal_value']),
    targetUnit: findMatchingHeader(headers, ['target_unit', 'unit', 'units']),
    archived: findMatchingHeader(headers, ['archived', 'is_archived']),
    note: findMatchingHeader(headers, ['note', 'notes', 'comment', 'comments', 'memo', 'journal']),
  };
}

/**
 * Parses completion status strings from Zenith, Streaks, Loop Habit Tracker, and generic CSVs.
 */
export function parseCompletedFlag(
  raw: string | boolean | number | null | undefined
): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return raw > 0;
  }
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (!v) return null;

  if (
    v === 'true' ||
    v === '1' ||
    v === 'yes' ||
    v === 'y' ||
    v === 'done' ||
    v === 'completed' ||
    v === 'complete' ||
    v === 'checked' ||
    v === 'yes_manual' ||
    v === 'yes_auto' ||
    v === '2' // Loop Habit Tracker YES_MANUAL
  ) {
    return true;
  }

  if (
    v === 'false' ||
    v === '0' ||
    v === 'no' ||
    v === 'n' ||
    v === 'missed' ||
    v === 'incomplete' ||
    v === 'uncompleted' ||
    v === 'skipped' ||
    v === 'skip' ||
    v === 'none' ||
    v === 'unknown' ||
    v === '3' // Loop Habit Tracker SKIP / NO
  ) {
    return false;
  }

  return null;
}

/**
 * Status-aware parser for log completion/rest-day strings from Zenith, Streaks,
 * Loop Habit Tracker (uhabits), and generic CSVs.
 * Resolves 'skipped', 'skip', and '3' (Loop Habit Tracker SKIP) to 'skipped'.
 */
export function parseLogStatus(
  raw: string | boolean | number | null | undefined
): HabitLogStatus | null {
  if (typeof raw === 'boolean') return raw ? 'completed' : 'incomplete';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    if (raw === 3) return 'skipped';
    return raw > 0 ? 'completed' : 'incomplete';
  }
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (!v) return null;

  if (v === 'skipped' || v === 'skip' || v === '3') {
    return 'skipped';
  }

  const completed = parseCompletedFlag(v);
  if (completed === true) return 'completed';
  if (completed === false) return 'incomplete';
  return null;
}

function sanitizeWeaningConfig(raw: unknown): WeaningConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const protocol =
    typeof obj.protocol === 'string' &&
    VALID_WEANING_PROTOCOLS.has(obj.protocol as WeaningConfig['protocol'])
      ? (obj.protocol as WeaningConfig['protocol'])
      : 'exponential';
  const customIntervals = Array.isArray(obj.customIntervals)
    ? obj.customIntervals
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0 && n <= 3650)
        .slice(0, 50)
    : undefined;
  return {
    enabled: Boolean(obj.enabled),
    protocol,
    ...(customIntervals && customIntervals.length > 0 ? { customIntervals } : {}),
  };
}

/**
 * Validates and normalizes a raw habit record against Zenith's server & schema constraints.
 */
export function validateHabitRecord(
  raw: unknown
): { valid: true; habit: Habit } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Habit record must be an object.' };
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.title !== 'string' || !obj.title.trim()) {
    return { valid: false, error: 'Habit title is required.' };
  }
  const title = obj.title.trim().slice(0, 200);

  const id = isValidUuid(obj.id as string) ? (obj.id as string) : generateId();

  const category =
    typeof obj.category === 'string' && VALID_HABIT_CATEGORIES.has(obj.category as HabitCategory)
      ? (obj.category as HabitCategory)
      : 'productivity';

  const time_of_day = normalizeHabitTimeOfDay(obj.time_of_day);

  const color =
    typeof obj.color === 'string' && HEX_COLOR_RE.test(obj.color.trim())
      ? obj.color.trim()
      : '#A83B24';

  const icon =
    typeof obj.icon === 'string' && ICON_NAME_RE.test(obj.icon.trim()) ? obj.icon.trim() : 'Flame';

  const type: HabitType = obj.type === 'number' ? 'number' : 'boolean';

  if (obj.nature !== undefined && obj.nature !== 'do' && obj.nature !== 'dont') {
    return { valid: false, error: `Invalid habit nature for "${title}".` };
  }

  const rawDesc = typeof obj.description === 'string' ? obj.description.slice(0, 5000) : '';
  const parsedDesc = parseHabitDescription(rawDesc);
  const nature: HabitNature =
    (obj.nature as HabitNature | undefined) ?? (parsedDesc.isDont ? 'dont' : 'do');

  const weaning =
    nature === 'dont'
      ? (sanitizeWeaningConfig(obj.weaning) ??
        parsedDesc.weaningConfig ?? { enabled: true, protocol: 'exponential' })
      : undefined;

  const rawReplacement =
    nature === 'dont'
      ? typeof obj.replacement_habit_id === 'string' && obj.replacement_habit_id.trim()
        ? obj.replacement_habit_id.trim()
        : parsedDesc.replacement_habit_id
      : undefined;
  const replacement_habit_id =
    rawReplacement && isValidUuid(rawReplacement) && rawReplacement !== id
      ? rawReplacement
      : undefined;

  const rawTarget = obj.target_value === undefined ? 1 : Number(obj.target_value);
  if (!Number.isFinite(rawTarget) || rawTarget <= 0 || rawTarget > 1_000_000) {
    return { valid: false, error: `Invalid target value for "${title}".` };
  }

  const target_unit =
    typeof obj.target_unit === 'string' ? obj.target_unit.trim().slice(0, 50) : '';

  const frequency =
    typeof obj.frequency === 'string' &&
    VALID_HABIT_FREQUENCIES.has(obj.frequency as HabitFrequency)
      ? (obj.frequency as HabitFrequency)
      : 'daily';

  if (frequency === 'weekly' && nature === 'dont') {
    return {
      valid: false,
      error: `Weekly frequency is only supported for build habits ("${title}").`,
    };
  }

  let weekly_target: number | undefined;
  const hasWeeklyTarget =
    obj.weekly_target !== undefined && obj.weekly_target !== null && obj.weekly_target !== '';
  if (frequency === 'weekly') {
    const isValidRawType =
      typeof obj.weekly_target === 'number' ||
      (typeof obj.weekly_target === 'string' && obj.weekly_target.trim() !== '');
    const parsedWeeklyTarget = isValidRawType ? Number(obj.weekly_target) : Number.NaN;
    if (!Number.isInteger(parsedWeeklyTarget) || parsedWeeklyTarget < 1 || parsedWeeklyTarget > 7) {
      return {
        valid: false,
        error: `Weekly target must be an integer between 1 and 7 for "${title}".`,
      };
    }
    weekly_target = parsedWeeklyTarget;
  } else if (hasWeeklyTarget) {
    const isValidRawType =
      typeof obj.weekly_target === 'number' || typeof obj.weekly_target === 'string';
    const parsedWeeklyTarget = isValidRawType ? Number(obj.weekly_target) : Number.NaN;
    if (!Number.isInteger(parsedWeeklyTarget) || parsedWeeklyTarget < 1 || parsedWeeklyTarget > 7) {
      return {
        valid: false,
        error: `Weekly target must be an integer between 1 and 7 for "${title}".`,
      };
    }
  }

  let custom_days: number[] = [];
  if (obj.custom_days !== undefined) {
    if (
      !Array.isArray(obj.custom_days) ||
      obj.custom_days.length > 7 ||
      obj.custom_days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
    ) {
      return { valid: false, error: `Invalid custom days for "${title}".` };
    }
    custom_days = [...new Set(obj.custom_days as number[])];
  }

  const rawOrder = obj.order === undefined ? 0 : Number(obj.order);
  if (!Number.isFinite(rawOrder) || rawOrder < 0 || rawOrder > 100_000) {
    return { valid: false, error: `Invalid order for "${title}".` };
  }

  const created_at =
    typeof obj.created_at === 'string' && !Number.isNaN(Date.parse(obj.created_at))
      ? obj.created_at
      : new Date().toISOString();

  const updated_at =
    typeof obj.updated_at === 'string' && !Number.isNaN(Date.parse(obj.updated_at))
      ? obj.updated_at
      : undefined;

  return {
    valid: true,
    habit: {
      id,
      title,
      description: parsedDesc.cleanDescription,
      category,
      time_of_day,
      color,
      icon,
      type,
      nature,
      ...(weaning ? { weaning } : {}),
      ...(replacement_habit_id ? { replacement_habit_id } : {}),
      target_value: rawTarget,
      target_unit,
      frequency,
      custom_days,
      ...(weekly_target !== undefined ? { weekly_target } : {}),
      archived: Boolean(obj.archived),
      order: Math.trunc(rawOrder),
      created_at,
      ...(updated_at ? { updated_at } : {}),
    },
  };
}

/**
 * Generates a dry-run preview for importing a versioned Zenith JSON backup.
 */
export function previewJsonImport(
  rawJsonText: string,
  existingHabits: Habit[],
  existingLogs: Record<string, HabitLog>
): { ok: true; preview: ImportPreviewResult } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { ok: false, error: 'Invalid JSON file. Could not parse backup contents.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Backup file must be a JSON object.' };
  }

  const root = parsed as Record<string, unknown>;
  if (root.version !== EXPORT_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup schema version (${String(root.version ?? 'missing')}). Expected version ${EXPORT_SCHEMA_VERSION}.`,
    };
  }

  if (!Array.isArray(root.habits)) {
    return { ok: false, error: 'Backup file is missing a valid "habits" array.' };
  }
  if (root.habits.length > MAX_IMPORT_HABITS) {
    return {
      ok: false,
      error: `Backup exceeds the maximum limit of ${MAX_IMPORT_HABITS} habits.`,
    };
  }

  let rawLogs: unknown[];
  if (Array.isArray(root.logs)) {
    rawLogs = root.logs;
  } else if (root.logs && typeof root.logs === 'object') {
    rawLogs = Object.values(root.logs as Record<string, unknown>);
  } else {
    return { ok: false, error: 'Backup file is missing a valid "logs" collection.' };
  }

  if (rawLogs.length > MAX_IMPORT_LOG_ROWS) {
    return {
      ok: false,
      error: `Backup exceeds the maximum limit of ${MAX_IMPORT_LOG_ROWS.toLocaleString()} log entries.`,
    };
  }

  const existingById = new Map(existingHabits.map((h) => [h.id, h]));
  const existingByTitle = new Map(existingHabits.map((h) => [h.title.trim().toLowerCase(), h]));

  const invalidRows: ImportRowError[] = [];
  const newHabits: Habit[] = [];
  const matchedHabits: MatchedHabitSummary[] = [];
  const habitsToImport: Habit[] = [];
  const idRemap = new Map<string, string>();
  const validImportedHabitIds = new Set<string>();

  root.habits.forEach((rawHabit, idx) => {
    const rowNum = idx + 1;
    const rawId =
      rawHabit &&
      typeof rawHabit === 'object' &&
      typeof (rawHabit as Record<string, unknown>).id === 'string'
        ? ((rawHabit as Record<string, unknown>).id as string)
        : undefined;

    const checked = validateHabitRecord(rawHabit);
    if (!checked.valid) {
      invalidRows.push({ row: rowNum, message: `Habit #${rowNum}: ${checked.error}` });
      return;
    }

    const habit = checked.habit;
    const matchedById = rawId && existingById.get(rawId);
    const matchedByTitle = !matchedById
      ? existingByTitle.get(habit.title.trim().toLowerCase())
      : undefined;
    const existing = matchedById || matchedByTitle;

    if (existing) {
      const resolvedId = existing.id;
      if (rawId) idRemap.set(rawId, resolvedId);
      idRemap.set(habit.id, resolvedId);
      matchedHabits.push({
        importedTitle: habit.title,
        existingHabit: existing,
        matchBy: matchedById ? 'id' : 'title',
      });
      habitsToImport.push({ ...habit, id: resolvedId });
      validImportedHabitIds.add(resolvedId);
    } else {
      if (rawId) idRemap.set(rawId, habit.id);
      idRemap.set(habit.id, habit.id);
      newHabits.push(habit);
      habitsToImport.push(habit);
      validImportedHabitIds.add(habit.id);
    }
  });

  // Remap replacement_habit_id references after resolving habit IDs
  const allKnownHabitIds = new Set([...existingById.keys(), ...validImportedHabitIds]);
  for (const habit of habitsToImport) {
    if (habit.nature === 'dont' && habit.replacement_habit_id) {
      const mappedTarget = idRemap.get(habit.replacement_habit_id) ?? habit.replacement_habit_id;
      if (mappedTarget !== habit.id && allKnownHabitIds.has(mappedTarget)) {
        habit.replacement_habit_id = mappedTarget;
      } else {
        delete habit.replacement_habit_id;
      }
    }
  }

  const dedupedLogs = new Map<string, HabitLog>();
  let intraFileDuplicateCount = 0;
  const nowIso = new Date().toISOString();

  rawLogs.forEach((rawLog, idx) => {
    const rowNum = idx + 1;
    if (!rawLog || typeof rawLog !== 'object') {
      invalidRows.push({ row: rowNum, message: `Log #${rowNum}: Entry must be an object.` });
      return;
    }
    const obj = rawLog as Record<string, unknown>;
    const rawHabitId = typeof obj.habit_id === 'string' ? obj.habit_id : '';
    const resolvedHabitId =
      idRemap.get(rawHabitId) ?? (existingById.has(rawHabitId) ? rawHabitId : '');
    if (!resolvedHabitId || !isValidUuid(resolvedHabitId)) {
      invalidRows.push({
        row: rowNum,
        message: `Log #${rowNum}: References an unknown or invalid habit ID.`,
      });
      return;
    }

    const date = typeof obj.date === 'string' ? normalizeImportedDate(obj.date) : null;
    if (!date) {
      invalidRows.push({
        row: rowNum,
        message: `Log #${rowNum}: Invalid date "${String(obj.date ?? '')}". Expected YYYY-MM-DD.`,
      });
      return;
    }

    let parsedStatus: HabitLogStatus | undefined;
    if (obj.status !== undefined && obj.status !== null && obj.status !== '') {
      if (typeof obj.status !== 'string') {
        invalidRows.push({
          row: rowNum,
          message: `Log #${rowNum}: Invalid log status.`,
        });
        return;
      }
      const normalizedStatus = obj.status.trim().toLowerCase();
      if (!VALID_LOG_STATUSES.has(normalizedStatus as HabitLogStatus)) {
        invalidRows.push({
          row: rowNum,
          message: `Log #${rowNum}: Invalid log status "${obj.status}".`,
        });
        return;
      }
      parsedStatus = normalizedStatus as HabitLogStatus;
    }

    const rawCompleted =
      parsedStatus === 'skipped'
        ? false
        : obj.completed !== undefined
          ? Boolean(obj.completed)
          : parsedStatus === 'completed';

    const rawValue = obj.value === undefined ? (rawCompleted ? 1 : 0) : Number(obj.value);
    if (!Number.isFinite(rawValue) || rawValue < 0 || rawValue > 1_000_000) {
      invalidRows.push({
        row: rowNum,
        message: `Log #${rowNum}: Value must be between 0 and 1,000,000.`,
      });
      return;
    }

    const status = normalizeLogStatus(parsedStatus, rawCompleted);
    const completed = status === 'skipped' ? false : rawCompleted;
    const value = status === 'skipped' ? 0 : rawValue;
    const normalizedNote = typeof obj.note === 'string' ? normalizeHabitLogNote(obj.note) : null;
    const key = `${resolvedHabitId}_${date}`;
    if (dedupedLogs.has(key)) {
      intraFileDuplicateCount++;
    }
    dedupedLogs.set(key, {
      id: isValidUuid(obj.id as string) ? (obj.id as string) : generateId(),
      habit_id: resolvedHabitId,
      date,
      completed,
      value,
      status,
      ...(normalizedNote !== null ? { note: normalizedNote } : {}),
      created_at:
        typeof obj.created_at === 'string' && !Number.isNaN(Date.parse(obj.created_at))
          ? obj.created_at
          : nowIso,
      updated_at:
        typeof obj.updated_at === 'string' && !Number.isNaN(Date.parse(obj.updated_at))
          ? obj.updated_at
          : nowIso,
    });
  });

  const existingLogKeysSet = new Set(Object.keys(existingLogs));
  const duplicateKeys: string[] = [];
  const logsToImport: HabitLog[] = [];
  for (const [key, log] of dedupedLogs.entries()) {
    if (existingLogKeysSet.has(key)) {
      duplicateKeys.push(key);
    }
    logsToImport.push(log);
  }

  const dayNotesToImport: Record<string, string> = {};
  if (root.dayNotes && typeof root.dayNotes === 'object' && !Array.isArray(root.dayNotes)) {
    const entries = Object.entries(root.dayNotes as Record<string, unknown>);
    if (entries.length > MAX_IMPORT_DAY_NOTES) {
      return {
        ok: false,
        error: `Backup exceeds the maximum limit of ${MAX_IMPORT_DAY_NOTES} day notes.`,
      };
    }
    for (const [dateStr, content] of entries) {
      if (
        isValidCalendarDate(dateStr) &&
        typeof content === 'string' &&
        content.trim() !== '' &&
        !isPlannerNoteExpired(dateStr)
      ) {
        dayNotesToImport[dateStr] = content.slice(0, 50_000);
      }
    }
  }

  const pausePeriodsToImport: PausePeriod[] = [];
  const rawPausePeriods = root.pausePeriods ?? root.pause_periods;
  if (rawPausePeriods !== undefined) {
    if (!Array.isArray(rawPausePeriods)) {
      return { ok: false, error: 'Backup file has an invalid "pausePeriods" collection.' };
    }
    if (rawPausePeriods.length > MAX_PAUSE_PERIODS) {
      return {
        ok: false,
        error: `Backup exceeds the maximum limit of ${MAX_PAUSE_PERIODS} pause periods.`,
      };
    }
    rawPausePeriods.forEach((rawPeriod, idx) => {
      const checked = validatePausePeriodInput(rawPeriod, idx);
      if (!checked.valid) {
        invalidRows.push({ row: idx + 1, message: `Pause period #${idx + 1}: ${checked.error}` });
        return;
      }
      pausePeriodsToImport.push(checked.period);
    });
  }

  return {
    ok: true,
    preview: {
      format: 'json',
      totalRows: rawLogs.length,
      validLogCount: logsToImport.length,
      invalidRows,
      newHabits,
      matchedHabits,
      duplicateLogCount: duplicateKeys.length,
      intraFileDuplicateCount,
      dayNotesCount: Object.keys(dayNotesToImport).length,
      pausePeriodsCount: pausePeriodsToImport.length,
      habitsToImport,
      logsToImport,
      dayNotesToImport,
      pausePeriodsToImport,
      existingLogKeys: duplicateKeys,
    },
  };
}

/**
 * Generates a dry-run preview for importing a CSV file with user-confirmed column mapping.
 */
export function previewCsvImport(
  parsed: { headers: string[]; rows: string[][] },
  mapping: CsvColumnMapping,
  existingHabits: Habit[],
  existingLogs: Record<string, HabitLog>
): { ok: true; preview: ImportPreviewResult } | { ok: false; error: string } {
  if (!mapping.title || !mapping.date) {
    return {
      ok: false,
      error: 'Please map both Habit Title and Date columns before previewing.',
    };
  }

  if (parsed.rows.length > MAX_IMPORT_LOG_ROWS) {
    return {
      ok: false,
      error: `CSV exceeds the maximum limit of ${MAX_IMPORT_LOG_ROWS.toLocaleString()} rows.`,
    };
  }

  const headerIndex = new Map(parsed.headers.map((h, i) => [h, i]));
  const getCell = (row: string[], col: string | null): string => {
    if (!col) return '';
    const idx = headerIndex.get(col);
    if (idx === undefined) return '';
    return (row[idx] ?? '').trim();
  };

  const existingById = new Map(existingHabits.map((h) => [h.id, h]));
  const existingByTitle = new Map(existingHabits.map((h) => [h.title.trim().toLowerCase(), h]));

  const invalidRows: ImportRowError[] = [];
  const newHabitsMap = new Map<string, Habit>();
  const matchedHabitsMap = new Map<string, MatchedHabitSummary>();
  const earliestDateByHabitId = new Map<string, string>();
  const maxValByHabitId = new Map<string, number>();
  const dedupedLogs = new Map<string, HabitLog>();
  let intraFileDuplicateCount = 0;

  let nextOrder = existingHabits.reduce((max, h) => Math.max(max, h.order), -1) + 1;
  const nowIso = new Date().toISOString();

  for (let i = 0; i < parsed.rows.length; i++) {
    const row = parsed.rows[i];
    const rowNum = i + 2; // 1-indexed including header row

    const rawTitle = getCell(row, mapping.title);
    if (!rawTitle) {
      invalidRows.push({ row: rowNum, message: 'Missing habit title.' });
      continue;
    }
    const cleanTitle = rawTitle.slice(0, 200);
    const titleKey = cleanTitle.toLowerCase();

    const rawDate = getCell(row, mapping.date);
    const date = normalizeImportedDate(rawDate);
    if (!date) {
      invalidRows.push({
        row: rowNum,
        message: `Invalid date "${rawDate || '(empty)'}". Expected YYYY-MM-DD.`,
      });
      continue;
    }

    const rawStatus = getCell(row, mapping.status);
    const rawCompleted = getCell(row, mapping.completed);
    const rawValue = getCell(row, mapping.value);

    let numericValue: number | null = null;
    if (rawValue !== '') {
      const parsedNum = Number(rawValue);
      if (!Number.isFinite(parsedNum) || parsedNum < 0 || parsedNum > 1_000_000) {
        invalidRows.push({
          row: rowNum,
          message: `Invalid numeric value "${rawValue}".`,
        });
        continue;
      }
      numericValue = parsedNum;
    }

    let status: HabitLogStatus;
    let completed: boolean;
    if (mapping.status && rawStatus !== '') {
      const parsedStatus = parseLogStatus(rawStatus);
      if (parsedStatus === null) {
        invalidRows.push({
          row: rowNum,
          message: `Unrecognized log status "${rawStatus}".`,
        });
        continue;
      }
      status = parsedStatus;
      completed = status === 'completed';
    } else if (mapping.completed && rawCompleted !== '') {
      const parsedStatus = parseLogStatus(rawCompleted);
      if (parsedStatus === null) {
        invalidRows.push({
          row: rowNum,
          message: `Unrecognized completion status "${rawCompleted}".`,
        });
        continue;
      }
      status = parsedStatus;
      completed = status === 'completed';
    } else if (numericValue !== null) {
      completed = numericValue > 0;
      status = completed ? 'completed' : 'incomplete';
    } else {
      // If neither status, completed, nor value is mapped, presence of a row means completed
      completed = true;
      status = 'completed';
    }

    const finalValue =
      status === 'skipped' ? 0 : numericValue !== null ? numericValue : completed ? 1 : 0;

    // Resolve habit (existing by ID -> existing by title -> new habit by title)
    const rawHabitId = getCell(row, mapping.habitId);
    const matchedById = isValidUuid(rawHabitId) ? existingById.get(rawHabitId) : undefined;
    const matchedByTitle = !matchedById ? existingByTitle.get(titleKey) : undefined;
    const existing = matchedById || matchedByTitle;

    let habitId: string;
    if (existing) {
      habitId = existing.id;
      if (!matchedHabitsMap.has(existing.id)) {
        matchedHabitsMap.set(existing.id, {
          importedTitle: cleanTitle,
          existingHabit: existing,
          matchBy: matchedById ? 'id' : 'title',
        });
      }
    } else {
      let created = newHabitsMap.get(titleKey);
      if (!created) {
        if (newHabitsMap.size >= MAX_IMPORT_HABITS) {
          invalidRows.push({
            row: rowNum,
            message: `Exceeded maximum of ${MAX_IMPORT_HABITS} new habits in a single import.`,
          });
          continue;
        }
        const rawCategory = getCell(row, mapping.category).toLowerCase();
        const category: HabitCategory = VALID_HABIT_CATEGORIES.has(rawCategory as HabitCategory)
          ? (rawCategory as HabitCategory)
          : 'productivity';

        const rawType = getCell(row, mapping.type).toLowerCase();
        const type: HabitType = rawType === 'number' ? 'number' : 'boolean';

        const rawNature = getCell(row, mapping.nature).toLowerCase();
        const nature: HabitNature = rawNature === 'dont' ? 'dont' : 'do';

        const rawFrequency = getCell(row, mapping.frequency).toLowerCase();
        const frequency: HabitFrequency = VALID_HABIT_FREQUENCIES.has(
          rawFrequency as HabitFrequency
        )
          ? (rawFrequency as HabitFrequency)
          : 'daily';

        if (frequency === 'weekly' && nature === 'dont') {
          invalidRows.push({
            row: rowNum,
            message: `Weekly frequency is only supported for build habits ("${cleanTitle}").`,
          });
          continue;
        }

        let weekly_target: number | undefined;
        if (frequency === 'weekly') {
          const rawWeeklyTarget = getCell(row, mapping.weeklyTarget);
          if (rawWeeklyTarget !== '') {
            const parsedWeeklyTarget = Number(rawWeeklyTarget);
            if (
              !Number.isInteger(parsedWeeklyTarget) ||
              parsedWeeklyTarget < 1 ||
              parsedWeeklyTarget > 7
            ) {
              invalidRows.push({
                row: rowNum,
                message: `Invalid weekly target "${rawWeeklyTarget}". Expected an integer between 1 and 7.`,
              });
              continue;
            }
            weekly_target = parsedWeeklyTarget;
          } else {
            weekly_target = 1;
          }
        }

        const rawTargetVal = Number(getCell(row, mapping.targetValue));
        const target_value =
          Number.isFinite(rawTargetVal) && rawTargetVal > 0 && rawTargetVal <= 1_000_000
            ? rawTargetVal
            : 1;

        const target_unit = getCell(row, mapping.targetUnit).slice(0, 50);
        const archivedFlag = parseCompletedFlag(getCell(row, mapping.archived)) ?? false;

        created = {
          id: isValidUuid(rawHabitId) ? rawHabitId : generateId(),
          title: cleanTitle,
          description: '',
          category,
          color: '#A83B24',
          icon: 'Flame',
          type: target_value > 1 ? 'number' : type,
          nature,
          ...(nature === 'dont'
            ? { weaning: { enabled: true, protocol: 'exponential' as const } }
            : {}),
          target_value,
          target_unit,
          frequency,
          custom_days: [],
          ...(weekly_target !== undefined ? { weekly_target } : {}),
          archived: archivedFlag,
          order: nextOrder++,
          created_at: `${date}T00:00:00.000Z`,
        };
        newHabitsMap.set(titleKey, created);
      }
      habitId = created.id;
    }

    const prevEarliest = earliestDateByHabitId.get(habitId);
    if (!prevEarliest || date < prevEarliest) {
      earliestDateByHabitId.set(habitId, date);
    }
    const prevMax = maxValByHabitId.get(habitId) ?? 0;
    if (finalValue > prevMax) {
      maxValByHabitId.set(habitId, finalValue);
    }

    const rawNote = getCell(row, mapping.note);
    const normalizedNote = normalizeHabitLogNote(rawNote);

    const key = `${habitId}_${date}`;
    if (dedupedLogs.has(key)) {
      intraFileDuplicateCount++;
    }
    dedupedLogs.set(key, {
      id: generateId(),
      habit_id: habitId,
      date,
      completed,
      value: finalValue,
      status,
      ...(normalizedNote !== null ? { note: normalizedNote } : {}),
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  // Ensure each newly created habit has created_at <= earliest imported log date
  // so streak calculations work accurately across multi-year history.
  const newHabits: Habit[] = [];
  for (const habit of newHabitsMap.values()) {
    const earliest = earliestDateByHabitId.get(habit.id);
    if (earliest) {
      habit.created_at = `${earliest}T00:00:00.000Z`;
    }
    const maxVal = maxValByHabitId.get(habit.id) ?? 0;
    if (maxVal > 1 && habit.type === 'boolean') {
      habit.type = 'number';
      if (habit.target_value <= 1) {
        habit.target_value = maxVal;
      }
    }
    newHabits.push(habit);
  }

  const existingLogKeysSet = new Set(Object.keys(existingLogs));
  const duplicateKeys: string[] = [];
  const logsToImport: HabitLog[] = [];
  for (const [key, log] of dedupedLogs.entries()) {
    if (existingLogKeysSet.has(key)) {
      duplicateKeys.push(key);
    }
    logsToImport.push(log);
  }

  return {
    ok: true,
    preview: {
      format: 'csv',
      totalRows: parsed.rows.length,
      validLogCount: logsToImport.length,
      invalidRows,
      newHabits,
      matchedHabits: [...matchedHabitsMap.values()],
      duplicateLogCount: duplicateKeys.length,
      intraFileDuplicateCount,
      dayNotesCount: 0,
      pausePeriodsCount: 0,
      // For CSV imports, only insert newly created habits; leave existing habit metadata intact.
      habitsToImport: newHabits,
      logsToImport,
      dayNotesToImport: {},
      pausePeriodsToImport: [],
      existingLogKeys: duplicateKeys,
    },
  };
}

/**
 * Splits habit imports into two RLS-safe passes:
 * - Pass 1: inserts/updates all habits with replacement_habit_id cleared.
 * - Pass 2: links replacement_habit_id + [REPLACE:...] description only for valid owned targets.
 */
export function planTwoPassHabitImport(
  habits: Habit[],
  existingOwnedHabitIds: Set<string>
): {
  passOneHabits: Array<Habit & { serializedDescriptionPassOne: string }>;
  passTwoLinks: Array<{
    habitId: string;
    replacementHabitId: string;
    serializedDescriptionPassTwo: string;
  }>;
} {
  const allOwnedIds = new Set<string>(existingOwnedHabitIds);
  for (const h of habits) {
    if (isValidUuid(h.id)) allOwnedIds.add(h.id);
  }

  const passOneHabits: Array<Habit & { serializedDescriptionPassOne: string }> = [];
  const passTwoLinks: Array<{
    habitId: string;
    replacementHabitId: string;
    serializedDescriptionPassTwo: string;
  }> = [];

  for (const habit of habits) {
    const withoutReplacement: Habit = {
      ...habit,
      replacement_habit_id: undefined,
    };
    const serializedDescriptionPassOne = serializeHabitDescription(withoutReplacement);
    passOneHabits.push({
      ...withoutReplacement,
      serializedDescriptionPassOne,
    });

    if (
      habit.nature === 'dont' &&
      habit.replacement_habit_id &&
      isValidUuid(habit.replacement_habit_id) &&
      habit.replacement_habit_id !== habit.id &&
      allOwnedIds.has(habit.replacement_habit_id)
    ) {
      const serializedDescriptionPassTwo = serializeHabitDescription({
        ...habit,
        replacement_habit_id: habit.replacement_habit_id,
      });
      passTwoLinks.push({
        habitId: habit.id,
        replacementHabitId: habit.replacement_habit_id,
        serializedDescriptionPassTwo,
      });
    }
  }

  return { passOneHabits, passTwoLinks };
}
