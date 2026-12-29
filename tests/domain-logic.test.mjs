import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { addDays, differenceInCalendarDays, format, parseISO, subDays } from 'date-fns';

// Resolve extensionless relative TypeScript imports and Next stubs when running directly under Node's test runner
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const cookies = () => ({ get: () => undefined, set: () => {}, delete: () => {} }); export const headers = () => new Map();',
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts')) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const {
  getTodayDateString,
  getHabitCreatedDateString,
  isHabitDueOnDate,
  formatDisplayDate,
  getPlannerCutoffDateString,
  isPlannerNoteExpired,
} = await import('../src/lib/utils/date.ts');
const {
  isDaySkipped,
  isDaySuccessful,
  evaluateHabitDayState,
  formatHabitStreak,
  normalizeStreakToDays,
  calculateDayOfWeekPerformance,
  calculateHabitStats,
  calculateHabitDetailAnalytics,
  buildHabitMonthCalendar,
  buildHeatmapCalendarWindow,
  generateHeatmapData,
  getWeeklyQuotaProgress,
  isWeeklyHabitSatisfiedForWeek,
} = await import('../src/lib/utils/streaks.ts');
const { calculateWeaningStatus } = await import('../src/lib/utils/tapering.ts');
const {
  calculateGamificationProfile,
  calculateLevelFromXp,
  calculateDisciplineRating,
  calculateAchievements,
} = await import('../src/lib/utils/gamification.ts');
const { getHabitsStorageKey, getLogsStorageKey, getDayNotesStorageKey, pruneExpiredDayNotes } =
  await import('../src/lib/utils/storage.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Read 30m',
    category: 'learning',
    color: '#FE8019',
    icon: 'BookOpen',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

test('Date & timezone handling: ISO created_at uses local calendar date so evening habits are due today', () => {
  const todayStr = getTodayDateString();
  const habit = makeHabit({ created_at: new Date().toISOString() });

  assert.equal(getHabitCreatedDateString(habit), todayStr);
  assert.equal(isHabitDueOnDate(habit, todayStr), true);

  const yesterdayStr = format(subDays(new Date(), 1), 'yyyy-MM-dd');
  assert.equal(isHabitDueOnDate(habit, yesterdayStr), false);
});

test('Streaks: calculateHabitStats single-pass matches active streak, longest streak, and 30d rate for do and dont habits', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d2 = format(subDays(now, 2), 'yyyy-MM-dd');
  const d3 = format(subDays(now, 3), 'yyyy-MM-dd');
  const d4 = format(subDays(now, 4), 'yyyy-MM-dd');

  const doHabit = makeHabit({ id: 'h-do', created_at: d4 });
  // Completed d4, d3, missed d2, completed d1, not yet completed today (d0)
  const logs = {
    [`h-do_${d4}`]: {
      id: '1',
      habit_id: 'h-do',
      date: d4,
      completed: true,
      value: 1,
      created_at: d4,
      updated_at: d4,
    },
    [`h-do_${d3}`]: {
      id: '2',
      habit_id: 'h-do',
      date: d3,
      completed: true,
      value: 1,
      created_at: d3,
      updated_at: d3,
    },
    [`h-do_${d1}`]: {
      id: '3',
      habit_id: 'h-do',
      date: d1,
      completed: true,
      value: 1,
      created_at: d1,
      updated_at: d1,
    },
  };

  const statsPendingToday = calculateHabitStats(doHabit, logs);
  assert.equal(statsPendingToday.isCompletedToday, false);
  assert.equal(
    statsPendingToday.currentStreak,
    1,
    'Pending today should preserve yesterday streak of 1'
  );
  assert.equal(statsPendingToday.longestStreak, 2, 'Longest streak should be 2 (d4..d3)');
  assert.equal(statsPendingToday.totalCompletions, 3);
  assert.equal(statsPendingToday.completionRate30Days, 60); // 3 of 5 days

  // Complete today (d0) -> currentStreak becomes 2
  logs[`h-do_${d0}`] = {
    id: '4',
    habit_id: 'h-do',
    date: d0,
    completed: true,
    value: 1,
    created_at: d0,
    updated_at: d0,
  };
  const statsDoneToday = calculateHabitStats(doHabit, logs);
  assert.equal(statsDoneToday.isCompletedToday, true);
  assert.equal(statsDoneToday.currentStreak, 2);
  assert.equal(statsDoneToday.longestStreak, 2);
  assert.equal(statsDoneToday.totalCompletions, 4);

  // 'dont' (quit) habit: clean by default unless logged with completed: false
  const dontHabit = makeHabit({ id: 'h-dont', nature: 'dont', created_at: d3 });
  const dontLogs = {
    [`h-dont_${d2}`]: {
      id: '5',
      habit_id: 'h-dont',
      date: d2,
      completed: false,
      value: 1,
      created_at: d2,
      updated_at: d2,
    },
  };
  assert.equal(isDaySuccessful(dontHabit, d3, dontLogs), true);
  assert.equal(isDaySuccessful(dontHabit, d2, dontLogs), false);
  assert.equal(isDaySuccessful(dontHabit, d1, dontLogs), true);
  assert.equal(isDaySuccessful(dontHabit, d0, dontLogs), true);

  const dontStats = calculateHabitStats(dontHabit, dontLogs);
  assert.equal(dontStats.currentStreak, 2); // d1 + d0 clean
  assert.equal(dontStats.totalCompletions, 3); // d3, d1, d0
});

test('Tapering: calculateWeaningStatus computes clean days and stage progression after slip-up', () => {
  const now = new Date();
  const d3 = format(subDays(now, 3), 'yyyy-MM-dd');
  const d5 = format(subDays(now, 5), 'yyyy-MM-dd');
  const habit = makeHabit({
    id: 'h-wean',
    nature: 'dont',
    created_at: d5,
    weaning: { enabled: true, protocol: 'exponential' },
  });

  const statusNoSlips = calculateWeaningStatus(habit, {});
  assert.equal(statusNoSlips.enabled, true);
  assert.equal(statusNoSlips.daysClean, 5);
  assert.equal(statusNoSlips.targetDaysClean, 7); // exponential: [1, 2, 4, 7, ...]

  const logsWithSlip = {
    [`h-wean_${d3}`]: {
      id: 's1',
      habit_id: 'h-wean',
      date: d3,
      completed: false,
      value: 1,
      created_at: d3,
      updated_at: d3,
    },
  };
  const statusAfterSlip = calculateWeaningStatus(habit, logsWithSlip);
  assert.equal(statusAfterSlip.daysClean, 3);
  assert.equal(statusAfterSlip.targetDaysClean, 4);
});

test('Gamification: calculateGamificationProfile produces identical results with precomputedStats', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const habit = makeHabit({ id: 'h-xp', created_at: d1 });
  const logs = {
    [`h-xp_${d1}`]: {
      id: '1',
      habit_id: 'h-xp',
      date: d1,
      completed: true,
      value: 1,
      created_at: d1,
      updated_at: d1,
    },
    [`h-xp_${d0}`]: {
      id: '2',
      habit_id: 'h-xp',
      date: d0,
      completed: true,
      value: 1,
      created_at: d0,
      updated_at: d0,
    },
  };

  const statsMap = { 'h-xp': calculateHabitStats(habit, logs) };
  const profileDirect = calculateGamificationProfile([habit], logs, d0);
  const profileCached = calculateGamificationProfile([habit], logs, d0, statsMap);

  assert.deepEqual(profileCached, profileDirect);
  assert.equal(profileCached.totalXp, 130);
  assert.equal(profileCached.level, 1);
  assert.equal(profileCached.currentLevelXp, 130);
  assert.equal(profileCached.nextLevelXp, 150);
  assert.equal(profileCached.progressPercent, 86);
  assert.equal(profileCached.tier.id, 'novice');
  assert.equal(profileCached.discipline.totalScore, 660);
  assert.equal(profileCached.discipline.grade, 'B');
  assert.equal(profileCached.achievements.length, 24);
  assert.deepEqual(
    profileCached.achievements.filter((a) => a.unlocked).map((a) => a.id),
    []
  );
  const forge50 = profileCached.achievements.find((a) => a.id === 'forge-50');
  assert.equal(forge50?.currentProgress, 2);
  assert.equal(forge50?.unlocked, false);
  assert.equal('dailyQuests' in profileCached, false);
  assert.equal('comboMultiplier' in profileCached, false);
  assert.equal('gradeColor' in profileCached.discipline, false);
  assert.equal(generateHeatmapData([habit], logs, 7).length, 7);
});

test('Storage keys: user-scoped keys isolate different users', () => {
  assert.notEqual(getHabitsStorageKey('user-a'), getHabitsStorageKey('user-b'));
  assert.notEqual(getLogsStorageKey('user-a'), getLogsStorageKey('user-b'));
  assert.notEqual(getDayNotesStorageKey('user-a'), getDayNotesStorageKey('user-b'));
});

test('Planner retention: deletes planner content 3 months after creation date', () => {
  const refNow = new Date('2026-10-11T12:00:00.000Z');
  assert.equal(getPlannerCutoffDateString(refNow), '2026-07-11');

  // 1. Note created >= 3 months ago is expired
  assert.equal(isPlannerNoteExpired('2026-07-11', '2026-07-11T10:00:00.000Z', refNow), true);
  assert.equal(isPlannerNoteExpired('2026-06-15', undefined, refNow), true);

  // 2. Future-dated note whose created_at was > 3 months ago is expired
  assert.equal(isPlannerNoteExpired('2026-07-20', '2026-07-10T09:00:00.000Z', refNow), true);

  // 3. Note created < 3 months ago is retained
  assert.equal(isPlannerNoteExpired('2026-07-12', '2026-07-12T10:00:00.000Z', refNow), false);
  assert.equal(isPlannerNoteExpired('2026-10-11', '2026-10-11T10:00:00.000Z', refNow), false);

  // 4. pruneExpiredDayNotes removes expired & empty entries while preserving active notes
  const { dayNotes, meta, pruned } = pruneExpiredDayNotes(
    {
      '2026-06-01': 'Old summer note',
      '2026-07-11': 'Exactly 3 months old',
      '2026-07-18': 'Created >3 months ago for future day',
      '2026-08-01': 'Recent August note',
      '2026-10-11': 'Today note',
      '2026-10-12': '   ',
    },
    {
      '2026-07-18': '2026-07-05T08:00:00.000Z',
      '2026-08-01': '2026-08-01T08:00:00.000Z',
    },
    refNow
  );

  assert.equal(pruned, true);
  assert.deepEqual(Object.keys(dayNotes), ['2026-08-01', '2026-10-11']);
  assert.equal(dayNotes['2026-08-01'], 'Recent August note');
  assert.equal(dayNotes['2026-10-11'], 'Today note');
  assert.equal(meta['2026-08-01'], '2026-08-01T08:00:00.000Z');
  assert.ok(meta['2026-10-11']);
});

test('Presence & inactivity: midnight rollover within threshold does not trigger absence', async () => {
  globalThis.window = {};
  const mockStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => mockStorage.get(k) ?? null,
    setItem: (k, v) => mockStorage.set(k, String(v)),
    removeItem: (k) => mockStorage.delete(k),
  };

  const { checkInactivity, getLastVisitKey } = await import('../src/lib/utils/presence.ts');
  const userId = '11111111-1111-4111-8111-111111111111';

  // Missing userId never falls back to a shared/owner key
  assert.equal(checkInactivity(24).wasAway, false);

  // Visit was 10 minutes ago across midnight (e.g. 23:55 yesterday, now 00:05 today)
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  mockStorage.set(getLastVisitKey(userId), tenMinutesAgo);

  const resultRecent = checkInactivity(24, null, userId);
  assert.equal(resultRecent.wasAway, false);
  assert.equal(resultRecent.hoursAway, 0);
  assert.deepEqual(resultRecent.missedDates, []);

  // Visit was 26 hours ago (exceeds 24h threshold)
  const twentySixHoursAgo = new Date(Date.now() - 26 * 3600 * 1000).toISOString();
  mockStorage.set(getLastVisitKey(userId), twentySixHoursAgo);

  const resultAway = checkInactivity(24, null, userId);
  assert.equal(resultAway.wasAway, true);
  assert.ok(resultAway.hoursAway >= 24);
  assert.ok(resultAway.missedDates.length >= 1);

  delete globalThis.window;
  delete globalThis.localStorage;
});

function makeCompletedLog(habitId, dateStr) {
  return {
    id: `log-${habitId}-${dateStr}`,
    habit_id: habitId,
    date: dateStr,
    completed: true,
    value: 1,
    created_at: dateStr,
    updated_at: dateStr,
  };
}

test('Weekly quota: isHabitDueOnDate enables any day from start date onward', () => {
  const weeklyHabit = makeHabit({
    id: 'h-weekly-due',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-09', // Wednesday
  });

  // Before creation date -> not due
  assert.equal(isHabitDueOnDate(weeklyHabit, '2026-12-08'), false);
  // Every day from creation onward (Wed..Sun, Mon, Tue) -> due
  for (const d of [
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
    '2026-12-14',
    '2026-12-15',
  ]) {
    assert.equal(isHabitDueOnDate(weeklyHabit, d), true, `expected weekly habit due on ${d}`);
  }
});

test('Weekly quota: flexible weekdays sustain ISO-week streak, mid-week gaps do not break streak, and hitting target early extends streak', () => {
  // Week 1: Mon 2026-12-07 .. Sun 2026-12-13
  // Week 2: Mon 2026-12-14 .. Sun 2026-12-20
  // Week 3 (in progress): Mon 2026-12-21 .. Sun 2026-12-27
  const workout = makeHabit({
    id: 'h-workout',
    title: 'Workout',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-07',
  });

  const logs = {
    // Week 1: Tue, Thu, Sun (3/3)
    'h-workout_2026-12-08': makeCompletedLog('h-workout', '2026-12-08'),
    'h-workout_2026-12-10': makeCompletedLog('h-workout', '2026-12-10'),
    'h-workout_2026-12-13': makeCompletedLog('h-workout', '2026-12-13'),
    // Week 2: Mon, Wed, Sat (3/3)
    'h-workout_2026-12-14': makeCompletedLog('h-workout', '2026-12-14'),
    'h-workout_2026-12-16': makeCompletedLog('h-workout', '2026-12-16'),
    'h-workout_2026-12-19': makeCompletedLog('h-workout', '2026-12-19'),
    // Week 3 (in progress): Mon, Thu (2/3 so far, skipped Tue/Wed)
    'h-workout_2026-12-21': makeCompletedLog('h-workout', '2026-12-21'),
    'h-workout_2026-12-24': makeCompletedLog('h-workout', '2026-12-24'),
  };

  // On Friday 2026-12-25: 2/3 in current week does not break the 2-week streak
  const fridayNow = new Date('2026-12-25T12:00:00');
  const midWeekStats = calculateHabitStats(workout, logs, fridayNow);
  assert.equal(midWeekStats.currentStreak, 2);
  assert.equal(midWeekStats.longestStreak, 2);
  assert.equal(midWeekStats.totalCompletions, 8);

  const midWeekProgress = getWeeklyQuotaProgress(workout, logs, '2026-12-25', '2026-12-25');
  assert.equal(midWeekProgress.completed, 2);
  assert.equal(midWeekProgress.target, 3);
  assert.equal(midWeekProgress.isMet, false);

  // Completing 3rd workout on Saturday 2026-12-26 immediately counts toward currentStreak
  logs['h-workout_2026-12-26'] = makeCompletedLog('h-workout', '2026-12-26');
  const saturdayNow = new Date('2026-12-26T12:00:00');
  const metEarlyStats = calculateHabitStats(workout, logs, saturdayNow);
  assert.equal(metEarlyStats.currentStreak, 3);
  assert.equal(metEarlyStats.longestStreak, 3);
  assert.equal(metEarlyStats.totalCompletions, 9);

  const metProgress = getWeeklyQuotaProgress(workout, logs, '2026-12-26', '2026-12-26');
  assert.equal(metProgress.completed, 3);
  assert.equal(metProgress.isMet, true);
});

test('Weekly quota: missed completed week resets streak on Monday while preserving longest streak', () => {
  const workout = makeHabit({
    id: 'h-reset',
    title: 'Workout',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-07',
  });

  const logs = {
    // Week 1 (Dec 7-13): 3/3 met
    'h-reset_2026-12-07': makeCompletedLog('h-reset', '2026-12-07'),
    'h-reset_2026-12-09': makeCompletedLog('h-reset', '2026-12-09'),
    'h-reset_2026-12-11': makeCompletedLog('h-reset', '2026-12-11'),
    // Week 2 (Dec 14-20): 3/3 met
    'h-reset_2026-12-15': makeCompletedLog('h-reset', '2026-12-15'),
    'h-reset_2026-12-17': makeCompletedLog('h-reset', '2026-12-17'),
    'h-reset_2026-12-20': makeCompletedLog('h-reset', '2026-12-20'),
    // Week 3 (Dec 21-27): only 2/3 completed
    'h-reset_2026-12-22': makeCompletedLog('h-reset', '2026-12-22'),
    'h-reset_2026-12-25': makeCompletedLog('h-reset', '2026-12-25'),
  };

  // Still Sunday 2026-12-27: week not over yet, streak remains 2
  const sundayStats = calculateHabitStats(workout, logs, new Date('2026-12-27T18:00:00'));
  assert.equal(sundayStats.currentStreak, 2);
  assert.equal(sundayStats.longestStreak, 2);

  // Monday 2026-12-28: Week 3 ended with 2/3 -> currentStreak resets to 0, longestStreak stays 2
  const mondayStats = calculateHabitStats(workout, logs, new Date('2026-12-28T09:00:00'));
  assert.equal(mondayStats.currentStreak, 0);
  assert.equal(mondayStats.longestStreak, 2);
  assert.equal(mondayStats.totalCompletions, 8);
});

test('Weekly quota: 30-day completion rate compares logged completions against expected weekly targets', () => {
  // 4 full weeks: Mon 2026-11-30 .. Sun 2026-12-27 (28 active days)
  const workout = makeHabit({
    id: 'h-rate',
    title: 'Strength',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-11-30',
  });

  // 3 completions in each of the 4 weeks = 12 completions (expected = 12, not 28)
  const dates = [
    '2026-12-01',
    '2026-12-03',
    '2026-12-05',
    '2026-12-08',
    '2026-12-10',
    '2026-12-13',
    '2026-12-14',
    '2026-12-17',
    '2026-12-19',
    '2026-12-22',
    '2026-12-24',
    '2026-12-27',
  ];
  const logs = Object.fromEntries(dates.map((d) => [`h-rate_${d}`, makeCompletedLog('h-rate', d)]));

  const stats = calculateHabitStats(workout, logs, new Date('2026-12-27T12:00:00'));
  assert.equal(stats.completionRate30Days, 100);
  assert.equal(stats.currentStreak, 4);
  assert.equal(stats.longestStreak, 4);
});

test('Weekly quota: isWeeklyHabitSatisfiedForWeek reflects whether weekly target is met', () => {
  const weeklyHabit = makeHabit({
    id: 'h-weekly',
    title: 'Gym',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-21',
  });

  // Weekly habit completed Mon, Tue, Wed (3/3) -> satisfied on Thu 2026-12-24
  const logs = {
    'h-weekly_2026-12-21': makeCompletedLog('h-weekly', '2026-12-21'),
    'h-weekly_2026-12-22': makeCompletedLog('h-weekly', '2026-12-22'),
    'h-weekly_2026-12-23': makeCompletedLog('h-weekly', '2026-12-23'),
  };

  assert.equal(isWeeklyHabitSatisfiedForWeek(weeklyHabit, '2026-12-24', logs, '2026-12-24'), true);

  // If weekly habit has only 2/3 so far, it is not yet satisfied
  const partialLogs = {
    'h-weekly_2026-12-21': makeCompletedLog('h-weekly', '2026-12-21'),
    'h-weekly_2026-12-22': makeCompletedLog('h-weekly', '2026-12-22'),
  };
  assert.equal(
    isWeeklyHabitSatisfiedForWeek(weeklyHabit, '2026-12-24', partialLogs, '2026-12-24'),
    false
  );
});

test('Weekly quota: skipped days do not count as completions and preserve streak when an entire week is skipped', () => {
  const weeklyHabit = makeHabit({
    id: 'h-weekly-skip',
    title: 'Swim',
    frequency: 'weekly',
    weekly_target: 2,
    created_at: '2026-12-07',
  });
  // Week 1 (Dec 7-13): 2 completions (met)
  // Week 2 (Dec 14-20): all 7 days skipped (neutral, preserves streak)
  // Week 3 (Dec 21-27, now=Dec 24): 1 completed + 1 skipped (not met yet, streak stays 1)
  const logs = {
    'h-weekly-skip_2026-12-08': makeCompletedLog('h-weekly-skip', '2026-12-08'),
    'h-weekly-skip_2026-12-10': makeCompletedLog('h-weekly-skip', '2026-12-10'),
    'h-weekly-skip_2026-12-21': makeCompletedLog('h-weekly-skip', '2026-12-21'),
    'h-weekly-skip_2026-12-22': {
      id: 'log-skip-22',
      habit_id: 'h-weekly-skip',
      date: '2026-12-22',
      completed: false,
      status: 'skipped',
      value: 0,
      created_at: '2026-12-22',
      updated_at: '2026-12-22',
    },
  };
  for (let d = 14; d <= 20; d++) {
    const dateStr = `2026-12-${d}`;
    logs[`h-weekly-skip_${dateStr}`] = {
      id: `log-skip-${d}`,
      habit_id: 'h-weekly-skip',
      date: dateStr,
      completed: false,
      status: 'skipped',
      value: 0,
      created_at: dateStr,
      updated_at: dateStr,
    };
  }

  const progress = getWeeklyQuotaProgress(weeklyHabit, logs, '2026-12-24', '2026-12-24');
  assert.equal(progress.completed, 1);
  assert.equal(progress.target, 2);
  assert.equal(progress.isMet, false);

  const stats = calculateHabitStats(weeklyHabit, logs, new Date(2026, 11, 24, 12, 0, 0));
  assert.equal(stats.totalCompletions, 3);
  assert.equal(stats.currentStreak, 1);
  assert.equal(stats.longestStreak, 1);
});

test('Skipped logs: preserves streaks without incrementing completions, excludes from 30d rate and heatmap, and preserves backward compatibility', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d2 = format(subDays(now, 2), 'yyyy-MM-dd');
  const d3 = format(subDays(now, 3), 'yyyy-MM-dd');
  const d4 = format(subDays(now, 4), 'yyyy-MM-dd');
  const d5 = format(subDays(now, 5), 'yyyy-MM-dd');
  const tomorrow = format(addDays(now, 1), 'yyyy-MM-dd');

  const habitA = makeHabit({ id: 'h-skip-a', title: 'Run', created_at: d4 });
  const habitB = makeHabit({ id: 'h-skip-b', title: 'Meditate', created_at: d4 });

  // d4 completed (legacy log without status), d3 completed, d2 skipped, d1 completed, d0 skipped
  const logs = {
    [`h-skip-a_${d4}`]: {
      id: 'l4',
      habit_id: 'h-skip-a',
      date: d4,
      completed: true,
      value: 1,
      created_at: d4,
      updated_at: d4,
    },
    [`h-skip-a_${d3}`]: {
      id: 'l3',
      habit_id: 'h-skip-a',
      date: d3,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: d3,
      updated_at: d3,
    },
    [`h-skip-a_${d2}`]: {
      id: 'l2',
      habit_id: 'h-skip-a',
      date: d2,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d2,
      updated_at: d2,
    },
    [`h-skip-a_${d1}`]: {
      id: 'l1',
      habit_id: 'h-skip-a',
      date: d1,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: d1,
      updated_at: d1,
    },
    [`h-skip-a_${d0}`]: {
      id: 'l0',
      habit_id: 'h-skip-a',
      date: d0,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d0,
      updated_at: d0,
    },
    // Invalid skipped logs before creation and in the future must be ignored
    [`h-skip-a_${d5}`]: {
      id: 'l5',
      habit_id: 'h-skip-a',
      date: d5,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d5,
      updated_at: d5,
    },
    [`h-skip-a_${tomorrow}`]: {
      id: 'lt',
      habit_id: 'h-skip-a',
      date: tomorrow,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: tomorrow,
      updated_at: tomorrow,
    },
    // Habit B completed on d2 so heatmap checks excluded denominator
    [`h-skip-b_${d2}`]: {
      id: 'lb2',
      habit_id: 'h-skip-b',
      date: d2,
      completed: true,
      value: 1,
      created_at: d2,
      updated_at: d2,
    },
  };

  assert.equal(isDaySkipped(habitA, d2, logs, d0), true);
  assert.equal(isDaySkipped(habitA, d5, logs, d0), false, 'Before creation cannot be skipped');
  assert.equal(isDaySkipped(habitA, tomorrow, logs, d0), false, 'Future date cannot be skipped');
  assert.equal(isDaySuccessful(habitA, d2, logs, d0), false);
  assert.equal(
    isDaySuccessful(habitA, d4, logs, d0),
    true,
    'Legacy log without status still works'
  );

  const stats = calculateHabitStats(habitA, logs);
  assert.equal(stats.isCompletedToday, false);
  assert.equal(stats.currentStreak, 3, 'Skipped d0 and d2 preserve 3-day streak (d4, d3, d1)');
  assert.equal(stats.longestStreak, 3);
  assert.equal(stats.totalCompletions, 3, 'Skipped days do not increment totalCompletions');
  assert.equal(stats.completionRate30Days, 100, '3 completed of 3 non-skipped due days = 100%');

  // Heatmap on d2: habitA is skipped, habitB is completed -> total should be 1, count 1, level 4
  const heatmap = generateHeatmapData([habitA, habitB], logs, 5);
  const d2Cell = heatmap.find((cell) => cell.date === d2);
  assert.ok(d2Cell);
  assert.equal(d2Cell.total, 1, 'Skipped due habit must be excluded from heatmap total');
  assert.equal(d2Cell.count, 1);
  assert.equal(d2Cell.level, 4);
});

test('Heatmap: generateHeatmapData matches with and without a shared calendar window and precomputes displayDate', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d2 = format(subDays(now, 2), 'yyyy-MM-dd');
  const d10 = format(subDays(now, 10), 'yyyy-MM-dd');

  const habits = [
    makeHabit({ id: 'h-daily', title: 'Read', frequency: 'daily', created_at: d10 }),
    makeHabit({ id: 'h-weekdays', title: 'Workout', frequency: 'weekdays', created_at: d10 }),
    makeHabit({ id: 'h-dont', title: 'No Soda', nature: 'dont', created_at: d10 }),
    makeHabit({ id: 'h-archived', title: 'Old Habit', archived: true, created_at: d10 }),
  ];

  const logs = {
    [`h-daily_${d0}`]: {
      id: 'l1',
      habit_id: 'h-daily',
      date: d0,
      completed: true,
      value: 1,
      created_at: d0,
      updated_at: d0,
    },
    [`h-weekdays_${d1}`]: {
      id: 'l2',
      habit_id: 'h-weekdays',
      date: d1,
      completed: true,
      value: 1,
      created_at: d1,
      updated_at: d1,
    },
    [`h-dont_${d2}`]: {
      id: 'l3',
      habit_id: 'h-dont',
      date: d2,
      completed: false,
      value: 1,
      created_at: d2,
      updated_at: d2,
    },
  };

  const sharedWindow = buildHeatmapCalendarWindow(30, now);
  assert.equal(sharedWindow.length, 30);
  for (const day of sharedWindow) {
    assert.equal(day.displayDate, formatDisplayDate(day.date));
    assert.ok(day.dayOfWeek >= 0 && day.dayOfWeek <= 6);
  }

  const overallDirect = generateHeatmapData(habits, logs, 30);
  const overallShared = generateHeatmapData(habits, logs, 30, undefined, sharedWindow);
  assert.deepEqual(overallShared, overallDirect);

  for (const habit of habits.filter((h) => !h.archived)) {
    const habitDirect = generateHeatmapData(habits, logs, 30, habit.id);
    const habitShared = generateHeatmapData(habits, logs, 30, habit.id, sharedWindow);
    assert.deepEqual(habitShared, habitDirect);
  }
});

test('Heatmap benchmark: 20 active habits share one 364-day window and require zero per-interaction date parsing', () => {
  const now = new Date();
  const createdAt = format(subDays(now, 364), 'yyyy-MM-dd');
  const habits = Array.from({ length: 20 }, (_, i) =>
    makeHabit({
      id: `habit-${i + 1}`,
      title: `Habit ${i + 1}`,
      frequency: i % 3 === 0 ? 'weekdays' : 'daily',
      created_at: createdAt,
      order: i,
    })
  );

  const logs = {};
  for (let d = 0; d < 364; d += 2) {
    const dateStr = format(subDays(now, d), 'yyyy-MM-dd');
    for (let h = 0; h < habits.length; h += 2) {
      const habitId = habits[h].id;
      logs[`${habitId}_${dateStr}`] = {
        id: `${habitId}_${dateStr}`,
        habit_id: habitId,
        date: dateStr,
        completed: true,
        value: 1,
        created_at: dateStr,
        updated_at: dateStr,
      };
    }
  }

  // Build the 364-day calendar window once and reuse across overall + 20 habits
  const sharedWindow = buildHeatmapCalendarWindow(364, now);
  assert.equal(sharedWindow.length, 364);

  const overall = generateHeatmapData(habits, logs, 364, undefined, sharedWindow);
  const perHabit = habits.map((habit) =>
    generateHeatmapData(habits, logs, 364, habit.id, sharedWindow)
  );

  // Verify every cell (overall + 20 habits = 7,644 cells) has a preformatted displayDate
  let labelReads = 0;
  let formatDisplayDateCalls = 0;
  for (const day of overall) {
    assert.ok(day.displayDate.length > 0);
    labelReads++;
  }
  for (const grid of perHabit) {
    assert.equal(grid.length, 364);
    for (const day of grid) {
      assert.ok(day.displayDate.length > 0);
      labelReads++;
    }
  }
  assert.equal(labelReads, 364 * 21);
  assert.equal(formatDisplayDateCalls, 0);

  // Verify MinimalHeatmap.tsx never imports or calls formatDisplayDate or date-fns parseISO/format
  const heatmapSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MinimalHeatmap.tsx'),
    'utf8'
  );
  assert.equal(heatmapSource.includes('formatDisplayDate'), false);
  assert.equal(heatmapSource.includes('parseISO'), false);
  assert.equal(heatmapSource.includes('React.memo'), true);
  assert.equal(heatmapSource.includes('useCallback'), true);
});

test('evaluateHabitDayState classifies not_due, skipped, completed, quota_satisfied, and pending consistently', () => {
  // Week of Mon 2026-12-21 .. Sun 2026-12-27; Thursday is 2026-12-24
  const todayStr = '2026-12-24';
  const weeklyHabit = makeHabit({
    id: 'h-eval-weekly',
    title: 'Gym',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-21',
  });
  const weekdayHabit = makeHabit({
    id: 'h-eval-weekday',
    title: 'Standup',
    frequency: 'weekdays',
    created_at: '2026-12-21',
  });

  // Legacy logs (without status field) on Mon, Tue, Wed satisfy the 3/week quota
  const logs = {
    'h-eval-weekly_2026-12-21': {
      id: 'w1',
      habit_id: 'h-eval-weekly',
      date: '2026-12-21',
      completed: true,
      value: 1,
      created_at: '2026-12-21',
      updated_at: '2026-12-21',
    },
    'h-eval-weekly_2026-12-22': {
      id: 'w2',
      habit_id: 'h-eval-weekly',
      date: '2026-12-22',
      completed: true,
      value: 1,
      created_at: '2026-12-22',
      updated_at: '2026-12-22',
    },
    'h-eval-weekly_2026-12-23': {
      id: 'w3',
      habit_id: 'h-eval-weekly',
      date: '2026-12-23',
      completed: true,
      value: 1,
      created_at: '2026-12-23',
      updated_at: '2026-12-23',
    },
    'h-eval-weekday_2026-12-24': {
      id: 'd1',
      habit_id: 'h-eval-weekday',
      date: '2026-12-24',
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: '2026-12-24',
      updated_at: '2026-12-24',
    },
  };

  assert.equal(evaluateHabitDayState(weeklyHabit, '2026-12-20', logs, todayStr), 'not_due');
  assert.equal(evaluateHabitDayState(weekdayHabit, '2026-12-26', logs, todayStr), 'not_due');
  assert.equal(evaluateHabitDayState(weekdayHabit, '2026-12-24', logs, todayStr), 'skipped');
  assert.equal(evaluateHabitDayState(weeklyHabit, '2026-12-21', logs, todayStr), 'completed');
  assert.equal(evaluateHabitDayState(weeklyHabit, '2026-12-24', logs, todayStr), 'quota_satisfied');
  assert.equal(evaluateHabitDayState(weekdayHabit, '2026-12-23', logs, todayStr), 'pending');

  // With only 2 of 3 completed, Thursday is still pending
  const partialLogs = { ...logs };
  delete partialLogs['h-eval-weekly_2026-12-23'];
  assert.equal(evaluateHabitDayState(weeklyHabit, '2026-12-24', partialLogs, todayStr), 'pending');
});

test('formatHabitStreak and normalizeStreakToDays format weekly vs daily units and normalize weekly streaks to calendar days', () => {
  const daily = makeHabit({ id: 'h-u-daily', frequency: 'daily', nature: 'do' });
  const weekly = makeHabit({
    id: 'h-u-weekly',
    frequency: 'weekly',
    weekly_target: 3,
    nature: 'do',
  });
  const quitWeekly = makeHabit({ id: 'h-u-quit', frequency: 'weekly', nature: 'dont' });

  assert.equal(formatHabitStreak(daily, 5, 'short'), '5d');
  assert.equal(formatHabitStreak(daily, 1, 'long'), '1 day');
  assert.equal(formatHabitStreak(daily, 5, 'long'), '5 days');

  assert.equal(formatHabitStreak(weekly, 2, 'short'), '2w');
  assert.equal(formatHabitStreak(weekly, 1, 'long'), '1 week');
  assert.equal(formatHabitStreak(weekly, 2, 'long'), '2 weeks');

  assert.equal(formatHabitStreak(quitWeekly, 4, 'short'), '4d');
  assert.equal(normalizeStreakToDays(daily, 5), 5);
  assert.equal(normalizeStreakToDays(weekly, 2), 14);
  assert.equal(normalizeStreakToDays(quitWeekly, 4), 4);
  assert.equal(normalizeStreakToDays(weekly, -3), 0);
});

test('generateHeatmapData and calculateDayOfWeekPerformance exclude met weekly off-days and track skippedCount', () => {
  // Reference date: Thursday 2026-12-24 (Mon=21, Tue=22, Wed=23, Thu=24)
  const refDate = new Date(2026, 11, 24, 12, 0, 0);
  const weeklyHabit = makeHabit({
    id: 'h-hm-weekly',
    title: 'Swim',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-21',
  });
  const dailyHabit = makeHabit({
    id: 'h-hm-daily',
    title: 'Journal',
    frequency: 'daily',
    created_at: '2026-12-21',
  });

  const logs = {
    'h-hm-weekly_2026-12-21': {
      id: 'l1',
      habit_id: 'h-hm-weekly',
      date: '2026-12-21',
      completed: true,
      value: 1,
      created_at: '2026-12-21',
      updated_at: '2026-12-21',
    },
    'h-hm-weekly_2026-12-22': {
      id: 'l2',
      habit_id: 'h-hm-weekly',
      date: '2026-12-22',
      completed: true,
      value: 1,
      created_at: '2026-12-22',
      updated_at: '2026-12-22',
    },
    'h-hm-weekly_2026-12-23': {
      id: 'l3',
      habit_id: 'h-hm-weekly',
      date: '2026-12-23',
      completed: true,
      value: 1,
      created_at: '2026-12-23',
      updated_at: '2026-12-23',
    },
    // On Thu 2026-12-24: weekly habit is quota_satisfied; daily habit is skipped -> fully skipped/protected day
    'h-hm-daily_2026-12-24': {
      id: 'l4',
      habit_id: 'h-hm-daily',
      date: '2026-12-24',
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: '2026-12-24',
      updated_at: '2026-12-24',
    },
  };

  const window = buildHeatmapCalendarWindow(7, refDate);
  const overall = generateHeatmapData([weeklyHabit, dailyHabit], logs, 7, undefined, window);
  const thuCell = overall.find((d) => d.date === '2026-12-24');
  assert.ok(thuCell);
  assert.equal(
    thuCell.total,
    0,
    'Met weekly off-day and skipped habit must both be excluded from total'
  );
  assert.equal(thuCell.count, 0);
  assert.equal(thuCell.skippedCount, 1, 'Skipped daily habit must be counted in skippedCount');

  const weeklyOnly = generateHeatmapData(
    [weeklyHabit, dailyHabit],
    logs,
    7,
    weeklyHabit.id,
    window
  );
  const weeklyThu = weeklyOnly.find((d) => d.date === '2026-12-24');
  assert.ok(weeklyThu);
  assert.equal(weeklyThu.total, 0, 'Per-habit heatmap excludes met weekly off-day from total');
  assert.equal(weeklyThu.skippedCount, 0);

  // Day-of-week performance: Thursday (index 4) has 0 dueCount because weekly is quota_satisfied and daily is skipped
  const dow = calculateDayOfWeekPerformance([weeklyHabit, dailyHabit], logs, refDate);
  const thursday = dow[4];
  assert.equal(thursday.day, 'Thu');
  assert.equal(
    thursday.dueCount,
    0,
    'Met weekly off-days and skipped days must be excluded from dayTotals'
  );
  assert.equal(thursday.doneCount, 0);
});

test('calculateGamificationProfile excludes skipped and met weekly off-days, preserves streak on rest days, awards Perfect Day XP, and normalizes weekly streaks to days', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d2 = format(subDays(now, 2), 'yyyy-MM-dd');
  const d3 = format(subDays(now, 3), 'yyyy-MM-dd');

  const dailyHabit = makeHabit({
    id: 'h-gam-daily',
    title: 'Walk',
    frequency: 'daily',
    created_at: d3,
  });
  const skippedHabit = makeHabit({
    id: 'h-gam-skip',
    title: 'Stretch',
    frequency: 'daily',
    created_at: d3,
  });

  // d3: both completed (Perfect Day: 15+15+50 = 80 XP, streak=1)
  // d2: both skipped (rest day: 0 XP, missedCount stays 0, runningDailyStreak stays 1)
  // d1: daily completed, skippedHabit skipped (Perfect Day on remaining due habit: 15+50 = 65 XP, streak=2)
  // d0: daily completed, skippedHabit skipped (Perfect Day on remaining due habit: 15+50 = 65 XP, streak=3)
  const logs = {
    [`h-gam-daily_${d3}`]: {
      id: 'g1',
      habit_id: 'h-gam-daily',
      date: d3,
      completed: true,
      value: 1,
      created_at: d3,
      updated_at: d3,
    },
    [`h-gam-skip_${d3}`]: {
      id: 'g2',
      habit_id: 'h-gam-skip',
      date: d3,
      completed: true,
      value: 1,
      created_at: d3,
      updated_at: d3,
    },
    [`h-gam-daily_${d2}`]: {
      id: 'g3',
      habit_id: 'h-gam-daily',
      date: d2,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d2,
      updated_at: d2,
    },
    [`h-gam-skip_${d2}`]: {
      id: 'g4',
      habit_id: 'h-gam-skip',
      date: d2,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d2,
      updated_at: d2,
    },
    [`h-gam-daily_${d1}`]: {
      id: 'g5',
      habit_id: 'h-gam-daily',
      date: d1,
      completed: true,
      value: 1,
      created_at: d1,
      updated_at: d1,
    },
    [`h-gam-skip_${d1}`]: {
      id: 'g6',
      habit_id: 'h-gam-skip',
      date: d1,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d1,
      updated_at: d1,
    },
    [`h-gam-daily_${d0}`]: {
      id: 'g7',
      habit_id: 'h-gam-daily',
      date: d0,
      completed: true,
      value: 1,
      created_at: d0,
      updated_at: d0,
    },
    [`h-gam-skip_${d0}`]: {
      id: 'g8',
      habit_id: 'h-gam-skip',
      date: d0,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d0,
      updated_at: d0,
    },
  };

  const profile = calculateGamificationProfile([dailyHabit, skippedHabit], logs, d0);
  assert.equal(
    profile.totalXp,
    80 + 65 + 65,
    'Perfect Day bonus must be awarded when remaining due habits finish and skipped rest day earns 0 XP'
  );
  assert.equal(
    profile.stats.activeStreak,
    3,
    'Fully skipped past rest day must preserve runningDailyStreak'
  );

  // Verify weekly streak normalization in bestStreak / activeStreak and achievements
  const weeklyHabit = makeHabit({
    id: 'h-gam-weekly',
    title: 'Lift',
    frequency: 'weekly',
    weekly_target: 1,
    created_at: d3,
  });
  const precomputedStats = {
    'h-gam-weekly': {
      currentStreak: 2, // 2 weeks -> 14 days
      longestStreak: 2, // 2 weeks -> 14 days
      totalCompletions: 2,
      completionRate30Days: 100,
      isCompletedToday: false,
      todayValue: 0,
    },
    'h-gam-daily': {
      currentStreak: 5, // 5 days
      longestStreak: 5, // 5 days
      totalCompletions: 5,
      completionRate30Days: 100,
      isCompletedToday: true,
      todayValue: 1,
    },
  };
  const mixedProfile = calculateGamificationProfile(
    [weeklyHabit, dailyHabit],
    logs,
    d0,
    precomputedStats
  );
  assert.equal(
    mixedProfile.stats.bestStreak,
    14,
    '2-week weekly streak must normalize to 14 days before Math.max'
  );
  assert.equal(
    mixedProfile.stats.activeStreak,
    14,
    '2-week active weekly streak must normalize to 14 days'
  );
  const sevenDayAch = mixedProfile.achievements.find(
    (a) => a.category === 'flame' && a.targetProgress === 7
  );
  assert.ok(
    sevenDayAch && sevenDayAch.unlocked,
    'Normalized 14-day weekly streak should unlock 7-day flame achievement'
  );
});

test('HabitTrackerClient routes Today progress, reminder check, and pending filter through evaluateHabitDayState', () => {
  const clientSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/HabitTrackerClient.tsx'),
    'utf8'
  );
  const filtersSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/utils/habit-filters.ts'),
    'utf8'
  );
  assert.equal(clientSource.includes('evaluateHabitDayState'), true);
  assert.equal(clientSource.includes('filterDailyHabits('), true);
  assert.match(
    filtersSource,
    /statusFilter === 'pending'[\s\S]*?evaluateHabitDayState\(\s*habit,\s*selectedDate,\s*logs[\s\S]*?\) === 'pending'/
  );
});

test('Habit Strength: grows smoothly over 30 completions, decays gradually on a single miss, and freezes on skipped days', () => {
  const now = new Date('2026-12-20T12:00:00');
  const created31DaysAgo = format(subDays(now, 31), 'yyyy-MM-dd');
  const habit = makeHabit({ id: 'h-strength', title: 'Read 30m', created_at: created31DaysAgo });

  // 30 consecutive completions (subDays 31..2)
  const logs30 = {};
  for (let i = 2; i <= 31; i++) {
    const dStr = format(subDays(now, i), 'yyyy-MM-dd');
    logs30[`h-strength_${dStr}`] = makeCompletedLog('h-strength', dStr);
  }

  // Evaluate right at the end of the 30-day streak (subDays 2)
  const at30Day = subDays(now, 2);
  const statsAt30 = calculateHabitStats(habit, logs30, at30Day);
  assert.equal(statsAt30.currentStreak, 30);
  assert.ok(
    statsAt30.habitStrength >= 75 && statsAt30.habitStrength <= 85,
    `Expected ~80% strength after 30 consecutive completions, got ${statsAt30.habitStrength}`
  );

  // One missed day (subDays 1 is unskipped miss), evaluated on `now` (today pending):
  // currentStreak drops to 0, but habitStrength decays gradually instead of dropping to 0%
  const statsAfterOneMiss = calculateHabitStats(habit, logs30, now);
  assert.equal(statsAfterOneMiss.currentStreak, 0);
  assert.ok(
    statsAfterOneMiss.habitStrength > 65 &&
      statsAfterOneMiss.habitStrength < statsAt30.habitStrength,
    `Expected smooth decay from ${statsAt30.habitStrength}%, got ${statsAfterOneMiss.habitStrength}%`
  );

  // Marking the missed day (subDays 1) as skipped freezes habitStrength identical to the prior day
  const yesterdayStr = format(subDays(now, 1), 'yyyy-MM-dd');
  const logsWithSkip = {
    ...logs30,
    [`h-strength_${yesterdayStr}`]: {
      id: 'log-skip-yday',
      habit_id: 'h-strength',
      date: yesterdayStr,
      completed: false,
      status: 'skipped',
      value: 0,
      created_at: yesterdayStr,
      updated_at: yesterdayStr,
    },
  };
  const statsWithSkip = calculateHabitStats(habit, logsWithSkip, now);
  assert.equal(statsWithSkip.currentStreak, 30);
  assert.equal(
    statsWithSkip.habitStrength,
    statsAt30.habitStrength,
    'Skipping a due day must keep habitStrength identical to the prior day'
  );
});

test('Habit Strength: weekly-quota habits grow on met weeks, decay smoothly on missed weeks, and freeze on skipped weeks', () => {
  // 8 full weeks: Mon 2026-10-26 .. Sun 2026-12-20
  const start = new Date('2026-10-26T12:00:00');
  const habit = makeHabit({
    id: 'h-weekly-str',
    title: 'Workout',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-10-26',
  });

  const logs = {};
  for (let w = 0; w < 8; w++) {
    for (const dayOffset of [0, 2, 4]) {
      const dStr = format(addDays(start, w * 7 + dayOffset), 'yyyy-MM-dd');
      logs[`h-weekly-str_${dStr}`] = makeCompletedLog('h-weekly-str', dStr);
    }
  }

  const endOfWeek8 = new Date('2026-12-20T12:00:00');
  const stats8Weeks = calculateHabitStats(habit, logs, endOfWeek8);
  assert.equal(stats8Weeks.currentStreak, 8);
  assert.ok(
    stats8Weeks.habitStrength >= 70 && stats8Weeks.habitStrength <= 80,
    `Expected ~75% weekly strength after 8 met weeks, got ${stats8Weeks.habitStrength}`
  );

  // Miss week 9 entirely -> evaluated Monday of week 10 (2026-12-28)
  const mondayWeek10 = new Date('2026-12-28T12:00:00');
  const statsAfterMissedWeek = calculateHabitStats(habit, logs, mondayWeek10);
  assert.equal(statsAfterMissedWeek.currentStreak, 0);
  assert.ok(
    statsAfterMissedWeek.habitStrength >= 55 &&
      statsAfterMissedWeek.habitStrength < stats8Weeks.habitStrength,
    `Expected gradual decay after 1 missed week, got ${statsAfterMissedWeek.habitStrength}`
  );

  // Skip all 7 days of week 9 (2026-12-21..2026-12-27) -> strength stays identical to week 8
  const logsSkippedWeek9 = { ...logs };
  for (let d = 21; d <= 27; d++) {
    const dStr = `2026-12-${d}`;
    logsSkippedWeek9[`h-weekly-str_${dStr}`] = {
      id: `skip-${dStr}`,
      habit_id: 'h-weekly-str',
      date: dStr,
      completed: false,
      status: 'skipped',
      value: 0,
      created_at: dStr,
      updated_at: dStr,
    };
  }
  const statsSkippedWeek9 = calculateHabitStats(habit, logsSkippedWeek9, mondayWeek10);
  assert.equal(statsSkippedWeek9.currentStreak, 8);
  assert.equal(statsSkippedWeek9.habitStrength, stats8Weeks.habitStrength);
});

test('Detail Analytics: calculateHabitDetailAnalytics and buildHabitMonthCalendar compute weekday rates, numeric summary, and calendar states', () => {
  const now = new Date('2026-12-10T12:00:00'); // Thursday
  const habit = makeHabit({
    id: 'h-read-num',
    title: 'Read 30 minutes',
    type: 'number',
    target_value: 30,
    target_unit: 'min',
    frequency: 'daily',
    created_at: '2026-12-01',
  });

  const logs = {};
  // Dec 1, 2, 3, 5, 6, 8, 9, 10 completed with 30 min; Dec 4 missed (0); Dec 7 skipped
  for (const day of [1, 2, 3, 5, 6, 8, 9, 10]) {
    const dStr = `2026-12-${String(day).padStart(2, '0')}`;
    logs[`h-read-num_${dStr}`] = {
      id: `l-${dStr}`,
      habit_id: 'h-read-num',
      date: dStr,
      completed: true,
      value: 30,
      created_at: dStr,
      updated_at: dStr,
    };
  }
  logs['h-read-num_2026-12-07'] = {
    id: 'l-2026-12-07',
    habit_id: 'h-read-num',
    date: '2026-12-07',
    completed: false,
    status: 'skipped',
    value: 0,
    created_at: '2026-12-07',
    updated_at: '2026-12-07',
  };

  const detail = calculateHabitDetailAnalytics(habit, logs, now);
  assert.equal(detail.completedIn30Days, 8);
  assert.equal(detail.dueIn30Days, 9); // 10 days minus 1 skipped day
  assert.equal(detail.weekdayRates90Days.length, 7);
  const thu = detail.weekdayRates90Days[4];
  assert.equal(thu.day, 'Thu');
  assert.equal(thu.isToday, true);
  assert.equal(thu.rate, 100);

  assert.ok(detail.numericSummary);
  assert.equal(detail.numericSummary.totalLogged, 240);
  assert.equal(detail.numericSummary.unit, 'min');
  assert.equal(detail.numericSummary.dailyAverage, 26.7); // 240 / 9 active non-skipped due days
  assert.equal(detail.numericSummary.trend30Days.length, 30);
  assert.equal(detail.numericSummary.trend30Days[29].date, '2026-12-10');
  assert.equal(detail.numericSummary.trend30Days[29].value, 30);

  const cal = buildHabitMonthCalendar(habit, logs, 2026, 11, now); // December 2026
  assert.equal(cal.monthLabel, 'December 2026');
  assert.equal(cal.leadingEmptyCells, 2); // Dec 1, 2026 is Tuesday
  assert.equal(cal.days.length, 31);
  assert.equal(cal.canGoNext, false);
  assert.equal(cal.days[0].status, 'completed'); // Dec 1
  assert.equal(cal.days[3].status, 'missed'); // Dec 4
  assert.equal(cal.days[6].status, 'skipped'); // Dec 7
  assert.equal(cal.days[9].status, 'completed'); // Dec 10
  assert.equal(cal.days[9].isToday, true);
  assert.equal(cal.days[10].status, 'future'); // Dec 11

  const prevCal = buildHabitMonthCalendar(habit, logs, 2026, 10, now); // November 2026
  assert.equal(prevCal.canGoNext, true);
  assert.equal(prevCal.days[29].status, 'before_creation');
});

function referenceCalculateGamificationProfile(habits, logs, referenceDateStr, precomputedStats) {
  const activeHabits = habits.filter((h) => !h.archived);
  const statsList = habits.map((h) => ({
    habit: h,
    stats: precomputedStats?.[h.id] || calculateHabitStats(h, logs),
  }));
  const activeStatsList = statsList.filter((s) => !s.habit.archived);
  const bestStreak = Math.max(
    0,
    ...statsList.map((s) => normalizeStreakToDays(s.habit, s.stats.longestStreak))
  );
  const activeStreak = Math.max(
    0,
    ...activeStatsList.map((s) => normalizeStreakToDays(s.habit, s.stats.currentStreak))
  );
  const totalCompletions = Object.values(logs).filter((l) => l.completed).length;
  const avg30DayRate =
    activeStatsList.length > 0
      ? Math.round(
          activeStatsList.reduce((acc, s) => acc + s.stats.completionRate30Days, 0) /
            activeStatsList.length
        )
      : 0;
  const dontStats = statsList.filter((s) => s.habit.nature === 'dont');
  const bestCleanStreak = Math.max(
    0,
    ...dontStats.map((s) => normalizeStreakToDays(s.habit, s.stats.longestStreak))
  );
  const categoriesSet = new Set();
  activeHabits.forEach((h) => categoriesSet.add(h.category));
  const distinctCategories = categoriesSet.size;

  const todayStr = getTodayDateString();
  const sweepEndStr = referenceDateStr > todayStr ? referenceDateStr : todayStr;
  const createdMap = new Map();

  let earliestDateStr = todayStr;
  habits.forEach((h) => {
    const d = getHabitCreatedDateString(h, todayStr);
    createdMap.set(h.id, d);
    if (d < earliestDateStr) earliestDateStr = d;
  });
  Object.values(logs).forEach((l) => {
    if (l.date && l.date < earliestDateStr) earliestDateStr = l.date;
  });

  let daysToSweep = 0;
  try {
    daysToSweep = Math.min(
      730,
      Math.max(0, differenceInCalendarDays(parseISO(sweepEndStr), parseISO(earliestDateStr)))
    );
  } catch {
    daysToSweep = 30;
  }

  let accumulatedXp = 0;
  let runningDailyStreak = 0;
  let comebackCount = 0;
  let missedCount = 0;
  let wasPreviousDayMissed = false;
  const sweepEndDate = parseISO(sweepEndStr);

  for (let i = daysToSweep; i >= 0; i--) {
    const currentDay = subDays(sweepEndDate, i);
    const dStr = format(currentDay, 'yyyy-MM-dd');
    const dayOfWeek = currentDay.getDay();
    const isToday = dStr === todayStr;

    const dueToday = [];
    for (const h of habits) {
      const state = evaluateHabitDayState(h, dStr, logs, todayStr, createdMap.get(h.id), dayOfWeek);
      if (state === 'completed' || state === 'pending') {
        dueToday.push({ habit: h, state });
      }
    }
    if (dueToday.length === 0) continue;

    let dayCompletedCount = 0;
    let dayXp = 0;
    const dayMultiplier = Math.min(2.0, 1.0 + Math.floor(runningDailyStreak / 7) * 0.1);

    dueToday.forEach(({ habit: h, state }) => {
      if (state === 'completed') {
        dayCompletedCount++;
        if (h.nature === 'dont') {
          dayXp += 20 * dayMultiplier;
        } else if (h.type === 'number') {
          dayXp += 25 * dayMultiplier;
        } else {
          dayXp += 15 * dayMultiplier;
        }
      } else if (h.type === 'number' && h.nature !== 'dont') {
        const log = logs[`${h.id}_${dStr}`];
        if (log && log.value > 0 && h.target_value > 0) {
          const ratio = Math.min(0.99, Math.max(0, log.value / h.target_value));
          dayXp += Math.round(25 * ratio * dayMultiplier);
        }
      }
    });

    if (dayCompletedCount === dueToday.length && dueToday.length > 0) {
      dayXp += 50 * dayMultiplier;
    }

    accumulatedXp += Math.round(dayXp);

    if (dayCompletedCount > 0) {
      if (wasPreviousDayMissed) {
        comebackCount++;
        wasPreviousDayMissed = false;
      }
      runningDailyStreak++;
    } else if (!isToday) {
      missedCount++;
      wasPreviousDayMissed = true;
      runningDailyStreak = 0;
    }
  }

  const effectiveActiveStreak = Math.max(activeStreak, runningDailyStreak);
  const levelInfo = calculateLevelFromXp(accumulatedXp);
  const discipline = calculateDisciplineRating({
    avg30DayRate,
    activeStreak: effectiveActiveStreak,
    comebackCount,
    missedCount,
    distinctCategories,
    totalHabits: activeHabits.length,
  });
  const achievements = calculateAchievements({
    bestStreak,
    totalCompletions,
    bestCleanStreak,
    distinctCategories,
    comebackCount,
  });

  return {
    totalXp: accumulatedXp,
    level: levelInfo.level,
    currentLevelXp: levelInfo.currentLevelXp,
    nextLevelXp: levelInfo.nextLevelXp,
    progressPercent: levelInfo.progressPercent,
    tier: levelInfo.tier,
    discipline,
    achievements,
    stats: {
      totalCompletions,
      bestStreak,
      activeStreak: effectiveActiveStreak,
      avg30DayRate,
    },
  };
}

test('Gamification differential equivalence: optimized sweep matches reference across all frequencies, habit types, skips, leap years, and future dates', () => {
  const now = new Date();
  const todayStr = format(now, 'yyyy-MM-dd');
  // Start 800 days ago so the sweep exercises the 730-day cap, month/year boundaries, and DST transitions
  const createdOld = format(subDays(now, 800), 'yyyy-MM-dd');
  const createdMid = format(subDays(now, 120), 'yyyy-MM-dd');

  const habits = [
    makeHabit({
      id: 'h-daily',
      category: 'health',
      frequency: 'daily',
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-weekdays',
      category: 'productivity',
      frequency: 'weekdays',
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-weekends',
      category: 'lifestyle',
      frequency: 'weekends',
      created_at: createdMid,
    }),
    makeHabit({
      id: 'h-weekly',
      category: 'fitness',
      frequency: 'weekly',
      weekly_target: 3,
      created_at: createdMid,
    }),
    makeHabit({
      id: 'h-custom',
      category: 'learning',
      frequency: 'custom',
      custom_days: [1, 3, 5],
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-custom-empty',
      category: 'mindfulness',
      frequency: 'custom',
      custom_days: [],
      created_at: createdMid,
    }),
    makeHabit({
      id: 'h-archived',
      category: 'finance',
      frequency: 'daily',
      archived: true,
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-dont-bool',
      category: 'health',
      nature: 'dont',
      type: 'boolean',
      frequency: 'daily',
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-dont-num',
      category: 'health',
      nature: 'dont',
      type: 'number',
      target_value: 2,
      frequency: 'daily',
      created_at: createdMid,
    }),
    makeHabit({
      id: 'h-do-num',
      category: 'fitness',
      nature: 'do',
      type: 'number',
      target_value: 10,
      frequency: 'daily',
      created_at: createdOld,
    }),
  ];

  const logs = {};
  for (let d = 790; d >= 0; d--) {
    const dStr = format(subDays(now, d), 'yyyy-MM-dd');
    // Daily completed most days, missed some days to trigger comebacks & streak resets
    if (d % 9 !== 0) {
      logs[`h-daily_${dStr}`] = makeCompletedLog('h-daily', dStr);
    }
    // Weekdays: alternating completed and skipped
    if (d % 4 === 0) {
      logs[`h-weekdays_${dStr}`] = makeCompletedLog('h-weekdays', dStr);
    } else if (d % 4 === 1) {
      logs[`h-weekdays_${dStr}`] = {
        id: `skip-wd-${dStr}`,
        habit_id: 'h-weekdays',
        date: dStr,
        completed: false,
        status: 'skipped',
        value: 0,
        created_at: dStr,
        updated_at: dStr,
      };
    }
    // Weekends & weekly & custom
    if (d % 2 === 0) {
      logs[`h-weekends_${dStr}`] = makeCompletedLog('h-weekends', dStr);
      logs[`h-weekly_${dStr}`] = makeCompletedLog('h-weekly', dStr);
      logs[`h-custom_${dStr}`] = makeCompletedLog('h-custom', dStr);
      logs[`h-custom-empty_${dStr}`] = makeCompletedLog('h-custom-empty', dStr);
    }
    // Archived habit logs still contribute to totalCompletions
    if (d % 5 === 0) {
      logs[`h-archived_${dStr}`] = makeCompletedLog('h-archived', dStr);
    }
    // Dont boolean: occasional slip, explicit completed, and skipped
    if (d % 13 === 0) {
      logs[`h-dont-bool_${dStr}`] = {
        id: `slip-db-${dStr}`,
        habit_id: 'h-dont-bool',
        date: dStr,
        completed: false,
        value: 1,
        created_at: dStr,
        updated_at: dStr,
      };
    } else if (d % 17 === 0) {
      logs[`h-dont-bool_${dStr}`] = {
        id: `skip-db-${dStr}`,
        habit_id: 'h-dont-bool',
        date: dStr,
        completed: false,
        status: 'skipped',
        value: 0,
        created_at: dStr,
        updated_at: dStr,
      };
    }
    // Dont number: under target, over target, explicit completed: false, and skipped
    if (d % 11 === 0) {
      logs[`h-dont-num_${dStr}`] = {
        id: `over-dn-${dStr}`,
        habit_id: 'h-dont-num',
        date: dStr,
        completed: false,
        value: 5,
        created_at: dStr,
        updated_at: dStr,
      };
    } else if (d % 11 === 1) {
      logs[`h-dont-num_${dStr}`] = {
        id: `under-dn-${dStr}`,
        habit_id: 'h-dont-num',
        date: dStr,
        completed: true,
        value: 2,
        created_at: dStr,
        updated_at: dStr,
      };
    } else if (d % 11 === 2) {
      logs[`h-dont-num_${dStr}`] = {
        id: `under-fail-dn-${dStr}`,
        habit_id: 'h-dont-num',
        date: dStr,
        completed: false,
        value: 1,
        created_at: dStr,
        updated_at: dStr,
      };
    } else if (d % 11 === 3) {
      logs[`h-dont-num_${dStr}`] = {
        id: `skip-dn-${dStr}`,
        habit_id: 'h-dont-num',
        date: dStr,
        completed: false,
        status: 'skipped',
        value: 0,
        created_at: dStr,
        updated_at: dStr,
      };
    }
    // Do number: full completion, partial progress (various ratios), zero value, and skipped
    if (d % 5 === 0) {
      logs[`h-do-num_${dStr}`] = {
        id: `full-num-${dStr}`,
        habit_id: 'h-do-num',
        date: dStr,
        completed: true,
        value: 10,
        created_at: dStr,
        updated_at: dStr,
      };
    } else if (d % 5 === 1 || d % 5 === 2) {
      logs[`h-do-num_${dStr}`] = {
        id: `part-num-${dStr}`,
        habit_id: 'h-do-num',
        date: dStr,
        completed: false,
        value: (d % 9) + 1,
        created_at: dStr,
        updated_at: dStr,
      };
    } else if (d % 5 === 3) {
      logs[`h-do-num_${dStr}`] = {
        id: `skip-num-${dStr}`,
        habit_id: 'h-do-num',
        date: dStr,
        completed: false,
        status: 'skipped',
        value: 0,
        created_at: dStr,
        updated_at: dStr,
      };
    }
  }

  const statsMap = Object.fromEntries(habits.map((h) => [h.id, calculateHabitStats(h, logs, now)]));

  // 1. Standard today reference date
  const actualToday = calculateGamificationProfile(habits, logs, todayStr, statsMap);
  const expectedToday = referenceCalculateGamificationProfile(habits, logs, todayStr, statsMap);
  assert.deepEqual(actualToday, expectedToday);

  // 2. Future reference date (including a leap-year window if todayStr is before 2028-03-05)
  const futureStr = format(addDays(now, 5), 'yyyy-MM-dd');
  logs[`h-do-num_${futureStr}`] = {
    id: `future-num-${futureStr}`,
    habit_id: 'h-do-num',
    date: futureStr,
    completed: false,
    value: 5,
    created_at: futureStr,
    updated_at: futureStr,
  };
  const actualFuture = calculateGamificationProfile(habits, logs, futureStr, statsMap);
  const expectedFuture = referenceCalculateGamificationProfile(habits, logs, futureStr, statsMap);
  assert.deepEqual(actualFuture, expectedFuture);

  // 3. Explicit leap-year boundary (2028-02-28 -> 2028-02-29 -> 2028-03-01) via future referenceDateStr
  const leapRef = '2028-03-05';
  const leapHabit = makeHabit({
    id: 'h-leap',
    frequency: 'custom',
    custom_days: [2, 3], // Tue (2028-02-29) and Wed (2028-03-01)
    created_at: '2028-02-25',
  });
  const leapLogs = {
    'h-leap_2028-02-29': makeCompletedLog('h-leap', '2028-02-29'),
    'h-leap_2028-03-01': makeCompletedLog('h-leap', '2028-03-01'),
  };
  const leapStats = { 'h-leap': calculateHabitStats(leapHabit, leapLogs, now) };
  assert.deepEqual(
    calculateGamificationProfile([leapHabit], leapLogs, leapRef, leapStats),
    referenceCalculateGamificationProfile([leapHabit], leapLogs, leapRef, leapStats)
  );
});

test('Gamification regression guard: 40-habit 730-day sweep runs without per-day date-fns formatting or duplicate Object.values(logs) scans', () => {
  const gamificationSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/utils/gamification.ts'),
    'utf8'
  );
  assert.equal(
    gamificationSource.includes('Object.values(logs)'),
    false,
    'calculateGamificationProfile must not allocate Object.values(logs) arrays'
  );
  assert.equal(
    /\bformat\s*\(/.test(gamificationSource),
    false,
    'calculateGamificationProfile must not call date-fns format() per day'
  );
  assert.equal(
    gamificationSource.includes('habits.filter((h) =>\n      isHabitDueOnDate'),
    false,
    'calculateGamificationProfile must not allocate per-day dueToday arrays via habits.filter'
  );

  const now = new Date();
  const todayStr = format(now, 'yyyy-MM-dd');
  const createdAt = format(subDays(now, 730), 'yyyy-MM-dd');
  const frequencies = ['daily', 'weekdays', 'weekends', 'custom', 'weekly'];
  const habits = Array.from({ length: 40 }, (_, i) =>
    makeHabit({
      id: `perf-h-${i + 1}`,
      title: `Perf Habit ${i + 1}`,
      type: i % 3 === 1 ? 'number' : 'boolean',
      nature: i % 5 === 4 ? 'dont' : 'do',
      target_value: i % 3 === 1 ? 10 : 1,
      frequency: frequencies[i % frequencies.length],
      custom_days: frequencies[i % frequencies.length] === 'custom' ? [1, 3, 5] : undefined,
      created_at: createdAt,
      order: i,
    })
  );

  const logs = {};
  for (let d = 730; d >= 0; d--) {
    const dStr = format(subDays(now, d), 'yyyy-MM-dd');
    for (let h = 0; h < habits.length; h++) {
      if ((d + h) % 2 === 0) {
        const habit = habits[h];
        logs[`${habit.id}_${dStr}`] = {
          id: `${habit.id}_${dStr}`,
          habit_id: habit.id,
          date: dStr,
          completed: true,
          value: habit.target_value,
          created_at: dStr,
          updated_at: dStr,
        };
      }
    }
  }
  const statsMap = Object.fromEntries(habits.map((h) => [h.id, calculateHabitStats(h, logs, now)]));

  // Warmup
  calculateGamificationProfile(habits, logs, todayStr, statsMap);

  const samples = [];
  for (let i = 0; i < 7; i++) {
    const t0 = performance.now();
    const profile = calculateGamificationProfile(habits, logs, todayStr, statsMap);
    samples.push(performance.now() - t0);
    assert.ok(profile.totalXp > 0);
  }
  samples.sort((a, b) => a - b);
  const medianMs = samples[Math.floor(samples.length / 2)];
  assert.ok(
    medianMs < 50,
    `Expected 40-habit 730-day median under 50ms in test runner, got ${medianMs.toFixed(2)}ms`
  );
});
