import type { Habit, HabitLog } from '../types';
import { getTodayDateString, getHabitCreatedDateString } from './date';
import { differenceInCalendarDays, parseISO, format, addDays } from 'date-fns';

export type WeaningProtocol = 'exponential' | 'linear' | 'rapid' | 'custom' | 'none';

export interface WeaningLevel {
  level: number;
  targetDaysClean: number;
  title: string;
}

export const WEANING_PROTOCOLS: Record<WeaningProtocol, number[]> = {
  // Exponential Expansion: 1d -> 2d -> 4d -> 7d -> 14d -> 21d -> 30d -> 60d
  exponential: [1, 2, 4, 7, 14, 21, 30, 60],
  // Linear Step: +1 day clean added after every success
  linear: [1, 2, 3, 4, 5, 6, 7, 8, 10, 14, 21, 30],
  // Rapid Fading: 2d -> 5d -> 10d -> 20d -> 30d
  rapid: [2, 5, 10, 20, 30, 60],
  custom: [2, 4, 8, 16, 30],
  none: [],
};

export interface WeaningStatus {
  enabled: boolean;
  protocol: WeaningProtocol;
  currentLevel: number;
  totalLevels: number;
  targetDaysClean: number;
  daysClean: number;
  progressPercent: number;
  targetDate: string;
  isGoalReached: boolean;
  statusMessage: string;
  nextLevelTarget?: number;
}

/**
 * Returns true if the given log represents a slip-up for the specified habit:
 * either `completed === false`, or a numeric ceiling breach (`value > target_value`
 * when `target_value > 0`).
 */
export function isTaperingSlipUp(habit: Habit, log: HabitLog): boolean {
  if (log.habit_id !== habit.id) return false;
  if (log.status === 'skipped') return false;
  if (log.completed === false) return true;
  if (habit.type === 'number' && (habit.target_value ?? 0) > 0) {
    return (log.value ?? 0) > (habit.target_value ?? 0);
  }
  return false;
}

function getWeaningIntervals(habit: Habit): {
  isWeaning: boolean;
  protocol: WeaningProtocol;
  intervals: number[];
} {
  const isWeaning = habit.nature === 'dont' && (habit.weaning?.enabled ?? true);
  const protocol: WeaningProtocol = habit.weaning?.protocol || 'exponential';
  const intervals = WEANING_PROTOCOLS[protocol] || WEANING_PROTOCOLS.exponential;
  return { isWeaning, protocol, intervals };
}

function buildDisabledWeaningStatus(todayStr: string): WeaningStatus {
  return {
    enabled: false,
    protocol: 'none',
    currentLevel: 1,
    totalLevels: 1,
    targetDaysClean: 1,
    daysClean: 0,
    progressPercent: 0,
    targetDate: todayStr,
    isGoalReached: false,
    statusMessage: '',
  };
}

function countSkippedDaysAfterBase(
  skippedDates: Set<string> | undefined,
  baseDateStr: string,
  todayStr: string
): number {
  if (!skippedDates || skippedDates.size === 0) return 0;
  let count = 0;
  for (const date of skippedDates) {
    if (date > baseDateStr && date <= todayStr) {
      count++;
    }
  }
  return count;
}

function buildWeaningStatus(
  habit: Habit,
  protocol: WeaningProtocol,
  intervals: number[],
  lastSlipUpDateStr: string | null,
  todayStr: string,
  skippedDates?: Set<string>
): WeaningStatus {
  const createdStr = getHabitCreatedDateString(habit, todayStr);
  const baseDateStr = lastSlipUpDateStr || createdStr;
  const skippedDaysCount = countSkippedDaysAfterBase(skippedDates, baseDateStr, todayStr);

  let daysClean = 0;
  if (!lastSlipUpDateStr) {
    // No slip-ups logged yet: count non-skipped days since habit creation
    try {
      daysClean = Math.max(
        0,
        differenceInCalendarDays(parseISO(todayStr), parseISO(createdStr)) - skippedDaysCount
      );
    } catch {
      daysClean = 1;
    }
  } else {
    try {
      daysClean = Math.max(
        0,
        differenceInCalendarDays(parseISO(todayStr), parseISO(lastSlipUpDateStr)) - skippedDaysCount
      );
    } catch {
      daysClean = 0;
    }
  }

  // Determine current weaning level based on days clean
  let currentLevelIdx = 0;
  let isGoalReached = false;
  const maxInterval = intervals[intervals.length - 1];

  if (daysClean >= maxInterval) {
    currentLevelIdx = intervals.length - 1;
    isGoalReached = true;
  } else {
    for (let i = 0; i < intervals.length; i++) {
      if (daysClean === intervals[i]) {
        currentLevelIdx = i;
        isGoalReached = true;
        break;
      }
      if (daysClean < intervals[i]) {
        currentLevelIdx = i;
        isGoalReached = false;
        break;
      }
    }
  }

  const targetDaysClean = intervals[currentLevelIdx] || intervals[intervals.length - 1];
  const progressPercent = Math.min(100, Math.round((daysClean / targetDaysClean) * 100));

  const baseDate = lastSlipUpDateStr
    ? parseISO(lastSlipUpDateStr)
    : createdStr
      ? parseISO(createdStr)
      : parseISO(todayStr);
  const targetDate = format(addDays(baseDate, targetDaysClean + skippedDaysCount), 'yyyy-MM-dd');

  let statusMessage = '';
  if (isGoalReached) {
    if (currentLevelIdx >= intervals.length - 1) {
      statusMessage = `🏆 FULL FREEDOM: ${daysClean} Days Clean!`;
    } else {
      const nextTarget = intervals[currentLevelIdx + 1];
      statusMessage = `🎯 Stage ${currentLevelIdx + 1} Target Met (${targetDaysClean}d). Next Goal: ${nextTarget}d Clean.`;
    }
  } else {
    const remaining = targetDaysClean - daysClean;
    statusMessage = `⏳ Stage ${currentLevelIdx + 1}: ${daysClean}/${targetDaysClean}d Clean (${remaining}d until next milestone)`;
  }

  return {
    enabled: true,
    protocol,
    currentLevel: currentLevelIdx + 1,
    totalLevels: intervals.length,
    targetDaysClean,
    daysClean,
    progressPercent,
    targetDate,
    isGoalReached,
    statusMessage,
    nextLevelTarget: intervals[currentLevelIdx + 1],
  };
}

/**
 * Calculates current tapering / weaning progress for an addiction habit
 * in a single pass without intermediate array allocations or sorting.
 */
export function calculateWeaningStatus(
  habit: Habit,
  logs: Record<string, HabitLog>
): WeaningStatus {
  const { isWeaning, protocol, intervals } = getWeaningIntervals(habit);
  const todayStr = getTodayDateString();

  if (!isWeaning || intervals.length === 0) {
    return buildDisabledWeaningStatus(todayStr);
  }

  // Find the date of the most recent slip-up and any skipped dates in a single pass
  let lastSlipUpDateStr: string | null = null;
  let skippedDates: Set<string> | undefined;
  for (const key in logs) {
    if (!Object.prototype.hasOwnProperty.call(logs, key)) continue;
    const log = logs[key];
    if (!log || log.habit_id !== habit.id) continue;
    if (log.status === 'skipped') {
      if (!skippedDates) skippedDates = new Set<string>();
      skippedDates.add(log.date);
      continue;
    }
    if (!isTaperingSlipUp(habit, log)) continue;
    if (lastSlipUpDateStr === null || log.date > lastSlipUpDateStr) {
      lastSlipUpDateStr = log.date;
    }
  }

  return buildWeaningStatus(habit, protocol, intervals, lastSlipUpDateStr, todayStr, skippedDates);
}

/**
 * Precomputes tapering / weaning status for a list of habits in a single linear pass
 * over `logs`, avoiding per-habit scans and sorting.
 */
export function calculateWeaningStatusMap(
  habits: Habit[],
  logs: Record<string, HabitLog>
): Record<string, WeaningStatus> {
  const todayStr = getTodayDateString();
  const statusMap: Record<string, WeaningStatus> = {};
  const activeWeaningHabits = new Map<
    string,
    { habit: Habit; protocol: WeaningProtocol; intervals: number[] }
  >();

  for (const habit of habits) {
    const config = getWeaningIntervals(habit);
    if (!config.isWeaning || config.intervals.length === 0) {
      statusMap[habit.id] = buildDisabledWeaningStatus(todayStr);
    } else {
      activeWeaningHabits.set(habit.id, {
        habit,
        protocol: config.protocol,
        intervals: config.intervals,
      });
    }
  }

  if (activeWeaningHabits.size === 0) {
    return statusMap;
  }

  const latestSlipUpByHabit = new Map<string, string>();
  const skippedDatesByHabit = new Map<string, Set<string>>();
  for (const key in logs) {
    if (!Object.prototype.hasOwnProperty.call(logs, key)) continue;
    const log = logs[key];
    if (!log) continue;
    const entry = activeWeaningHabits.get(log.habit_id);
    if (!entry) continue;
    if (log.status === 'skipped') {
      let set = skippedDatesByHabit.get(entry.habit.id);
      if (!set) {
        set = new Set<string>();
        skippedDatesByHabit.set(entry.habit.id, set);
      }
      set.add(log.date);
      continue;
    }
    if (isTaperingSlipUp(entry.habit, log)) {
      const prev = latestSlipUpByHabit.get(entry.habit.id);
      if (prev === undefined || log.date > prev) {
        latestSlipUpByHabit.set(entry.habit.id, log.date);
      }
    }
  }

  for (const [habitId, entry] of activeWeaningHabits) {
    statusMap[habitId] = buildWeaningStatus(
      entry.habit,
      entry.protocol,
      entry.intervals,
      latestSlipUpByHabit.get(habitId) ?? null,
      todayStr,
      skippedDatesByHabit.get(habitId)
    );
  }

  return statusMap;
}
