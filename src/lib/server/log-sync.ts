import type { SupabaseClient } from '@supabase/supabase-js';
import type { HabitLogStatus } from '../types';

export interface DbLogRecord {
  id: string;
  habit_id: string;
  date: string;
  completed: boolean;
  value: number;
  status?: HabitLogStatus | null;
  note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LogPage {
  data: DbLogRecord[] | null;
  error: { code: string; message: string } | null;
}

export interface FullLogCursor {
  date: string;
  id: string;
}

export interface DeltaLogCursor {
  updated_at: string;
  id: string;
}

export type LogsSyncMode = 'full' | 'delta';

export const DEFAULT_LOG_PAGE_SIZE = 500;
export const DELTA_OVERLAP_MS = 2000;

const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function parseIsoTimestamp(value?: string | null): number | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = ISO_TIMESTAMP_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) {
    return null;
  }

  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

export function buildFullLogKeysetFilter(cursor: FullLogCursor): string {
  return `date.lt.${cursor.date},and(date.eq.${cursor.date},id.gt.${cursor.id})`;
}

export function buildDeltaLogKeysetFilter(cursor: DeltaLogCursor): string {
  return `updated_at.gt.${cursor.updated_at},and(updated_at.eq.${cursor.updated_at},id.gt.${cursor.id})`;
}

export function computeLogsCursor(
  logs: Pick<DbLogRecord, 'updated_at'>[],
  now: Date = new Date(),
  previousCursorMs: number | null = null
): string {
  let latestMs = now.getTime();
  if (
    previousCursorMs !== null &&
    Number.isFinite(previousCursorMs) &&
    previousCursorMs > latestMs
  ) {
    latestMs = previousCursorMs;
  }
  for (const log of logs) {
    const ms = Date.parse(log.updated_at);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
    }
  }
  return new Date(latestMs).toISOString();
}

export async function readLogs<TCursor>(
  readPage: (cursor: TCursor | null, pageSize: number) => PromiseLike<LogPage>,
  getNextCursor: (lastRow: DbLogRecord) => TCursor,
  pageSize: number = DEFAULT_LOG_PAGE_SIZE
): Promise<{ data: DbLogRecord[] | null; error: { code: string; message: string } | null }> {
  const rows: DbLogRecord[] = [];
  let cursor: TCursor | null = null;

  for (;;) {
    const page = await readPage(cursor, pageSize);
    if (page.error) return { data: null, error: page.error };
    const pageRows = page.data ?? [];
    if (pageRows.length === 0) return { data: rows, error: null };
    rows.push(...pageRows);
    if (pageRows.length < pageSize) return { data: rows, error: null };
    cursor = getNextCursor(pageRows[pageRows.length - 1]);
  }
}

export async function fetchActiveHabitLogs(params: {
  supabase: Pick<SupabaseClient, 'from'>;
  userId: string;
  cutoffDateStr: string;
  beforeDateStr?: string;
  logsSince?: string;
  now?: Date;
  pageSize?: number;
}): Promise<{
  data: DbLogRecord[] | null;
  error: { code: string; message: string } | null;
  logsMode: LogsSyncMode;
  logsCursor: string | null;
}> {
  const {
    supabase,
    userId,
    cutoffDateStr,
    beforeDateStr,
    logsSince,
    now = new Date(),
    pageSize = DEFAULT_LOG_PAGE_SIZE,
  } = params;

  const parsedSinceMs = parseIsoTimestamp(logsSince);
  const logsMode: LogsSyncMode = parsedSinceMs !== null ? 'delta' : 'full';
  const selectColumns =
    'id, habit_id, date, completed, value, status, note, created_at, updated_at, habits!inner(id)';

  let result: { data: DbLogRecord[] | null; error: { code: string; message: string } | null };

  if (logsMode === 'delta' && parsedSinceMs !== null) {
    const effectiveSinceIso = new Date(parsedSinceMs - DELTA_OVERLAP_MS).toISOString();
    result = await readLogs<DeltaLogCursor>(
      (cursor, limit) => {
        let query = supabase
          .from('habit_logs')
          .select(selectColumns)
          .eq('user_id', userId)
          .eq('habits.archived', false)
          .gte('date', cutoffDateStr)
          .gte('updated_at', effectiveSinceIso);

        if (cursor) {
          query = query.or(buildDeltaLogKeysetFilter(cursor));
        }

        return query
          .order('updated_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(limit) as unknown as PromiseLike<LogPage>;
      },
      (lastRow) => ({ updated_at: lastRow.updated_at, id: lastRow.id }),
      pageSize
    );
  } else {
    result = await readLogs<FullLogCursor>(
      (cursor, limit) => {
        let query = supabase
          .from('habit_logs')
          .select(selectColumns)
          .eq('user_id', userId)
          .eq('habits.archived', false)
          .gte('date', cutoffDateStr);

        if (beforeDateStr) {
          query = query.lt('date', beforeDateStr);
        }

        if (cursor) {
          query = query.or(buildFullLogKeysetFilter(cursor));
        }

        return query
          .order('date', { ascending: false })
          .order('id', { ascending: true })
          .limit(limit) as unknown as PromiseLike<LogPage>;
      },
      (lastRow) => ({ date: lastRow.date, id: lastRow.id }),
      pageSize
    );
  }

  if (result.error) {
    return { data: null, error: result.error, logsMode, logsCursor: null };
  }

  const rows = result.data ?? [];
  const logsCursor = computeLogsCursor(rows, now, parsedSinceMs);
  return { data: rows, error: null, logsMode, logsCursor };
}
