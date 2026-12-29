import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../server/actions') {
      return {
        url: 'data:text/javascript,export const recordAccountVisitAction = async () => ({ success: true });',
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.') || specifier.endsWith('.ts')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});

const {
  formatPauseDateRange,
  getActivePausePeriod,
  getPauseDurationDays,
  getPauseResumeDateLabel,
  isDateInPausePeriod,
  isValidPauseDate,
  MAX_PAUSE_PERIODS,
  mergePausePeriods,
  resumeEarlyFromPausePeriods,
  sanitizePausePeriods,
  validatePausePeriodInput,
  validatePausePeriodsList,
} = await import('../src/lib/utils/pause-periods.ts');
const {
  calculateHabitStats,
  generateHeatmapData,
  getWeeklyQuotaProgress,
  isDaySkipped,
  isDaySuccessful,
} = await import('../src/lib/utils/streaks.ts');
const { checkInactivity, LAST_VISIT_STORAGE_KEY } = await import('../src/lib/utils/presence.ts');
const { buildJsonBackup, previewJsonImport } = await import('../src/lib/utils/export-import.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Morning Walk',
    category: 'health',
    color: '#2A5C43',
    icon: 'footprints',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    target_unit: '',
    frequency: 'daily',
    archived: false,
    created_at: '2026-01-01T00:00:00.000Z',
    order: 0,
    ...overrides,
  };
}

function makeLog(habitId, date, overrides = {}) {
  return {
    id: `${habitId}_${date}`,
    habit_id: habitId,
    date,
    completed: true,
    value: 1,
    status: 'completed',
    ...overrides,
  };
}

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

test('pause period validation, sanitization, and merging', () => {
  assert.equal(isValidPauseDate('2026-02-28'), true);
  assert.equal(isValidPauseDate('2026-02-29'), false);
  assert.equal(isValidPauseDate('2026-13-01'), false);
  assert.equal(isValidPauseDate('not-a-date'), false);

  const inverted = validatePausePeriodInput({
    id: 'p1',
    start_date: '2026-12-30',
    end_date: '2026-12-26',
  });
  assert.equal(inverted.valid, false);

  const valid = validatePausePeriodInput({
    id: 'p1',
    start_date: '2026-12-26',
    end_date: '2026-12-30',
    label: '  Holiday travel  ',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.period.label, 'Holiday travel');
  assert.equal(formatPauseDateRange('2026-12-26', '2026-12-30'), 'Dec 26 - Dec 30');
  assert.equal(getPauseDurationDays('2026-12-26', '2026-12-30'), 5);
  assert.equal(getPauseResumeDateLabel('2026-12-30'), 'Dec 31');

  const tooMany = Array.from({ length: MAX_PAUSE_PERIODS + 1 }, (_, idx) => ({
    id: `p-${idx}`,
    start_date: '2026-01-01',
    end_date: '2026-01-02',
  }));
  assert.equal(validatePausePeriodsList(tooMany).valid, false);

  const sanitized = sanitizePausePeriods([
    { id: 'bad', start_date: '2026-05-10', end_date: '2026-05-01' },
    { id: 'ok', start_date: '2026-05-01', end_date: '2026-05-05', label: 'Trip' },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].id, 'ok');

  const { merged, addedCount } = mergePausePeriods(
    [{ id: 'a', start_date: '2026-05-01', end_date: '2026-05-05', label: 'Old' }],
    [
      { id: 'a', start_date: '2026-05-01', end_date: '2026-05-06', label: 'Duplicate ID skipped' },
      { id: 'b', start_date: '2026-06-01', end_date: '2026-06-03' },
    ]
  );
  assert.equal(merged.length, 2);
  assert.equal(addedCount, 1);
  assert.equal(merged[0].end_date, '2026-05-05');
  assert.equal(merged[1].id, 'b');
});

test('resumeEarlyFromPausePeriods cancels same-day starts and truncates multi-day pauses to yesterday', () => {
  const sameDay = [{ id: 'p1', start_date: '2026-12-29', end_date: '2026-12-31', label: 'Trip' }];
  assert.deepEqual(resumeEarlyFromPausePeriods(sameDay, '2026-12-29'), []);

  const multiDay = [
    { id: 'p1', start_date: '2026-12-26', end_date: '2026-12-30', label: 'Holiday travel' },
    { id: 'p2', start_date: '2027-01-10', end_date: '2027-01-15', label: 'Future' },
  ];
  const resumed = resumeEarlyFromPausePeriods(multiDay, '2026-12-29');
  assert.equal(resumed.length, 2);
  assert.equal(resumed[0].start_date, '2026-12-26');
  assert.equal(resumed[0].end_date, '2026-12-28');
  assert.equal(isDateInPausePeriod('2026-12-29', resumed), false);
  assert.equal(isDateInPausePeriod('2026-12-28', resumed), true);
  assert.equal(getActivePausePeriod('2026-12-29', resumed), null);
});

test('build habit streaks freeze across pause periods and allow voluntary check-ins', () => {
  const habit = makeHabit({ id: 'build-1', nature: 'do', created_at: '2026-03-01T00:00:00.000Z' });
  const pausePeriods = [
    { id: 'vac-1', start_date: '2026-03-11', end_date: '2026-03-13', label: 'Vacation' },
  ];
  const logs = {
    'build-1_2026-03-08': makeLog('build-1', '2026-03-08'),
    'build-1_2026-03-09': makeLog('build-1', '2026-03-09'),
    'build-1_2026-03-10': makeLog('build-1', '2026-03-10'),
    'build-1_2026-03-14': makeLog('build-1', '2026-03-14'),
  };

  // Unlogged paused day is skipped and not successful
  assert.equal(
    isDaySkipped(habit, '2026-03-12', logs, '2026-03-14', undefined, pausePeriods),
    true
  );
  assert.equal(
    isDaySuccessful(habit, '2026-03-12', logs, '2026-03-14', undefined, pausePeriods),
    false
  );

  // Streak bridges across 3-day vacation (Mar 8, 9, 10 + Mar 14 = 4 days)
  const stats = calculateHabitStats(
    habit,
    logs,
    new Date('2026-03-14T12:00:00'),
    undefined,
    pausePeriods
  );
  assert.equal(stats.currentStreak, 4);
  assert.equal(stats.longestStreak, 4);
  assert.equal(stats.totalCompletions, 4);

  // Voluntary completion on a paused day counts toward streak and totalCompletions
  const logsWithVoluntary = {
    ...logs,
    'build-1_2026-03-12': makeLog('build-1', '2026-03-12'),
  };
  assert.equal(
    isDaySkipped(habit, '2026-03-12', logsWithVoluntary, '2026-03-14', undefined, pausePeriods),
    false
  );
  assert.equal(
    isDaySuccessful(habit, '2026-03-12', logsWithVoluntary, '2026-03-14', undefined, pausePeriods),
    true
  );
  const statsVoluntary = calculateHabitStats(
    habit,
    logsWithVoluntary,
    new Date('2026-03-14T12:00:00'),
    undefined,
    pausePeriods
  );
  assert.equal(statsVoluntary.currentStreak, 5);
  assert.equal(statsVoluntary.totalCompletions, 5);
});

test('quit habit streaks neither artificially increment nor slip during pause periods', () => {
  const quitHabit = makeHabit({
    id: 'quit-1',
    title: 'No Late-Night Doomscrolling',
    nature: 'dont',
    created_at: '2026-03-08T00:00:00.000Z',
  });
  const pausePeriods = [{ id: 'vac-1', start_date: '2026-03-11', end_date: '2026-03-13' }];
  const logs = {};

  // Clean on Mar 8, 9, 10 (3 days), paused Mar 11-13 (0 increment, 0 slip), clean on Mar 14 (4th day)
  assert.equal(
    isDaySkipped(quitHabit, '2026-03-12', logs, '2026-03-14', undefined, pausePeriods),
    true
  );
  assert.equal(
    isDaySuccessful(quitHabit, '2026-03-12', logs, '2026-03-14', undefined, pausePeriods),
    false
  );

  const duringPauseStats = calculateHabitStats(
    quitHabit,
    logs,
    new Date('2026-03-12T12:00:00'),
    undefined,
    pausePeriods
  );
  assert.equal(duringPauseStats.currentStreak, 3);
  assert.equal(duringPauseStats.totalCompletions, 3);

  const afterPauseStats = calculateHabitStats(
    quitHabit,
    logs,
    new Date('2026-03-14T12:00:00'),
    undefined,
    pausePeriods
  );
  assert.equal(afterPauseStats.currentStreak, 4);
  assert.equal(afterPauseStats.totalCompletions, 4);
  assert.equal(afterPauseStats.completionRate30Days, 100);
});

test('weekly quota habits preserve weekly streaks across paused weeks', () => {
  const weeklyHabit = makeHabit({
    id: 'weekly-1',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-03-02T00:00:00.000Z', // Monday
  });
  // Week 1: Mar 2-8 (3 completions -> met)
  // Week 2: Mar 9-15 (paused Mar 10-15 -> 0 completions, streak preserved)
  // Week 3: Mar 16-22 (3 completions -> met)
  const pausePeriods = [{ id: 'vac-w', start_date: '2026-03-10', end_date: '2026-03-15' }];
  const logs = {
    'weekly-1_2026-03-02': makeLog('weekly-1', '2026-03-02'),
    'weekly-1_2026-03-04': makeLog('weekly-1', '2026-03-04'),
    'weekly-1_2026-03-06': makeLog('weekly-1', '2026-03-06'),
    'weekly-1_2026-03-16': makeLog('weekly-1', '2026-03-16'),
    'weekly-1_2026-03-18': makeLog('weekly-1', '2026-03-18'),
    'weekly-1_2026-03-20': makeLog('weekly-1', '2026-03-20'),
  };

  const progressWeek2 = getWeeklyQuotaProgress(
    weeklyHabit,
    logs,
    '2026-03-12',
    '2026-03-22',
    undefined,
    pausePeriods
  );
  assert.equal(progressWeek2.completed, 0);

  const stats = calculateHabitStats(
    weeklyHabit,
    logs,
    new Date('2026-03-22T12:00:00'),
    undefined,
    pausePeriods
  );
  assert.equal(stats.currentStreak, 2);
  assert.equal(stats.longestStreak, 2);
});

test('generateHeatmapData treats paused dates as neutral zero-due days without synthetic logs', () => {
  const habit = makeHabit({ id: 'h1', created_at: '2026-03-01T00:00:00.000Z' });
  const pausePeriods = [{ id: 'vac-h', start_date: '2026-03-12', end_date: '2026-03-13' }];
  const calendarWindow = [
    { date: '2026-03-11', displayDate: 'Mar 11, 2026' },
    { date: '2026-03-12', displayDate: 'Mar 12, 2026' },
    { date: '2026-03-13', displayDate: 'Mar 13, 2026' },
  ];
  const logs = {
    'h1_2026-03-11': makeLog('h1', '2026-03-11'),
  };

  const data = generateHeatmapData([habit], logs, 3, undefined, calendarWindow, pausePeriods);
  assert.equal(data[0].total, 1);
  assert.equal(data[0].count, 1);
  assert.equal(data[1].total, 0);
  assert.equal(data[1].count, 0);
  assert.equal(data[2].total, 0);
  assert.equal(data[2].count, 0);
});

test('checkInactivity filters paused dates out of missedDates and suppresses catch-up when all days are paused', () => {
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const storage = createMemoryStorage();
  globalThis.window = globalThis;
  globalThis.localStorage = storage;

  try {
    const userId = 'user-vacation-test';
    const threeDaysAgoIso = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    storage.setItem(`${LAST_VISIT_STORAGE_KEY}_${userId}`, threeDaysAgoIso);

    const unpaused = checkInactivity(24, threeDaysAgoIso, userId);
    assert.equal(unpaused.wasAway, true);
    assert.ok(unpaused.missedDates.length >= 2);

    // Pause covering all missed dates -> suppresses catch-up modal
    const allPaused = checkInactivity(24, threeDaysAgoIso, userId, [
      {
        id: 'vac-all',
        start_date: unpaused.missedDates[0],
        end_date: unpaused.missedDates[unpaused.missedDates.length - 1],
      },
    ]);
    assert.equal(allPaused.wasAway, false);
    assert.deepEqual(allPaused.missedDates, []);

    // Pause covering only the first missed date -> leaves remaining missed dates
    const firstDate = unpaused.missedDates[0];
    const partialPaused = checkInactivity(24, threeDaysAgoIso, userId, [
      { id: 'vac-partial', start_date: firstDate, end_date: firstDate },
    ]);
    assert.equal(partialPaused.wasAway, true);
    assert.equal(partialPaused.missedDates.includes(firstDate), false);
    assert.equal(partialPaused.missedDates.length, unpaused.missedDates.length - 1);
  } finally {
    globalThis.window = prevWindow;
    globalThis.localStorage = prevStorage;
  }
});

test('JSON backup export and import round-trips pausePeriods cleanly', () => {
  const habit = makeHabit({ id: 'h-export' });
  const pausePeriods = [
    { id: 'vac-1', start_date: '2026-12-26', end_date: '2026-12-30', label: 'Holiday travel' },
  ];
  const backup = buildJsonBackup({
    habits: [habit],
    logs: [makeLog('h-export', '2026-12-25')],
    dayNotes: {},
    pausePeriods,
  });

  assert.equal(backup.pausePeriods.length, 1);
  assert.equal(backup.pausePeriods[0].label, 'Holiday travel');

  const previewRes = previewJsonImport(JSON.stringify(backup), [], {});
  assert.equal(previewRes.ok, true);
  assert.equal(previewRes.preview.pausePeriodsCount, 1);
  assert.deepEqual(previewRes.preview.pausePeriodsToImport, pausePeriods);
});
