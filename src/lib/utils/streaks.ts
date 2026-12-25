import {
  subDays,
  addDays,
  format,
  parseISO,
  differenceInCalendarDays,
  startOfWeek,
} from 'date-fns';
import type { Habit, HabitLog, HabitStats, HeatmapDay } from '../types';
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
 * Checks if a habit was successful (clean/completed) on a specific date.
 * A habit can only be successful on or after its creation date and not in the future.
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
    let activeDaysIn30 = 0;
    let completedDaysIn30 = 0;

    for (let d = 0; d < 7; d++) {
      const dStr = format(addDays(weekStart, d), 'yyyy-MM-dd');
      if (dStr > todayStr) continue;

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

    weekMetFlags.push(weekCompletions >= target);

    if (activeDaysIn30 > 0) {
      completedIn30 += completedDaysIn30;
      expectedIn30 += (target * activeDaysIn30) / 7;
    }
  }

  // Current streak (in weeks):
  // - If the current in-progress week already meets or exceeds the target, count it immediately.
  // - Otherwise, an in-progress week does not break the streak; count consecutive met completed weeks before it.
  let currentStreak = 0;
  const startIdx = weekMetFlags[0] ? 0 : 1;
  for (let i = startIdx; i < weekMetFlags.length; i++) {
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
 * Generates data for GitHub-style activity heatmaps
 */
export function generateHeatmapData(
  habits: Habit[],
  logs: Record<string, HabitLog>,
  daysCount: number = 365,
  filterHabitId?: string
): HeatmapDay[] {
  const activeHabits = filterHabitId
    ? habits.filter((h) => h.id === filterHabitId)
    : habits.filter((h) => !h.archived);

  const heatmap: HeatmapDay[] = [];
  const today = new Date();
  const todayStr = format(today, 'yyyy-MM-dd');
  const createdMap = new Map(
    activeHabits.map((h) => [h.id, getHabitCreatedDateString(h, todayStr)])
  );

  for (let i = daysCount - 1; i >= 0; i--) {
    const date = subDays(today, i);
    const dateStr = format(date, 'yyyy-MM-dd');
    const dayOfWeek = date.getDay();

    const dueHabits = activeHabits.filter((h) =>
      isHabitDueOnDate(h, dateStr, createdMap.get(h.id), dayOfWeek)
    );
    const totalDue = dueHabits.length;

    const completedHabits: string[] = [];
    if (totalDue > 0) {
      dueHabits.forEach((h) => {
        if (isDaySuccessful(h, dateStr, logs, todayStr, createdMap.get(h.id))) {
          completedHabits.push(h.title);
        }
      });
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

    heatmap.push({
      date: dateStr,
      count,
      total: totalDue,
      level,
      completedHabits,
    });
  }

  return heatmap;
}
