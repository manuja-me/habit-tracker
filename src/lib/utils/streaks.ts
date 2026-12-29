import {
  subDays,
  addDays,
  format,
  parseISO,
  differenceInCalendarDays,
  startOfWeek,
} from 'date-fns';
import type { Habit, HabitLog, HabitStats, HeatmapCalendarDay, HeatmapDay } from '../types';
import {
  getTodayDateString,
  getHabitCreatedDateString,
  getWeekDays,
  isHabitDueOnDate,
  isWeeklyQuotaHabit,
  getWeeklyTarget,
} from './date';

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
  createdDateStr?: string
): WeeklyQuotaProgress {
  const target = getWeeklyTarget(habit);
  const weekDays = getWeekDays(referenceDateStr);
  const createdStr = createdDateStr || getHabitCreatedDateString(habit, todayStr);
  const effectiveTodayStr = referenceDateStr > todayStr ? referenceDateStr : todayStr;
  let completed = 0;

  for (const dStr of weekDays) {
    if (isDaySuccessful(habit, dStr, logs, effectiveTodayStr, createdStr)) {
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
  createdDateStr?: string
): boolean {
  if (!isWeeklyQuotaHabit(habit)) return false;
  return getWeeklyQuotaProgress(habit, logs, dateStr, todayStr, createdDateStr).isMet;
}

/**
 * Checks if a habit was explicitly marked as skipped on a specific date.
 * Future dates and dates before habit creation can never be skipped.
 */
export function isDaySkipped(
  habit: Habit,
  dateStr: string,
  logs: Record<string, HabitLog>,
  todayStr: string = getTodayDateString(),
  createdDateStr?: string
): boolean {
  const createdStr = createdDateStr || getHabitCreatedDateString(habit, todayStr);
  if (dateStr < createdStr || dateStr > todayStr) {
    return false;
  }
  return logs[`${habit.id}_${dateStr}`]?.status === 'skipped';
}

/**
 * Checks if a habit was successful (clean/completed) on a specific date.
 * A habit can only be successful on or after its creation date and not in the future.
 * Skipped days are neutral and never count as successful completions.
 * For 'do' habits: requires log?.completed === true.
 * For 'dont' (addiction/quit) habits: clean by default on/after creation date unless explicitly logged as a slip-up.
 */
export function isDaySuccessful(
  habit: Habit,
  dateStr: string,
  logs: Record<string, HabitLog>,
  todayStr: string = getTodayDateString(),
  createdDateStr?: string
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

  const log = logs[`${habit.id}_${dateStr}`];
  if (log?.status === 'skipped') {
    return false;
  }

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
  dayOfWeekOverride?: number
): HabitDayState {
  const createdStr = createdDateStr || getHabitCreatedDateString(habit, todayStr);

  if (!isHabitDueOnDate(habit, dateStr, createdStr, dayOfWeekOverride)) {
    return 'not_due';
  }

  if (isDaySkipped(habit, dateStr, logs, todayStr, createdStr)) {
    return 'skipped';
  }

  if (isDaySuccessful(habit, dateStr, logs, todayStr, createdStr)) {
    return 'completed';
  }

  if (isWeeklyHabitSatisfiedForWeek(habit, dateStr, logs, todayStr, createdStr)) {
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
  referenceDate: Date = new Date()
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
      const state = evaluateHabitDayState(h, dStr, logs, todayStr, createdMap.get(h.id), dayIdx);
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

function calculateWeeklyHabitStats(
  habit: Habit,
  logs: Record<string, HabitLog>,
  now: Date
): HabitStats {
  const todayStr = format(now, 'yyyy-MM-dd');
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  const todayLog = logs[`${habit.id}_${todayStr}`];
  const isCompletedToday = isDaySuccessful(habit, todayStr, logs, todayStr, createdDateStr);
  const todayValue = todayLog?.value ?? 0;

  if (createdDateStr > todayStr) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      totalCompletions: 0,
      completionRate30Days: 0,
      isCompletedToday: false,
      todayValue,
    };
  }

  const target = getWeeklyTarget(habit);

  let daysSinceCreation = 0;
  try {
    daysSinceCreation = Math.min(
      365,
      Math.max(0, differenceInCalendarDays(now, parseISO(createdDateStr)))
    );
  } catch {
    daysSinceCreation = 0;
  }

  const earliestLookbackStr = format(subDays(now, daysSinceCreation), 'yyyy-MM-dd');
  const effectiveCreatedStr =
    createdDateStr > earliestLookbackStr ? createdDateStr : earliestLookbackStr;

  const currentWeekStart = startOfWeek(now, { weekStartsOn: 1 });
  const earliestWeekStart = startOfWeek(parseISO(effectiveCreatedStr), { weekStartsOn: 1 });

  const window30StartStr = format(subDays(now, 29), 'yyyy-MM-dd');
  const effective30StartStr = createdDateStr > window30StartStr ? createdDateStr : window30StartStr;

  const weekMetFlags: boolean[] = [];
  let totalCompletions = 0;
  let completedIn30 = 0;
  let expectedIn30 = 0;

  for (let weekOffset = 0; ; weekOffset++) {
    const weekStart = subDays(currentWeekStart, weekOffset * 7);
    if (weekStart < earliestWeekStart) break;

    let weekCompletions = 0;
    let weekActiveDays = 0;
    let activeDaysIn30 = 0;
    let completedDaysIn30 = 0;

    for (let d = 0; d < 7; d++) {
      const dStr = format(addDays(weekStart, d), 'yyyy-MM-dd');
      if (dStr > todayStr) continue;

      const skipped = isDaySkipped(habit, dStr, logs, todayStr, createdDateStr);
      if (skipped) continue;

      if (dStr >= effectiveCreatedStr) {
        weekActiveDays++;
      }

      const passed = isDaySuccessful(habit, dStr, logs, todayStr, createdDateStr);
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
      if (weekOffset > 0 || met) {
        weekMetFlags.push(met);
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

  return {
    currentStreak,
    longestStreak,
    totalCompletions,
    completionRate30Days,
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
  now: Date = new Date()
): HabitStats {
  if (isWeeklyQuotaHabit(habit)) {
    return calculateWeeklyHabitStats(habit, logs, now);
  }

  const todayStr = format(now, 'yyyy-MM-dd');
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  const todayLog = logs[`${habit.id}_${todayStr}`];
  const isCompletedToday = isDaySuccessful(habit, todayStr, logs, todayStr, createdDateStr);
  const todayValue = todayLog?.value ?? 0;

  let daysSinceCreation = 0;
  try {
    daysSinceCreation = Math.min(
      365,
      Math.max(0, differenceInCalendarDays(now, parseISO(createdDateStr)))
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

  for (let i = 0; i <= maxDays; i++) {
    const date = subDays(now, i);
    const dStr = format(date, 'yyyy-MM-dd');
    if (dStr < createdDateStr) break;

    if (!isHabitDueOnDate(habit, dStr, createdDateStr, date.getDay())) {
      continue;
    }

    if (isDaySkipped(habit, dStr, logs, todayStr, createdDateStr)) {
      continue;
    }

    const isPassed = isDaySuccessful(habit, dStr, logs, todayStr, createdDateStr);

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

  return {
    currentStreak,
    longestStreak,
    totalCompletions,
    completionRate30Days,
    isCompletedToday,
    todayValue,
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
  calendarWindow?: HeatmapCalendarDay[]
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
        dayOfWeek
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
