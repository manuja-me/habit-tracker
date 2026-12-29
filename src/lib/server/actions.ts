'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { requireAuth } from './auth';
import { isValidUuid, safeAvatarUrl } from '../auth/validation';
import { getPublicSupabaseConfig } from '../supabase/config';
import {
  MAX_HISTORY_DAYS,
  RECENT_LOG_WINDOW_DAYS,
  buildHabitDashboardPayload,
  filterOrphanDbLogs,
  formatCutoffDate,
  mapActiveDayNotesToRecord,
  mapDbHabitRow,
  mapDbLogRow,
  mapDbLogsToRecord,
  purgeExpiredDayNotes,
  type ActionUserSummary,
  type DbDayNoteRecord,
  type DbHabitRecord,
  type ProfileRow,
} from './habit-data';
import type {
  ActionErrorKind,
  Habit,
  HabitCategory,
  HabitFrequency,
  HabitLog,
  HabitTimeOfDay,
  PausePeriod,
  Project,
  ProjectGroup,
  ProjectStatus,
  ProjectTask,
} from '../types';
import { normalizeHabitTimeOfDay } from '../utils/time-of-day';
import { getPlannerCutoffDateString, isPlannerNoteExpired } from '../utils/date';
import { serializeHabitDescription } from '../utils/habit-serialization';
import {
  mergePausePeriods,
  sanitizePausePeriods,
  validatePausePeriodsList,
} from '../utils/pause-periods';
import {
  classifyImportOutcome,
  isValidCalendarDate,
  planTwoPassHabitImport,
  MAX_IMPORT_DAY_NOTES,
  MAX_IMPORT_HABITS,
  MAX_IMPORT_LOG_ROWS,
  type BulkImportStatus,
  type ImportDuplicateMode,
} from '../utils/export-import';
import {
  buildHabitLogUpsertRow,
  validateHabitLogInput,
  type HabitLogUpsertRow,
} from './habit-log-validation';
import {
  buildFullLogKeysetFilter,
  fetchActiveHabitLogs,
  parseIsoTimestamp,
  readLogs,
  type DbLogRecord,
  type FullLogCursor,
  type LogPage,
  type LogsSyncMode,
} from './log-sync';
import { runWithConcurrency } from './concurrency';

interface DbProjectRecord {
  id: string;
  title: string;
  notes: string;
  status: ProjectStatus;
  group_id: string | null;
  tasks: ProjectTask[];
  sort_order: number;
  created_at: string;
}

const MAX_FUTURE_WATERMARK_SKEW_MS = 5 * 60 * 1000;

function resolveValidSinceIso(sinceUpdatedAt: string | null | undefined, now: Date): string | null {
  const parsedMs = parseIsoTimestamp(sinceUpdatedAt);
  if (parsedMs === null) return null;
  const nowMs = now.getTime();
  const oldestAllowedMs = nowMs - MAX_HISTORY_DAYS * 24 * 60 * 60 * 1000;
  if (parsedMs < oldestAllowedMs || parsedMs > nowMs + MAX_FUTURE_WATERMARK_SKEW_MS) {
    return null;
  }
  return new Date(parsedMs).toISOString();
}
const SAFE_CLIENT_ERRORS = new Set([
  'Unauthorized: Valid session required.',
  'The signed-in account changed. Please sign in again.',
  'Invalid authenticated user ID.',
]);

const VALID_HABIT_CATEGORIES = new Set<HabitCategory>([
  'productivity',
  'health',
  'fitness',
  'mindfulness',
  'learning',
  'finance',
  'lifestyle',
]);
const VALID_HABIT_FREQUENCIES = new Set<HabitFrequency>([
  'daily',
  'weekdays',
  'weekends',
  'custom',
  'weekly',
]);
const VALID_HABIT_TIME_OF_DAYS = new Set<HabitTimeOfDay>([
  'morning',
  'afternoon',
  'evening',
  'anytime',
]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const ICON_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const OWNERSHIP_OR_FK_ERROR_CODES = new Set(['42501', '23503']);

const PERMANENT_PG_ERROR_CODES = new Set([
  '42501', // insufficient_privilege / RLS violation
  '23503', // foreign_key_violation
  '23502', // not_null_violation
  '23514', // check_violation
  '22P02', // invalid_text_representation
  '22003', // numeric_value_out_of_range
  '22007', // invalid_datetime_format
  'PGRST116',
  'PGRST204',
  'PGRST301',
]);

function classifyServerActionError(err: unknown): ActionErrorKind {
  if (err instanceof Error) {
    if (
      err.message === 'Unauthorized: Valid session required.' ||
      err.message.startsWith('Unauthorized:')
    ) {
      return 'auth';
    }
    if (
      err.message === 'The signed-in account changed. Please sign in again.' ||
      err.message === 'Invalid authenticated user ID.'
    ) {
      return 'permanent';
    }
  }
  if (err && typeof err === 'object') {
    const maybeErr = err as { code?: unknown; status?: unknown; statusCode?: unknown };
    if (typeof maybeErr.code === 'string' && PERMANENT_PG_ERROR_CODES.has(maybeErr.code)) {
      return 'permanent';
    }
    const status =
      typeof maybeErr.status === 'number'
        ? maybeErr.status
        : typeof maybeErr.statusCode === 'number'
          ? maybeErr.statusCode
          : null;
    if (status !== null) {
      if (status === 401) return 'auth';
      if (status === 408 || status === 429 || status >= 500) return 'retryable';
      if (status >= 400 && status < 500) return 'permanent';
    }
  }
  return 'retryable';
}

function permanentActionError(error: string): {
  success: false;
  error: string;
  errorKind: 'permanent';
  retryable: false;
} {
  return { success: false, error, errorKind: 'permanent', retryable: false };
}

function caughtActionError(
  err: unknown,
  defaultMessage: string
): {
  success: false;
  error: string;
  errorKind: ActionErrorKind;
  retryable: boolean;
} {
  const errorKind = classifyServerActionError(err);
  return {
    success: false,
    error: getErrorMessage(err, defaultMessage),
    errorKind,
    retryable: errorKind === 'retryable',
  };
}

function getErrorMessage(err: unknown, defaultMessage = 'An unexpected error occurred'): string {
  if (
    err instanceof Error &&
    (SAFE_CLIENT_ERRORS.has(err.message) || err.message.startsWith('Unauthorized:'))
  ) {
    return err.message;
  }
  console.error('Server action error:', err);
  return defaultMessage;
}

function getPostgresErrorCode(err: unknown): string | null {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function getWriteErrorMessage(
  err: unknown,
  defaultMessage: string,
  referenceNotFoundMessage?: string
): string {
  const code = getPostgresErrorCode(err);
  if (referenceNotFoundMessage && code !== null && OWNERSHIP_OR_FK_ERROR_CODES.has(code)) {
    return referenceNotFoundMessage;
  }
  return getErrorMessage(err, defaultMessage);
}

async function requireExpectedAccount(expectedUserId?: string) {
  const auth = await requireAuth();
  if (expectedUserId !== undefined && auth.user.id !== expectedUserId) {
    throw new Error('The signed-in account changed. Please sign in again.');
  }
  return auth;
}

export type { ActionUserSummary };

type OwnedTable = 'habits' | 'projects' | 'project_groups';

type MutationActionResult = {
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
};

async function deleteOwnedRecord(
  table: OwnedTable,
  id: string,
  expectedUserId: string | undefined,
  invalidIdMessage: string,
  defaultErrorMessage: string
): Promise<MutationActionResult> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!isValidUuid(id)) {
      return permanentActionError(invalidIdMessage);
    }

    const { error } = await supabase.from(table).delete().eq('id', id).eq('user_id', user.id);
    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    const errorKind = classifyServerActionError(err);
    return {
      success: false,
      error: getErrorMessage(err, defaultErrorMessage),
      errorKind,
      retryable: errorKind === 'retryable',
    };
  }
}

async function upsertOwnedRecord(
  supabase: SupabaseClient,
  table: OwnedTable,
  id: string,
  userId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const { error } = await supabase
    .from(table)
    .upsert({ ...payload, id, user_id: userId }, { onConflict: 'id' });
  if (error) throw error;
}

async function findOwnedHabitIds(
  supabase: SupabaseClient,
  userId: string,
  habitIds: string[]
): Promise<Set<string>> {
  const { data: ownedHabits, error } = await supabase
    .from('habits')
    .select('id')
    .in('id', habitIds)
    .eq('user_id', userId);
  if (error) throw error;
  return new Set((ownedHabits ?? []).map((h: { id: string }) => h.id));
}

export interface GetHabitsAndLogsOptions {
  sinceUpdatedAt?: string | null;
  logsSince?: string | null;
  windowDays?: number;
}

export async function getHabitsAndLogsAction(
  expectedUserId?: string,
  options?: GetHabitsAndLogsOptions
): Promise<{
  success: boolean;
  isConfigured: boolean;
  habits?: Habit[];
  logs?: Record<string, HabitLog>;
  logsMode?: LogsSyncMode;
  logsCursor?: string | null;
  dayNotes?: Record<string, string>;
  pausePeriods?: PausePeriod[];
  lastActiveAt?: string | null;
  syncMode?: 'window' | 'delta';
  syncedAt?: string;
  windowStartDate?: string;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
  user?: ActionUserSummary;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);

    const now = new Date();
    const requestedWindowDays =
      typeof options?.windowDays === 'number' && Number.isFinite(options.windowDays)
        ? Math.min(MAX_HISTORY_DAYS, Math.max(1, Math.floor(options.windowDays)))
        : RECENT_LOG_WINDOW_DAYS;
    const maxHistoryCutoffDateStr = formatCutoffDate(now, MAX_HISTORY_DAYS);
    const windowStartDateStr = formatCutoffDate(now, requestedWindowDays);
    const validSinceIso = resolveValidSinceIso(options?.sinceUpdatedAt ?? options?.logsSince, now);
    const isDelta = validSinceIso !== null;
    const plannerCutoffDateStr = getPlannerCutoffDateString(now);

    if (!isDelta) {
      void purgeExpiredDayNotes(supabase, user.id, now).catch(() => {});
    }

    const [habitsRes, logsRes, notesRes, profileRes] = await Promise.all([
      supabase
        .from('habits')
        .select('*')
        .eq('user_id', user.id)
        .order('sort_order', { ascending: true }),
      fetchActiveHabitLogs({
        supabase,
        userId: user.id,
        cutoffDateStr: isDelta ? maxHistoryCutoffDateStr : windowStartDateStr,
        logsSince: validSinceIso ?? undefined,
        now,
      }),
      supabase
        .from('day_notes')
        .select('date, content, created_at, updated_at')
        .eq('user_id', user.id)
        .gt('date', plannerCutoffDateStr),
      supabase
        .from('profiles')
        .select('display_name, avatar_url, last_seen_at, pause_periods, updated_at')
        .eq('id', user.id)
        .maybeSingle(),
    ]);

    if (habitsRes.error) throw habitsRes.error;
    if (logsRes.error) throw logsRes.error;
    if (notesRes.error) throw notesRes.error;

    const profileRow = (!profileRes.error ? (profileRes.data as ProfileRow | null) : null) ?? null;
    const profileDisplayName = profileRow?.display_name?.trim() || '';
    const profileAvatarUrl =
      profileRow?.avatar_url != null ? safeAvatarUrl(profileRow.avatar_url) : user.avatarUrl;
    const userSummary: ActionUserSummary = {
      id: user.id,
      username: profileDisplayName || user.displayName,
      email: user.email,
      avatarUrl: profileAvatarUrl,
      provider: user.provider,
    };

    const payload = buildHabitDashboardPayload({
      habitsRows: habitsRes.data as DbHabitRecord[] | null,
      logsRows: logsRes.data as DbLogRecord[] | null,
      notesRows: notesRes.data as DbDayNoteRecord[] | null,
      profileRow,
      now,
    });

    return {
      success: true,
      isConfigured: true,
      habits: payload.habits,
      logs: payload.logs,
      logsMode: logsRes.logsMode,
      logsCursor: logsRes.logsCursor,
      dayNotes: payload.dayNotes,
      pausePeriods: payload.pausePeriods,
      lastActiveAt: payload.lastActiveAt,
      syncMode: isDelta ? 'delta' : 'window',
      syncedAt: payload.syncedAt,
      windowStartDate: isDelta ? undefined : windowStartDateStr,
      user: userSummary,
    };
  } catch (err: unknown) {
    const errorKind = classifyServerActionError(err);
    return {
      success: false,
      isConfigured: Boolean(getPublicSupabaseConfig()),
      error: getErrorMessage(err, 'Failed to fetch data'),
      errorKind,
      retryable: errorKind === 'retryable',
    };
  }
}

export async function getHistoricalHabitLogsAction(
  expectedUserId?: string,
  beforeDate?: string
): Promise<{
  success: boolean;
  isConfigured: boolean;
  logs?: Record<string, HabitLog>;
  rangeStartDate?: string;
  rangeEndDate?: string;
  error?: string;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    const now = new Date();
    const minCutoffDateStr = formatCutoffDate(now, MAX_HISTORY_DAYS);
    const defaultUpperDateStr = formatCutoffDate(now, RECENT_LOG_WINDOW_DAYS);
    const todayStr = now.toISOString().split('T')[0];

    let upperDateStr = defaultUpperDateStr;
    if (typeof beforeDate === 'string' && DATE_RE.test(beforeDate)) {
      if (beforeDate > todayStr) {
        upperDateStr = todayStr;
      } else {
        upperDateStr = beforeDate;
      }
    }

    if (upperDateStr <= minCutoffDateStr) {
      return {
        success: true,
        isConfigured: true,
        logs: {},
        rangeStartDate: minCutoffDateStr,
        rangeEndDate: upperDateStr,
      };
    }

    const [habitsRes, logsRes] = await Promise.all([
      supabase.from('habits').select('id').eq('user_id', user.id).eq('archived', false),
      fetchActiveHabitLogs({
        supabase,
        userId: user.id,
        cutoffDateStr: minCutoffDateStr,
        beforeDateStr: upperDateStr,
        now,
      }),
    ]);

    if (habitsRes.error) throw habitsRes.error;
    if (logsRes.error) throw logsRes.error;

    const validHabitIdSet = new Set(
      ((habitsRes.data as Array<{ id: string }>) || []).map((h) => h.id)
    );
    const logsData = ((logsRes.data as DbLogRecord[]) || []).filter((l) =>
      validHabitIdSet.has(l.habit_id)
    );

    return {
      success: true,
      isConfigured: true,
      logs: mapDbLogsToRecord(logsData),
      rangeStartDate: minCutoffDateStr,
      rangeEndDate: upperDateStr,
    };
  } catch (err: unknown) {
    return {
      success: false,
      isConfigured: Boolean(getPublicSupabaseConfig()),
      error: getErrorMessage(err, 'Failed to fetch historical logs'),
    };
  }
}

export async function recordAccountVisitAction(
  expectedUserId?: string
): Promise<{ success: boolean }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    const { error } = await supabase
      .from('profiles')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', user.id);
    return { success: !error };
  } catch {
    return { success: false };
  }
}

export async function savePausePeriodsAction(
  pausePeriods: PausePeriod[],
  expectedUserId?: string
): Promise<{ success: boolean; pausePeriods?: PausePeriod[]; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    const checked = validatePausePeriodsList(pausePeriods);
    if (!checked.valid) {
      return { success: false, error: checked.error };
    }

    const { error } = await supabase
      .from('profiles')
      .update({
        pause_periods: checked.periods,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);
    if (error) throw error;

    return { success: true, pausePeriods: checked.periods };
  } catch (err: unknown) {
    return {
      success: false,
      error: getErrorMessage(err, 'Failed to save vacation pause periods'),
    };
  }
}

function validateHabitFields(
  habit: Habit,
  options: {
    validateWeeklyTarget: boolean;
    replacementMode: 'quit-only' | 'non-empty';
  }
): { error: string | null; replacementId: string | null } {
  if (!habit || !isValidUuid(habit.id)) {
    return { error: 'Invalid habit ID.', replacementId: null };
  }
  if (!habit.title || typeof habit.title !== 'string' || !habit.title.trim()) {
    return { error: 'Habit title is required.', replacementId: null };
  }
  if (!VALID_HABIT_CATEGORIES.has(habit.category)) {
    return { error: 'Invalid habit category.', replacementId: null };
  }
  if (habit.time_of_day !== undefined && !VALID_HABIT_TIME_OF_DAYS.has(habit.time_of_day)) {
    return { error: 'Invalid habit time of day.', replacementId: null };
  }
  if (typeof habit.color !== 'string' || !HEX_COLOR_RE.test(habit.color.trim())) {
    return { error: 'Invalid habit color.', replacementId: null };
  }
  if (typeof habit.icon !== 'string' || !ICON_NAME_RE.test(habit.icon.trim())) {
    return { error: 'Invalid habit icon.', replacementId: null };
  }
  if (habit.type !== 'boolean' && habit.type !== 'number') {
    return { error: 'Invalid habit type.', replacementId: null };
  }
  if (habit.nature !== undefined && habit.nature !== 'do' && habit.nature !== 'dont') {
    return { error: 'Invalid habit nature.', replacementId: null };
  }
  if (!VALID_HABIT_FREQUENCIES.has(habit.frequency)) {
    return { error: 'Invalid habit frequency.', replacementId: null };
  }
  if (options.validateWeeklyTarget) {
    if (habit.frequency === 'weekly' && habit.nature === 'dont') {
      return { error: 'Weekly frequency is only supported for build habits.', replacementId: null };
    }
    if (habit.frequency === 'weekly') {
      if (
        !Number.isInteger(habit.weekly_target) ||
        (habit.weekly_target as number) < 1 ||
        (habit.weekly_target as number) > 7
      ) {
        return {
          error: 'Weekly target must be an integer between 1 and 7.',
          replacementId: null,
        };
      }
    } else if (
      habit.weekly_target !== undefined &&
      habit.weekly_target !== null &&
      (!Number.isInteger(habit.weekly_target) || habit.weekly_target < 1 || habit.weekly_target > 7)
    ) {
      return {
        error: 'Weekly target must be an integer between 1 and 7.',
        replacementId: null,
      };
    }
  }
  if (
    habit.custom_days !== undefined &&
    (!Array.isArray(habit.custom_days) ||
      habit.custom_days.length > 7 ||
      habit.custom_days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
  ) {
    return { error: 'Invalid custom days.', replacementId: null };
  }
  if (
    habit.target_value !== undefined &&
    (!Number.isFinite(habit.target_value) ||
      habit.target_value <= 0 ||
      habit.target_value > 1_000_000)
  ) {
    return { error: 'Invalid target value.', replacementId: null };
  }
  if (
    habit.order !== undefined &&
    (!Number.isFinite(habit.order) || habit.order < 0 || habit.order > 100_000)
  ) {
    return { error: 'Invalid habit order.', replacementId: null };
  }
  if (habit.description !== undefined && typeof habit.description !== 'string') {
    return { error: 'Invalid habit description.', replacementId: null };
  }

  if (options.replacementMode === 'quit-only') {
    const rawReplacementId =
      habit.nature === 'dont' && habit.replacement_habit_id != null
        ? String(habit.replacement_habit_id).trim()
        : '';
    const replacementId = rawReplacementId || null;
    if (replacementId && !isValidUuid(replacementId)) {
      return { error: 'Invalid replacement habit ID.', replacementId: null };
    }
    if (replacementId === habit.id) {
      return { error: 'A habit cannot replace itself.', replacementId: null };
    }
    return { error: null, replacementId };
  }

  if (habit.replacement_habit_id !== undefined && habit.replacement_habit_id !== '') {
    const replacementId = String(habit.replacement_habit_id).trim();
    if (!isValidUuid(replacementId)) {
      return { error: 'Invalid replacement habit ID.', replacementId: null };
    }
    if (replacementId === habit.id) {
      return { error: 'A habit cannot replace itself.', replacementId: null };
    }
    return { error: null, replacementId };
  }

  return { error: null, replacementId: null };
}

export async function saveHabitAction(
  habit: Habit,
  expectedUserId?: string
): Promise<{
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
}> {
  let replacementId: string | null = null;
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    const validation = validateHabitFields(habit, {
      validateWeeklyTarget: true,
      replacementMode: 'quit-only',
    });
    if (validation.error) {
      return permanentActionError(validation.error);
    }
    replacementId = validation.replacementId;

    const cleanTitle = habit.title.trim().slice(0, 200);
    const cleanDescription = habit.description ? habit.description.slice(0, 5000) : '';
    const cleanColor = habit.color.trim();
    const cleanIcon = habit.icon.trim();
    const cleanTargetValue = habit.target_value ?? 1;
    const cleanCustomDays = habit.custom_days ? [...new Set(habit.custom_days)] : [];
    const cleanOrder = habit.order === undefined ? 0 : Math.trunc(habit.order);

    const storedDesc = serializeHabitDescription({
      ...habit,
      description: cleanDescription,
      replacement_habit_id: replacementId ?? undefined,
    });

    const habitPayload = {
      id: habit.id,
      user_id: user.id,
      title: cleanTitle,
      description: storedDesc,
      category: habit.category,
      time_of_day: normalizeHabitTimeOfDay(habit.time_of_day),
      color: cleanColor,
      icon: cleanIcon,
      type: habit.type,
      target_value: cleanTargetValue,
      target_unit:
        typeof habit.target_unit === 'string' ? habit.target_unit.trim().slice(0, 50) : '',
      frequency: habit.frequency,
      custom_days: habit.frequency === 'custom' ? cleanCustomDays : [],
      weekly_target: habit.frequency === 'weekly' ? (habit.weekly_target as number) : null,
      archived: Boolean(habit.archived),
      sort_order: cleanOrder,
      replacement_habit_id: replacementId,
      updated_at: new Date().toISOString(),
    };

    await upsertOwnedRecord(supabase, 'habits', habit.id, user.id, habitPayload);
    return { success: true };
  } catch (err: unknown) {
    const errorKind = classifyServerActionError(err);
    return {
      success: false,
      error: getWriteErrorMessage(
        err,
        'Failed to save habit',
        replacementId ? 'Replacement habit not found.' : undefined
      ),
      errorKind,
      retryable: errorKind === 'retryable',
    };
  }
}

export async function deleteHabitAction(
  habitId: string,
  expectedUserId?: string
): Promise<{
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
}> {
  return deleteOwnedRecord(
    'habits',
    habitId,
    expectedUserId,
    'Invalid habit ID.',
    'Failed to delete habit'
  );
}

export async function saveHabitLogAction(
  log: HabitLog,
  expectedUserId?: string
): Promise<{
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    const validation = validateHabitLogInput(log, 'format');
    if (!validation.valid) {
      return permanentActionError(validation.error);
    }

    const { error } = await supabase
      .from('habit_logs')
      .upsert(buildHabitLogUpsertRow(log, user.id), { onConflict: 'habit_id,date' });

    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    const errorKind = classifyServerActionError(err);
    return {
      success: false,
      error: getWriteErrorMessage(err, 'Failed to save habit log', 'Habit not found.'),
      errorKind,
      retryable: errorKind === 'retryable',
    };
  }
}

export async function saveHabitLogsBatchAction(
  logs: HabitLog[],
  expectedUserId?: string
): Promise<{
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
  missingHabitIds?: string[];
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!Array.isArray(logs) || logs.length > 500) {
      return permanentActionError('Invalid habit logs payload.');
    }
    if (logs.length === 0) {
      return { success: true, missingHabitIds: [] };
    }

    const dedupedByKey = new Map<string, HabitLog>();
    for (const log of logs) {
      const validation = validateHabitLogInput(log, 'format');
      if (!validation.valid) {
        return permanentActionError(validation.error);
      }
      dedupedByKey.set(`${log.habit_id}_${log.date}`, log);
    }

    const dedupedLogs = [...dedupedByKey.values()];
    const nowIso = new Date().toISOString();
    const rows = dedupedLogs.map((log) => buildHabitLogUpsertRow(log, user.id, nowIso));

    const { error } = await supabase
      .from('habit_logs')
      .upsert(rows, { onConflict: 'habit_id,date' });
    if (!error) {
      return { success: true, missingHabitIds: [] };
    }

    const errorCode = getPostgresErrorCode(error);
    if (!errorCode || !OWNERSHIP_OR_FK_ERROR_CODES.has(errorCode)) {
      throw error;
    }

    const uniqueHabitIds = [...new Set(dedupedLogs.map((log) => log.habit_id))];
    const ownedHabitIds = await findOwnedHabitIds(supabase, user.id, uniqueHabitIds);
    const missingHabitIds = uniqueHabitIds.filter((id) => !ownedHabitIds.has(id));
    if (missingHabitIds.length === 0) {
      throw error;
    }

    const validLogs = dedupedLogs.filter((log) => ownedHabitIds.has(log.habit_id));
    if (validLogs.length > 0) {
      const validRows = validLogs.map((log) => buildHabitLogUpsertRow(log, user.id, nowIso));
      const { error: retryError } = await supabase
        .from('habit_logs')
        .upsert(validRows, { onConflict: 'habit_id,date' });
      if (retryError) throw retryError;
    }

    return { success: true, missingHabitIds };
  } catch (err: unknown) {
    const errorKind = classifyServerActionError(err);
    return {
      success: false,
      error: getWriteErrorMessage(err, 'Failed to save habit logs', 'Habit not found.'),
      errorKind,
      retryable: errorKind === 'retryable',
    };
  }
}

export async function reorderHabitsAction(
  orderedHabits: Habit[],
  expectedUserId?: string
): Promise<{
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!Array.isArray(orderedHabits) || orderedHabits.length > 500) {
      return permanentActionError('Invalid habit reorder payload.');
    }
    if (
      orderedHabits.some(
        (h) =>
          !h ||
          typeof h !== 'object' ||
          !isValidUuid(h.id) ||
          !Number.isFinite(h.order) ||
          h.order < 0 ||
          h.order > 100_000
      )
    ) {
      return permanentActionError('Invalid habit item in reorder payload.');
    }

    const results = await Promise.all(
      orderedHabits.map((h) =>
        supabase
          .from('habits')
          .update({ sort_order: Math.trunc(h.order) })
          .eq('id', h.id)
          .eq('user_id', user.id)
      )
    );
    const failed = results.find((result) => result.error);
    if (failed?.error) throw failed.error;
    return { success: true };
  } catch (err: unknown) {
    return caughtActionError(err, 'Failed to reorder habits');
  }
}

export async function saveDayNoteAction(
  date: string,
  content: string,
  expectedUserId?: string
): Promise<{
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!date || typeof date !== 'string' || !DATE_RE.test(date)) {
      return permanentActionError('Invalid date format.');
    }

    void purgeExpiredDayNotes(supabase, user.id).catch(() => {});

    const cleanContent = typeof content === 'string' ? content.slice(0, 50_000) : '';
    if (!cleanContent.trim() || isPlannerNoteExpired(date)) {
      const { error } = await supabase
        .from('day_notes')
        .delete()
        .eq('user_id', user.id)
        .eq('date', date);
      if (error) throw error;
      return { success: true };
    }

    const { error } = await supabase.from('day_notes').upsert(
      {
        user_id: user.id,
        date,
        content: cleanContent,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,date' }
    );
    if (error) throw error;

    return { success: true };
  } catch (err: unknown) {
    return caughtActionError(err, 'Failed to save note');
  }
}

export async function getProjectsAction(expectedUserId?: string): Promise<{
  success: boolean;
  isConfigured: boolean;
  projects?: Project[];
  groups?: ProjectGroup[];
  error?: string;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);

    const [projectsRes, groupsRes] = await Promise.all([
      supabase
        .from('projects')
        .select('id, title, notes, status, group_id, tasks, sort_order, created_at')
        .eq('user_id', user.id)
        .order('sort_order', { ascending: true }),
      supabase
        .from('project_groups')
        .select('id, name, kind, color')
        .eq('user_id', user.id)
        .order('name', { ascending: true }),
    ]);
    if (projectsRes.error) throw projectsRes.error;
    if (groupsRes.error) throw groupsRes.error;

    const projects = ((projectsRes.data || []) as DbProjectRecord[]).map((p) => ({
      id: p.id,
      title: p.title,
      notes: p.notes || '',
      status: p.status,
      group_id: p.group_id ?? null,
      tasks: Array.isArray(p.tasks) ? p.tasks : [],
      order: p.sort_order,
      created_at: p.created_at,
    }));

    return {
      success: true,
      isConfigured: true,
      projects,
      groups: (groupsRes.data || []).map(({ id, name, kind, color }) => ({
        id,
        name,
        kind,
        color,
      })),
    };
  } catch (err: unknown) {
    return {
      success: false,
      isConfigured: Boolean(getPublicSupabaseConfig()),
      error: getErrorMessage(err, 'Failed to load projects'),
    };
  }
}

export async function saveProjectAction(
  project: Project,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  let groupId: string | null = null;
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);

    const title = String(project?.title ?? '')
      .trim()
      .slice(0, 200);
    groupId = project?.group_id ?? null;
    if (!isValidUuid(project?.id)) return { success: false, error: 'Invalid project id.' };
    if (!title) return { success: false, error: 'Project title is required.' };
    if (project.status !== 'active' && project.status !== 'planned') {
      return { success: false, error: 'Invalid status.' };
    }
    if (!Array.isArray(project.tasks) || project.tasks.length > 500) {
      return { success: false, error: 'Invalid subtasks.' };
    }

    if (groupId !== null && !isValidUuid(groupId)) {
      return { success: false, error: 'Invalid organization.' };
    }

    const tasks: ProjectTask[] = project.tasks.map((t) => ({
      id: String(t?.id ?? '').slice(0, 64),
      title: String(t?.title ?? '').slice(0, 500),
      done: Boolean(t?.done),
    }));

    const projectPayload = {
      id: project.id,
      user_id: user.id,
      title,
      notes: String(project.notes ?? '').slice(0, 20_000),
      status: project.status,
      group_id: groupId,
      tasks,
      sort_order: Number.isFinite(project.order) ? Math.trunc(project.order) : 0,
    };

    await upsertOwnedRecord(supabase, 'projects', project.id, user.id, projectPayload);
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: getWriteErrorMessage(
        err,
        'Failed to save project',
        groupId !== null ? 'Organization / person not found.' : undefined
      ),
    };
  }
}

export async function saveProjectGroupAction(
  group: ProjectGroup,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);

    const name = String(group?.name ?? '')
      .trim()
      .slice(0, 100);
    if (!isValidUuid(group?.id)) return { success: false, error: 'Invalid id.' };
    if (!name) return { success: false, error: 'Name is required.' };
    if (group.kind !== 'org' && group.kind !== 'person') {
      return { success: false, error: 'Invalid type.' };
    }
    const cleanColor =
      typeof group.color === 'string' && HEX_COLOR_RE.test(group.color.trim())
        ? group.color.trim()
        : '#A83B24';

    const groupPayload = {
      id: group.id,
      user_id: user.id,
      name,
      kind: group.kind,
      color: cleanColor,
    };

    await upsertOwnedRecord(supabase, 'project_groups', group.id, user.id, groupPayload);
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to save organization') };
  }
}

export async function deleteProjectGroupAction(
  groupId: string,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  return deleteOwnedRecord(
    'project_groups',
    groupId,
    expectedUserId,
    'Invalid id.',
    'Failed to delete organization'
  );
}

export async function deleteProjectAction(
  projectId: string,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  return deleteOwnedRecord(
    'projects',
    projectId,
    expectedUserId,
    'Invalid project id.',
    'Failed to delete project'
  );
}

export async function exportFullHistoryAction(expectedUserId?: string): Promise<{
  success: boolean;
  isConfigured: boolean;
  habits?: Habit[];
  logs?: HabitLog[];
  dayNotes?: Record<string, string>;
  pausePeriods?: PausePeriod[];
  error?: string;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    const now = new Date();
    const plannerCutoffDateStr = getPlannerCutoffDateString(now);

    const [habitsRes, logsRes, notesRes, profileRes] = await Promise.all([
      supabase
        .from('habits')
        .select('*')
        .eq('user_id', user.id)
        .order('sort_order', { ascending: true }),
      readLogs<FullLogCursor>(
        (cursor, pageSize) => {
          let query = supabase
            .from('habit_logs')
            .select('id, habit_id, date, completed, value, status, note, created_at, updated_at')
            .eq('user_id', user.id);

          if (cursor) {
            query = query.or(buildFullLogKeysetFilter(cursor));
          }

          return query
            .order('date', { ascending: false })
            .order('id', { ascending: true })
            .limit(pageSize) as unknown as PromiseLike<LogPage>;
        },
        (lastRow) => ({ date: lastRow.date, id: lastRow.id })
      ),
      supabase
        .from('day_notes')
        .select('date, content, created_at, updated_at')
        .eq('user_id', user.id)
        .gt('date', plannerCutoffDateStr),
      Promise.resolve()
        .then(() =>
          supabase.from('profiles').select('pause_periods').eq('id', user.id).maybeSingle()
        )
        .catch(() => ({ data: null, error: null })),
    ]);

    if (habitsRes.error) throw habitsRes.error;
    if (logsRes.error) throw logsRes.error;
    if (notesRes.error) throw notesRes.error;

    const habitsData = (habitsRes.data as DbHabitRecord[]) || [];
    const logsData = filterOrphanDbLogs(logsRes.data as DbLogRecord[] | null, habitsData);

    const formattedHabits: Habit[] = habitsData.map(mapDbHabitRow);
    const formattedLogs: HabitLog[] = logsData.map(mapDbLogRow);
    const dayNotesMap = mapActiveDayNotesToRecord(notesRes.data as DbDayNoteRecord[] | null, now);
    const pausePeriods = !profileRes.error
      ? sanitizePausePeriods((profileRes.data as ProfileRow | null)?.pause_periods)
      : [];

    return {
      success: true,
      isConfigured: true,
      habits: formattedHabits,
      logs: formattedLogs,
      dayNotes: dayNotesMap,
      pausePeriods,
    };
  } catch (err: unknown) {
    return {
      success: false,
      isConfigured: Boolean(getPublicSupabaseConfig()),
      error: getErrorMessage(err, 'Failed to export habit history'),
    };
  }
}

export interface BulkImportPayload {
  habits: Habit[];
  logs: HabitLog[];
  dayNotes?: Record<string, string>;
  pausePeriods?: PausePeriod[];
  duplicateMode: ImportDuplicateMode;
}

export type { BulkImportStatus };

export interface BulkImportResult {
  success: boolean;
  status: BulkImportStatus;
  habitsCreated: number;
  habitsUpdated: number;
  logsImported: number;
  logsSkipped: number;
  dayNotesImported: number;
  pausePeriodsImported?: number;
  batchErrors: string[];
  error?: string;
}

function buildImportHabitUpdatePayload(
  h: Habit & { serializedDescriptionPassOne: string },
  nowIso: string
) {
  return {
    title: h.title.trim().slice(0, 200),
    description: h.serializedDescriptionPassOne.slice(0, 5000),
    category: h.category,
    time_of_day: normalizeHabitTimeOfDay(h.time_of_day),
    color: h.color.trim(),
    icon: h.icon.trim(),
    type: h.type,
    target_value: h.target_value ?? 1,
    target_unit: typeof h.target_unit === 'string' ? h.target_unit.trim().slice(0, 50) : '',
    frequency: h.frequency,
    custom_days: h.custom_days ? [...new Set(h.custom_days)] : [],
    weekly_target: h.frequency === 'weekly' ? (h.weekly_target as number) : null,
    archived: Boolean(h.archived),
    sort_order: h.order === undefined ? 0 : Math.trunc(h.order),
    replacement_habit_id: null,
    updated_at: nowIso,
  };
}

const IMPORT_CONCURRENCY = 8;

export async function bulkImportDataAction(
  payload: BulkImportPayload,
  expectedUserId?: string
): Promise<BulkImportResult> {
  const emptyResult: BulkImportResult = {
    success: false,
    status: 'failed',
    habitsCreated: 0,
    habitsUpdated: 0,
    logsImported: 0,
    logsSkipped: 0,
    dayNotesImported: 0,
    pausePeriodsImported: 0,
    batchErrors: [],
  };

  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);

    if (!payload || typeof payload !== 'object') {
      return { ...emptyResult, error: 'Invalid import payload.' };
    }
    const { habits, logs, dayNotes, pausePeriods, duplicateMode } = payload;
    if (duplicateMode !== 'skip' && duplicateMode !== 'overwrite') {
      return { ...emptyResult, error: 'Invalid duplicate handling mode.' };
    }
    if (!Array.isArray(habits) || habits.length > MAX_IMPORT_HABITS) {
      return {
        ...emptyResult,
        error: `Import supports up to ${MAX_IMPORT_HABITS} habits per operation.`,
      };
    }
    if (!Array.isArray(logs) || logs.length > MAX_IMPORT_LOG_ROWS) {
      return {
        ...emptyResult,
        error: `Import supports up to ${MAX_IMPORT_LOG_ROWS.toLocaleString()} log rows per operation.`,
      };
    }

    const noteEntries =
      dayNotes && typeof dayNotes === 'object' && !Array.isArray(dayNotes)
        ? Object.entries(dayNotes)
        : [];
    if (noteEntries.length > MAX_IMPORT_DAY_NOTES) {
      return {
        ...emptyResult,
        error: `Import supports up to ${MAX_IMPORT_DAY_NOTES} day notes per operation.`,
      };
    }

    const batchErrors: string[] = [];
    const validatedHabits: Habit[] = [];
    for (const habit of habits) {
      const { error: validationErr } = validateHabitFields(habit, {
        validateWeeklyTarget: true,
        replacementMode: 'non-empty',
      });
      if (validationErr) {
        batchErrors.push(`Skipped habit "${habit?.title || 'unknown'}": ${validationErr}`);
        continue;
      }
      validatedHabits.push(habit);
    }

    // Fetch existing habits owned by this user (never delete existing habits)
    const { data: existingRows, error: existingErr } = await supabase
      .from('habits')
      .select('id')
      .eq('user_id', user.id);
    if (existingErr) throw existingErr;

    const existingIdSet = new Set<string>(
      ((existingRows as Array<{ id: string }>) || []).map((r) => r.id)
    );
    const ownedHabitIds = new Set<string>(existingIdSet);

    const { passOneHabits, passTwoLinks } = planTwoPassHabitImport(validatedHabits, existingIdSet);

    const nowIso = new Date().toISOString();
    const toInsert = passOneHabits.filter((h) => !existingIdSet.has(h.id));
    const toUpdateMap = new Map<string, (typeof passOneHabits)[number]>();
    if (duplicateMode === 'overwrite') {
      for (const h of passOneHabits) {
        if (existingIdSet.has(h.id)) {
          toUpdateMap.set(h.id, h);
        }
      }
    }
    const toUpdate = [...toUpdateMap.values()];

    let habitsCreated = 0;
    let habitsUpdated = 0;

    // Pass 1a & 1b: Run new-habit batch inserts and existing-habit updates concurrently
    // under a shared concurrency bound so disjoint habit rows overlap safely.
    const HABIT_BATCH_SIZE = 50;
    const insertChunks: Array<Array<(typeof toInsert)[number]>> = [];
    for (let i = 0; i < toInsert.length; i += HABIT_BATCH_SIZE) {
      insertChunks.push(toInsert.slice(i, i + HABIT_BATCH_SIZE));
    }

    type PassOneTask =
      | { kind: 'insert'; batchNumber: number; chunk: Array<(typeof toInsert)[number]> }
      | { kind: 'update'; habit: (typeof toUpdate)[number] };
    type PassOneOutcome =
      | { kind: 'insert'; ok: true; insertedIds: string[] }
      | { kind: 'insert'; ok: false; errorMessage: string }
      | { kind: 'update'; ok: true }
      | { kind: 'update'; ok: false; errorMessage: string };

    const passOneTasks: PassOneTask[] = [
      ...insertChunks.map((chunk, idx) => ({
        kind: 'insert' as const,
        batchNumber: idx + 1,
        chunk,
      })),
      ...toUpdate.map((habit) => ({
        kind: 'update' as const,
        habit,
      })),
    ];

    const passOneOutcomes = await runWithConcurrency<PassOneTask, PassOneOutcome>(
      passOneTasks,
      IMPORT_CONCURRENCY,
      async (task) => {
        if (task.kind === 'insert') {
          const rows = task.chunk.map((h) => ({
            id: h.id,
            user_id: user.id,
            ...buildImportHabitUpdatePayload(h, nowIso),
            created_at:
              typeof h.created_at === 'string' && !Number.isNaN(Date.parse(h.created_at))
                ? h.created_at
                : nowIso,
          }));
          try {
            const { error } = await supabase.from('habits').insert(rows);
            if (error) {
              return {
                kind: 'insert',
                ok: false,
                errorMessage: `Habit insert batch ${task.batchNumber} failed (${task.chunk.length} habits).`,
              };
            }
            return {
              kind: 'insert',
              ok: true,
              insertedIds: task.chunk.map((h) => h.id),
            };
          } catch {
            return {
              kind: 'insert',
              ok: false,
              errorMessage: `Habit insert batch ${task.batchNumber} failed (${task.chunk.length} habits).`,
            };
          }
        }

        const h = task.habit;
        try {
          const { error } = await supabase
            .from('habits')
            .update(buildImportHabitUpdatePayload(h, nowIso))
            .eq('id', h.id)
            .eq('user_id', user.id);
          if (error) {
            return {
              kind: 'update',
              ok: false,
              errorMessage: `Failed to update existing habit "${h.title.slice(0, 60)}".`,
            };
          }
          return { kind: 'update', ok: true };
        } catch {
          return {
            kind: 'update',
            ok: false,
            errorMessage: `Failed to update existing habit "${h.title.slice(0, 60)}".`,
          };
        }
      }
    );

    for (const outcome of passOneOutcomes) {
      if (outcome.kind === 'insert') {
        if (outcome.ok) {
          habitsCreated += outcome.insertedIds.length;
          for (const id of outcome.insertedIds) ownedHabitIds.add(id);
        } else {
          batchErrors.push(outcome.errorMessage);
        }
      } else if (outcome.ok) {
        habitsUpdated += 1;
      } else {
        batchErrors.push(outcome.errorMessage);
      }
    }

    // Pass 2: Link replacement_habit_id for quit habits once all parent habits exist in DB
    const dedupedPassTwoLinksMap = new Map<string, (typeof passTwoLinks)[number]>();
    for (const link of passTwoLinks) {
      if (duplicateMode === 'skip' && existingIdSet.has(link.habitId)) {
        continue;
      }
      dedupedPassTwoLinksMap.set(link.habitId, link);
    }
    const eligiblePassTwoLinks = [...dedupedPassTwoLinksMap.values()].filter(
      (link) => ownedHabitIds.has(link.habitId) && ownedHabitIds.has(link.replacementHabitId)
    );

    const passTwoOutcomes = await runWithConcurrency(
      eligiblePassTwoLinks,
      IMPORT_CONCURRENCY,
      async (link) => {
        try {
          const { error } = await supabase
            .from('habits')
            .update({
              replacement_habit_id: link.replacementHabitId,
              description: link.serializedDescriptionPassTwo.slice(0, 5000),
              updated_at: nowIso,
            })
            .eq('id', link.habitId)
            .eq('user_id', user.id);
          return error ? 'Failed to link a replacement habit reference.' : null;
        } catch {
          return 'Failed to link a replacement habit reference.';
        }
      }
    );

    for (const errorMessage of passTwoOutcomes) {
      if (errorMessage) {
        batchErrors.push(errorMessage);
      }
    }

    // Batch upsert habit_logs (onConflict: 'habit_id,date') and day_notes (onConflict: 'user_id,date')
    const dedupedValidLogs = new Map<string, HabitLogUpsertRow>();
    let invalidLogsSkipped = 0;

    for (const log of logs) {
      const validation = validateHabitLogInput(log, 'calendar');
      if (!validation.valid || !ownedHabitIds.has(log.habit_id)) {
        invalidLogsSkipped++;
        continue;
      }
      dedupedValidLogs.set(
        `${log.habit_id}_${log.date}`,
        buildHabitLogUpsertRow(log, user.id, nowIso)
      );
    }

    const logRows = [...dedupedValidLogs.values()];
    const LOG_BATCH_SIZE = 500;
    const logChunks: HabitLogUpsertRow[][] = [];
    for (let i = 0; i < logRows.length; i += LOG_BATCH_SIZE) {
      logChunks.push(logRows.slice(i, i + LOG_BATCH_SIZE));
    }

    const validNoteRows: Array<{
      user_id: string;
      date: string;
      content: string;
      updated_at: string;
    }> = [];
    for (const [dateStr, content] of noteEntries) {
      if (
        isValidCalendarDate(dateStr) &&
        typeof content === 'string' &&
        content.trim() !== '' &&
        !isPlannerNoteExpired(dateStr)
      ) {
        validNoteRows.push({
          user_id: user.id,
          date: dateStr,
          content: content.slice(0, 50_000),
          updated_at: nowIso,
        });
      }
    }

    const NOTE_BATCH_SIZE = 50;
    const noteChunks: Array<typeof validNoteRows> = [];
    for (let i = 0; i < validNoteRows.length; i += NOTE_BATCH_SIZE) {
      noteChunks.push(validNoteRows.slice(i, i + NOTE_BATCH_SIZE));
    }

    type LogOrNoteTask =
      | { kind: 'log'; batchNumber: number; chunk: HabitLogUpsertRow[] }
      | { kind: 'note'; batchNumber: number; chunk: typeof validNoteRows };
    type LogOrNoteOutcome =
      | { kind: 'log'; ok: true; writtenCount: number; chunkLength: number }
      | { kind: 'log'; ok: false; errorMessage: string }
      | { kind: 'note'; ok: true; importedCount: number }
      | { kind: 'note'; ok: false; errorMessage: string };

    const logAndNoteTasks: LogOrNoteTask[] = [
      ...logChunks.map((chunk, idx) => ({
        kind: 'log' as const,
        batchNumber: idx + 1,
        chunk,
      })),
      ...noteChunks.map((chunk, idx) => ({
        kind: 'note' as const,
        batchNumber: idx + 1,
        chunk,
      })),
    ];

    const logAndNoteOutcomes = await runWithConcurrency<LogOrNoteTask, LogOrNoteOutcome>(
      logAndNoteTasks,
      IMPORT_CONCURRENCY,
      async (task) => {
        if (task.kind === 'log') {
          try {
            const { data, error } = await supabase
              .from('habit_logs')
              .upsert(task.chunk, {
                onConflict: 'habit_id,date',
                ignoreDuplicates: duplicateMode === 'skip',
              })
              .select('id');

            if (error) {
              return {
                kind: 'log',
                ok: false,
                errorMessage: `Log batch ${task.batchNumber} failed (${task.chunk.length} rows).`,
              };
            }
            const writtenCount = Array.isArray(data) ? data.length : task.chunk.length;
            return {
              kind: 'log',
              ok: true,
              writtenCount,
              chunkLength: task.chunk.length,
            };
          } catch {
            return {
              kind: 'log',
              ok: false,
              errorMessage: `Log batch ${task.batchNumber} failed (${task.chunk.length} rows).`,
            };
          }
        }

        try {
          const { error } = await supabase
            .from('day_notes')
            .upsert(task.chunk, { onConflict: 'user_id,date' });
          if (error) {
            return {
              kind: 'note',
              ok: false,
              errorMessage: `Day notes batch ${task.batchNumber} failed.`,
            };
          }
          return {
            kind: 'note',
            ok: true,
            importedCount: task.chunk.length,
          };
        } catch {
          return {
            kind: 'note',
            ok: false,
            errorMessage: `Day notes batch ${task.batchNumber} failed.`,
          };
        }
      }
    );

    let logsImported = 0;
    let logsSkipped = invalidLogsSkipped;
    let dayNotesImported = 0;

    for (const outcome of logAndNoteOutcomes) {
      if (outcome.kind === 'log') {
        if (outcome.ok) {
          logsImported += outcome.writtenCount;
          if (duplicateMode === 'skip') {
            logsSkipped += Math.max(0, outcome.chunkLength - outcome.writtenCount);
          }
        } else {
          batchErrors.push(outcome.errorMessage);
        }
      } else if (outcome.ok) {
        dayNotesImported += outcome.importedCount;
      } else {
        batchErrors.push(outcome.errorMessage);
      }
    }

    let pausePeriodsImported = 0;
    if (Array.isArray(pausePeriods) && pausePeriods.length > 0) {
      const checkedPauses = validatePausePeriodsList(pausePeriods);
      if (!checkedPauses.valid) {
        batchErrors.push(`Skipped pause periods: ${checkedPauses.error}`);
      } else {
        const { data: existingProfile, error: profileErr } = await supabase
          .from('profiles')
          .select('pause_periods')
          .eq('id', user.id)
          .maybeSingle();
        if (profileErr) {
          batchErrors.push('Failed to read existing vacation pause periods.');
        } else {
          const existingPauses = sanitizePausePeriods(
            (existingProfile as ProfileRow | null)?.pause_periods
          );
          const { merged, addedCount } = mergePausePeriods(existingPauses, checkedPauses.periods);
          if (addedCount > 0) {
            const { error: updateErr } = await supabase
              .from('profiles')
              .update({ pause_periods: merged, updated_at: nowIso })
              .eq('id', user.id);
            if (updateErr) {
              batchErrors.push('Failed to save imported vacation pause periods.');
            } else {
              pausePeriodsImported = addedCount;
            }
          }
        }
      }
    }

    const outcome = classifyImportOutcome(
      { habitsCreated, habitsUpdated, logsImported, dayNotesImported, pausePeriodsImported },
      batchErrors
    );

    return {
      success: outcome.success,
      status: outcome.status,
      habitsCreated,
      habitsUpdated,
      logsImported,
      logsSkipped,
      dayNotesImported,
      pausePeriodsImported,
      batchErrors,
      ...(outcome.status === 'failed'
        ? { error: 'Import failed. No changes were saved.' }
        : undefined),
    };
  } catch (err: unknown) {
    return {
      ...emptyResult,
      error: getErrorMessage(err, 'Failed to import habit data'),
    };
  }
}
