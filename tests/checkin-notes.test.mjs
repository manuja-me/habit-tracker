import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
const savedLogPayloads = [];
const broadcastMessages = [];
let nextSyncResponse = null;

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  constructor() {
    this.onmessage = null;
    globalThis.__checkinNotesChannel = this;
  }
  postMessage(msg) {
    broadcastMessages.push(msg);
  }
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => {
    storage.set(key, value);
  },
  removeItem: (key) => storage.delete(key),
};

globalThis.__checkinNotesActions = {
  getHabitsAndLogsAction: async () => nextSyncResponse,
  saveHabitLogAction: async (log) => {
    savedLogPayloads.push(log);
    return { success: true };
  },
  saveHabitLogsBatchAction: async (logs) => {
    savedLogPayloads.push(...logs);
    return { success: true };
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react') {
      return {
        url: 'data:text/javascript,export const useEffect = () => {}, useCallback = fn => fn, useSyncExternalStore = (_, snapshot) => snapshot();',
        shortCircuit: true,
      };
    }
    if (specifier === '../supabase/server') {
      return {
        url: 'data:text/javascript,export const createServerSupabaseClient = async () => null;',
        shortCircuit: true,
      };
    }
    if (specifier === './server/actions') {
      return {
        url: 'data:text/javascript,export const getHabitsAndLogsAction = (...a) => globalThis.__checkinNotesActions.getHabitsAndLogsAction(...a); export const getHistoricalHabitLogsAction = async () => ({ success: true, isConfigured: true, logs: {} }); export const saveHabitAction = async () => ({ success: true }); export const deleteHabitAction = async () => ({ success: true }); export const saveHabitLogAction = (...a) => globalThis.__checkinNotesActions.saveHabitLogAction(...a); export const saveHabitLogsBatchAction = (...a) => globalThis.__checkinNotesActions.saveHabitLogsBatchAction(...a); export const reorderHabitsAction = async () => ({ success: true }); export const saveDayNoteAction = async () => ({ success: true }); export const savePausePeriodsAction = async () => ({ success: true, pausePeriods: [] });',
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
  MAX_HABIT_LOG_NOTE_LENGTH,
  normalizeHabitLogNote,
  validateHabitLogInput,
  buildHabitLogUpsertRow,
} = await import('../src/lib/server/habit-log-validation.ts');
const { mapDbLogRow } = await import('../src/lib/server/habit-data.ts');
const {
  CSV_EXPORT_HEADERS,
  buildCsvExport,
  buildJsonBackup,
  detectCsvColumnMapping,
  parseCsv,
  previewCsvImport,
  previewJsonImport,
} = await import('../src/lib/utils/export-import.ts');
const { useHabitStore, setCurrentUser, clearLocalUserData } = await import('../src/lib/store.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');

const USER_ID = '11111111-1111-4111-8111-111111111111';
const HABIT_DO_ID = '22222222-2222-4222-8222-222222222221';
const HABIT_DONT_ID = '22222222-2222-4222-8222-222222222222';

test('schema.sql and migration define nullable habit_logs.note with 2000-char limit and no day_notes expiry', () => {
  const schemaSql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  const migrationSql = readFileSync(
    new URL('../supabase/migrations/20261229000002_add_habit_log_note.sql', import.meta.url),
    'utf8'
  );
  const habitDataSrc = readFileSync(
    new URL('../src/lib/server/habit-data.ts', import.meta.url),
    'utf8'
  );

  assert.ok(
    schemaSql.includes('note TEXT CHECK (note IS NULL OR char_length(note) <= 2000)'),
    'schema.sql must define habit_logs.note check constraint'
  );
  assert.ok(
    migrationSql.includes('ADD COLUMN IF NOT EXISTS note TEXT') &&
      migrationSql.includes('CHECK (note IS NULL OR char_length(note) <= 2000)'),
    'migration must add nullable note column with 2000-char check'
  );
  const purgeFn = habitDataSrc.slice(
    habitDataSrc.indexOf('export async function purgeExpiredDayNotes'),
    habitDataSrc.indexOf('export function buildHabitDashboardPayload')
  );
  assert.equal(
    purgeFn.includes('habit_logs'),
    false,
    'purgeExpiredDayNotes must never prune habit_logs notes'
  );
});

test('validateHabitLogInput and buildHabitLogUpsertRow validate, normalize, and clear notes', () => {
  const baseLog = {
    id: 'log-1',
    habit_id: HABIT_DO_ID,
    date: '2026-12-26',
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-12-26T08:00:00.000Z',
    updated_at: '2026-12-26T08:00:00.000Z',
  };

  assert.deepEqual(validateHabitLogInput({ ...baseLog, note: 'Quiet morning helped focus.' }), {
    valid: true,
  });
  assert.deepEqual(validateHabitLogInput({ ...baseLog, note: null }), { valid: true });
  assert.deepEqual(validateHabitLogInput({ ...baseLog, note: 'x'.repeat(2000) }), { valid: true });
  assert.deepEqual(validateHabitLogInput({ ...baseLog, note: 'x'.repeat(2001) }), {
    valid: false,
    error: 'Log note must be 2,000 characters or fewer.',
  });
  assert.deepEqual(validateHabitLogInput({ ...baseLog, note: 123 }), {
    valid: false,
    error: 'Invalid log note.',
  });

  assert.equal(MAX_HABIT_LOG_NOTE_LENGTH, 2000);
  assert.equal(normalizeHabitLogNote('   \n\t  '), null);
  assert.equal(normalizeHabitLogNote('  Strong pace today  '), 'Strong pace today');

  const rowWithNote = buildHabitLogUpsertRow(
    { ...baseLog, note: '  Felt energized  ' },
    USER_ID,
    '2026-12-26T09:00:00.000Z'
  );
  assert.equal(rowWithNote.note, 'Felt energized');

  const rowCleared = buildHabitLogUpsertRow(
    { ...baseLog, note: '   ' },
    USER_ID,
    '2026-12-26T09:00:00.000Z'
  );
  assert.equal(rowCleared.note, null);

  const mappedWithNote = mapDbLogRow({ ...baseLog, note: 'Finished 2 chapters' });
  assert.equal(mappedWithNote.note, 'Finished 2 chapters');

  const mappedBlankNote = mapDbLogRow({ ...baseLog, note: '   ' });
  assert.equal('note' in mappedBlankNote, false);
});

test('store preserves notes across toggles/skips/steps, clears blank notes to null, and syncs deltas', async () => {
  clearLocalUserData();
  storage.clear();
  savedLogPayloads.length = 0;
  broadcastMessages.length = 0;

  const user = {
    id: USER_ID,
    username: 'NoteUser',
    email: 'note@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const today = getTodayDateString();
  const buildHabit = {
    id: HABIT_DO_ID,
    title: 'Read 30 pages',
    category: 'learning',
    color: '#A83B24',
    icon: 'BookOpen',
    type: 'number',
    nature: 'do',
    target_value: 30,
    target_unit: 'pages',
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: `${today}T00:00:00.000Z`,
  };
  const quitHabit = {
    id: HABIT_DONT_ID,
    title: 'No late-night scrolling',
    category: 'lifestyle',
    color: '#9E2A2B',
    icon: 'ShieldAlert',
    type: 'boolean',
    nature: 'dont',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 1,
    created_at: `${today}T00:00:00.000Z`,
  };

  setCurrentUser(user);
  const cursor1 = new Date(Date.now() - 60_000).toISOString();
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user,
    habits: [buildHabit, quitHabit],
    logs: {},
    logsMode: 'full',
    logsCursor: cursor1,
    syncMode: 'window',
    syncedAt: cursor1,
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud();

  // 1. Save a note on an unlogged build habit
  await useHabitStore().saveHabitLogNote(HABIT_DO_ID, today, '  Finished before breakfast  ');
  const buildKey = `${HABIT_DO_ID}_${today}`;
  assert.equal(useHabitStore().logs[buildKey].note, 'Finished before breakfast');
  assert.equal(useHabitStore().logs[buildKey].completed, false);
  assert.equal(
    broadcastMessages[broadcastMessages.length - 1]?.logs?.[buildKey]?.note,
    'Finished before breakfast'
  );

  // 2. Stepping numeric value preserves the existing note
  await useHabitStore().toggleHabit(HABIT_DO_ID, today, true, 30, 'completed');
  assert.equal(useHabitStore().logs[buildKey].completed, true);
  assert.equal(useHabitStore().logs[buildKey].value, 30);
  assert.equal(useHabitStore().logs[buildKey].note, 'Finished before breakfast');

  // 3. Skipping the day preserves the existing note
  await useHabitStore().toggleHabit(HABIT_DO_ID, today, false, 0, 'skipped');
  assert.equal(useHabitStore().logs[buildKey].status, 'skipped');
  assert.equal(useHabitStore().logs[buildKey].note, 'Finished before breakfast');

  // 4. Saving a whitespace-only note clears it to null
  await useHabitStore().saveHabitLogNote(HABIT_DO_ID, today, '   \n  ');
  assert.equal(useHabitStore().logs[buildKey].note, null);

  // 5. Saving a note on an unlogged quit habit keeps it clean (completed: true)
  const quitKey = `${HABIT_DONT_ID}_${today}`;
  await useHabitStore().saveHabitLogNote(HABIT_DONT_ID, today, 'Left phone in hallway');
  assert.equal(useHabitStore().logs[quitKey].completed, true);
  assert.equal(useHabitStore().logs[quitKey].note, 'Left phone in hallway');

  // Wait for microtask cloud flush
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(savedLogPayloads.length > 0, 'note updates must flush through habit_logs write queue');

  // 6. Delta sync propagates a note edit from another tab/device
  const cursor2 = new Date().toISOString();
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user,
    habits: [buildHabit, quitHabit],
    logs: {
      [buildKey]: {
        ...useHabitStore().logs[buildKey],
        note: 'Edited from second tab',
        updated_at: cursor2,
      },
    },
    logsMode: 'delta',
    logsCursor: cursor2,
    syncMode: 'delta',
    syncedAt: cursor2,
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud();
  assert.equal(useHabitStore().logs[buildKey].note, 'Edited from second tab');
});

test('JSON and CSV export/import round-trip notes with formula neutralization and header auto-detection', () => {
  assert.ok(CSV_EXPORT_HEADERS.includes('note'), 'CSV_EXPORT_HEADERS must include note');

  const habits = [
    {
      id: HABIT_DO_ID,
      title: 'Morning run',
      description: '',
      category: 'fitness',
      color: '#A83B24',
      icon: 'Flame',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 0,
      created_at: '2025-01-01T00:00:00.000Z',
    },
  ];
  const logs = [
    {
      id: '33333333-3333-4333-8333-333333333331',
      habit_id: HABIT_DO_ID,
      date: '2025-03-10',
      completed: true,
      value: 1,
      note: 'Ran 5k in rain, felt great',
      created_at: '2025-03-10T08:00:00.000Z',
      updated_at: '2025-03-10T08:00:00.000Z',
    },
    {
      id: '33333333-3333-4333-8333-333333333332',
      habit_id: HABIT_DO_ID,
      date: '2025-03-11',
      completed: true,
      value: 1,
      note: '=HYPERLINK("https://evil.test","click")',
      created_at: '2025-03-11T08:00:00.000Z',
      updated_at: '2025-03-11T08:00:00.000Z',
    },
  ];

  // JSON round-trip (notes older than 3 months are preserved)
  const backup = buildJsonBackup({ habits, logs, dayNotes: {} });
  const jsonPreview = previewJsonImport(JSON.stringify(backup), [], {});
  assert.equal(jsonPreview.ok, true);
  assert.equal(jsonPreview.preview.logsToImport.length, 2);
  assert.equal(jsonPreview.preview.logsToImport[0].note, 'Ran 5k in rain, felt great');
  assert.equal(jsonPreview.preview.logsToImport[1].note, '=HYPERLINK("https://evil.test","click")');

  // CSV export formula neutralization + round-trip
  const csv = buildCsvExport(habits, logs);
  const parsed = parseCsv(csv);
  const noteIdx = parsed.headers.indexOf('note');
  assert.notEqual(noteIdx, -1);
  assert.equal(parsed.rows[0][noteIdx], 'Ran 5k in rain, felt great');
  assert.equal(parsed.rows[1][noteIdx], `'=HYPERLINK("https://evil.test","click")`);

  const zenithMapping = detectCsvColumnMapping(parsed.headers);
  assert.equal(zenithMapping.note, 'note');
  const csvPreview = previewCsvImport(parsed, zenithMapping, [], {});
  assert.equal(csvPreview.ok, true);
  assert.equal(csvPreview.preview.logsToImport[0].note, 'Ran 5k in rain, felt great');

  // Auto-detection for note, notes, and comment columns
  assert.equal(detectCsvColumnMapping(['Habit', 'Date', 'Notes']).note, 'Notes');
  assert.equal(detectCsvColumnMapping(['Task', 'Date', 'Comment']).note, 'Comment');
  assert.equal(detectCsvColumnMapping(['Task', 'Date', 'Note']).note, 'Note');
});
