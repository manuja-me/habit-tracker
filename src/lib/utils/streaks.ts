import {
  subDays,
  addDays,
  format,
  parseISO,
  differenceInCalendarDays,
  startOfWeek,
  getDay,
  getDaysInMonth,
} from 'date-fns';
import type {
  Habit,
  HabitLog,
  HabitStats,
  HeatmapCalendarDay,
  HeatmapDay,
  PausePeriod,
  StatsCalendarDay,
  StatsCalendarWindow,
} from '../types';
import {
  getTodayDateString,
  getHabitCreatedDateString,
  getWeekDays,
  isHabitDueOnDate,
  isWeeklyQuotaHabit,
  getWeeklyTarget,
} from './date';
import { isDateInPausePeriod } from './pause-periods';

export interface WeeklyQuotaProgress {
  completed: number;
  target: number;
  isMet: boolean;
  weekDays: string[];
}

/**
 * Computes Monday-to-Sunday weekly quota progress for a habit on the week containing referenceDateStr.
 */
export function getWeeklyQuotaProgress(
  habit: Habit,
  logs: Record<string, HabitLog>,
  referenceDateStr: string = getTodayDateString(),
  todayStr: string = getTodayDateString(),
  createdDateStr?: string,
  pausePeriods?: readonly PausePeriod[]
): WeeklyQuotaProgress {
  const target = getWeeklyTarget(habit);
  const weekDays = getWeekDays(referenceDateStr);
  const createdStr = createdDateStr || getHabitCreatedDateString(habit, todayStr);
  const effectiveTodayStr = referenceDateStr > todayStr ? referenceDateStr : todayStr;
  let completed = 0;

  for (const dStr of weekDays) {
    if (isDaySuccessful(habit, dStr, logs, effectiveTodayStr, createdStr, pausePeriods)) {
      completed++;
    }
  }

  return {
    completed,
    target,
    isMet: completed >= target,
    weekDays,
  };
}

/**
 * Returns true when a weekly quota habit has already met its target for the week containing dateStr.
 */
export function isWeeklyHabitSatisfiedForWeek(
  habit: Habit,
  dateStr: string,
  logs: Record<string, HabitLog>,
  todayStr: string = getTodayDateString(),
  createdDateStr?: string,
  pausePeriods?: readonly PausePeriod[]
): boolean {
  if (!isWeeklyQuotaHabit(habit)) return false;
  return getWeeklyQuotaProgress(habit, logs, dateStr, todayStr, createdDateStr, pausePeriods).isMet;
}

/**
 * Checks if a habit was explicitly marked as skipped or covered by a global pause period on a specific date.
 * Future dates and dates before habit creation can never be skipped.
 * During a global pause period:
 * - Quit ('dont') habits are always treated as neutral paused days so they neither artificially increment clean streaks nor record false slips.
 * - Build ('do') habits are treated as neutral paused days unless the user voluntarily logged a completion.
 */
export function isDaySkipped(
  habit: Habit,
  dateStr: string,
  logs: Record<string, HabitLog>,
  todayStr: string = getTodayDateString(),
  createdDateStr?: string,
  pausePeriods?: readonly PausePeriod[]
): boolean {
  const createdStr = createdDateStr || getHabitCreatedDateString(habit, todayStr);
  if (dateStr < createdStr || dateStr > todayStr) {
    return false;
  }
  const log = logs[`${habit.id}_${dateStr}`];
  if (log?.status === 'skipped') {
    return true;
  }
  if (isDateInPausePeriod(dateStr, pausePeriods)) {
    if (habit.nature === 'dont') {
      return true;
    }
    return !log?.completed;
  }
  return false;
}

/**
 * Checks if a habit was successful (clean/completed) on a specific date.
 * A habit can only be successful on or after its creation date and not in the future.
 * Skipped and paused days are neutral and never count as successful completions (except voluntary build completions).
 * For 'do' habits: requires log?.completed === true.
 * For 'dont' (addiction/quit) habits: clean by default on/after creation date unless explicitly logged as a slip-up.
 */
export function isDaySuccessful(
  habit: Habit,
  dateStr: string,
  logs: Record<string, HabitLog>,
  todayStr: string = getTodayDateString(),
  createdDateStr?: string,
  pausePeriods?: readonly PausePeriod[]
): boolean {
  const createdStr = createdDateStr || getHabitCreatedDateString(habit, todayStr);

  // A habit cannot be successful on dates before its creation date
  if (dateStr < createdStr) {
    return false;
  }

  // Future dates cannot be successful yet
  if (dateStr > todayStr) {
    return false;
  }

  if (isDaySkipped(habit, dateStr, logs, todayStr, createdStr, pausePeriods)) {
    return false;
  }

  const log = logs[`${habit.id}_${dateStr}`];

  if (habit.nature === 'dont') {
    if (habit.type === 'number') {
      const val = log?.value ?? 0;
      return val <= (habit.target_value ?? 0) && (log === undefined || log.completed !== false);
    }
    if (log === undefined) return true;
    return Boolean(log.completed);
  }
  return Boolean(log?.completed);
}

export type HabitDayState = 'not_due' | 'skipped' | 'quota_satisfied' | 'completed' | 'pending';

export type StreakFormatStyle = 'short' | 'long';

/**
 * Classifies a habit on a given date into one canonical day state.
 * Precedence:
 * 1. not_due (archived, before creation, or not scheduled on this weekday)
 * 2. skipped (explicitly marked skipped on a valid date)
 * 3. completed (successful completion / clean day)
 * 4. quota_satisfied (uncompleted off-day whose weekly quota is already met)
 * 5. pending (still due and incomplete)
 */
export function evaluateHabitDayState(
  habit: Habit,
  dateStr: string,
  logs: Record<string, HabitLog>,
  todayStr: string = getTodayDateString(),
  createdDateStr?: string,
  dayOfWeekOverride?: number,
  pausePeriods?: readonly PausePeriod[]
): HabitDayState {
  const createdStr = createdDateStr || getHabitCreatedDateString(habit, todayStr);

  if (!isHabitDueOnDate(habit, dateStr, createdStr, dayOfWeekOverride)) {
    return 'not_due';
  }

  if (isDaySkipped(habit, dateStr, logs, todayStr, createdStr, pausePeriods)) {
    return 'skipped';
  }

  if (isDaySuccessful(habit, dateStr, logs, todayStr, createdStr, pausePeriods)) {
    return 'completed';
  }

  if (isWeeklyHabitSatisfiedForWeek(habit, dateStr, logs, todayStr, createdStr, pausePeriods)) {
    return 'quota_satisfied';
  }

  return 'pending';
}

/**
 * Formats a habit's streak with the unit matching its frequency
 * ('w' / 'week(s)' for weekly quota habits, 'd' / 'day(s)' otherwise).
 */
export function formatHabitStreak(
  habit: Pick<Habit, 'frequency' | 'nature'>,
  streak: number,
  style: StreakFormatStyle = 'short'
): string {
  const isWeekly = isWeeklyQuotaHabit(habit);
  if (style === 'short') {
    return `${streak}${isWeekly ? 'w' : 'd'}`;
  }
  const unit = isWeekly ? (streak === 1 ? 'week' : 'weeks') : streak === 1 ? 'day' : 'days';
  return `${streak} ${unit}`;
}

/**
 * Converts a habit's raw streak value into calendar days for cross-habit
 * day-denominated aggregations (bestStreak, activeStreak, achievements, ranking).
 * Weekly quota habit streaks are stored in weeks and converted via weeks * 7.
 */
export function normalizeStreakToDays(
  habit: Pick<Habit, 'frequency' | 'nature'>,
  streak: number
): number {
  const safeStreak = Math.max(0, streak);
  return isWeeklyQuotaHabit(habit) ? safeStreak * 7 : safeStreak;
}

export interface DayOfWeekPerformance {
  day: string;
  rate: number;
  dueCount: number;
  doneCount: number;
  isToday: boolean;
}

/**
 * Aggregates completion rate by weekday over the trailing 90 days using the shared day-state evaluator.
 * Excludes not_due, skipped, and quota_satisfied off-days from day totals.
 */
export function calculateDayOfWeekPerformance(
  habits: Habit[],
  logs: Record<string, HabitLog>,
  referenceDate: Date = new Date(),
  pausePeriods?: readonly PausePeriod[]
): DayOfWeekPerformance[] {
  const dayCounts = [0, 0, 0, 0, 0, 0, 0];
  const dayTotals = [0, 0, 0, 0, 0, 0, 0];
  const todayStr = format(referenceDate, 'yyyy-MM-dd');
  const todayIdx = referenceDate.getDay();
  const activeHabits = habits.filter((h) => !h.archived);
  const createdMap = new Map(
    activeHabits.map((h) => [h.id, getHabitCreatedDateString(h, todayStr)])
  );

  for (let i = 0; i < 90; i++) {
    const d = subDays(referenceDate, i);
    const dStr = format(d, 'yyyy-MM-dd');
    const dayIdx = d.getDay();

    for (const h of activeHabits) {
      const state = evaluateHabitDayState(
        h,
        dStr,
        logs,
        todayStr,
        createdMap.get(h.id),
        dayIdx,
        pausePeriods
      );
      if (state === 'completed') {
        dayTotals[dayIdx]++;
        dayCounts[dayIdx]++;
      } else if (state === 'pending') {
        dayTotals[dayIdx]++;
      }
    }
  }

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return dayNames.map((name, idx) => ({
    day: name,
    rate: dayTotals[idx] > 0 ? Math.round((dayCounts[idx] / dayTotals[idx]) * 100) : 0,
    dueCount: dayTotals[idx],
    doneCount: dayCounts[idx],
    isToday: idx === todayIdx,
  }));
}

const DAILY_STRENGTH_MULTIPLIER = Math.pow(0.5, 1 / 13);
const WEEKLY_STRENGTH_MULTIPLIER = Math.pow(0.5, 1 / 4);

/**
 * Builds a reusable calendar table of ISO date strings, day-of-week indices,
 * and Monday-to-Sunday weeks so multiple habit stats calculations share one pass of date math.
 */
export function buildStatsCalendarWindow(
  daysCount: number = 366,
  referenceDate: Date = new Date()
): StatsCalendarWindow {
  const safeDaysCount = Math.max(1, daysCount);
  const days: StatsCalendarDay[] = new Array(safeDaysCount);
  for (let i = 0; i < safeDaysCount; i++) {
    const date = subDays(referenceDate, i);
    days[i] = {
      date: format(date, 'yyyy-MM-dd'),
      dayOfWeek: date.getDay(),
    };
  }

  const daysSinceMonday = (referenceDate.getDay() + 6) % 7;
  const weeksCount = Math.ceil(safeDaysCount / 7) + 2;
  const weeks: string[][] = new Array(weeksCount);
  for (let weekOffset = 0; weekOffset < weeksCount; weekOffset++) {
    const weekDays: string[] = new Array(7);
    const weekStartOffset = daysSinceMonday + weekOffset * 7;
    for (let d = 0; d < 7; d++) {
      const offset = weekStartOffset - d;
      if (offset >= 0 && offset < safeDaysCount) {
        weekDays[d] = days[offset].date;
      } else {
        weekDays[d] = format(
          offset > 0 ? subDays(referenceDate, offset) : addDays(referenceDate, -offset),
          'yyyy-MM-dd'
        );
      }
    }
    weeks[weekOffset] = weekDays;
  }

  return {
    todayStr: days[0].date,
    referenceDate,
    days,
    weeks,
    currentWeekStartStr: weeks[0][0],
  };
}

function calculateWeeklyHabitStats(
  habit: Habit,
  logs: Record<string, HabitLog>,
  now: Date,
  calendarWindow?: StatsCalendarWindow,
  pausePeriods?: readonly PausePeriod[]
): HabitStats {
  const effectiveNow = calendarWindow?.referenceDate ?? now;
  const todayStr = calendarWindow?.todayStr ?? format(effectiveNow, 'yyyy-MM-dd');
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  const todayLog = logs[`${habit.id}_${todayStr}`];
  const isCompletedToday = isDaySuccessful(
    habit,
    todayStr,
    logs,
    todayStr,
    createdDateStr,
    pausePeriods
  );
  const todayValue = todayLog?.value ?? 0;

  if (createdDateStr > todayStr) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      totalCompletions: 0,
      completionRate30Days: 0,
      habitStrength: 0,
      isCompletedToday: false,
      todayValue,
    };
  }

  const target = getWeeklyTarget(habit);

  let daysSinceCreation = 0;
  try {
    daysSinceCreation = Math.min(
      365,
      Math.max(0, differenceInCalendarDays(effectiveNow, parseISO(createdDateStr)))
    );
  } catch {
    daysSinceCreation = 0;
  }

  const earliestLookbackStr =
    calendarWindow && daysSinceCreation < calendarWindow.days.length
      ? calendarWindow.days[daysSinceCreation].date
      : format(subDays(effectiveNow, daysSinceCreation), 'yyyy-MM-dd');
  const effectiveCreatedStr =
    createdDateStr > earliestLookbackStr ? createdDateStr : earliestLookbackStr;

  const earliestWeekStart = startOfWeek(parseISO(effectiveCreatedStr), { weekStartsOn: 1 });
  const earliestWeekStartStr = format(earliestWeekStart, 'yyyy-MM-dd');
  let fallbackCurrentWeekStart: Date | null = null;

  const window30StartStr =
    calendarWindow && 29 < calendarWindow.days.length
      ? calendarWindow.days[29].date
      : format(subDays(effectiveNow, 29), 'yyyy-MM-dd');
  const effective30StartStr = createdDateStr > window30StartStr ? createdDateStr : window30StartStr;

  const weekMetFlags: boolean[] = [];
  let totalCompletions = 0;
  let completedIn30 = 0;
  let expectedIn30 = 0;
  let strengthSum = 0;
  let strengthWeight = 1 - WEEKLY_STRENGTH_MULTIPLIER;

  for (let weekOffset = 0; ; weekOffset++) {
    let weekDays: string[] | null = null;
    let fallbackWeekStart: Date | null = null;

    if (calendarWindow && weekOffset < calendarWindow.weeks.length) {
      weekDays = calendarWindow.weeks[weekOffset];
      if (weekDays[0] < earliestWeekStartStr) break;
    } else {
      if (!fallbackCurrentWeekStart) {
        fallbackCurrentWeekStart = startOfWeek(effectiveNow, { weekStartsOn: 1 });
      }
      fallbackWeekStart = subDays(fallbackCurrentWeekStart, weekOffset * 7);
      if (fallbackWeekStart < earliestWeekStart) break;
    }

    let weekCompletions = 0;
    let weekActiveDays = 0;
    let weekPausedDays = 0;
    let activeDaysIn30 = 0;
    let completedDaysIn30 = 0;

    for (let d = 0; d < 7; d++) {
      const dStr = weekDays ? weekDays[d] : format(addDays(fallbackWeekStart!, d), 'yyyy-MM-dd');
      if (dStr > todayStr) continue;

      const skipped = isDaySkipped(habit, dStr, logs, todayStr, createdDateStr, pausePeriods);
      if (skipped) {
        if (dStr >= effectiveCreatedStr && isDateInPausePeriod(dStr, pausePeriods)) {
          weekPausedDays++;
        }
        continue;
      }

      if (dStr >= effectiveCreatedStr) {
        weekActiveDays++;
      }

      const passed = isDaySuccessful(habit, dStr, logs, todayStr, createdDateStr, pausePeriods);
      if (dStr >= effectiveCreatedStr && passed) {
        weekCompletions++;
        totalCompletions++;
      }

      if (dStr >= effective30StartStr && dStr <= todayStr) {
        activeDaysIn30++;
        if (passed) completedDaysIn30++;
      }
    }

    if (weekActiveDays > 0) {
      const met = weekCompletions >= target;
      if (met || (weekOffset > 0 && weekPausedDays === 0)) {
        weekMetFlags.push(met);
        const adherence = Math.min(1, weekCompletions / target);
        strengthSum += adherence * strengthWeight;
        strengthWeight *= WEEKLY_STRENGTH_MULTIPLIER;
      }
    }

    if (activeDaysIn30 > 0) {
      completedIn30 += completedDaysIn30;
      expectedIn30 += (target * activeDaysIn30) / 7;
    }
  }

  // Current streak (in weeks):
  // - weekMetFlags includes the current in-progress week only if already met.
  // - Entirely skipped weeks are omitted so they preserve streaks without incrementing them.
  let currentStreak = 0;
  for (let i = 0; i < weekMetFlags.length; i++) {
    if (weekMetFlags[i]) {
      currentStreak++;
    } else {
      break;
    }
  }

  let longestStreak = 0;
  let tempStreak = 0;
  for (let i = 0; i < weekMetFlags.length; i++) {
    if (weekMetFlags[i]) {
      tempStreak++;
      if (tempStreak > longestStreak) longestStreak = tempStreak;
    } else {
      tempStreak = 0;
    }
  }
  if (currentStreak > longestStreak) {
    longestStreak = currentStreak;
  }

  const completionRate30Days =
    expectedIn30 > 0
      ? Math.min(100, Math.round((completedIn30 / expectedIn30) * 100))
      : isCompletedToday
        ? 100
        : 0;

  const habitStrength = Math.min(100, Math.max(0, Math.round(strengthSum * 100)));

  return {
    currentStreak,
    longestStreak,
    totalCompletions,
    completionRate30Days,
    habitStrength,
    isCompletedToday,
    todayValue,
  };
}

/**
 * Calculates current streak, longest streak, and completion rate for a given habit.
 */
export function calculateHabitStats(
  habit: Habit,
  logs: Record<string, HabitLog>,
  now: Date = new Date(),
  calendarWindow?: StatsCalendarWindow,
  pausePeriods?: readonly PausePeriod[]
): HabitStats {
  if (isWeeklyQuotaHabit(habit)) {
    return calculateWeeklyHabitStats(habit, logs, now, calendarWindow, pausePeriods);
  }

  const effectiveNow = calendarWindow?.referenceDate ?? now;
  const todayStr = calendarWindow?.todayStr ?? format(effectiveNow, 'yyyy-MM-dd');
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  const todayLog = logs[`${habit.id}_${todayStr}`];
  const isCompletedToday = isDaySuccessful(
    habit,
    todayStr,
    logs,
    todayStr,
    createdDateStr,
    pausePeriods
  );
  const todayValue = todayLog?.value ?? 0;

  // Archived non-weekly habits are never due (isHabitDueOnDate returns false on every day).
  if (habit.archived) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      totalCompletions: 0,
      completionRate30Days: isCompletedToday ? 100 : 0,
      habitStrength: 0,
      isCompletedToday,
      todayValue,
    };
  }

  let daysSinceCreation = 0;
  try {
    daysSinceCreation = Math.min(
      365,
      Math.max(0, differenceInCalendarDays(effectiveNow, parseISO(createdDateStr)))
    );
  } catch {
    daysSinceCreation = 0;
  }

  const maxDays = Math.max(daysSinceCreation, 29);
  let totalCompletions = 0;
  let currentStreak = 0;
  let longestStreak = 0;
  let tempStreak = 0;
  let streakBroken = false;
  let dueDaysCount30 = 0;
  let completedDaysCount30 = 0;
  let strengthSum = 0;
  let strengthWeight = 1 - DAILY_STRENGTH_MULTIPLIER;

  for (let i = 0; i <= maxDays; i++) {
    let dStr: string;
    let dayOfWeek: number;
    if (calendarWindow && i < calendarWindow.days.length) {
      const entry = calendarWindow.days[i];
      dStr = entry.date;
      dayOfWeek = entry.dayOfWeek;
    } else {
      const date = subDays(effectiveNow, i);
      dStr = format(date, 'yyyy-MM-dd');
      dayOfWeek = date.getDay();
    }
    if (dStr < createdDateStr) break;

    if (!isHabitDueOnDate(habit, dStr, createdDateStr, dayOfWeek)) {
      continue;
    }

    if (isDaySkipped(habit, dStr, logs, todayStr, createdDateStr, pausePeriods)) {
      continue;
    }

    const isPassed = isDaySuccessful(habit, dStr, logs, todayStr, createdDateStr, pausePeriods);

    if (i <= daysSinceCreation) {
      if (isPassed) {
        totalCompletions++;
        tempStreak++;
        if (tempStreak > longestStreak) longestStreak = tempStreak;
        if (!streakBroken && (i > 0 || isCompletedToday)) {
          currentStreak++;
        }
      } else {
        tempStreak = 0;
        if (i > 0 || isCompletedToday || habit.nature === 'dont') {
          streakBroken = true;
        }
      }

      // Loop-style exponential moving average (backward unrolled):
      // Skip an incomplete current day for 'do' habits so strength doesn't decay before the day ends.
      if (i > 0 || isPassed || habit.nature === 'dont') {
        if (isPassed) {
          strengthSum += strengthWeight;
        }
        strengthWeight *= DAILY_STRENGTH_MULTIPLIER;
      }
    }

    if (i < 30) {
      dueDaysCount30++;
      if (isPassed) completedDaysCount30++;
    }
  }

  if (currentStreak > longestStreak) {
    longestStreak = currentStreak;
  }

  const completionRate30Days =
    dueDaysCount30 > 0
      ? Math.round((completedDaysCount30 / dueDaysCount30) * 100)
      : isCompletedToday
        ? 100
        : 0;

  const habitStrength = Math.min(100, Math.max(0, Math.round(strengthSum * 100)));

  return {
    currentStreak,
    longestStreak,
    totalCompletions,
    completionRate30Days,
    habitStrength,
    isCompletedToday,
    todayValue,
  };
}

interface HabitStatsCacheEntry {
  habit: Habit;
  logVersion: number;
  stats: HabitStats;
}

export interface HabitStatsCache {
  getStatsMap(
    habits: Habit[],
    logs: Record<string, HabitLog>,
    habitLogVersions: Record<string, number>,
    todayStr?: string,
    now?: Date,
    pausePeriods?: readonly PausePeriod[]
  ): Record<string, HabitStats>;
  clear(): void;
}

/**
 * Creates a per-habit stats cache keyed by habit object reference, per-habit log revision,
 * calendar day (`todayStr`), and `pausePeriods` reference. Recomputes only habits whose cache key
 * changed and shares one lazily-built StatsCalendarWindow across all recomputed habits for the day.
 */
export function createHabitStatsCache(
  computeStats: typeof calculateHabitStats = calculateHabitStats
): HabitStatsCache {
  let cachedTodayStr: string | null = null;
  let cachedCalendarWindow: StatsCalendarWindow | null = null;
  let cachedPausePeriods: readonly PausePeriod[] | undefined = undefined;
  let entries = new Map<string, HabitStatsCacheEntry>();
  let previousMap: Record<string, HabitStats> | null = null;

  return {
    getStatsMap(
      habits: Habit[],
      logs: Record<string, HabitLog>,
      habitLogVersions: Record<string, number>,
      todayStr?: string,
      now?: Date,
      pausePeriods?: readonly PausePeriod[]
    ): Record<string, HabitStats> {
      const effectiveNow = now ?? (todayStr ? parseISO(todayStr) : new Date());
      const effectiveTodayStr = todayStr ?? format(effectiveNow, 'yyyy-MM-dd');

      if (cachedTodayStr !== effectiveTodayStr) {
        entries.clear();
        cachedTodayStr = effectiveTodayStr;
        cachedCalendarWindow = null;
        cachedPausePeriods = pausePeriods;
        previousMap = null;
      } else if (cachedPausePeriods !== pausePeriods) {
        entries.clear();
        cachedPausePeriods = pausePeriods;
        previousMap = null;
      }

      const nextEntries = new Map<string, HabitStatsCacheEntry>();
      const nextMap: Record<string, HabitStats> = {};
      let changed = previousMap === null || entries.size !== habits.length;

      for (let i = 0; i < habits.length; i++) {
        const habit = habits[i];
        const logVersion = habitLogVersions[habit.id] ?? 0;
        const cached = entries.get(habit.id);

        if (cached && cached.habit === habit && cached.logVersion === logVersion) {
          nextEntries.set(habit.id, cached);
          nextMap[habit.id] = cached.stats;
          continue;
        }

        changed = true;
        const needsCalendarWindow = !habit.archived || isWeeklyQuotaHabit(habit);
        if (needsCalendarWindow && !cachedCalendarWindow) {
          cachedCalendarWindow = buildStatsCalendarWindow(366, effectiveNow);
        }

        const stats = computeStats(
          habit,
          logs,
          effectiveNow,
          needsCalendarWindow ? cachedCalendarWindow! : undefined,
          pausePeriods
        );
        nextEntries.set(habit.id, { habit, logVersion, stats });
        nextMap[habit.id] = stats;
      }

      entries = nextEntries;
      if (!changed && previousMap) {
        return previousMap;
      }
      previousMap = nextMap;
      return nextMap;
    },
    clear() {
      entries.clear();
      cachedTodayStr = null;
      cachedCalendarWindow = null;
      cachedPausePeriods = undefined;
      previousMap = null;
    },
  };
}

/**
 * Builds a reusable calendar window containing ISO dates, day-of-week indices,
 * and preformatted display labels so multiple heatmaps share one pass of date math.
 */
export function buildHeatmapCalendarWindow(
  daysCount: number = 365,
  referenceDate: Date = new Date()
): HeatmapCalendarDay[] {
  const days: HeatmapCalendarDay[] = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const date = subDays(referenceDate, i);
    days.push({
      date: format(date, 'yyyy-MM-dd'),
      dayOfWeek: date.getDay(),
      displayDate: format(date, 'EEEE, MMMM d'),
    });
  }
  return days;
}

/**
 * Generates data for GitHub-style activity heatmaps
 */
export function generateHeatmapData(
  habits: Habit[],
  logs: Record<string, HabitLog>,
  daysCount: number = 365,
  filterHabitId?: string,
  calendarWindow?: HeatmapCalendarDay[],
  pausePeriods?: readonly PausePeriod[]
): HeatmapDay[] {
  const activeHabits = filterHabitId
    ? habits.filter((h) => h.id === filterHabitId)
    : habits.filter((h) => !h.archived);

  const window = calendarWindow ?? buildHeatmapCalendarWindow(daysCount);
  const todayStr =
    window.length > 0 ? window[window.length - 1].date : format(new Date(), 'yyyy-MM-dd');
  const createdMap = new Map(
    activeHabits.map((h) => [h.id, getHabitCreatedDateString(h, todayStr)])
  );

  const heatmap: HeatmapDay[] = new Array(window.length);

  for (let idx = 0; idx < window.length; idx++) {
    const { date: dateStr, dayOfWeek, displayDate } = window[idx];

    let totalDue = 0;
    let skippedCount = 0;
    const completedHabits: string[] = [];

    for (const h of activeHabits) {
      const state = evaluateHabitDayState(
        h,
        dateStr,
        logs,
        todayStr,
        createdMap.get(h.id),
        dayOfWeek,
        pausePeriods
      );
      if (state === 'completed') {
        totalDue++;
        completedHabits.push(h.title);
      } else if (state === 'pending') {
        totalDue++;
      } else if (state === 'skipped') {
        skippedCount++;
      }
    }

    const count = completedHabits.length;
    let level: 0 | 1 | 2 | 3 | 4 = 0;

    if (totalDue > 0 && count > 0) {
      const ratio = count / totalDue;
      if (ratio <= 0.25) level = 1;
      else if (ratio <= 0.5) level = 2;
      else if (ratio <= 0.75) level = 3;
      else level = 4;
    }

    heatmap[idx] = {
      date: dateStr,
      displayDate,
      count,
      total: totalDue,
      skippedCount,
      level,
      completedHabits,
    };
  }

  return heatmap;
}

export interface WeekdayCompletionStat {
  day: string;
  dayIndex: number;
  rate: number;
  dueCount: number;
  doneCount: number;
  isToday: boolean;
}

export interface HabitNumericTrendPoint {
  date: string;
  value: number;
  completed: boolean;
  skipped: boolean;
}

export interface HabitNumericSummary {
  totalLogged: number;
  loggedDaysCount: number;
  dailyAverage: number;
  targetValue: number;
  unit: string;
  trend30Days: HabitNumericTrendPoint[];
}

export interface HabitDetailAnalytics {
  completedIn30Days: number;
  dueIn30Days: number;
  weekdayRates90Days: WeekdayCompletionStat[];
  numericSummary: HabitNumericSummary | null;
}

export type HabitCalendarDayStatus =
  'completed' | 'missed' | 'skipped' | 'not_due' | 'future' | 'before_creation';

export interface HabitCalendarDay {
  date: string;
  dayOfMonth: number;
  status: HabitCalendarDayStatus;
  isToday: boolean;
  value: number;
}

export interface HabitMonthCalendar {
  monthLabel: string;
  leadingEmptyCells: number;
  days: HabitCalendarDay[];
  canGoNext: boolean;
}

const WEEKDAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * Computes on-demand per-habit detail analytics for HabitDetailModal:
 * - 30-day completed/due counts
 * - 90-day weekday completion rates (Sun..Sat)
 * - Numeric totals, daily average, and 30-day trend points for 'number' habits
 */
export function calculateHabitDetailAnalytics(
  habit: Habit,
  logs: Record<string, HabitLog>,
  now: Date = new Date()
): HabitDetailAnalytics {
  const todayStr = format(now, 'yyyy-MM-dd');
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  const todayIdx = getDay(now);

  const dayCounts = [0, 0, 0, 0, 0, 0, 0];
  const dayTotals = [0, 0, 0, 0, 0, 0, 0];
  let completedIn30Days = 0;
  let dueIn30Days = 0;

  for (let i = 0; i < 90; i++) {
    const d = subDays(now, i);
    const dStr = format(d, 'yyyy-MM-dd');
    if (dStr < createdDateStr) break;

    const dayIdx = getDay(d);
    if (!isHabitDueOnDate(habit, dStr, createdDateStr, dayIdx)) {
      continue;
    }
    if (isDaySkipped(habit, dStr, logs, todayStr, createdDateStr)) {
      continue;
    }

    const passed = isDaySuccessful(habit, dStr, logs, todayStr, createdDateStr);
    dayTotals[dayIdx]++;
    if (passed) {
      dayCounts[dayIdx]++;
    }

    if (i < 30) {
      dueIn30Days++;
      if (passed) {
        completedIn30Days++;
      }
    }
  }

  // For weekly-quota habits, scale expected 30-day denominator to the weekly target
  if (isWeeklyQuotaHabit(habit) && dueIn30Days > 0) {
    dueIn30Days = Math.max(1, Math.round((getWeeklyTarget(habit) * dueIn30Days) / 7));
  }

  const weekdayRates90Days: WeekdayCompletionStat[] = WEEKDAY_SHORT_NAMES.map((name, idx) => ({
    day: name,
    dayIndex: idx,
    rate: dayTotals[idx] > 0 ? Math.round((dayCounts[idx] / dayTotals[idx]) * 100) : 0,
    dueCount: dayTotals[idx],
    doneCount: dayCounts[idx],
    isToday: idx === todayIdx,
  }));

  let numericSummary: HabitNumericSummary | null = null;
  if (habit.type === 'number') {
    let totalLogged = 0;
    let loggedDaysCount = 0;
    const prefix = `${habit.id}_`;

    for (const key in logs) {
      if (!key.startsWith(prefix)) continue;
      const log = logs[key];
      if (!log || log.status === 'skipped') continue;
      if (log.date < createdDateStr || log.date > todayStr) continue;
      const val = typeof log.value === 'number' && Number.isFinite(log.value) ? log.value : 0;
      if (val > 0) {
        totalLogged += val;
        loggedDaysCount++;
      }
    }

    // Count active non-skipped due days since creation (capped at 365) for daily average
    let activeDueDays = 0;
    let daysSinceCreation = 0;
    try {
      daysSinceCreation = Math.min(
        365,
        Math.max(0, differenceInCalendarDays(now, parseISO(createdDateStr)))
      );
    } catch {
      daysSinceCreation = 0;
    }
    for (let i = 0; i <= daysSinceCreation; i++) {
      const d = subDays(now, i);
      const dStr = format(d, 'yyyy-MM-dd');
      if (dStr < createdDateStr) break;
      if (
        isHabitDueOnDate(habit, dStr, createdDateStr, getDay(d)) &&
        !isDaySkipped(habit, dStr, logs, todayStr, createdDateStr)
      ) {
        activeDueDays++;
      }
    }

    const avgDenominator = activeDueDays > 0 ? activeDueDays : Math.max(1, loggedDaysCount);
    const dailyAverage = totalLogged > 0 ? Math.round((totalLogged / avgDenominator) * 10) / 10 : 0;

    const trend30Days: HabitNumericTrendPoint[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = subDays(now, i);
      const dStr = format(d, 'yyyy-MM-dd');
      const log = logs[`${habit.id}_${dStr}`];
      const skipped = isDaySkipped(habit, dStr, logs, todayStr, createdDateStr);
      const completed = isDaySuccessful(habit, dStr, logs, todayStr, createdDateStr);
      const value =
        !skipped && log && typeof log.value === 'number' && Number.isFinite(log.value)
          ? log.value
          : 0;
      trend30Days.push({
        date: dStr,
        value,
        completed,
        skipped,
      });
    }

    numericSummary = {
      totalLogged: Math.round(totalLogged * 10) / 10,
      loggedDaysCount,
      dailyAverage,
      targetValue: habit.target_value,
      unit: habit.target_unit?.trim() || '',
      trend30Days,
    };
  }

  return {
    completedIn30Days,
    dueIn30Days,
    weekdayRates90Days,
    numericSummary,
  };
}

/**
 * Builds monthly calendar cell states for a single habit in HabitDetailModal.
 */
export function buildHabitMonthCalendar(
  habit: Habit,
  logs: Record<string, HabitLog>,
  year: number,
  monthIndex: number,
  now: Date = new Date()
): HabitMonthCalendar {
  const todayStr = format(now, 'yyyy-MM-dd');
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  const firstOfMonth = new Date(year, monthIndex, 1);
  const monthLabel = format(firstOfMonth, 'MMMM yyyy');
  const leadingEmptyCells = getDay(firstOfMonth);
  const totalDays = getDaysInMonth(firstOfMonth);

  const days: HabitCalendarDay[] = [];
  for (let dayOfMonth = 1; dayOfMonth <= totalDays; dayOfMonth++) {
    const cellDate = new Date(year, monthIndex, dayOfMonth);
    const dateStr = format(cellDate, 'yyyy-MM-dd');
    const isToday = dateStr === todayStr;
    const log = logs[`${habit.id}_${dateStr}`];
    const value =
      log && typeof log.value === 'number' && Number.isFinite(log.value) ? log.value : 0;

    let status: HabitCalendarDayStatus;
    if (dateStr > todayStr) {
      status = 'future';
    } else if (dateStr < createdDateStr) {
      status = 'before_creation';
    } else if (isDaySkipped(habit, dateStr, logs, todayStr, createdDateStr)) {
      status = 'skipped';
    } else if (!isHabitDueOnDate(habit, dateStr, createdDateStr, getDay(cellDate))) {
      status = 'not_due';
    } else if (isDaySuccessful(habit, dateStr, logs, todayStr, createdDateStr)) {
      status = 'completed';
    } else {
      status = 'missed';
    }

    days.push({
      date: dateStr,
      dayOfMonth,
      status,
      isToday,
      value,
    });
  }

  const canGoNext =
    year < now.getFullYear() || (year === now.getFullYear() && monthIndex < now.getMonth());

  return {
    monthLabel,
    leadingEmptyCells,
    days,
    canGoNext,
  };
}
