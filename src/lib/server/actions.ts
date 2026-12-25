'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { requireAuth } from './auth';
import { isValidUuid, safeAvatarUrl } from '../auth/validation';
import { getPublicSupabaseConfig } from '../supabase/config';
import type {
  Habit,
  HabitCategory,
  HabitFrequency,
  HabitLog,
  HabitType,
  Project,
  ProjectGroup,
  ProjectStatus,
  ProjectTask,
} from '../types';
import {
  getPlannerCutoffDate,
  getPlannerCutoffDateString,
  isPlannerNoteExpired,
} from '../utils/date';
import { parseHabitDescription, serializeHabitDescription } from '../utils/habit-serialization';

interface DbHabitRecord {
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
  replacement_habit_id?: string | null;
  archived?: boolean | null;
  sort_order?: number | null;
  created_at: string;
  updated_at?: string | null;
}

interface DbLogRecord {
  id: string;
  habit_id: string;
  date: string;
  completed: boolean;
  value: number;
  created_at: string;
  updated_at: string;
}

interface DbDayNoteRecord {
  date: string;
  content: string;
  created_at?: string | null;
  updated_at?: string | null;
}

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

type LogPage = {
  data: DbLogRecord[] | null;
  count: number | null;
  error: { code: string; message: string } | null;
};

async function readLogs(readPage: (start: number, end: number) => PromiseLike<LogPage>) {
  const rows: DbLogRecord[] = [];
  const pageSize = 500;
  for (;;) {
    const page = await readPage(rows.length, rows.length + pageSize - 1);
    if (page.error) return { data: null, error: page.error };
    if (!page.data?.length) return { data: rows, error: null };
    rows.push(...page.data);
    if (page.count !== null && rows.length >= page.count) return { data: rows, error: null };
  }
}

async function purgeExpiredDayNotes(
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
]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const ICON_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

async function requireExpectedAccount(expectedUserId?: string) {
  const auth = await requireAuth();
  if (expectedUserId !== undefined && auth.user.id !== expectedUserId) {
    throw new Error('The signed-in account changed. Please sign in again.');
  }
  return auth;
}

export interface ActionUserSummary {
  id: string;
  username: string;
  email: string;
  avatarUrl: string | null;
  provider: string;
}

export async function getHabitsAndLogsAction(expectedUserId?: string): Promise<{
  success: boolean;
  isConfigured: boolean;
  habits?: Habit[];
  logs?: Record<string, HabitLog>;
  dayNotes?: Record<string, string>;
  lastActiveAt?: string | null;
  error?: string;
  user?: ActionUserSummary;
}> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);

    const now = new Date();
    const cutoffDate = new Date(now);
    cutoffDate.setDate(cutoffDate.getDate() - 370);
    const cutoffDateStr = cutoffDate.toISOString().split('T')[0];
    const plannerCutoffDateStr = getPlannerCutoffDateString(now);

    void purgeExpiredDayNotes(supabase, user.id, now).catch(() => {});

    const [habitsRes, logsRes, notesRes, profileRes] = await Promise.all([
      supabase
        .from('habits')
        .select('*')
        .eq('user_id', user.id)
        .eq('archived', false)
        .order('sort_order', { ascending: true }),
      readLogs((start, end) =>
        supabase
          .from('habit_logs')
          .select('id, habit_id, date, completed, value, created_at, updated_at', {
            count: 'exact',
          })
          .eq('user_id', user.id)
          .gte('date', cutoffDateStr)
          .order('date', { ascending: false })
          .order('id')
          .range(start, end)
      ),
      supabase
        .from('day_notes')
        .select('date, content, created_at, updated_at')
        .eq('user_id', user.id)
        .gt('date', plannerCutoffDateStr),
      supabase
        .from('profiles')
        .select('display_name, avatar_url, last_seen_at, updated_at')
        .eq('id', user.id)
        .maybeSingle(),
    ]);

    if (habitsRes.error) throw habitsRes.error;
    if (logsRes.error) throw logsRes.error;
    if (notesRes.error) throw notesRes.error;

    const habitsData = (habitsRes.data as DbHabitRecord[]) || [];
    const validHabitIdSet = new Set(habitsData.map((h) => h.id));
    const logsData = ((logsRes.data as DbLogRecord[]) || []).filter((l) =>
      validHabitIdSet.has(l.habit_id)
    );

    let latestMs = 0;
    const trackTime = (iso?: string | null) => {
      if (!iso) return;
      const t = Date.parse(iso);
      if (Number.isFinite(t) && t > latestMs) latestMs = t;
    };

    const profileRow = profileRes.data as {
      display_name?: string | null;
      avatar_url?: string | null;
      last_seen_at?: string | null;
      updated_at?: string | null;
    } | null;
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
    trackTime(profileRow?.last_seen_at);
    trackTime(profileRow?.updated_at);
    habitsData.forEach((h) => {
      trackTime(h.updated_at);
      trackTime(h.created_at);
    });
    logsData.forEach((l) => {
      trackTime(l.updated_at);
      trackTime(l.created_at);
    });

    const dayNotesMap: Record<string, string> = {};
    ((notesRes.data as DbDayNoteRecord[]) || []).forEach((dn) => {
      trackTime(dn.updated_at);
      if (
        dn.date &&
        typeof dn.content === 'string' &&
        dn.content.trim() !== '' &&
        !isPlannerNoteExpired(dn.date, dn.created_at, now)
      ) {
        dayNotesMap[dn.date] = dn.content;
      }
    });

    const formattedHabits: Habit[] = habitsData.map((h) => {
      const { cleanDescription, isDont, weaningConfig, replacement_habit_id } =
        parseHabitDescription(h.description);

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
        archived: Boolean(h.archived),
        order: h.sort_order || 0,
        created_at: h.created_at,
        updated_at: h.updated_at || undefined,
      };
    });

    const mappedLogs: Record<string, HabitLog> = {};
    logsData.forEach((l) => {
      mappedLogs[`${l.habit_id}_${l.date}`] = {
        id: l.id,
        habit_id: l.habit_id,
        date: l.date,
        completed: Boolean(l.completed),
        value: Number(l.value) || 0,
        created_at: l.created_at,
        updated_at: l.updated_at,
      };
    });

    return {
      success: true,
      isConfigured: true,
      habits: formattedHabits,
      logs: mappedLogs,
      dayNotes: dayNotesMap,
      lastActiveAt: latestMs > 0 ? new Date(latestMs).toISOString() : null,
      user: userSummary,
    };
  } catch (err: unknown) {
    return {
      success: false,
      isConfigured: Boolean(getPublicSupabaseConfig()),
      error: getErrorMessage(err, 'Failed to fetch data'),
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

export async function saveHabitAction(
  habit: Habit,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!habit || !isValidUuid(habit.id)) {
      return { success: false, error: 'Invalid habit ID.' };
    }
    if (!habit.title || typeof habit.title !== 'string' || !habit.title.trim()) {
      return { success: false, error: 'Habit title is required.' };
    }
    if (!VALID_HABIT_CATEGORIES.has(habit.category)) {
      return { success: false, error: 'Invalid habit category.' };
    }
    if (typeof habit.color !== 'string' || !HEX_COLOR_RE.test(habit.color.trim())) {
      return { success: false, error: 'Invalid habit color.' };
    }
    if (typeof habit.icon !== 'string' || !ICON_NAME_RE.test(habit.icon.trim())) {
      return { success: false, error: 'Invalid habit icon.' };
    }
    if (habit.type !== 'boolean' && habit.type !== 'number') {
      return { success: false, error: 'Invalid habit type.' };
    }
    if (habit.nature !== undefined && habit.nature !== 'do' && habit.nature !== 'dont') {
      return { success: false, error: 'Invalid habit nature.' };
    }
    if (!VALID_HABIT_FREQUENCIES.has(habit.frequency)) {
      return { success: false, error: 'Invalid habit frequency.' };
    }
    if (
      habit.custom_days !== undefined &&
      (!Array.isArray(habit.custom_days) ||
        habit.custom_days.length > 7 ||
        habit.custom_days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
    ) {
      return { success: false, error: 'Invalid custom days.' };
    }
    if (
      habit.target_value !== undefined &&
      (!Number.isFinite(habit.target_value) ||
        habit.target_value <= 0 ||
        habit.target_value > 1_000_000)
    ) {
      return { success: false, error: 'Invalid target value.' };
    }
    if (
      habit.order !== undefined &&
      (!Number.isFinite(habit.order) || habit.order < 0 || habit.order > 100_000)
    ) {
      return { success: false, error: 'Invalid habit order.' };
    }
    if (habit.description !== undefined && typeof habit.description !== 'string') {
      return { success: false, error: 'Invalid habit description.' };
    }

    const cleanTitle = habit.title.trim().slice(0, 200);
    const cleanDescription = habit.description ? habit.description.slice(0, 5000) : '';
    const cleanColor = habit.color.trim();
    const cleanIcon = habit.icon.trim();
    const cleanTargetValue = habit.target_value ?? 1;
    const cleanCustomDays = habit.custom_days ? [...new Set(habit.custom_days)] : [];
    const cleanOrder = habit.order === undefined ? 0 : Math.trunc(habit.order);
    const rawReplacementId =
      habit.nature === 'dont' && habit.replacement_habit_id != null
        ? String(habit.replacement_habit_id).trim()
        : '';
    const replacementId = rawReplacementId || null;
    if (replacementId && !isValidUuid(replacementId)) {
      return { success: false, error: 'Invalid replacement habit ID.' };
    }
    if (replacementId === habit.id) {
      return { success: false, error: 'A habit cannot replace itself.' };
    }

    const [existingHabitRes, repHabitRes] = await Promise.all([
      supabase.from('habits').select('id').eq('id', habit.id).eq('user_id', user.id).maybeSingle(),
      replacementId
        ? supabase
            .from('habits')
            .select('id')
            .eq('id', replacementId)
            .eq('user_id', user.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (existingHabitRes.error) throw existingHabitRes.error;
    if (repHabitRes.error) throw repHabitRes.error;
    if (replacementId && !repHabitRes.data) {
      return { success: false, error: 'Replacement habit not found.' };
    }
    const existingHabit = existingHabitRes.data;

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
      color: cleanColor,
      icon: cleanIcon,
      type: habit.type,
      target_value: cleanTargetValue,
      target_unit:
        typeof habit.target_unit === 'string' ? habit.target_unit.trim().slice(0, 50) : '',
      frequency: habit.frequency,
      custom_days: cleanCustomDays,
      archived: Boolean(habit.archived),
      sort_order: cleanOrder,
      replacement_habit_id: replacementId,
      updated_at: new Date().toISOString(),
    };

    const { error } = existingHabit
      ? await supabase.from('habits').update(habitPayload).eq('id', habit.id).eq('user_id', user.id)
      : await supabase.from('habits').insert(habitPayload);

    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to save habit') };
  }
}

export async function deleteHabitAction(
  habitId: string,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!isValidUuid(habitId)) {
      return { success: false, error: 'Invalid habit ID.' };
    }

    const { error } = await supabase
      .from('habits')
      .delete()
      .eq('id', habitId)
      .eq('user_id', user.id);
    if (error) throw error;

    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to delete habit') };
  }
}

export async function saveHabitLogAction(
  log: HabitLog,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!log || !isValidUuid(log.habit_id)) {
      return { success: false, error: 'Invalid habit ID.' };
    }
    if (!log.date || typeof log.date !== 'string' || !DATE_RE.test(log.date)) {
      return { success: false, error: 'Invalid date format.' };
    }
    if (!Number.isFinite(log.value) || log.value < 0 || log.value > 1_000_000) {
      return { success: false, error: 'Invalid log value.' };
    }

    const { data: parentHabit, error: parentError } = await supabase
      .from('habits')
      .select('id')
      .eq('id', log.habit_id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (parentError) throw parentError;
    if (!parentHabit) {
      return { success: false, error: 'Habit not found.' };
    }

    const { error } = await supabase.from('habit_logs').upsert(
      {
        habit_id: log.habit_id,
        user_id: user.id,
        date: log.date,
        completed: Boolean(log.completed),
        value: log.value,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'habit_id,date' }
    );

    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to save habit log') };
  }
}

export async function saveHabitLogsBatchAction(
  logs: HabitLog[],
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!Array.isArray(logs) || logs.length > 500) {
      return { success: false, error: 'Invalid habit logs payload.' };
    }
    if (logs.length === 0) {
      return { success: true };
    }

    const dedupedByKey = new Map<string, HabitLog>();
    for (const log of logs) {
      if (!log || typeof log !== 'object' || !isValidUuid(log.habit_id)) {
        return { success: false, error: 'Invalid habit ID.' };
      }
      if (!log.date || typeof log.date !== 'string' || !DATE_RE.test(log.date)) {
        return { success: false, error: 'Invalid date format.' };
      }
      if (!Number.isFinite(log.value) || log.value < 0 || log.value > 1_000_000) {
        return { success: false, error: 'Invalid log value.' };
      }
      dedupedByKey.set(`${log.habit_id}_${log.date}`, log);
    }

    const dedupedLogs = [...dedupedByKey.values()];
    const uniqueHabitIds = [...new Set(dedupedLogs.map((log) => log.habit_id))];
    const { data: ownedHabits, error: parentError } = await supabase
      .from('habits')
      .select('id')
      .in('id', uniqueHabitIds)
      .eq('user_id', user.id);
    if (parentError) throw parentError;

    const ownedHabitIds = new Set((ownedHabits ?? []).map((h: { id: string }) => h.id));
    if (uniqueHabitIds.some((id) => !ownedHabitIds.has(id))) {
      return { success: false, error: 'Habit not found.' };
    }

    const nowIso = new Date().toISOString();
    const rows = dedupedLogs.map((log) => ({
      habit_id: log.habit_id,
      user_id: user.id,
      date: log.date,
      completed: Boolean(log.completed),
      value: log.value,
      updated_at: nowIso,
    }));

    const { error } = await supabase
      .from('habit_logs')
      .upsert(rows, { onConflict: 'habit_id,date' });
    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to save habit logs') };
  }
}

export async function reorderHabitsAction(
  orderedHabits: Habit[],
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!Array.isArray(orderedHabits) || orderedHabits.length > 500) {
      return { success: false, error: 'Invalid habit reorder payload.' };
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
      return { success: false, error: 'Invalid habit item in reorder payload.' };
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
    return { success: false, error: getErrorMessage(err, 'Failed to reorder habits') };
  }
}

export async function saveDayNoteAction(
  date: string,
  content: string,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!date || typeof date !== 'string' || !DATE_RE.test(date)) {
      return { success: false, error: 'Invalid date format.' };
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
    return { success: false, error: getErrorMessage(err, 'Failed to save note') };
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
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);

    const title = String(project?.title ?? '')
      .trim()
      .slice(0, 200);
    const groupId = project?.group_id ?? null;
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

    const [groupRes, existingRes] = await Promise.all([
      groupId !== null
        ? supabase
            .from('project_groups')
            .select('id')
            .eq('id', groupId)
            .eq('user_id', user.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase
        .from('projects')
        .select('id')
        .eq('id', project.id)
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);
    if (groupRes.error) throw groupRes.error;
    if (groupId !== null && !groupRes.data) {
      return { success: false, error: 'Organization / person not found.' };
    }
    if (existingRes.error) throw existingRes.error;
    const existing = existingRes.data;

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

    const { error } = existing
      ? await supabase
          .from('projects')
          .update(projectPayload)
          .eq('id', project.id)
          .eq('user_id', user.id)
      : await supabase.from('projects').insert(projectPayload);
    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to save project') };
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

    const { data: existing, error: lookupError } = await supabase
      .from('project_groups')
      .select('id')
      .eq('id', group.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (lookupError) throw lookupError;

    const groupPayload = {
      id: group.id,
      user_id: user.id,
      name,
      kind: group.kind,
      color: cleanColor,
    };

    const { error } = existing
      ? await supabase
          .from('project_groups')
          .update(groupPayload)
          .eq('id', group.id)
          .eq('user_id', user.id)
      : await supabase.from('project_groups').insert(groupPayload);
    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to save organization') };
  }
}

export async function deleteProjectGroupAction(
  groupId: string,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!isValidUuid(groupId)) return { success: false, error: 'Invalid id.' };

    const { error } = await supabase
      .from('project_groups')
      .delete()
      .eq('id', groupId)
      .eq('user_id', user.id);
    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to delete organization') };
  }
}

export async function deleteProjectAction(
  projectId: string,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { supabase, user } = await requireExpectedAccount(expectedUserId);
    if (!isValidUuid(projectId)) return { success: false, error: 'Invalid project id.' };

    const { error } = await supabase
      .from('projects')
      .delete()
      .eq('id', projectId)
      .eq('user_id', user.id);
    if (error) throw error;
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err, 'Failed to delete project') };
  }
}
