import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createServerSupabaseClient } from '../supabase/server';
import { isValidUuid, safeAvatarUrl } from '../auth/validation';
import type {
  Habit,
  HabitCategory,
  HabitFrequency,
  HabitLog,
  HabitLogStatus,
  HabitType,
} from '../types';
import {
  getPlannerCutoffDate,
  getPlannerCutoffDateString,
  getTodayDateString,
  isPlannerNoteExpired,
} from '../utils/date';
import { parseHabitDescription } from '../utils/habit-serialization';

export interface AppUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  provider: string;
}

export interface ActionUserSummary {
  id: string;
  username: string;
  email: string;
  avatarUrl: string | null;
  provider: string;
}

export interface ProfileRow {
  display_name?: string | null;
  avatar_url?: string | null;
  last_seen_at?: string | null;
  updated_at?: string | null;
}

export interface DbHabitRecord {
  id: string;
  user_id: string;
  title: string;
  description?: string | null;
  category: HabitCategory;
  color: string;
  icon: string;
  type: HabitType;
  target_value: number;
  target_unit?: string | null;
  frequency: HabitFrequency;
  custom_days?: number[] | null;
  weekly_target?: number | null;
  replacement_habit_id?: string | null;
  archived?: boolean | null;
  sort_order?: number | null;
  created_at: string;
  updated_at?: string | null;
}

export interface DbLogRecord {
  id: string;
  habit_id: string;
  date: string;
  completed: boolean;
  value: number;
  status?: HabitLogStatus | null;
  created_at: string;
  updated_at: string;
}

export interface DbDayNoteRecord {
  date: string;
  content: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export const RECENT_LOG_WINDOW_DAYS = 60;
export const MAX_HISTORY_DAYS = 370;
export const INITIAL_LOAD_ERROR_MESSAGE =
  'Unable to load your latest data from the cloud. Retry sync to try again.';

export type LogPage = {
  data: DbLogRecord[] | null;
  error: { code: string; message: string } | null;
};

export interface InitialHabitDataResult {
  isConfigured: boolean;
  user: ActionUserSummary | null;
  habits: Habit[];
  logs: Record<string, HabitLog>;
  dayNotes: Record<string, string>;
  lastActiveAt: string | null;
  syncedAt?: string;
  windowStartDate?: string;
  loadError?: string | null;
  initialDate: string;
}

export function mapAuthUser(authUser: User, profile?: ProfileRow | null): AppUser {
  const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
  const metaDisplayName =
    typeof meta.display_name === 'string' && meta.display_name.trim()
      ? meta.display_name.trim()
      : typeof meta.full_name === 'string' && meta.full_name.trim()
        ? meta.full_name.trim()
        : typeof meta.name === 'string' && meta.name.trim()
          ? meta.name.trim()
          : '';
  const email = authUser.email ?? '';
  const emailPrefix = email.includes('@') ? email.split('@', 1)[0] : '';
  const profileName = profile?.display_name?.trim() || '';
  const displayName = profileName || metaDisplayName || emailPrefix || 'User';

  const metaAvatar =
    typeof meta.avatar_url === 'string'
      ? meta.avatar_url
      : typeof meta.picture === 'string'
        ? meta.picture
        : null;
  const avatarUrl = safeAvatarUrl(profile?.avatar_url ?? metaAvatar);

  const appMeta = (authUser.app_metadata ?? {}) as Record<string, unknown>;
  const provider =
    typeof appMeta.provider === 'string' && appMeta.provider.trim() ? appMeta.provider : 'email';

  return {
    id: authUser.id,
    email,
    displayName,
    avatarUrl,
    provider,
  };
}

export function toActionUserSummary(user: AppUser): ActionUserSummary {
  return {
    id: user.id,
    username: user.displayName,
    email: user.email,
    avatarUrl: user.avatarUrl,
    provider: user.provider,
  };
}

export async function readLogs(readPage: (start: number, end: number) => PromiseLike<LogPage>) {
  const rows: DbLogRecord[] = [];
  const pageSize = 500;
  for (;;) {
    const page = await readPage(rows.length, rows.length + pageSize - 1);
    if (page.error) return { data: null, error: page.error };
    if (!page.data?.length) return { data: rows, error: null };
    rows.push(...page.data);
    if (page.data.length < pageSize) return { data: rows, error: null };
  }
}

export function formatCutoffDate(now: Date, daysAgo: number): string {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - daysAgo);
  return cutoff.toISOString().split('T')[0];
}

export function mapDbHabitRow(h: DbHabitRecord): Habit {
  const { cleanDescription, isDont, weaningConfig, replacement_habit_id } = parseHabitDescription(
    h.description
  );

  return {
    id: h.id,
    title: h.title,
    description: cleanDescription,
    category: h.category,
    color: h.color,
    icon: h.icon,
    type: h.type,
    nature: (isDont ? 'dont' : 'do') as Habit['nature'],
    weaning: weaningConfig || (isDont ? { enabled: true, protocol: 'exponential' } : undefined),
    replacement_habit_id: h.replacement_habit_id || replacement_habit_id || undefined,
    target_value: Number(h.target_value) || 1,
    target_unit: h.target_unit || '',
    frequency: h.frequency,
    custom_days: h.custom_days || [],
    weekly_target: typeof h.weekly_target === 'number' ? h.weekly_target : undefined,
    archived: Boolean(h.archived),
    order: h.sort_order || 0,
    created_at: h.created_at,
    updated_at: h.updated_at || undefined,
  };
}

export function mapDbLogRow(l: DbLogRecord): HabitLog {
  const status: HabitLogStatus =
    l.status === 'skipped' ? 'skipped' : l.completed ? 'completed' : 'incomplete';
  return {
    id: l.id,
    habit_id: l.habit_id,
    date: l.date,
    completed: status === 'skipped' ? false : Boolean(l.completed),
    value: status === 'skipped' ? 0 : Number(l.value) || 0,
    status,
    created_at: l.created_at,
    updated_at: l.updated_at,
  };
}

export function filterOrphanDbLogs<T extends Pick<DbLogRecord, 'habit_id'>>(
  logsRows: T[] | null | undefined,
  habitsRows: Pick<DbHabitRecord, 'id'>[] | null | undefined
): T[] {
  const validHabitIdSet = new Set((habitsRows || []).map((h) => h.id));
  return (logsRows || []).filter((l) => validHabitIdSet.has(l.habit_id));
}

export function mapActiveDayNotesToRecord(
  notesRows: DbDayNoteRecord[] | null | undefined,
  now: Date
): Record<string, string> {
  const dayNotesMap: Record<string, string> = {};
  (notesRows || []).forEach((dn) => {
    if (
      dn.date &&
      typeof dn.content === 'string' &&
      dn.content.trim() !== '' &&
      !isPlannerNoteExpired(dn.date, dn.created_at, now)
    ) {
      dayNotesMap[dn.date] = dn.content;
    }
  });
  return dayNotesMap;
}

export function mapDbLogsToRecord(logsData: DbLogRecord[]): Record<string, HabitLog> {
  const mappedLogs: Record<string, HabitLog> = {};
  logsData.forEach((l) => {
    mappedLogs[`${l.habit_id}_${l.date}`] = mapDbLogRow(l);
  });
  return mappedLogs;
}

export async function purgeExpiredDayNotes(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date()
): Promise<void> {
  const cutoffIso = getPlannerCutoffDate(now).toISOString();
  const cutoffDateStr = getPlannerCutoffDateString(now);

  try {
    await Promise.allSettled([
      supabase.from('day_notes').delete().eq('user_id', userId).lte('created_at', cutoffIso),
      supabase.from('day_notes').delete().eq('user_id', userId).lte('date', cutoffDateStr),
    ]);
  } catch {
    // Ignore background cleanup errors
  }
}

export function buildHabitDashboardPayload({
  habitsRows,
  logsRows,
  notesRows,
  profileRow,
  now,
}: {
  habitsRows: DbHabitRecord[] | null;
  logsRows: DbLogRecord[] | null;
  notesRows: DbDayNoteRecord[] | null;
  profileRow: ProfileRow | null;
  now: Date;
}): {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  dayNotes: Record<string, string>;
  lastActiveAt: string | null;
  syncedAt: string;
} {
  const habitsData = habitsRows || [];
  const logsData = filterOrphanDbLogs(logsRows, habitsData);

  let latestMs = 0;
  let latestLogMs = 0;
  const trackTime = (iso?: string | null) => {
    if (!iso) return;
    const t = Date.parse(iso);
    if (Number.isFinite(t) && t > latestMs) latestMs = t;
  };

  trackTime(profileRow?.last_seen_at);
  trackTime(profileRow?.updated_at);
  habitsData.forEach((h) => {
    trackTime(h.updated_at);
    trackTime(h.created_at);
  });
  logsData.forEach((l) => {
    trackTime(l.updated_at);
    trackTime(l.created_at);
    const updatedMs = Date.parse(l.updated_at);
    if (Number.isFinite(updatedMs) && updatedMs > latestLogMs) latestLogMs = updatedMs;
  });

  (notesRows || []).forEach((dn) => {
    trackTime(dn.updated_at);
  });

  const dayNotesMap = mapActiveDayNotesToRecord(notesRows, now);
  const formattedHabits: Habit[] = habitsData.map(mapDbHabitRow);
  const mappedLogs = mapDbLogsToRecord(logsData);
  const syncedAt = new Date(Math.max(now.getTime(), latestLogMs)).toISOString();

  return {
    habits: formattedHabits,
    logs: mappedLogs,
    dayNotes: dayNotesMap,
    lastActiveAt: latestMs > 0 ? new Date(latestMs).toISOString() : null,
    syncedAt,
  };
}

export async function loadInitialHabitData(): Promise<InitialHabitDataResult> {
  const initialDate = getTodayDateString();
  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return {
      isConfigured: false,
      user: null,
      habits: [],
      logs: {},
      dayNotes: {},
      lastActiveAt: null,
      initialDate,
    };
  }

  const {
    data: { user: authUser },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !authUser || !isValidUuid(authUser.id)) {
    return {
      isConfigured: true,
      user: null,
      habits: [],
      logs: {},
      dayNotes: {},
      lastActiveAt: null,
      initialDate,
    };
  }

  const now = new Date();
  const windowStartDateStr = formatCutoffDate(now, RECENT_LOG_WINDOW_DAYS);
  const plannerCutoffDateStr = getPlannerCutoffDateString(now);

  void purgeExpiredDayNotes(supabase, authUser.id, now).catch(() => {});

  let habitsRes;
  let logsRes;
  let notesRes;
  let profileRes;
  try {
    [habitsRes, logsRes, notesRes, profileRes] = await Promise.all([
      supabase
        .from('habits')
        .select('*')
        .eq('user_id', authUser.id)
        .order('sort_order', { ascending: true }),
      readLogs((start, end) =>
        supabase
          .from('habit_logs')
          .select('id, habit_id, date, completed, value, status, created_at, updated_at')
          .eq('user_id', authUser.id)
          .gte('date', windowStartDateStr)
          .order('date', { ascending: false })
          .order('id')
          .range(start, end)
      ),
      supabase
        .from('day_notes')
        .select('date, content, created_at, updated_at')
        .eq('user_id', authUser.id)
        .gt('date', plannerCutoffDateStr),
      supabase
        .from('profiles')
        .select('display_name, avatar_url, last_seen_at, updated_at')
        .eq('id', authUser.id)
        .maybeSingle(),
    ]);
  } catch (err) {
    console.error('loadInitialHabitData unexpected error:', err);
    const fallbackUser = toActionUserSummary(mapAuthUser(authUser, null));
    return {
      isConfigured: true,
      user: fallbackUser,
      habits: [],
      logs: {},
      dayNotes: {},
      lastActiveAt: null,
      loadError: INITIAL_LOAD_ERROR_MESSAGE,
      initialDate,
    };
  }

  const profileRow = (!profileRes.error ? (profileRes.data as ProfileRow | null) : null) ?? null;
  const mappedUser = mapAuthUser(authUser, profileRow);
  const userSummary = toActionUserSummary(mappedUser);

  if (habitsRes.error || logsRes.error || notesRes.error) {
    console.error(
      'loadInitialHabitData query error:',
      habitsRes.error || logsRes.error || notesRes.error
    );
    return {
      isConfigured: true,
      user: userSummary,
      habits: [],
      logs: {},
      dayNotes: {},
      lastActiveAt: null,
      loadError: INITIAL_LOAD_ERROR_MESSAGE,
      initialDate,
    };
  }

  const payload = buildHabitDashboardPayload({
    habitsRows: habitsRes.data as DbHabitRecord[] | null,
    logsRows: logsRes.data as DbLogRecord[] | null,
    notesRows: notesRes.data as DbDayNoteRecord[] | null,
    profileRow,
    now,
  });

  // Update last_seen_at in the background on the server when the user is not in a 24h+ absence,
  // avoiding an extra post-hydration recordAccountVisitAction Server Action POST on cold load.
  const lastActiveMs = payload.lastActiveAt ? Date.parse(payload.lastActiveAt) : NaN;
  const isWithinAbsenceThreshold =
    !Number.isFinite(lastActiveMs) || now.getTime() - lastActiveMs < 24 * 60 * 60 * 1000;
  if (isWithinAbsenceThreshold) {
    void Promise.resolve(
      supabase.from('profiles').update({ last_seen_at: now.toISOString() }).eq('id', authUser.id)
    ).catch(() => {});
  }

  return {
    isConfigured: true,
    user: userSummary,
    ...payload,
    windowStartDate: windowStartDateStr,
    initialDate,
  };
}
