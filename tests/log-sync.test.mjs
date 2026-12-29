import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const batchActionHarness = {
  supabaseClient: null,
};
globalThis.__logSyncBatchHarness = batchActionHarness;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const headers = async () => new Headers(); export const cookies = async () => ({ getAll: () => [], set: () => {} });',
        shortCircuit: true,
      };
    }
    if (specifier === '../supabase/server') {
      return {
        url: 'data:text/javascript,export async function createServerSupabaseClient() { return globalThis.__logSyncBatchHarness.supabaseClient; }',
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
  DELTA_OVERLAP_MS,
  buildDeltaLogKeysetFilter,
  buildFullLogKeysetFilter,
  computeLogsCursor,
  fetchActiveHabitLogs,
  parseIsoTimestamp,
  readLogs,
} = await import('../src/lib/server/log-sync.ts');
const { saveHabitLogsBatchAction } = await import('../src/lib/server/actions.ts');

function createMockSupabase({ habits, logs }) {
  const habitsById = new Map(habits.map((h) => [h.id, h]));
  const stats = {
    queries: 0,
    exactCountCalls: 0,
    rangeCalls: 0,
    rowsTransferred: 0,
    archivedRowsTransferred: 0,
    orFilters: [],
    selectCalls: [],
  };

  function parseFullOr(expr) {
    const match = /^date\.lt\.([^,]+),and\(date\.eq\.([^,]+),id\.gt\.([^)]+)\)$/.exec(expr);
    if (!match) throw new Error(`Unexpected full keyset filter: ${expr}`);
    return { date: match[1], eqDate: match[2], id: match[3] };
  }

  function parseDeltaOr(expr) {
    const match = /^updated_at\.gt\.([^,]+),and\(updated_at\.eq\.([^,]+),id\.gt\.([^)]+)\)$/.exec(
      expr
    );
    if (!match) throw new Error(`Unexpected delta keyset filter: ${expr}`);
    return { updatedAt: match[1], eqUpdatedAt: match[2], id: match[3] };
  }

  return {
    stats,
    client: {
      from(table) {
        assert.equal(table, 'habit_logs');
        const state = {
          select: '',
          selectOpts: undefined,
          eqFilters: [],
          gteFilters: [],
          orFilter: null,
          orders: [],
          limitVal: null,
        };

        const builder = {
          select(columns, opts) {
            state.select = columns;
            state.selectOpts = opts;
            stats.selectCalls.push({ columns, opts });
            if (opts?.count === 'exact') stats.exactCountCalls++;
            return builder;
          },
          eq(column, value) {
            state.eqFilters.push([column, value]);
            return builder;
          },
          gte(column, value) {
            state.gteFilters.push([column, value]);
            return builder;
          },
          or(expr) {
            state.orFilter = expr;
            stats.orFilters.push(expr);
            return builder;
          },
          order(column, opts = {}) {
            state.orders.push({ column, ascending: opts.ascending !== false });
            return builder;
          },
          limit(n) {
            state.limitVal = n;
            return builder;
          },
          range() {
            stats.rangeCalls++;
            throw new Error('Offset .range() must not be called');
          },
          then(resolve, reject) {
            try {
              stats.queries++;
              const hasInnerJoin = state.select.includes('habits!inner');
              let rows = logs.filter((row) => {
                for (const [col, val] of state.eqFilters) {
                  if (col === 'habits.archived') {
                    assert.ok(hasInnerJoin, 'Filtering habits.archived requires habits!inner join');
                    const habit = habitsById.get(row.habit_id);
                    if (!habit || Boolean(habit.archived) !== Boolean(val)) return false;
                  } else if (row[col] !== val) {
                    return false;
                  }
                }
                for (const [col, val] of state.gteFilters) {
                  if (row[col] < val) return false;
                }
                if (state.orFilter) {
                  if (state.orFilter.startsWith('date.lt.')) {
                    const { date, eqDate, id } = parseFullOr(state.orFilter);
                    assert.equal(date, eqDate);
                    if (!(row.date < date || (row.date === date && row.id > id))) return false;
                  } else {
                    const { updatedAt, eqUpdatedAt, id } = parseDeltaOr(state.orFilter);
                    assert.equal(updatedAt, eqUpdatedAt);
                    if (!(
                      row.updated_at > updatedAt ||
                      (row.updated_at === updatedAt && row.id > id)
                    )) {
                      return false;
                    }
                  }
                }
                return true;
              });

              rows = [...rows].sort((a, b) => {
                for (const { column, ascending } of state.orders) {
                  if (a[column] === b[column]) continue;
                  const cmp = a[column] < b[column] ? -1 : 1;
                  return ascending ? cmp : -cmp;
                }
                return 0;
              });

              if (state.limitVal !== null) {
                rows = rows.slice(0, state.limitVal);
              }

              stats.rowsTransferred += rows.length;
              for (const row of rows) {
                if (habitsById.get(row.habit_id)?.archived) {
                  stats.archivedRowsTransferred++;
                }
              }

              resolve({ data: rows, error: null });
            } catch (err) {
              reject(err);
            }
          },
        };

        return builder;
      },
    },
  };
}

test('parseIsoTimestamp accepts valid ISO-8601 timestamps and rejects malformed values', () => {
  assert.equal(
    parseIsoTimestamp('2026-12-25T10:30:00.000Z'),
    Date.parse('2026-12-25T10:30:00.000Z')
  );
  assert.equal(
    parseIsoTimestamp('2026-12-25T10:30:00+00:00'),
    Date.parse('2026-12-25T10:30:00+00:00')
  );
  assert.equal(parseIsoTimestamp('2024-02-29T12:00:00Z'), Date.parse('2024-02-29T12:00:00Z'));

  for (const invalid of [
    undefined,
    null,
    '',
    '2026-12-25',
    'not-a-timestamp',
    '2026-02-29T12:00:00Z',
    '2026-13-01T00:00:00Z',
    '2026-12-25T25:00:00Z',
    '2026-12-25T00:00:00Z; DROP TABLE habit_logs;--',
  ]) {
    assert.equal(parseIsoTimestamp(invalid), null, `expected ${String(invalid)} to be rejected`);
  }
});

test('readLogs pages with keyset cursors without count and stops when page < pageSize', async () => {
  const allRows = [
    {
      id: '01',
      habit_id: 'h1',
      date: '2026-12-25',
      completed: true,
      value: 1,
      created_at: '2026-12-25T00:00:00.000Z',
      updated_at: '2026-12-25T00:00:00.000Z',
    },
    {
      id: '02',
      habit_id: 'h1',
      date: '2026-12-25',
      completed: true,
      value: 1,
      created_at: '2026-12-25T00:00:00.000Z',
      updated_at: '2026-12-25T00:00:00.000Z',
    },
    {
      id: '03',
      habit_id: 'h1',
      date: '2026-12-24',
      completed: true,
      value: 1,
      created_at: '2026-12-24T00:00:00.000Z',
      updated_at: '2026-12-24T00:00:00.000Z',
    },
    {
      id: '04',
      habit_id: 'h1',
      date: '2026-12-23',
      completed: true,
      value: 1,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    },
    {
      id: '05',
      habit_id: 'h1',
      date: '2026-12-22',
      completed: true,
      value: 1,
      created_at: '2026-12-22T00:00:00.000Z',
      updated_at: '2026-12-22T00:00:00.000Z',
    },
  ];

  const seenCursors = [];
  const res = await readLogs(
    async (cursor, pageSize) => {
      seenCursors.push(cursor);
      const startIndex = cursor ? allRows.findIndex((r) => r.id === cursor.id) + 1 : 0;
      return { data: allRows.slice(startIndex, startIndex + pageSize), error: null };
    },
    (lastRow) => ({ date: lastRow.date, id: lastRow.id }),
    2
  );

  assert.equal(res.error, null);
  assert.equal(res.data.length, 5);
  assert.deepEqual(seenCursors, [
    null,
    { date: '2026-12-25', id: '02' },
    { date: '2026-12-23', id: '04' },
  ]);
});

test('fetchActiveHabitLogs uses keyset pagination without count: exact and excludes archived habits before transfer', async () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const habits = [
    { id: 'h-active-1', archived: false },
    { id: 'h-active-2', archived: false },
    { id: 'h-archived', archived: true },
  ];
  const logs = [
    // Two active logs on the same date to verify (date DESC, id ASC) tie-breaking
    {
      id: '00000000-0000-4000-8000-000000000001',
      user_id: userId,
      habit_id: 'h-active-1',
      date: '2026-12-25',
      completed: true,
      value: 1,
      created_at: '2026-12-25T08:00:00.000Z',
      updated_at: '2026-12-25T08:00:00.000Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      user_id: userId,
      habit_id: 'h-active-2',
      date: '2026-12-25',
      completed: true,
      value: 2,
      created_at: '2026-12-25T08:05:00.000Z',
      updated_at: '2026-12-25T08:05:00.000Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000003',
      user_id: userId,
      habit_id: 'h-active-1',
      date: '2026-12-24',
      completed: true,
      value: 1,
      created_at: '2026-12-24T08:00:00.000Z',
      updated_at: '2026-12-24T08:00:00.000Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000004',
      user_id: userId,
      habit_id: 'h-active-2',
      date: '2026-12-24',
      completed: false,
      value: 0,
      created_at: '2026-12-24T09:00:00.000Z',
      updated_at: '2026-12-24T09:00:00.000Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000005',
      user_id: userId,
      habit_id: 'h-active-1',
      date: '2026-12-23',
      completed: true,
      value: 1,
      created_at: '2026-12-23T08:00:00.000Z',
      updated_at: '2026-12-23T08:00:00.000Z',
    },
    // Archived habit logs must never be transferred
    {
      id: '00000000-0000-4000-8000-000000000006',
      user_id: userId,
      habit_id: 'h-archived',
      date: '2026-12-25',
      completed: true,
      value: 1,
      created_at: '2026-12-25T08:00:00.000Z',
      updated_at: '2026-12-25T08:00:00.000Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000007',
      user_id: userId,
      habit_id: 'h-archived',
      date: '2026-12-24',
      completed: true,
      value: 1,
      created_at: '2026-12-24T08:00:00.000Z',
      updated_at: '2026-12-24T08:00:00.000Z',
    },
  ];

  const mock = createMockSupabase({ habits, logs });
  const now = new Date('2026-12-25T10:00:00.000Z');

  const fullRes = await fetchActiveHabitLogs({
    supabase: mock.client,
    userId,
    cutoffDateStr: '2025-12-20',
    now,
    pageSize: 2,
  });

  assert.equal(fullRes.error, null);
  assert.equal(fullRes.logsMode, 'full');
  assert.equal(fullRes.logsCursor, '2026-12-25T10:00:00.000Z');
  assert.equal(fullRes.data.length, 5);
  assert.equal(mock.stats.queries, 3); // 2 + 2 + 1
  assert.equal(mock.stats.exactCountCalls, 0);
  assert.equal(mock.stats.rangeCalls, 0);
  assert.equal(mock.stats.archivedRowsTransferred, 0);
  assert.deepEqual(mock.stats.orFilters, [
    buildFullLogKeysetFilter({ date: '2026-12-25', id: '00000000-0000-4000-8000-000000000002' }),
    buildFullLogKeysetFilter({ date: '2026-12-24', id: '00000000-0000-4000-8000-000000000004' }),
  ]);

  // Idle delta sync: 1 query, 0 rows returned, 0 exact counts
  const idleMock = createMockSupabase({ habits, logs });
  const idleRes = await fetchActiveHabitLogs({
    supabase: idleMock.client,
    userId,
    cutoffDateStr: '2025-12-20',
    logsSince: fullRes.logsCursor,
    now: new Date('2026-12-25T10:01:00.000Z'),
    pageSize: 2,
  });

  assert.equal(idleRes.error, null);
  assert.equal(idleRes.logsMode, 'delta');
  assert.equal(idleRes.data.length, 0);
  assert.equal(idleMock.stats.queries, 1);
  assert.equal(idleMock.stats.exactCountCalls, 0);
  assert.equal(idleMock.stats.rowsTransferred, 0);

  // Delta sync with 2-second overlap buffer and multi-page (updated_at, id) keyset pagination
  const updatedLogs = [
    ...logs,
    {
      id: '00000000-0000-4000-8000-000000000008',
      user_id: userId,
      habit_id: 'h-active-1',
      date: '2026-12-22',
      completed: true,
      value: 1,
      created_at: '2026-12-25T09:59:59.000Z',
      // 1 second before cursor — caught by 2-second overlap buffer
      updated_at: new Date(
        Date.parse(fullRes.logsCursor) - (DELTA_OVERLAP_MS - 1000)
      ).toISOString(),
    },
    {
      id: '00000000-0000-4000-8000-000000000009',
      user_id: userId,
      habit_id: 'h-active-2',
      date: '2026-12-22',
      completed: true,
      value: 3,
      created_at: '2026-12-25T10:00:30.000Z',
      updated_at: '2026-12-25T10:00:30.000Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000010',
      user_id: userId,
      habit_id: 'h-active-1',
      date: '2026-12-21',
      completed: true,
      value: 1,
      created_at: '2026-12-25T10:00:30.000Z',
      // Same updated_at as previous row to verify (updated_at ASC, id ASC) tie-breaking
      updated_at: '2026-12-25T10:00:30.000Z',
    },
  ];
  const deltaMock = createMockSupabase({ habits, logs: updatedLogs });
  const deltaRes = await fetchActiveHabitLogs({
    supabase: deltaMock.client,
    userId,
    cutoffDateStr: '2025-12-20',
    logsSince: fullRes.logsCursor,
    now: new Date('2026-12-25T10:01:00.000Z'),
    pageSize: 2,
  });

  assert.equal(deltaRes.error, null);
  assert.equal(deltaRes.logsMode, 'delta');
  assert.deepEqual(
    deltaRes.data.map((r) => r.id),
    [
      '00000000-0000-4000-8000-000000000008',
      '00000000-0000-4000-8000-000000000009',
      '00000000-0000-4000-8000-000000000010',
    ]
  );
  assert.equal(deltaMock.stats.queries, 2);
  assert.equal(deltaMock.stats.exactCountCalls, 0);
  assert.deepEqual(deltaMock.stats.orFilters, [
    buildDeltaLogKeysetFilter({
      updated_at: '2026-12-25T10:00:30.000Z',
      id: '00000000-0000-4000-8000-000000000009',
    }),
  ]);

  // Malformed logsSince falls back to full sync
  const fallbackMock = createMockSupabase({ habits, logs });
  const fallbackRes = await fetchActiveHabitLogs({
    supabase: fallbackMock.client,
    userId,
    cutoffDateStr: '2025-12-20',
    logsSince: 'not-a-valid-iso-timestamp',
    now,
    pageSize: 500,
  });
  assert.equal(fallbackRes.logsMode, 'full');
  assert.equal(fallbackRes.data.length, 5);
});

test('computeLogsCursor uses latest log updated_at when ahead of server clock or server clock when empty', () => {
  const now = new Date('2026-12-25T10:00:00.000Z');
  assert.equal(computeLogsCursor([], now), '2026-12-25T10:00:00.000Z');
  assert.equal(
    computeLogsCursor([{ updated_at: '2026-12-25T10:00:05.000Z' }], now),
    '2026-12-25T10:00:05.000Z'
  );
  assert.equal(
    computeLogsCursor([{ updated_at: '2026-12-25T09:00:00.000Z' }], now),
    '2026-12-25T10:00:00.000Z'
  );
});

function createBatchActionMockSupabase({ userId, ownedHabitIds, upsertError = null }) {
  const upserts = [];
  const ownershipQueries = [];

  return {
    upserts,
    ownershipQueries,
    client: {
      auth: {
        async getUser() {
          return { data: { user: { id: userId, email: 'user@example.com' } }, error: null };
        },
      },
      from(table) {
        const state = { table, op: null, filters: [], payload: null };
        const builder = {
          select(columns) {
            state.op = 'select';
            state.columns = columns;
            return builder;
          },
          in(column, values) {
            state.filters.push(['in', column, values]);
            return builder;
          },
          eq(column, value) {
            state.filters.push(['eq', column, value]);
            return builder;
          },
          upsert(rows, opts) {
            state.op = 'upsert';
            state.payload = rows;
            state.opts = opts;
            return builder;
          },
          then(resolve, reject) {
            try {
              if (state.table === 'habits' && state.op === 'select') {
                ownershipQueries.push(state.filters);
                const requestedIds = state.filters.find((f) => f[0] === 'in')?.[2] ?? [];
                const matched = requestedIds
                  .filter((id) => ownedHabitIds.includes(id))
                  .map((id) => ({ id }));
                resolve({ data: matched, error: null });
                return;
              }
              if (state.table === 'habit_logs' && state.op === 'upsert') {
                if (upsertError) {
                  upserts.push(state.payload);
                  resolve({ data: null, error: upsertError });
                  return;
                }
                const hasUnowned = state.payload.some(
                  (row) => !ownedHabitIds.includes(row.habit_id)
                );
                if (hasUnowned) {
                  resolve({
                    data: null,
                    error: {
                      code: '23503',
                      message:
                        'insert or update on table "habit_logs" violates foreign key constraint',
                    },
                  });
                  return;
                }
                upserts.push(state.payload);
                resolve({ data: null, error: null });
                return;
              }
              resolve({ data: null, error: null });
            } catch (err) {
              reject(err);
            }
          },
        };
        return builder;
      },
    },
  };
}

test('saveHabitLogsBatchAction saves owned habit logs and returns missingHabitIds for deleted habits', async () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const ownedHabitId = '22222222-2222-4222-8222-222222222221';
  const deletedHabitId = '22222222-2222-4222-8222-222222222222';

  const ownedLog = {
    id: '33333333-3333-4333-8333-333333333331',
    habit_id: ownedHabitId,
    date: '2026-12-25',
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-12-25T08:00:00.000Z',
    updated_at: '2026-12-25T08:00:00.000Z',
  };
  const deletedLog = {
    id: '33333333-3333-4333-8333-333333333332',
    habit_id: deletedHabitId,
    date: '2026-12-25',
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-12-25T08:00:00.000Z',
    updated_at: '2026-12-25T08:00:00.000Z',
  };

  // 1. Mixed batch: owned log is saved, deleted habit ID is returned in missingHabitIds
  const mixedMock = createBatchActionMockSupabase({ userId, ownedHabitIds: [ownedHabitId] });
  batchActionHarness.supabaseClient = mixedMock.client;
  const mixedRes = await saveHabitLogsBatchAction([ownedLog, deletedLog], userId);
  assert.equal(mixedRes.success, true);
  assert.deepEqual(mixedRes.missingHabitIds, [deletedHabitId]);
  assert.equal(mixedMock.upserts.length, 1);
  assert.equal(mixedMock.upserts[0].length, 1);
  assert.equal(mixedMock.upserts[0][0].habit_id, ownedHabitId);
  assert.equal(mixedMock.upserts[0][0].user_id, userId);
  assert.deepEqual(
    mixedMock.ownershipQueries[0].find((f) => f[0] === 'eq' && f[1] === 'user_id'),
    ['eq', 'user_id', userId]
  );

  // 2. All-missing batch: skips habit_logs upsert and returns missingHabitIds
  const allMissingMock = createBatchActionMockSupabase({ userId, ownedHabitIds: [] });
  batchActionHarness.supabaseClient = allMissingMock.client;
  const allMissingRes = await saveHabitLogsBatchAction([deletedLog], userId);
  assert.equal(allMissingRes.success, true);
  assert.deepEqual(allMissingRes.missingHabitIds, [deletedHabitId]);
  assert.equal(allMissingMock.upserts.length, 0);

  // 3. Transient DB error during upsert fails without returning missingHabitIds
  const transientMock = createBatchActionMockSupabase({
    userId,
    ownedHabitIds: [ownedHabitId],
    upsertError: new Error('connection reset'),
  });
  batchActionHarness.supabaseClient = transientMock.client;
  const transientRes = await saveHabitLogsBatchAction([ownedLog, deletedLog], userId);
  assert.equal(transientRes.success, false);
  assert.equal(transientRes.error, 'Failed to save habit logs');
  assert.equal(transientRes.missingHabitIds, undefined);
});
