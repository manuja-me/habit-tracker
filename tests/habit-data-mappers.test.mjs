import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const HABIT_WEEKLY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const HABIT_QUIT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORPHAN_HABIT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

globalThis.__habitDataMapperTestState = {
  requireAuthImpl: async () => {
    throw new Error('requireAuth mock not configured');
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../supabase/server') {
      return {
        url: 'data:text/javascript,export const createServerSupabaseClient = async () => null;',
        shortCircuit: true,
      };
    }
    if (specifier === './auth' && context.parentURL?.endsWith('/src/lib/server/actions.ts')) {
      return {
        url: 'data:text/javascript,export const requireAuth = (...a) => globalThis.__habitDataMapperTestState.requireAuthImpl(...a);',
        shortCircuit: true,
      };
    }
    if (specifier.startsWith('@/')) {
      return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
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
  buildHabitDashboardPayload,
  filterOrphanDbLogs,
  mapActiveDayNotesToRecord,
  mapDbHabitRow,
  mapDbLogRow,
  mapDbLogsToRecord,
} = await import('../src/lib/server/habit-data.ts');
const { exportFullHistoryAction } = await import('../src/lib/server/actions.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');

function extractExportedFunction(source, fnName) {
  const start = source.indexOf(`export async function ${fnName}`);
  assert.notEqual(start, -1, `Expected exported function ${fnName}`);
  const rest = source.slice(start + 1);
  const nextExport = rest.search(/\nexport (?:async )?function /);
  return nextExport === -1 ? source.slice(start) : source.slice(start, start + 1 + nextExport);
}

function createExportMockSupabase({ habits, logs, notes }) {
  return {
    from(table) {
      const builder = {
        select() {
          return builder;
        },
        eq() {
          return builder;
        },
        gt() {
          return builder;
        },
        or() {
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        then(resolve, reject) {
          const data =
            table === 'habits'
              ? habits
              : table === 'habit_logs'
                ? logs
                : table === 'day_notes'
                  ? notes
                  : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

test('mapDbHabitRow preserves weekly_target, parses quit metadata, and applies defaults', () => {
  const weeklyHabit = mapDbHabitRow({
    id: HABIT_WEEKLY_ID,
    user_id: USER_ID,
    title: 'Strength Training',
    description: 'Lift weights',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Dumbbell',
    type: 'number',
    target_value: 3,
    target_unit: 'sets',
    frequency: 'weekly',
    custom_days: null,
    weekly_target: 4,
    replacement_habit_id: null,
    archived: false,
    sort_order: 2,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-05T00:00:00.000Z',
  });

  assert.deepEqual(weeklyHabit, {
    id: HABIT_WEEKLY_ID,
    title: 'Strength Training',
    description: 'Lift weights',
    category: 'fitness',
    time_of_day: 'anytime',
    color: '#A83B24',
    icon: 'Dumbbell',
    type: 'number',
    nature: 'do',
    weaning: undefined,
    replacement_habit_id: undefined,
    target_value: 3,
    target_unit: 'sets',
    frequency: 'weekly',
    custom_days: [],
    weekly_target: 4,
    archived: false,
    order: 2,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-05T00:00:00.000Z',
  });

  const morningHabit = mapDbHabitRow({
    id: HABIT_WEEKLY_ID,
    user_id: USER_ID,
    title: 'Morning Stretch',
    description: '',
    category: 'health',
    time_of_day: 'morning',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    target_value: 1,
    target_unit: '',
    frequency: 'daily',
    custom_days: [],
    weekly_target: null,
    replacement_habit_id: null,
    archived: false,
    sort_order: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: null,
  });
  assert.equal(morningHabit.time_of_day, 'morning');

  const quitHabit = mapDbHabitRow({
    id: HABIT_QUIT_ID,
    user_id: USER_ID,
    title: 'No Late Snacking',
    description: `Avoid snacks after 9pm [NATURE:DONT] [REPLACE:${HABIT_WEEKLY_ID}]`,
    category: 'health',
    color: '#6E7F5E',
    icon: 'Flame',
    type: 'boolean',
    target_value: 0,
    target_unit: null,
    frequency: 'daily',
    custom_days: [1, 3, 5],
    weekly_target: null,
    replacement_habit_id: null,
    archived: true,
    sort_order: null,
    created_at: '2026-01-02T00:00:00.000Z',
    updated_at: null,
  });

  assert.equal(quitHabit.description, 'Avoid snacks after 9pm');
  assert.equal(quitHabit.nature, 'dont');
  assert.deepEqual(quitHabit.weaning, { enabled: true, protocol: 'exponential' });
  assert.equal(quitHabit.replacement_habit_id, HABIT_WEEKLY_ID);
  assert.equal(quitHabit.target_value, 1);
  assert.equal(quitHabit.target_unit, '');
  assert.deepEqual(quitHabit.custom_days, [1, 3, 5]);
  assert.equal(quitHabit.weekly_target, undefined);
  assert.equal(quitHabit.archived, true);
  assert.equal(quitHabit.order, 0);
  assert.equal(quitHabit.updated_at, undefined);
});

test('mapDbLogRow and mapDbLogsToRecord normalize skipped, completed, and incomplete logs', () => {
  const skippedRow = {
    id: '10000000-0000-4000-8000-000000000001',
    habit_id: HABIT_WEEKLY_ID,
    date: '2026-12-20',
    completed: true,
    value: 9,
    status: 'skipped',
    created_at: '2026-12-20T08:00:00.000Z',
    updated_at: '2026-12-20T09:00:00.000Z',
  };
  const completedRow = {
    id: '10000000-0000-4000-8000-000000000002',
    habit_id: HABIT_WEEKLY_ID,
    date: '2026-12-21',
    completed: true,
    value: 3,
    status: null,
    created_at: '2026-12-21T08:00:00.000Z',
    updated_at: '2026-12-21T09:00:00.000Z',
  };
  const incompleteRow = {
    id: '10000000-0000-4000-8000-000000000003',
    habit_id: HABIT_QUIT_ID,
    date: '2026-12-21',
    completed: false,
    value: Number.NaN,
    status: undefined,
    created_at: '2026-12-21T08:00:00.000Z',
    updated_at: '2026-12-21T09:00:00.000Z',
  };

  assert.deepEqual(mapDbLogRow(skippedRow), {
    id: skippedRow.id,
    habit_id: HABIT_WEEKLY_ID,
    date: '2026-12-20',
    completed: false,
    value: 0,
    status: 'skipped',
    created_at: skippedRow.created_at,
    updated_at: skippedRow.updated_at,
  });

  assert.deepEqual(mapDbLogRow(completedRow), {
    id: completedRow.id,
    habit_id: HABIT_WEEKLY_ID,
    date: '2026-12-21',
    completed: true,
    value: 3,
    status: 'completed',
    created_at: completedRow.created_at,
    updated_at: completedRow.updated_at,
  });

  assert.deepEqual(mapDbLogRow(incompleteRow), {
    id: incompleteRow.id,
    habit_id: HABIT_QUIT_ID,
    date: '2026-12-21',
    completed: false,
    value: 0,
    status: 'incomplete',
    created_at: incompleteRow.created_at,
    updated_at: incompleteRow.updated_at,
  });

  const record = mapDbLogsToRecord([skippedRow, completedRow, incompleteRow]);
  assert.deepEqual(record[`${HABIT_WEEKLY_ID}_2026-12-20`], mapDbLogRow(skippedRow));
  assert.deepEqual(record[`${HABIT_WEEKLY_ID}_2026-12-21`], mapDbLogRow(completedRow));
  assert.deepEqual(record[`${HABIT_QUIT_ID}_2026-12-21`], mapDbLogRow(incompleteRow));
});

test('filterOrphanDbLogs removes logs for unknown habits and handles nullish inputs', () => {
  const habits = [{ id: HABIT_WEEKLY_ID }];
  const logs = [
    { id: '1', habit_id: HABIT_WEEKLY_ID },
    { id: '2', habit_id: ORPHAN_HABIT_ID },
  ];

  assert.deepEqual(filterOrphanDbLogs(logs, habits), [{ id: '1', habit_id: HABIT_WEEKLY_ID }]);
  assert.deepEqual(filterOrphanDbLogs(null, habits), []);
  assert.deepEqual(filterOrphanDbLogs(logs, null), []);
});

test('mapActiveDayNotesToRecord filters blank and expired notes', () => {
  const now = new Date('2026-12-28T12:00:00.000Z');
  const activeNotes = mapActiveDayNotesToRecord(
    [
      {
        date: '2026-12-28',
        content: 'Active today note',
        created_at: '2026-12-28T08:00:00.000Z',
        updated_at: '2026-12-28T09:00:00.000Z',
      },
      {
        date: '2026-12-27',
        content: '   ',
        created_at: '2026-12-27T08:00:00.000Z',
        updated_at: '2026-12-27T09:00:00.000Z',
      },
      {
        date: '2026-08-01',
        content: 'Expired old note',
        created_at: '2026-08-01T08:00:00.000Z',
        updated_at: '2026-08-01T09:00:00.000Z',
      },
    ],
    now
  );

  assert.deepEqual(activeNotes, { '2026-12-28': 'Active today note' });
  assert.deepEqual(mapActiveDayNotesToRecord(null, now), {});
});

test('buildHabitDashboardPayload uses shared mappers while preserving lastActiveAt and syncedAt', () => {
  const now = new Date('2026-12-28T12:00:00.000Z');
  const payload = buildHabitDashboardPayload({
    habitsRows: [
      {
        id: HABIT_WEEKLY_ID,
        user_id: USER_ID,
        title: 'Run',
        description: null,
        category: 'fitness',
        color: '#A83B24',
        icon: 'Flame',
        type: 'boolean',
        target_value: 1,
        target_unit: null,
        frequency: 'weekly',
        custom_days: [],
        weekly_target: 5,
        archived: false,
        sort_order: 0,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-10T00:00:00.000Z',
      },
    ],
    logsRows: [
      {
        id: 'log-1',
        habit_id: HABIT_WEEKLY_ID,
        date: '2026-12-28',
        completed: true,
        value: 4,
        status: 'skipped',
        created_at: '2026-12-28T09:00:00.000Z',
        updated_at: '2026-12-28T13:00:00.000Z',
      },
      {
        id: 'log-orphan',
        habit_id: ORPHAN_HABIT_ID,
        date: '2026-12-28',
        completed: true,
        value: 1,
        status: 'completed',
        created_at: '2026-12-28T09:00:00.000Z',
        updated_at: '2026-12-28T15:00:00.000Z',
      },
    ],
    notesRows: [
      {
        date: '2026-12-28',
        content: 'Keep going',
        created_at: '2026-12-28T08:00:00.000Z',
        updated_at: '2026-12-28T10:00:00.000Z',
      },
      {
        date: '2026-08-01',
        content: 'Expired but recently touched',
        created_at: '2026-08-01T08:00:00.000Z',
        updated_at: '2026-12-28T14:00:00.000Z',
      },
    ],
    profileRow: {
      last_seen_at: '2026-12-27T00:00:00.000Z',
      updated_at: '2026-12-27T00:00:00.000Z',
    },
    now,
  });

  assert.equal(payload.habits.length, 1);
  assert.equal(payload.habits[0].weekly_target, 5);
  assert.deepEqual(Object.keys(payload.logs), [`${HABIT_WEEKLY_ID}_2026-12-28`]);
  assert.equal(payload.logs[`${HABIT_WEEKLY_ID}_2026-12-28`].status, 'skipped');
  assert.equal(payload.logs[`${HABIT_WEEKLY_ID}_2026-12-28`].completed, false);
  assert.equal(payload.logs[`${HABIT_WEEKLY_ID}_2026-12-28`].value, 0);
  assert.deepEqual(payload.dayNotes, { '2026-12-28': 'Keep going' });
  assert.equal(payload.lastActiveAt, '2026-12-28T14:00:00.000Z');
  assert.equal(payload.syncedAt, '2026-12-28T13:00:00.000Z');
});

test('exportFullHistoryAction preserves weekly_target, skipped log status, orphan filtering, and expired note filtering', async () => {
  const today = getTodayDateString();
  const nowIso = new Date().toISOString();

  const dbHabits = [
    {
      id: HABIT_WEEKLY_ID,
      user_id: USER_ID,
      title: 'Weekly Swim',
      description: 'Pool laps',
      category: 'fitness',
      color: '#2B6CB0',
      icon: 'Waves',
      type: 'number',
      target_value: 20,
      target_unit: 'laps',
      frequency: 'weekly',
      custom_days: [],
      weekly_target: 3,
      replacement_habit_id: null,
      archived: false,
      sort_order: 0,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: nowIso,
    },
  ];
  const dbLogs = [
    {
      id: '20000000-0000-4000-8000-000000000001',
      habit_id: HABIT_WEEKLY_ID,
      date: today,
      completed: true,
      value: 15,
      status: 'skipped',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: '20000000-0000-4000-8000-000000000002',
      habit_id: ORPHAN_HABIT_ID,
      date: today,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];
  const dbNotes = [
    {
      date: today,
      content: 'Active planner note',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      date: '2020-01-01',
      content: 'Expired planner note',
      created_at: '2020-01-01T08:00:00.000Z',
      updated_at: '2020-01-01T08:00:00.000Z',
    },
    {
      date: '2099-01-01',
      content: '   ',
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  globalThis.__habitDataMapperTestState.requireAuthImpl = async () => ({
    supabase: createExportMockSupabase({ habits: dbHabits, logs: dbLogs, notes: dbNotes }),
    user: {
      id: USER_ID,
      email: 'alex@example.com',
      displayName: 'Alex',
      avatarUrl: null,
      provider: 'email',
    },
  });

  const exported = await exportFullHistoryAction(USER_ID);
  assert.equal(exported.success, true);
  assert.equal(exported.isConfigured, true);
  assert.equal(
    Array.isArray(exported.logs),
    true,
    'exportFullHistoryAction must return HabitLog[]'
  );

  assert.equal(exported.habits?.length, 1);
  assert.equal(exported.habits?.[0].weekly_target, 3);

  assert.equal(exported.logs?.length, 1, 'orphan logs must be filtered out');
  assert.deepEqual(exported.logs?.[0], {
    id: '20000000-0000-4000-8000-000000000001',
    habit_id: HABIT_WEEKLY_ID,
    date: today,
    completed: false,
    value: 0,
    status: 'skipped',
    created_at: nowIso,
    updated_at: nowIso,
  });

  assert.deepEqual(exported.dayNotes, { [today]: 'Active planner note' });

  const dashboard = buildHabitDashboardPayload({
    habitsRows: dbHabits,
    logsRows: dbLogs,
    notesRows: dbNotes,
    profileRow: null,
    now: new Date(),
  });
  assert.deepEqual(exported.habits, dashboard.habits);
  assert.deepEqual(exported.logs, Object.values(dashboard.logs));
  assert.deepEqual(exported.dayNotes, dashboard.dayNotes);
});

test('exportFullHistoryAction delegates mapping to shared helpers in habit-data.ts without inline loops', () => {
  const actionsSource = readFileSync(
    new URL('../src/lib/server/actions.ts', import.meta.url),
    'utf8'
  );
  const exportFull = extractExportedFunction(actionsSource, 'exportFullHistoryAction');

  assert.ok(exportFull.includes('filterOrphanDbLogs('));
  assert.ok(exportFull.includes('mapDbHabitRow'));
  assert.ok(exportFull.includes('mapDbLogRow'));
  assert.ok(exportFull.includes('mapActiveDayNotesToRecord('));
  assert.equal(exportFull.includes('parseHabitDescription('), false);
  assert.equal(exportFull.includes('isPlannerNoteExpired('), false);
  assert.equal(exportFull.includes('mapDbLogsToRecord('), false);
});
