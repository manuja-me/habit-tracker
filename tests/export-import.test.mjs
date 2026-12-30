import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './auth' && context.parentURL?.endsWith('/src/lib/server/actions.ts')) {
      return { url: 'mock://server-auth', shortCircuit: true };
    }
    if (specifier === '../supabase/server' && context.parentURL?.includes('/src/')) {
      return { url: 'mock://supabase-server', shortCircuit: true };
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.') || specifier.endsWith('.ts')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
  load(url, context, nextLoad) {
    if (url === 'mock://server-auth') {
      return {
        format: 'module',
        shortCircuit: true,
        source:
          'export async function requireAuth() { if (!globalThis.__mockBulkImportAuth) throw new Error("Unauthorized"); return globalThis.__mockBulkImportAuth; }',
      };
    }
    if (url === 'mock://supabase-server') {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export async function createServerSupabaseClient() { return null; }',
      };
    }
    return nextLoad(url, context);
  },
});

const {
  EXPORT_SCHEMA_VERSION,
  CSV_EXPORT_HEADERS,
  VALID_HABIT_FREQUENCIES,
  classifyImportOutcome,
  neutralizeCsvFormula,
  escapeCsvCell,
  buildJsonBackup,
  buildCsvExport,
  parseCsv,
  detectCsvColumnMapping,
  isValidCalendarDate,
  normalizeImportedDate,
  parseCompletedFlag,
  parseLogStatus,
  validateHabitRecord,
  previewJsonImport,
  previewCsvImport,
  planTwoPassHabitImport,
} = await import('../src/lib/utils/export-import.ts');

const { calculateHabitStats } = await import('../src/lib/utils/streaks.ts');
const { formatDate } = await import('../src/lib/utils/date.ts');
const { runWithConcurrency } = await import('../src/lib/server/concurrency.ts');
const { bulkImportDataAction } = await import('../src/lib/server/actions.ts');

const actionsSource = readFileSync(
  new URL('../src/lib/server/actions.ts', import.meta.url),
  'utf8'
);
const storeSource = readFileSync(new URL('../src/lib/store.ts', import.meta.url), 'utf8');
const importModalSource = readFileSync(
  new URL('../src/components/ImportDataModal.tsx', import.meta.url),
  'utf8'
);

function extractExportedFunction(source, name) {
  const start = source.indexOf(`export async function ${name}`);
  assert.notEqual(start, -1, `Expected exported function ${name}`);
  const rest = source.slice(start + 1);
  const nextExport = rest.search(/\nexport\s+(?:async\s+function|interface|const)\b/);
  return nextExport === -1 ? source.slice(start) : source.slice(start, start + 1 + nextExport);
}

const HABIT_DO_ID = '11111111-1111-4111-8111-111111111111';
const HABIT_DONT_ID = '22222222-2222-4222-8222-222222222222';
const HABIT_ARCHIVED_ID = '33333333-3333-4333-8333-333333333333';

test('CSV formula neutralization prefixes =, +, -, @, and tab-prefixed formulas with an apostrophe', () => {
  assert.equal(neutralizeCsvFormula('=SUM(A1:A10)'), "'=SUM(A1:A10)");
  assert.equal(neutralizeCsvFormula('+1+2'), "'+1+2");
  assert.equal(neutralizeCsvFormula('-2+3'), "'-2+3");
  assert.equal(neutralizeCsvFormula('@HYPERLINK("http://evil")'), '\'@HYPERLINK("http://evil")');
  assert.equal(neutralizeCsvFormula('\t=CMD()'), "'\t=CMD()");
  assert.equal(neutralizeCsvFormula('Morning Run'), 'Morning Run');
});

test('RFC 4180 CSV escaping handles commas, quotes, newlines, and formula cells', () => {
  assert.equal(escapeCsvCell('Read, write', true), '"Read, write"');
  assert.equal(escapeCsvCell('Say "hello"', true), '"Say ""hello"""');
  assert.equal(escapeCsvCell('Line 1\nLine 2', true), '"Line 1\nLine 2"');
  assert.equal(escapeCsvCell('=1+1,test', true), `"'=1+1,test"`);
  assert.equal(escapeCsvCell(42, false), '42');
  assert.equal(escapeCsvCell(true, false), 'true');
  assert.equal(escapeCsvCell(null, true), '');
});

test('buildCsvExport emits RFC 4180 CRLF rows including archived habits and >370-day logs with formula neutralization', () => {
  const habits = [
    {
      id: HABIT_DO_ID,
      title: '=HYPERLINK("https://example.com","Run")',
      description: '',
      category: 'fitness',
      color: '#A83B24',
      icon: 'Flame',
      type: 'number',
      nature: 'do',
      target_value: 5,
      target_unit: '+km',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 0,
      created_at: '2023-01-01T00:00:00.000Z',
    },
    {
      id: HABIT_ARCHIVED_ID,
      title: 'Old "Journal", daily',
      description: '',
      category: 'mindfulness',
      color: '#2A5C43',
      icon: 'Book',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: true,
      order: 1,
      created_at: '2022-05-01T00:00:00.000Z',
    },
  ];
  const logs = [
    {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      habit_id: HABIT_ARCHIVED_ID,
      date: '2023-06-15',
      completed: true,
      value: 1,
      created_at: '2023-06-15T08:00:00.000Z',
      updated_at: '2023-06-15T08:00:00.000Z',
    },
    {
      id: 'aaaa2222-2222-4222-8222-222222222222',
      habit_id: HABIT_DO_ID,
      date: '2024-01-10',
      completed: true,
      value: 5,
      created_at: '2024-01-10T08:00:00.000Z',
      updated_at: '2024-01-10T08:00:00.000Z',
    },
  ];

  const csv = buildCsvExport(habits, logs);
  assert.ok(csv.includes('\r\n'), 'CSV must use CRLF line endings');
  const parsed = parseCsv(csv);
  assert.equal(parsed.headers[0], 'habit_id');
  assert.equal(parsed.rows.length, 2);
  // Sorted by date asc: 2023-06-15 first (archived habit), then 2024-01-10 (formula neutralized)
  assert.equal(parsed.rows[0][1], 'Old "Journal", daily');
  assert.equal(parsed.rows[0][8], 'true'); // archived
  assert.equal(parsed.rows[0][9], '2023-06-15');
  assert.equal(parsed.rows[1][1], `'=HYPERLINK("https://example.com","Run")`);
  assert.equal(parsed.rows[1][7], "'+km");
});

test('parseCsv handles UTF-8 BOM, quoted commas, escaped quotes, and embedded newlines', () => {
  const raw =
    '\uFEFFTask,Date,Status,Quantity\r\n"Morning ""Deep"" Work, Inc.",2026-01-01,completed,1\r\n"Line 1\nLine 2",2026-01-02,missed,0\r\n\r\n';
  const parsed = parseCsv(raw);
  assert.deepEqual(parsed.headers, ['Task', 'Date', 'Status', 'Quantity']);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0][0], 'Morning "Deep" Work, Inc.');
  assert.equal(parsed.rows[1][0], 'Line 1\nLine 2');
});

test('detectCsvColumnMapping detects Zenith, Streaks, and Loop Habit Tracker headers', () => {
  const zenith = detectCsvColumnMapping([
    'habit_id',
    'habit_title',
    'category',
    'date',
    'completed',
    'value',
  ]);
  assert.equal(zenith.title, 'habit_title');
  assert.equal(zenith.date, 'date');
  assert.equal(zenith.completed, 'completed');
  assert.equal(zenith.value, 'value');
  assert.equal(zenith.habitId, 'habit_id');

  const streaks = detectCsvColumnMapping(['Task', 'Entry Date', 'Entry Type', 'Quantity']);
  assert.equal(streaks.title, 'Task');
  assert.equal(streaks.date, 'Entry Date');
  assert.equal(streaks.completed, 'Entry Type');
  assert.equal(streaks.value, 'Quantity');

  const loop = detectCsvColumnMapping(['Habit', 'Date', 'Checkmarks', 'NumRepetitions']);
  assert.equal(loop.title, 'Habit');
  assert.equal(loop.date, 'Date');
  assert.equal(loop.completed, 'Checkmarks');
  assert.equal(loop.value, 'NumRepetitions');
});

test('date and completion flag normalization rejects invalid calendar dates and parses competitor values', () => {
  assert.equal(isValidCalendarDate('2026-02-28'), true);
  assert.equal(isValidCalendarDate('2026-02-29'), false);
  assert.equal(isValidCalendarDate('2024-02-29'), true);
  assert.equal(isValidCalendarDate('2026-13-01'), false);

  assert.equal(normalizeImportedDate('2026-05-09T14:30:00Z'), '2026-05-09');
  assert.equal(normalizeImportedDate('2026/5/9'), '2026-05-09');
  assert.equal(normalizeImportedDate('05/09/2026'), '2026-05-09');
  assert.equal(normalizeImportedDate('2025-02-30'), null);

  assert.equal(parseCompletedFlag('completed'), true);
  assert.equal(parseCompletedFlag('2'), true); // Loop YES_MANUAL
  assert.equal(parseCompletedFlag('missed'), false);
  assert.equal(parseCompletedFlag('3'), false); // Loop SKIP/NO
  assert.equal(parseCompletedFlag('not-a-flag'), null);
});

test('buildJsonBackup and previewJsonImport round-trip quit habits, archived habits, multi-year logs, and streaks', () => {
  const today = new Date();
  const d0 = formatDate(today);
  const d1 = formatDate(new Date(today.getTime() - 1 * 86400_000));
  const d2 = formatDate(new Date(today.getTime() - 2 * 86400_000));

  const habits = [
    {
      id: HABIT_DO_ID,
      title: 'Deep Focus',
      description: '90m block',
      category: 'productivity',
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
      created_at: '2023-01-01T00:00:00.000Z',
    },
    {
      id: HABIT_DONT_ID,
      title: 'No Late Scrolling',
      description:
        'Keep phone out of bedroom [NATURE:DONT] [WEANING:{"enabled":true,"protocol":"linear"}] [REPLACE:11111111-1111-4111-8111-111111111111]',
      category: 'mindfulness',
      color: '#2A5C43',
      icon: 'Moon',
      type: 'boolean',
      nature: 'dont',
      weaning: { enabled: true, protocol: 'linear' },
      replacement_habit_id: HABIT_DO_ID,
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 1,
      created_at: '2023-01-01T00:00:00.000Z',
    },
    {
      id: HABIT_ARCHIVED_ID,
      title: 'Archived Guitar',
      description: '',
      category: 'learning',
      color: '#2F566B',
      icon: 'Music',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: true,
      order: 2,
      created_at: '2022-01-01T00:00:00.000Z',
    },
  ];

  const logs = [d2, d1, d0].map((date, idx) => ({
    id: `bbbb000${idx}-1111-4111-8111-111111111111`,
    habit_id: HABIT_DO_ID,
    date,
    completed: true,
    value: 1,
    created_at: `${date}T09:00:00.000Z`,
    updated_at: `${date}T09:00:00.000Z`,
  }));

  const backup = buildJsonBackup({
    habits,
    logs,
    dayNotes: { [d0]: 'Stay focused today' },
  });

  assert.equal(backup.version, EXPORT_SCHEMA_VERSION);
  assert.equal(backup.habits.length, 3);
  assert.equal(backup.habits[1].description, 'Keep phone out of bedroom');
  assert.equal(backup.habits[1].nature, 'dont');
  assert.deepEqual(backup.habits[1].weaning, { enabled: true, protocol: 'linear' });
  assert.equal(backup.habits[1].replacement_habit_id, HABIT_DO_ID);
  assert.equal(backup.dayNotes[d0], 'Stay focused today');

  // Restore into an empty account
  const res = previewJsonImport(JSON.stringify(backup), [], {});
  assert.equal(res.ok, true);
  assert.equal(res.preview.newHabits.length, 3);
  assert.equal(res.preview.validLogCount, 3);
  assert.equal(res.preview.invalidRows.length, 0);
  assert.equal(res.preview.dayNotesCount, 1);

  const restoredDo = res.preview.habitsToImport.find((h) => h.id === HABIT_DO_ID);
  const restoredDont = res.preview.habitsToImport.find((h) => h.id === HABIT_DONT_ID);
  assert.ok(restoredDo);
  assert.ok(restoredDont);
  assert.equal(restoredDont.replacement_habit_id, HABIT_DO_ID);
  assert.deepEqual(restoredDont.weaning, { enabled: true, protocol: 'linear' });

  const logsMap = Object.fromEntries(
    res.preview.logsToImport.map((l) => [`${l.habit_id}_${l.date}`, l])
  );
  const stats = calculateHabitStats(restoredDo, logsMap);
  assert.equal(stats.currentStreak, 3);
  assert.equal(stats.totalCompletions, 3);
});

test('previewJsonImport rejects unsupported schema version and reports malformed records without crashing', () => {
  const badVersion = previewJsonImport(
    JSON.stringify({ version: 99, habits: [], logs: [] }),
    [],
    {}
  );
  assert.equal(badVersion.ok, false);

  const partial = previewJsonImport(
    JSON.stringify({
      version: 1,
      habits: [
        {
          id: HABIT_DO_ID,
          title: 'Valid Habit',
          category: 'health',
          color: '#A83B24',
          icon: 'Flame',
          type: 'boolean',
          frequency: 'daily',
          target_value: 1,
        },
        { id: 'bad', title: '' }, // invalid: missing title
      ],
      logs: [
        { habit_id: HABIT_DO_ID, date: '2026-04-01', completed: true, value: 1 },
        { habit_id: HABIT_DO_ID, date: '2025-02-30', completed: true, value: 1 }, // invalid calendar date
        {
          habit_id: '99999999-9999-4999-8999-999999999999',
          date: '2026-04-02',
          completed: true,
          value: 1,
        }, // unknown habit
      ],
    }),
    [],
    {}
  );
  assert.equal(partial.ok, true);
  assert.equal(partial.preview.newHabits.length, 1);
  assert.equal(partial.preview.validLogCount, 1);
  assert.equal(partial.preview.invalidRows.length, 3);
});

test('previewCsvImport creates missing habits, matches existing habits, flags malformed rows, and detects duplicates', () => {
  const existingHabits = [
    {
      id: HABIT_DO_ID,
      title: 'Morning Walk',
      description: 'Original desc',
      category: 'fitness',
      color: '#2A5C43',
      icon: 'Footprints',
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
  const existingLogs = {
    [`${HABIT_DO_ID}_2026-05-01`]: {
      id: 'cccc1111-1111-4111-8111-111111111111',
      habit_id: HABIT_DO_ID,
      date: '2026-05-01',
      completed: true,
      value: 1,
      created_at: '2026-05-01T08:00:00.000Z',
      updated_at: '2026-05-01T08:00:00.000Z',
    },
  };

  const csvText = [
    'Task,Entry Date,Entry Type,Quantity',
    'morning walk,2026-05-01,completed,1', // matches existing habit by title + duplicate date
    'Morning Walk,2026-05-02,completed,1', // matches existing habit + new date
    'Read Books,2026-05-01,completed,20', // new habit (number type inferred)
    'Read Books,2026-05-02,completed,30', // new habit second day
    ',2026-05-03,completed,1', // invalid: missing title
    'Read Books,not-a-date,completed,10', // invalid: bad date
  ].join('\n');

  const parsed = parseCsv(csvText);
  const mapping = detectCsvColumnMapping(parsed.headers);
  const res = previewCsvImport(parsed, mapping, existingHabits, existingLogs);

  assert.equal(res.ok, true);
  assert.equal(res.preview.newHabits.length, 1);
  assert.equal(res.preview.newHabits[0].title, 'Read Books');
  assert.equal(res.preview.newHabits[0].type, 'number');
  assert.equal(res.preview.newHabits[0].created_at, '2026-05-01T00:00:00.000Z');
  assert.equal(res.preview.matchedHabits.length, 1);
  assert.equal(res.preview.matchedHabits[0].matchBy, 'title');
  assert.equal(res.preview.validLogCount, 4);
  assert.equal(res.preview.duplicateLogCount, 1);
  assert.equal(res.preview.invalidRows.length, 2);
  // CSV import must not overwrite existing matched habit metadata
  assert.equal(res.preview.habitsToImport.length, 1);
  assert.equal(res.preview.habitsToImport[0].title, 'Read Books');
});

test('planTwoPassHabitImport clears replacement_habit_id in Pass 1 and links only valid owned targets in Pass 2', () => {
  const unknownTargetId = '99999999-9999-4999-8999-999999999999';
  const habits = [
    {
      id: HABIT_DO_ID,
      title: 'Take a walk',
      description: 'Fresh air',
      category: 'health',
      color: '#2A5C43',
      icon: 'Flame',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 0,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    {
      id: HABIT_DONT_ID,
      title: 'No smoking',
      description: 'Quit',
      category: 'health',
      color: '#A83B24',
      icon: 'Flame',
      type: 'boolean',
      nature: 'dont',
      weaning: { enabled: true, protocol: 'exponential' },
      replacement_habit_id: HABIT_DO_ID, // valid cross-habit link in same import batch
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 1,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    {
      id: HABIT_ARCHIVED_ID,
      title: 'Bad link quit habit',
      description: 'Invalid target',
      category: 'health',
      color: '#A83B24',
      icon: 'Flame',
      type: 'boolean',
      nature: 'dont',
      replacement_habit_id: unknownTargetId, // unknown target must not be linked
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 2,
      created_at: '2026-01-01T00:00:00.000Z',
    },
  ];

  const { passOneHabits, passTwoLinks } = planTwoPassHabitImport(habits, new Set());
  assert.equal(passOneHabits.length, 3);
  for (const h of passOneHabits) {
    assert.equal(h.replacement_habit_id, undefined, 'Pass 1 must clear replacement_habit_id');
    assert.equal(
      h.serializedDescriptionPassOne.includes('[REPLACE:'),
      false,
      'Pass 1 description must omit [REPLACE:...]'
    );
  }
  assert.equal(passTwoLinks.length, 1);
  assert.equal(passTwoLinks[0].habitId, HABIT_DONT_ID);
  assert.equal(passTwoLinks[0].replacementHabitId, HABIT_DO_ID);
  assert.ok(passTwoLinks[0].serializedDescriptionPassTwo.includes(`[REPLACE:${HABIT_DO_ID}]`));
});

test('actions.ts preserves bounded dashboard sync window and enforces RLS/auth in exportFullHistoryAction and bulkImportDataAction', () => {
  const dashboardSync = extractExportedFunction(actionsSource, 'getHabitsAndLogsAction');
  assert.ok(dashboardSync.includes('MAX_HISTORY_DAYS'));
  assert.ok(dashboardSync.includes('RECENT_LOG_WINDOW_DAYS'));
  assert.ok(dashboardSync.includes('fetchActiveHabitLogs('));

  const exportFull = extractExportedFunction(actionsSource, 'exportFullHistoryAction');
  assert.ok(exportFull.includes('await requireExpectedAccount(expectedUserId)'));
  assert.ok(exportFull.includes(".eq('user_id', user.id)"));
  assert.ok(exportFull.includes('readLogs<FullLogCursor>('));
  assert.equal(exportFull.includes(".eq('archived', false)"), false);
  assert.equal(exportFull.includes('MAX_HISTORY_DAYS'), false);
  assert.equal(exportFull.includes('RECENT_LOG_WINDOW_DAYS'), false);
  assert.equal(exportFull.includes('370'), false);

  const bulkImport = extractExportedFunction(actionsSource, 'bulkImportDataAction');
  assert.ok(bulkImport.includes('await requireExpectedAccount(expectedUserId)'));
  assert.ok(bulkImport.includes(".eq('user_id', user.id)"));
  assert.ok(bulkImport.includes('planTwoPassHabitImport('));
  assert.ok(bulkImport.includes("onConflict: 'habit_id,date'"));
  assert.equal(
    bulkImport.includes('.delete()'),
    false,
    'bulkImportDataAction must never delete habits'
  );
  assert.ok(
    bulkImport.includes('validateWeeklyTarget: true'),
    'bulkImportDataAction must validate weekly_target via validateHabitFields'
  );
  assert.ok(
    actionsSource.includes(
      "weekly_target: h.frequency === 'weekly' ? (h.weekly_target as number) : null"
    ),
    'buildImportHabitUpdatePayload must persist weekly_target for weekly habits and null otherwise'
  );
  assert.ok(
    /if \(duplicateMode === 'overwrite'\) \{\s*for \(const h of passOneHabits\)/.test(bulkImport),
    'bulkImportDataAction Pass 1b must skip matched habit updates under duplicateMode: skip'
  );
  assert.ok(
    bulkImport.includes("if (duplicateMode === 'skip' && existingIdSet.has(link.habitId))"),
    'bulkImportDataAction Pass 2 must skip matched habit replacement links under duplicateMode: skip'
  );
  assert.ok(
    bulkImport.includes('classifyImportOutcome('),
    'bulkImportDataAction must classify outcome honestly based on batchErrors'
  );
});

test('parseLogStatus distinguishes skipped tokens (skipped, skip, Loop 3) while parseCompletedFlag stays boolean', () => {
  assert.equal(parseLogStatus('skipped'), 'skipped');
  assert.equal(parseLogStatus('SKIP'), 'skipped');
  assert.equal(parseLogStatus('3'), 'skipped'); // Loop Habit Tracker SKIP
  assert.equal(parseLogStatus(3), 'skipped');
  assert.equal(parseLogStatus('completed'), 'completed');
  assert.equal(parseLogStatus('2'), 'completed'); // Loop YES_MANUAL
  assert.equal(parseLogStatus('true'), 'completed');
  assert.equal(parseLogStatus('missed'), 'incomplete');
  assert.equal(parseLogStatus('incomplete'), 'incomplete');
  assert.equal(parseLogStatus('false'), 'incomplete');
  assert.equal(parseLogStatus('not-a-status'), null);
  assert.equal(parseLogStatus(''), null);

  // parseCompletedFlag remains boolean | null for callers like archivedFlag
  assert.equal(parseCompletedFlag('skipped'), false);
  assert.equal(parseCompletedFlag('skip'), false);
  assert.equal(parseCompletedFlag('3'), false);
  assert.equal(parseCompletedFlag('true'), true);
});

test('weekly habits and skipped logs round-trip losslessly through JSON and preserve streaks', () => {
  assert.equal(VALID_HABIT_FREQUENCIES.has('weekly'), true);

  const today = new Date();
  const d0 = formatDate(today);
  const d1 = formatDate(new Date(today.getTime() - 1 * 86400_000));
  const d2 = formatDate(new Date(today.getTime() - 2 * 86400_000));

  const weeklyHabit = {
    id: HABIT_DO_ID,
    title: 'Strength Training',
    description: '3x per week',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Dumbbell',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    target_unit: '',
    frequency: 'weekly',
    custom_days: [],
    weekly_target: 3,
    archived: false,
    order: 0,
    created_at: '2024-01-01T00:00:00.000Z',
  };

  const dailyHabit = {
    id: HABIT_ARCHIVED_ID,
    title: 'Daily Reading',
    description: '',
    category: 'learning',
    color: '#2A5C43',
    icon: 'Book',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    target_unit: '',
    frequency: 'daily',
    custom_days: [],
    archived: false,
    order: 1,
    created_at: '2024-01-01T00:00:00.000Z',
  };

  const logs = [
    {
      id: 'aaaa0001-1111-4111-8111-111111111111',
      habit_id: HABIT_DO_ID,
      date: d0,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: `${d0}T09:00:00.000Z`,
      updated_at: `${d0}T09:00:00.000Z`,
    },
    {
      id: 'bbbb0001-1111-4111-8111-111111111111',
      habit_id: HABIT_ARCHIVED_ID,
      date: d2,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: `${d2}T09:00:00.000Z`,
      updated_at: `${d2}T09:00:00.000Z`,
    },
    {
      id: 'bbbb0002-1111-4111-8111-111111111111',
      habit_id: HABIT_ARCHIVED_ID,
      date: d1,
      completed: true, // intentionally inconsistent to verify normalization
      value: 5,
      status: 'skipped',
      created_at: `${d1}T09:00:00.000Z`,
      updated_at: `${d1}T09:00:00.000Z`,
    },
    {
      id: 'bbbb0003-1111-4111-8111-111111111111',
      habit_id: HABIT_ARCHIVED_ID,
      date: d0,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: `${d0}T09:00:00.000Z`,
      updated_at: `${d0}T09:00:00.000Z`,
    },
  ];

  const originalLogsMap = Object.fromEntries(logs.map((l) => [`${l.habit_id}_${l.date}`, l]));
  const statsBefore = calculateHabitStats(dailyHabit, originalLogsMap);
  assert.equal(statsBefore.currentStreak, 2);

  const backup = buildJsonBackup({ habits: [weeklyHabit, dailyHabit], logs, dayNotes: {} });
  assert.equal(backup.habits[0].frequency, 'weekly');
  assert.equal(backup.habits[0].weekly_target, 3);
  const exportedSkipped = backup.logs.find(
    (l) => l.habit_id === HABIT_ARCHIVED_ID && l.date === d1
  );
  assert.ok(exportedSkipped);
  assert.equal(exportedSkipped.status, 'skipped');
  assert.equal(exportedSkipped.completed, false);
  assert.equal(exportedSkipped.value, 0);

  const restored = previewJsonImport(JSON.stringify(backup), [], {});
  assert.equal(restored.ok, true);
  assert.equal(restored.preview.invalidRows.length, 0);

  const restoredWeekly = restored.preview.habitsToImport.find((h) => h.id === HABIT_DO_ID);
  assert.equal(restoredWeekly?.frequency, 'weekly');
  assert.equal(restoredWeekly?.weekly_target, 3);

  const restoredSkipped = restored.preview.logsToImport.find(
    (l) => l.habit_id === HABIT_ARCHIVED_ID && l.date === d1
  );
  assert.equal(restoredSkipped?.status, 'skipped');
  assert.equal(restoredSkipped?.completed, false);
  assert.equal(restoredSkipped?.value, 0);

  const restoredDaily = restored.preview.habitsToImport.find((h) => h.id === HABIT_ARCHIVED_ID);
  const restoredLogsMap = Object.fromEntries(
    restored.preview.logsToImport.map((l) => [`${l.habit_id}_${l.date}`, l])
  );
  const statsAfter = calculateHabitStats(restoredDaily, restoredLogsMap);
  assert.equal(statsAfter.currentStreak, statsBefore.currentStreak);
  assert.equal(statsAfter.longestStreak, statsBefore.longestStreak);
});

test('validateHabitRecord validates weekly_target bounds and accepts legacy backups omitting weekly_target and status', () => {
  const validWeekly = validateHabitRecord({
    id: HABIT_DO_ID,
    title: 'Swim',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    frequency: 'weekly',
    weekly_target: 4,
    target_value: 1,
  });
  assert.equal(validWeekly.valid, true);
  if (validWeekly.valid) {
    assert.equal(validWeekly.habit.frequency, 'weekly');
    assert.equal(validWeekly.habit.weekly_target, 4);
  }

  for (const badTarget of [undefined, 0, 8, 2.5, 'abc', true]) {
    const invalid = validateHabitRecord({
      id: HABIT_DO_ID,
      title: 'Swim',
      category: 'fitness',
      color: '#A83B24',
      icon: 'Flame',
      type: 'boolean',
      frequency: 'weekly',
      weekly_target: badTarget,
      target_value: 1,
    });
    assert.equal(invalid.valid, false, `Expected weekly_target=${String(badTarget)} to fail`);
  }

  const invalidQuitWeekly = validateHabitRecord({
    id: HABIT_DONT_ID,
    title: 'No Soda',
    category: 'health',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'dont',
    frequency: 'weekly',
    weekly_target: 3,
    target_value: 1,
  });
  assert.equal(invalidQuitWeekly.valid, false);

  // Legacy JSON backup without weekly_target or log status imports cleanly
  const legacyRes = previewJsonImport(
    JSON.stringify({
      version: 1,
      habits: [
        {
          id: HABIT_DO_ID,
          title: 'Legacy Daily',
          category: 'health',
          color: '#A83B24',
          icon: 'Flame',
          type: 'boolean',
          frequency: 'daily',
          target_value: 1,
        },
      ],
      logs: [{ habit_id: HABIT_DO_ID, date: '2026-04-01', completed: true, value: 1 }],
    }),
    [],
    {}
  );
  assert.equal(legacyRes.ok, true);
  assert.equal(legacyRes.preview.invalidRows.length, 0);
  assert.equal(legacyRes.preview.logsToImport[0].status, 'completed');
});

test('CSV export and import round-trip weekly_target and skipped status, including Loop Habit Tracker 3', () => {
  assert.ok(CSV_EXPORT_HEADERS.includes('weekly_target'));
  assert.ok(CSV_EXPORT_HEADERS.includes('status'));

  const today = new Date();
  const d0 = formatDate(today);
  const d1 = formatDate(new Date(today.getTime() - 1 * 86400_000));
  const d2 = formatDate(new Date(today.getTime() - 2 * 86400_000));

  const habits = [
    {
      id: HABIT_DO_ID,
      title: 'Gym Session',
      description: '',
      category: 'fitness',
      color: '#A83B24',
      icon: 'Dumbbell',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'weekly',
      custom_days: [],
      weekly_target: 4,
      archived: false,
      order: 0,
      created_at: '2024-01-01T00:00:00.000Z',
    },
    {
      id: HABIT_ARCHIVED_ID,
      title: 'Evening Walk',
      description: '',
      category: 'health',
      color: '#2A5C43',
      icon: 'Footprints',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 1,
      created_at: '2024-01-01T00:00:00.000Z',
    },
  ];
  const logs = [
    {
      id: 'cccc0001-1111-4111-8111-111111111111',
      habit_id: HABIT_DO_ID,
      date: d0,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: `${d0}T08:00:00.000Z`,
      updated_at: `${d0}T08:00:00.000Z`,
    },
    {
      id: 'dddd0001-1111-4111-8111-111111111111',
      habit_id: HABIT_ARCHIVED_ID,
      date: d2,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: `${d2}T08:00:00.000Z`,
      updated_at: `${d2}T08:00:00.000Z`,
    },
    {
      id: 'dddd0002-1111-4111-8111-111111111111',
      habit_id: HABIT_ARCHIVED_ID,
      date: d1,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: `${d1}T08:00:00.000Z`,
      updated_at: `${d1}T08:00:00.000Z`,
    },
    {
      id: 'dddd0003-1111-4111-8111-111111111111',
      habit_id: HABIT_ARCHIVED_ID,
      date: d0,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: `${d0}T08:00:00.000Z`,
      updated_at: `${d0}T08:00:00.000Z`,
    },
  ];

  const csv = buildCsvExport(habits, logs);
  const parsed = parseCsv(csv);
  assert.ok(parsed.headers.includes('weekly_target'));
  assert.ok(parsed.headers.includes('status'));

  const mapping = detectCsvColumnMapping(parsed.headers);
  assert.equal(mapping.weeklyTarget, 'weekly_target');
  assert.equal(mapping.status, 'status');
  assert.equal(mapping.completed, 'completed');

  const res = previewCsvImport(parsed, mapping, [], {});
  assert.equal(res.ok, true);
  assert.equal(res.preview.invalidRows.length, 0);

  const importedWeekly = res.preview.newHabits.find((h) => h.title === 'Gym Session');
  assert.equal(importedWeekly?.frequency, 'weekly');
  assert.equal(importedWeekly?.weekly_target, 4);

  const importedDaily = res.preview.newHabits.find((h) => h.title === 'Evening Walk');
  const skippedLog = res.preview.logsToImport.find(
    (l) => l.habit_id === importedDaily?.id && l.date === d1
  );
  assert.equal(skippedLog?.status, 'skipped');
  assert.equal(skippedLog?.completed, false);
  assert.equal(skippedLog?.value, 0);

  const csvLogsMap = Object.fromEntries(
    res.preview.logsToImport.map((l) => [`${l.habit_id}_${l.date}`, l])
  );
  const stats = calculateHabitStats(importedDaily, csvLogsMap);
  assert.equal(stats.currentStreak, 2);

  // Loop Habit Tracker CSV with '3' (SKIP) and '2' (YES_MANUAL)
  const loopCsv = [
    'Habit,Date,Checkmarks,NumRepetitions',
    `Meditate,${d2},2,1`,
    `Meditate,${d1},3,0`,
    `Meditate,${d0},2,1`,
  ].join('\n');
  const loopParsed = parseCsv(loopCsv);
  const loopMapping = detectCsvColumnMapping(loopParsed.headers);
  const loopRes = previewCsvImport(loopParsed, loopMapping, [], {});
  assert.equal(loopRes.ok, true);
  assert.equal(loopRes.preview.invalidRows.length, 0);
  const loopSkipped = loopRes.preview.logsToImport.find((l) => l.date === d1);
  assert.equal(loopSkipped?.status, 'skipped');
  assert.equal(loopSkipped?.completed, false);
  assert.equal(loopSkipped?.value, 0);
  const loopLogsMap = Object.fromEntries(
    loopRes.preview.logsToImport.map((l) => [`${l.habit_id}_${l.date}`, l])
  );
  assert.equal(calculateHabitStats(loopRes.preview.newHabits[0], loopLogsMap).currentStreak, 2);
});

test('previewCsvImport preserves Loop 3, skip, and skipped tokens without a status column and defaults missing weekly_target to 1', () => {
  const csvText = [
    'Habit,Date,Checkmarks,NumRepetitions,Frequency,Nature',
    'Yoga,2026-06-01,2,1,weekly,do', // Loop YES_MANUAL + weekly without weekly_target -> defaults to 1
    'Yoga,2026-06-02,3,5,weekly,do', // Loop SKIP -> status: skipped, completed: false, value: 0
    'Yoga,2026-06-03,skip,1,weekly,do',
    'Yoga,2026-06-04,skipped,1,weekly,do',
    'No Sugar,2026-06-01,2,1,weekly,dont', // invalid: weekly quit habit rejected
  ].join('\n');

  const parsed = parseCsv(csvText);
  const mapping = detectCsvColumnMapping(parsed.headers);
  assert.equal(mapping.status, null);
  assert.equal(mapping.completed, 'Checkmarks');

  const res = previewCsvImport(parsed, mapping, [], {});
  assert.equal(res.ok, true);
  assert.equal(res.preview.newHabits.length, 1);
  assert.equal(res.preview.newHabits[0].title, 'Yoga');
  assert.equal(res.preview.newHabits[0].frequency, 'weekly');
  assert.equal(res.preview.newHabits[0].weekly_target, 1);
  assert.equal(res.preview.invalidRows.length, 1);

  const byDate = new Map(res.preview.logsToImport.map((l) => [l.date, l]));
  assert.equal(byDate.get('2026-06-01')?.status, 'completed');
  assert.equal(byDate.get('2026-06-01')?.completed, true);
  assert.equal(byDate.get('2026-06-01')?.value, 1);

  for (const skippedDate of ['2026-06-02', '2026-06-03', '2026-06-04']) {
    const log = byDate.get(skippedDate);
    assert.ok(log, `Expected log for ${skippedDate}`);
    assert.equal(log.status, 'skipped');
    assert.equal(log.completed, false);
    assert.equal(log.value, 0);
  }
});

test('classifyImportOutcome and ImportDataModal report honest batch error states and protect matched habits on skip', () => {
  assert.deepEqual(
    classifyImportOutcome(
      { habitsCreated: 2, habitsUpdated: 0, logsImported: 10, dayNotesImported: 1 },
      []
    ),
    { success: true, status: 'completed' }
  );
  assert.deepEqual(
    classifyImportOutcome(
      { habitsCreated: 1, habitsUpdated: 0, logsImported: 0, dayNotesImported: 0 },
      ['Log batch 1 failed (500 rows).']
    ),
    { success: false, status: 'partial' }
  );
  assert.deepEqual(
    classifyImportOutcome(
      { habitsCreated: 0, habitsUpdated: 0, logsImported: 0, dayNotesImported: 0 },
      ['Habit insert batch 1 failed (2 habits).']
    ),
    { success: false, status: 'failed' }
  );

  // Store local import skips matched habits under duplicateMode: 'skip'
  assert.ok(
    /if \(payload\.duplicateMode === 'skip'\) \{\s*continue;\s*\}/.test(storeSource),
    'applyImportedData must leave matched habits unchanged under duplicateMode: skip'
  );

  // ImportDataModal gates green completion banner on zero batchErrors and renders partial/failed states
  assert.ok(
    importModalSource.includes("outcome.status === 'completed' && outcome.batchErrors.length === 0")
  );
  assert.ok(importModalSource.includes("outcome.status === 'partial'"));
  assert.ok(importModalSource.includes('Import completed with errors'));
  assert.ok(importModalSource.includes('Import failed'));
  assert.ok(importModalSource.includes("field: 'weeklyTarget'"));
  assert.ok(importModalSource.includes("field: 'status'"));
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeTestUuid(n) {
  const hex = n.toString(16).padStart(12, '0');
  return `11111111-1111-4111-8111-${hex}`;
}

function makeTestHabit(id, overrides = {}) {
  return {
    id,
    title: `Habit ${id.slice(-4)}`,
    description: '',
    category: 'health',
    color: '#2A5C43',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    target_unit: '',
    frequency: 'daily',
    custom_days: [],
    archived: false,
    order: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createMockImportSupabase({
  existingHabitIds = [],
  delayMs = 5,
  failInsertBatchIndices = new Set(),
  failUpdateHabitIds = new Set(),
  failLogBatchIndices = new Set(),
  failNoteBatchIndices = new Set(),
  skipLogCount = 0,
} = {}) {
  let inFlight = 0;
  let maxInFlight = 0;
  let insertBatchSeq = 0;
  let logBatchSeq = 0;
  let noteBatchSeq = 0;

  const stats = {
    get maxInFlight() {
      return maxInFlight;
    },
    events: [],
    insertCalls: [],
    updateCalls: [],
    passTwoUpdateCalls: [],
    logUpsertCalls: [],
    noteUpsertCalls: [],
  };

  async function track(label, fn, customDelayMs = delayMs) {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    stats.events.push({ type: 'start', label, inFlight });
    try {
      await delay(customDelayMs);
      return await fn();
    } finally {
      inFlight--;
      stats.events.push({ type: 'end', label, inFlight });
    }
  }

  const client = {
    from(table) {
      if (table === 'habits') {
        return {
          select() {
            return {
              eq() {
                return track(
                  'habits.select',
                  async () => ({
                    data: existingHabitIds.map((id) => ({ id })),
                    error: null,
                  }),
                  1
                );
              },
            };
          },
          insert(rows) {
            const batchIndex = insertBatchSeq++;
            stats.insertCalls.push(rows);
            // Make earlier batches slower to verify deterministic ordering
            const customDelay = batchIndex === 0 ? delayMs * 3 : delayMs;
            return track(
              'habits.insert',
              async () => {
                if (failInsertBatchIndices.has(batchIndex)) {
                  return { error: { message: 'insert failed' } };
                }
                return { error: null };
              },
              customDelay
            );
          },
          update(payload) {
            const filters = {};
            const builder = {
              eq(col, val) {
                filters[col] = val;
                return builder;
              },
              then(resolve, reject) {
                const isPassTwo =
                  Object.prototype.hasOwnProperty.call(payload, 'replacement_habit_id') &&
                  payload.replacement_habit_id !== null;
                const label = isPassTwo ? 'habits.update.pass2' : 'habits.update.pass1b';
                const record = { payload, filters };
                if (isPassTwo) {
                  stats.passTwoUpdateCalls.push(record);
                } else {
                  stats.updateCalls.push(record);
                }
                return track(label, async () => {
                  if (!isPassTwo && failUpdateHabitIds.has(filters.id)) {
                    return { error: { message: 'update failed' } };
                  }
                  return { error: null };
                }).then(resolve, reject);
              },
            };
            return builder;
          },
        };
      }

      if (table === 'habit_logs') {
        return {
          upsert(chunk, opts) {
            const batchIndex = logBatchSeq++;
            stats.logUpsertCalls.push({ chunk, opts });
            const customDelay = batchIndex === 0 ? delayMs * 3 : delayMs;
            return {
              select() {
                return track(
                  'habit_logs.upsert',
                  async () => {
                    if (failLogBatchIndices.has(batchIndex)) {
                      return { data: null, error: { message: 'log upsert failed' } };
                    }
                    const written = Math.max(0, chunk.length - skipLogCount);
                    return {
                      data: Array.from({ length: written }, (_, i) => ({ id: `log-${i}` })),
                      error: null,
                    };
                  },
                  customDelay
                );
              },
            };
          },
        };
      }

      if (table === 'day_notes') {
        return {
          upsert(chunk, opts) {
            const batchIndex = noteBatchSeq++;
            stats.noteUpsertCalls.push({ chunk, opts });
            const customDelay = batchIndex === 0 ? delayMs * 3 : delayMs;
            return track(
              'day_notes.upsert',
              async () => {
                if (failNoteBatchIndices.has(batchIndex)) {
                  return { error: { message: 'note upsert failed' } };
                }
                return { error: null };
              },
              customDelay
            );
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return { client, stats };
}

test('runWithConcurrency enforces max active workers, preserves input order, and handles edge cases', async () => {
  assert.deepEqual(await runWithConcurrency([], 8, async () => 'unused'), []);

  // Limit <= 0 clamps to 1 (serial)
  let serialActive = 0;
  let serialMax = 0;
  const serialResults = await runWithConcurrency([1, 2, 3], 0, async (n) => {
    serialActive++;
    serialMax = Math.max(serialMax, serialActive);
    await delay(2);
    serialActive--;
    return n * 10;
  });
  assert.equal(serialMax, 1);
  assert.deepEqual(serialResults, [10, 20, 30]);

  // Bounded parallelism with reversed completion times still preserves input order
  const items = Array.from({ length: 16 }, (_, i) => i);
  let active = 0;
  let maxActive = 0;
  const results = await runWithConcurrency(items, 4, async (item, index) => {
    assert.equal(item, index);
    active++;
    maxActive = Math.max(maxActive, active);
    await delay((16 - index) % 5);
    active--;
    return `item-${index}`;
  });
  assert.equal(active, 0);
  assert.equal(maxActive, 4);
  assert.deepEqual(
    results,
    items.map((i) => `item-${i}`)
  );

  // Limit larger than items.length only spawns items.length workers
  let smallActive = 0;
  let smallMax = 0;
  const smallResults = await runWithConcurrency(['a', 'b', 'c'], 8, async (v) => {
    smallActive++;
    smallMax = Math.max(smallMax, smallActive);
    await delay(5);
    smallActive--;
    return v.toUpperCase();
  });
  assert.equal(smallMax, 3);
  assert.deepEqual(smallResults, ['A', 'B', 'C']);
});

test('runWithConcurrency isolates partial failure outcomes and preserves original indices', async () => {
  const items = [0, 1, 2, 3, 4, 5, 6, 7];
  const failing = new Set([2, 6]);
  const outcomes = await runWithConcurrency(items, 3, async (item) => {
    await delay(item % 2 === 0 ? 6 : 1);
    if (failing.has(item)) {
      return { ok: false, error: `failed-${item}` };
    }
    return { ok: true, value: item * 2 };
  });

  assert.equal(outcomes.length, items.length);
  for (const item of items) {
    if (failing.has(item)) {
      assert.deepEqual(outcomes[item], { ok: false, error: `failed-${item}` });
    } else {
      assert.deepEqual(outcomes[item], { ok: true, value: item * 2 });
    }
  }
});

test('bulkImportDataAction runs independent writes with bounded concurrency (<= 8) while preserving two-pass order', async () => {
  const userId = makeTestUuid(9999);
  const existingIds = Array.from({ length: 12 }, (_, i) => makeTestUuid(i + 1));
  const newIds = Array.from({ length: 60 }, (_, i) => makeTestUuid(100 + i));

  // Build 12 existing habits + 60 new habits, with 10 quit habits linking to new/existing do habits
  const habits = [
    ...existingIds.map((id, i) => makeTestHabit(id, { title: `Existing ${i}` })),
    ...newIds.map((id, i) =>
      i < 10
        ? makeTestHabit(id, {
            title: `Quit ${i}`,
            nature: 'dont',
            replacement_habit_id: i % 2 === 0 ? existingIds[0] : newIds[55],
          })
        : makeTestHabit(id, { title: `New ${i}` })
    ),
  ];

  // 1,200 valid logs (3 batches of 500/500/200)
  const logs = Array.from({ length: 1200 }, (_, i) => {
    const habitId = newIds[i % newIds.length];
    const dayOffset = Math.floor(i / newIds.length);
    const d = new Date(Date.UTC(2026, 0, 1 + dayOffset));
    const dateStr = d.toISOString().slice(0, 10);
    return {
      id: makeTestUuid(10_000 + i),
      habit_id: habitId,
      date: dateStr,
      value: 1,
      completed: true,
    };
  });

  // 120 active day notes (3 batches of 50/50/20)
  const today = new Date();
  const dayNotes = {};
  for (let i = 0; i < 120; i++) {
    const d = new Date(today.getTime() + i * 86_400_000);
    dayNotes[formatDate(d)] = `Note ${i}`;
  }

  const { client, stats } = createMockImportSupabase({
    existingHabitIds: existingIds,
    delayMs: 6,
  });

  globalThis.__mockBulkImportAuth = { supabase: client, user: { id: userId } };
  try {
    const result = await bulkImportDataAction(
      { habits, logs, dayNotes, duplicateMode: 'overwrite' },
      userId
    );

    assert.equal(result.success, true);
    assert.equal(result.habitsCreated, 60);
    assert.equal(result.habitsUpdated, 12);
    assert.equal(result.logsImported, 1200);
    assert.equal(result.logsSkipped, 0);
    assert.equal(result.dayNotesImported, 120);
    assert.deepEqual(result.batchErrors, []);

    // Bounded parallelism: ran concurrently (> 1) and never exceeded IMPORT_CONCURRENCY (8)
    assert.ok(
      stats.maxInFlight > 1,
      `Expected parallel execution, got maxInFlight=${stats.maxInFlight}`
    );
    assert.ok(
      stats.maxInFlight <= 8,
      `Expected concurrency <= 8, got maxInFlight=${stats.maxInFlight}`
    );

    // Phase ordering: every Pass 1 write must finish before any Pass 2 or habit_logs write starts
    const lastPassOneEnd = stats.events.reduce(
      (maxIdx, ev, idx) =>
        ev.type === 'end' && (ev.label === 'habits.insert' || ev.label === 'habits.update.pass1b')
          ? idx
          : maxIdx,
      -1
    );
    const firstPassTwoStart = stats.events.findIndex(
      (ev) => ev.type === 'start' && ev.label === 'habits.update.pass2'
    );
    const firstLogStart = stats.events.findIndex(
      (ev) => ev.type === 'start' && ev.label === 'habit_logs.upsert'
    );
    assert.ok(lastPassOneEnd < firstPassTwoStart, 'Pass 1 must finish before Pass 2 starts');
    assert.ok(lastPassOneEnd < firstLogStart, 'Pass 1 must finish before habit_logs upserts start');

    // Logs and day_notes overlap concurrently
    const firstNoteStart = stats.events.findIndex(
      (ev) => ev.type === 'start' && ev.label === 'day_notes.upsert'
    );
    const lastLogEnd = stats.events.reduce(
      (maxIdx, ev, idx) => (ev.type === 'end' && ev.label === 'habit_logs.upsert' ? idx : maxIdx),
      -1
    );
    assert.ok(firstNoteStart < lastLogEnd, 'day_notes upserts should overlap with habit_logs');

    // Every habits update must scope to user_id
    for (const call of [...stats.updateCalls, ...stats.passTwoUpdateCalls]) {
      assert.equal(call.filters.user_id, userId);
    }
  } finally {
    delete globalThis.__mockBulkImportAuth;
  }
});

test('bulkImportDataAction deduplicates duplicate habit IDs in toUpdate and passTwoLinks with last-write-wins', async () => {
  const userId = makeTestUuid(8888);
  const existingQuitId = makeTestUuid(500);
  const replacementA = makeTestUuid(501);
  const replacementB = makeTestUuid(502);

  const habits = [
    makeTestHabit(existingQuitId, {
      title: 'Old Title',
      nature: 'dont',
      replacement_habit_id: replacementA,
    }),
    makeTestHabit(existingQuitId, {
      title: 'Latest Title',
      nature: 'dont',
      replacement_habit_id: replacementB,
    }),
  ];

  const { client, stats } = createMockImportSupabase({
    existingHabitIds: [existingQuitId, replacementA, replacementB],
    delayMs: 2,
  });

  globalThis.__mockBulkImportAuth = { supabase: client, user: { id: userId } };
  try {
    const result = await bulkImportDataAction(
      { habits, logs: [], duplicateMode: 'overwrite' },
      userId
    );

    assert.equal(result.success, true);
    assert.equal(result.habitsUpdated, 1);
    assert.equal(stats.updateCalls.length, 1);
    assert.equal(stats.updateCalls[0].payload.title, 'Latest Title');
    assert.equal(stats.passTwoUpdateCalls.length, 1);
    assert.equal(stats.passTwoUpdateCalls[0].payload.replacement_habit_id, replacementB);
  } finally {
    delete globalThis.__mockBulkImportAuth;
  }
});

test('bulkImportDataAction isolates partial failures, keeps failed Pass 1a IDs out of ownedHabitIds, and preserves deterministic error order', async () => {
  const userId = makeTestUuid(7777);
  const existingFailId = makeTestUuid(600);
  const existingOkId = makeTestUuid(601);
  const batch1NewIds = Array.from({ length: 50 }, (_, i) => makeTestUuid(700 + i));
  const batch2NewIds = Array.from({ length: 10 }, (_, i) => makeTestUuid(800 + i));

  const habits = [
    ...batch1NewIds.map((id, i) => makeTestHabit(id, { title: `Batch1 ${i}` })),
    ...batch2NewIds.map((id, i) => makeTestHabit(id, { title: `Batch2 ${i}` })),
    makeTestHabit(existingFailId, {
      title: 'Existing Fail Habit',
      nature: 'dont',
      replacement_habit_id: batch1NewIds[0], // points to failed batch 1 habit -> must be skipped in Pass 2
    }),
    makeTestHabit(existingOkId, {
      title: 'Existing OK Habit',
      nature: 'dont',
      replacement_habit_id: batch2NewIds[0], // points to succeeded batch 2 habit -> must run in Pass 2
    }),
  ];

  const logs = [
    // Log for failed batch 1 habit -> must be skipped because ID was not added to ownedHabitIds
    {
      id: makeTestUuid(20_000),
      habit_id: batch1NewIds[0],
      date: '2026-01-01',
      value: 1,
      completed: true,
    },
    // 505 logs for succeeded batch 2 habit -> 2 log batches (500 + 5); batch 1 fails, batch 2 succeeds
    ...Array.from({ length: 505 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 0, 1 + i));
      return {
        id: makeTestUuid(20_100 + i),
        habit_id: batch2NewIds[0],
        date: d.toISOString().slice(0, 10),
        value: 1,
        completed: true,
      };
    }),
  ];

  const today = new Date();
  const dayNotes = {};
  for (let i = 0; i < 60; i++) {
    const d = new Date(today.getTime() + i * 86_400_000);
    dayNotes[formatDate(d)] = `Active Note ${i}`;
  }

  const { client, stats } = createMockImportSupabase({
    existingHabitIds: [existingFailId, existingOkId],
    delayMs: 3,
    failInsertBatchIndices: new Set([0]), // batch 1 fails (50 habits)
    failUpdateHabitIds: new Set([existingFailId]),
    failLogBatchIndices: new Set([0]), // log batch 1 fails (500 rows)
    failNoteBatchIndices: new Set([0]), // note batch 1 fails (50 notes)
  });

  globalThis.__mockBulkImportAuth = { supabase: client, user: { id: userId } };
  try {
    const result = await bulkImportDataAction(
      { habits, logs, dayNotes, duplicateMode: 'overwrite' },
      userId
    );

    assert.equal(result.success, false);
    assert.equal(result.status, 'partial');
    assert.equal(result.habitsCreated, 10);
    assert.equal(result.habitsUpdated, 1);
    assert.equal(result.logsImported, 5);
    assert.equal(result.logsSkipped, 1);
    assert.equal(result.dayNotesImported, 10);

    // Only the Pass 2 link targeting succeeded batch 2 should have been attempted
    assert.equal(stats.passTwoUpdateCalls.length, 1);
    assert.equal(stats.passTwoUpdateCalls[0].filters.id, existingOkId);
    assert.equal(stats.passTwoUpdateCalls[0].payload.replacement_habit_id, batch2NewIds[0]);

    // Deterministic input-order error aggregation even though batch 0 had longer delay
    assert.deepEqual(result.batchErrors, [
      'Habit insert batch 1 failed (50 habits).',
      'Failed to update existing habit "Existing Fail Habit".',
      'Log batch 1 failed (500 rows).',
      'Day notes batch 1 failed.',
    ]);
  } finally {
    delete globalThis.__mockBulkImportAuth;
  }
});
