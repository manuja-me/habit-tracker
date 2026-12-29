import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.') || specifier.endsWith('.ts')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});

const {
  getTimedUnitKind,
  isTimedHabit,
  getSessionElapsedMs,
  convertElapsedMsToHabitDelta,
  getTimerDisplayState,
  formatTimerClock,
  formatTimerDeltaLabel,
  getTimerCommitLog,
  startOrResumeTimerSession,
  pauseTimerSession,
  resetTimerSession,
  pruneStaleTimerSessions,
  loadTimerSessions,
  persistTimerSessions,
  clearTimerSessions,
} = await import('../src/lib/utils/session-timer.ts');

const {
  buildJsonBackup,
  previewJsonImport,
  buildCsvExport,
  parseCsv,
  detectCsvColumnMapping,
  previewCsvImport,
} = await import('../src/lib/utils/export-import.ts');

const rootDir = process.cwd();

test('getTimedUnitKind and isTimedHabit detect standard minute and hour units automatically', () => {
  for (const unit of ['min', 'mins', 'minute', 'minutes', ' MIN ', 'Minutes']) {
    assert.equal(getTimedUnitKind(unit), 'minutes');
    assert.equal(isTimedHabit({ type: 'number', target_unit: unit }), true);
    assert.equal(isTimedHabit({ type: 'boolean', target_unit: unit }), false);
  }

  for (const unit of ['hr', 'hrs', 'hour', 'hours', ' HR ', 'Hours']) {
    assert.equal(getTimedUnitKind(unit), 'hours');
    assert.equal(isTimedHabit({ type: 'number', target_unit: unit }), true);
    assert.equal(isTimedHabit({ type: 'boolean', target_unit: unit }), false);
  }

  for (const unit of ['', ' ', 'pages', 'ml', 'reps', 'steps', 'sec', 'days', undefined, null]) {
    assert.equal(getTimedUnitKind(unit), null);
    assert.equal(isTimedHabit({ type: 'number', target_unit: unit ?? undefined }), false);
  }
});

test('wall-clock timestamp anchoring stays exact across a 5-minute background tab switch', () => {
  const habit = { id: 'meditation-1', type: 'number', target_unit: 'min', target_value: 20 };
  const t0 = 1_700_000_000_000;

  let sessions = startOrResumeTimerSession({}, habit, '2026-12-29', t0);
  // Simulate 5 minutes (300,000 ms) passing while browser tab is throttled in background
  const t5min = t0 + 5 * 60 * 1000;
  const elapsedMs = getSessionElapsedMs(sessions[habit.id], t5min);
  assert.equal(elapsedMs, 300_000);

  // Starting from 12 / 20 min (8 min remaining), 5 min elapsed leaves exactly 3 min (03:00)
  const display = getTimerDisplayState(habit, 12, elapsedMs);
  assert.equal(display.isCountingUp, false);
  assert.equal(display.hasReachedTarget, false);
  assert.equal(display.displaySeconds, 180);
  assert.equal(formatTimerClock(display.displaySeconds), '03:00');
  assert.equal(display.pendingDelta, 5);
  assert.equal(formatTimerDeltaLabel(display.pendingDelta, 'minutes'), '+5 min');

  // Pause at 5 min, wait 10 min paused, resume, run 3 more min -> total 8 min (480,000 ms)
  sessions = pauseTimerSession(sessions, habit.id, t5min);
  assert.equal(sessions[habit.id].status, 'paused');
  assert.equal(getSessionElapsedMs(sessions[habit.id], t5min + 600_000), 300_000);

  const tResume = t5min + 600_000;
  sessions = startOrResumeTimerSession(sessions, habit, '2026-12-29', tResume);
  const finalElapsed = getSessionElapsedMs(sessions[habit.id], tResume + 180_000);
  assert.equal(finalElapsed, 480_000);

  const doneDisplay = getTimerDisplayState(habit, 12, finalElapsed);
  assert.equal(doneDisplay.displaySeconds, 0);
  assert.equal(doneDisplay.hasReachedTarget, true);
});

test('counts up when daily target is already reached and formats H:MM:SS and +MM:SS', () => {
  const habit = { id: 'reading-1', type: 'number', target_unit: 'minutes', target_value: 30 };

  const display = getTimerDisplayState(habit, 30, 125_000);
  assert.equal(display.isCountingUp, true);
  assert.equal(display.displaySeconds, 125);
  assert.equal(formatTimerClock(display.displaySeconds, display.isCountingUp), '+02:05');

  assert.equal(formatTimerClock(3661), '1:01:01');
  assert.equal(formatTimerClock(462), '07:42');
});

test('converts elapsed session time to minutes and fractional hours and triggers completion', () => {
  assert.equal(convertElapsedMsToHabitDelta(0, 'minutes'), 0);
  assert.equal(convertElapsedMsToHabitDelta(500, 'minutes'), 0);
  assert.equal(convertElapsedMsToHabitDelta(15_000, 'minutes'), 1);
  assert.equal(convertElapsedMsToHabitDelta(480_000, 'minutes'), 8);

  assert.equal(convertElapsedMsToHabitDelta(900_000, 'hours'), 0.25);
  assert.equal(convertElapsedMsToHabitDelta(1_800_000, 'hours'), 0.5);
  assert.equal(convertElapsedMsToHabitDelta(1_200_000, 'hours'), 0.33);

  const minuteHabit = { nature: 'do', target_value: 20, target_unit: 'min' };
  const partialCommit = getTimerCommitLog(minuteHabit, 12, 5 * 60_000);
  assert.deepEqual(partialCommit, { delta: 5, nextValue: 17, completed: false });

  const fullCommit = getTimerCommitLog(minuteHabit, 12, 8 * 60_000);
  assert.deepEqual(fullCommit, { delta: 8, nextValue: 20, completed: true });

  const hourHabit = { nature: 'do', target_value: 1, target_unit: 'hr' };
  const hourPartial = getTimerCommitLog(hourHabit, 0.25, 15 * 60_000);
  assert.deepEqual(hourPartial, { delta: 0.25, nextValue: 0.5, completed: false });

  const hourComplete = getTimerCommitLog(hourHabit, 0.5, 30 * 60_000, true);
  assert.deepEqual(hourComplete, { delta: 0.5, nextValue: 1, completed: true });

  const quitMinuteHabit = { nature: 'dont', target_value: 30, target_unit: 'min' };
  const quitUnder = getTimerCommitLog(quitMinuteHabit, 10, 15 * 60_000);
  assert.deepEqual(quitUnder, { delta: 15, nextValue: 25, completed: true });
  const quitOver = getTimerCommitLog(quitMinuteHabit, 25, 10 * 60_000);
  assert.deepEqual(quitOver, { delta: 10, nextValue: 35, completed: false });
});

test('enforces a single active habit timer by auto-pausing the previous session', () => {
  const habitA = { id: 'a', type: 'number', target_unit: 'min' };
  const habitB = { id: 'b', type: 'number', target_unit: 'hr' };
  const t0 = 1_700_000_000_000;

  let sessions = startOrResumeTimerSession({}, habitA, '2026-12-29', t0);
  assert.equal(sessions.a.status, 'running');

  // Start habit B after 90 seconds -> habit A is auto-paused with 90,000 ms preserved
  sessions = startOrResumeTimerSession(sessions, habitB, '2026-12-29', t0 + 90_000);
  assert.equal(sessions.a.status, 'paused');
  assert.equal(sessions.a.accumulatedMs, 90_000);
  assert.equal(sessions.a.startedAtMs, null);
  assert.equal(sessions.b.status, 'running');
  assert.equal(sessions.b.startedAtMs, t0 + 90_000);

  // Reset habit B leaves habit A paused intact
  sessions = resetTimerSession(sessions, 'b');
  assert.equal(sessions.b, undefined);
  assert.equal(sessions.a.status, 'paused');
  assert.equal(sessions.a.accumulatedMs, 90_000);
});

test('prunes stale dates and persists/recovers active timer sessions from localStorage', () => {
  const store = new Map();
  const prevWindow = globalThis.window;
  const prevLocalStorage = globalThis.localStorage;

  globalThis.window = {};
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  try {
    const habit = { id: 'h1', type: 'number', target_unit: 'min' };
    const sessions = startOrResumeTimerSession({}, habit, '2026-12-29', 1_700_000_000_000);
    persistTimerSessions(sessions, 'user-1');

    const loaded = loadTimerSessions('user-1');
    assert.deepEqual(loaded, sessions);

    // Same day & valid timed habit -> preserved
    const kept = pruneStaleTimerSessions(loaded, '2026-12-29', new Set(['h1']));
    assert.equal(Object.keys(kept).length, 1);

    // Different day -> pruned so timers never auto-log against past/future dates
    const prunedByDate = pruneStaleTimerSessions(loaded, '2026-12-30', new Set(['h1']));
    assert.equal(Object.keys(prunedByDate).length, 0);

    // Habit removed or no longer timed -> pruned
    const prunedByHabit = pruneStaleTimerSessions(loaded, '2026-12-29', new Set(['other']));
    assert.equal(Object.keys(prunedByHabit).length, 0);

    clearTimerSessions('user-1');
    assert.deepEqual(loadTimerSessions('user-1'), {});
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLocalStorage;
  }
});

test('export and re-import in JSON and CSV preserves timed count habits without errors', () => {
  const habits = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Morning Meditation',
      description: 'Quiet focus session',
      category: 'mindfulness',
      color: '#A83B24',
      icon: 'Flame',
      type: 'number',
      nature: 'do',
      target_value: 20,
      target_unit: 'min',
      frequency: 'daily',
      archived: false,
      order: 0,
      created_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      title: 'Deep Work',
      description: '',
      category: 'productivity',
      color: '#A83B24',
      icon: 'Flame',
      type: 'number',
      nature: 'do',
      target_value: 1.5,
      target_unit: 'hours',
      frequency: 'weekdays',
      archived: false,
      order: 1,
      created_at: '2026-12-01T00:00:00.000Z',
    },
  ];
  const logs = {
    '11111111-1111-4111-8111-111111111111_2026-12-29': {
      id: '33333333-3333-4333-8333-333333333333',
      habit_id: '11111111-1111-4111-8111-111111111111',
      date: '2026-12-29',
      completed: true,
      value: 20,
      status: 'completed',
      created_at: '2026-12-29T08:00:00.000Z',
      updated_at: '2026-12-29T08:20:00.000Z',
    },
    '22222222-2222-4222-8222-222222222222_2026-12-29': {
      id: '44444444-4444-4444-8444-444444444444',
      habit_id: '22222222-2222-4222-8222-222222222222',
      date: '2026-12-29',
      completed: false,
      value: 0.75,
      status: 'incomplete',
      created_at: '2026-12-29T09:00:00.000Z',
      updated_at: '2026-12-29T09:45:00.000Z',
    },
  };

  const jsonText = JSON.stringify(buildJsonBackup({ habits, logs, dayNotes: {} }));
  const jsonResult = previewJsonImport(jsonText, [], {});
  assert.equal(jsonResult.ok, true);
  assert.equal(jsonResult.preview.habitsToImport.length, 2);
  assert.equal(jsonResult.preview.habitsToImport[0].type, 'number');
  assert.equal(jsonResult.preview.habitsToImport[0].target_unit, 'min');
  assert.equal(isTimedHabit(jsonResult.preview.habitsToImport[0]), true);
  assert.equal(jsonResult.preview.habitsToImport[1].target_unit, 'hours');
  assert.equal(isTimedHabit(jsonResult.preview.habitsToImport[1]), true);

  const csvText = buildCsvExport(habits, logs);
  const parsedCsv = parseCsv(csvText);
  const mapping = detectCsvColumnMapping(parsedCsv.headers);
  const csvResult = previewCsvImport(parsedCsv, mapping, [], {});
  assert.equal(csvResult.ok, true);
  assert.equal(csvResult.preview.habitsToImport.length, 2);
  const csvByTitle = new Map(csvResult.preview.habitsToImport.map((h) => [h.title, h]));
  assert.equal(csvByTitle.get('Morning Meditation')?.target_unit, 'min');
  assert.equal(csvByTitle.get('Deep Work')?.target_unit, 'hours');
});

test('UI wiring preserves HabitType constraint, today-only guard, visibilitychange resync, and HabitModal toggle', () => {
  const typesSource = fs.readFileSync(path.join(rootDir, 'src/lib/types.ts'), 'utf8');
  assert.match(typesSource, /export type HabitType = 'boolean' \| 'number';/);

  const schemaSource = fs.readFileSync(path.join(rootDir, 'supabase/schema.sql'), 'utf8');
  assert.match(schemaSource, /CHECK \(type IN \('boolean', 'number'\)\)/);

  const itemSource = fs.readFileSync(
    path.join(rootDir, 'src/components/MinimalHabitItem.tsx'),
    'utf8'
  );
  assert.match(itemSource, /dateStr === todayStr && isTimedHabit\(habit\)/);
  assert.match(itemSource, /HabitSessionTimerPill/);
  assert.match(itemSource, /HabitFocusTimerPopover/);

  const timerSource = fs.readFileSync(
    path.join(rootDir, 'src/components/HabitSessionTimer.tsx'),
    'utf8'
  );
  assert.match(timerSource, /visibilitychange/);
  assert.match(timerSource, /tabular-nums/);
  assert.match(timerSource, /Finish & log/);
  assert.match(timerSource, /min-h-\[44px\]/);

  const modalSource = fs.readFileSync(path.join(rootDir, 'src/components/HabitModal.tsx'), 'utf8');
  assert.match(modalSource, /Inline session timer/);
  assert.match(modalSource, /role="switch"/);
  assert.match(modalSource, /isTimedHabit/);
});
