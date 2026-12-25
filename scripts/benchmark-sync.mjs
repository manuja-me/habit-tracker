import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

const { fetchActiveHabitLogs } = await import('../src/lib/server/log-sync.ts');

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ACTIVE_HABITS = 20;
const ARCHIVED_HABITS = 5;
const DAYS = 370;
const PAGE_SIZE = 500;

function pad(n, width) {
  return String(n).padStart(width, '0');
}

function generateDataset() {
  const now = new Date('2026-12-25T12:00:00.000Z');
  const cutoffDate = new Date(now);
  cutoffDate.setDate(cutoffDate.getDate() - DAYS);
  const cutoffDateStr = cutoffDate.toISOString().split('T')[0];

  const habits = [];
  const logs = [];
  let seq = 1;

  for (let h = 0; h < ACTIVE_HABITS + ARCHIVED_HABITS; h++) {
    const archived = h >= ACTIVE_HABITS;
    const habitId = `00000000-0000-4000-8000-${pad(h + 1, 12)}`;
    habits.push({ id: habitId, archived });

    for (let d = 0; d < DAYS; d++) {
      const dateObj = new Date(now);
      dateObj.setDate(dateObj.getDate() - d);
      const dateStr = dateObj.toISOString().split('T')[0];
      // Logs updated at least 1 hour before `now` so idle sync is outside the 2s overlap window
      const updatedIso = new Date(dateObj.getTime() - 3600 * 1000).toISOString();
      logs.push({
        id: `00000000-0000-4000-9000-${pad(seq++, 12)}`,
        user_id: USER_ID,
        habit_id: habitId,
        date: dateStr,
        completed: (h + d) % 3 !== 0,
        value: (h + d) % 3 !== 0 ? 1 : 0,
        created_at: updatedIso,
        updated_at: updatedIso,
      });
    }
  }

  return { now, cutoffDateStr, habits, logs };
}

function createBenchmarkSupabase(habits, logs) {
  const habitsById = new Map(habits.map((h) => [h.id, h]));
  const stats = {
    queries: 0,
    exactCounts: 0,
    rowsScanned: 0,
    rowsTransferred: 0,
    archivedRowsTransferred: 0,
  };

  // Pre-sorted index views to reflect composite DB indexes
  const byDateDescIdAsc = [...logs].sort((a, b) =>
    a.date !== b.date ? (a.date > b.date ? -1 : 1) : a.id < b.id ? -1 : 1
  );
  const byUpdatedAscIdAsc = [...logs].sort((a, b) =>
    a.updated_at !== b.updated_at ? (a.updated_at < b.updated_at ? -1 : 1) : a.id < b.id ? -1 : 1
  );

  const client = {
    from() {
      const state = {
        select: '',
        countExact: false,
        filterActiveOnly: false,
        userId: null,
        minDate: null,
        minUpdatedAt: null,
        orFilter: null,
        orderCol: 'date',
        rangeStart: null,
        rangeEnd: null,
        limitVal: null,
      };

      const builder = {
        select(cols, opts) {
          state.select = cols;
          if (opts?.count === 'exact') state.countExact = true;
          return builder;
        },
        eq(col, val) {
          if (col === 'user_id') state.userId = val;
          if (col === 'habits.archived' && val === false) state.filterActiveOnly = true;
          return builder;
        },
        gte(col, val) {
          if (col === 'date') state.minDate = val;
          if (col === 'updated_at') state.minUpdatedAt = val;
          return builder;
        },
        or(expr) {
          state.orFilter = expr;
          return builder;
        },
        order(col) {
          if (col === 'date' || col === 'updated_at') state.orderCol = col;
          return builder;
        },
        range(start, end) {
          state.rangeStart = start;
          state.rangeEnd = end;
          return builder;
        },
        limit(n) {
          state.limitVal = n;
          return builder;
        },
        then(resolve) {
          stats.queries++;
          const source = state.orderCol === 'updated_at' ? byUpdatedAscIdAsc : byDateDescIdAsc;
          let matched = [];

          if (state.countExact) {
            stats.exactCounts++;
          }

          if (state.rangeStart !== null && state.rangeEnd !== null) {
            // Baseline offset pagination + exact count scans all matching rows on every page
            for (const row of source) {
              stats.rowsScanned++;
              if (row.user_id !== state.userId) continue;
              if (state.minDate && row.date < state.minDate) continue;
              matched.push(row);
            }
            const page = matched.slice(state.rangeStart, state.rangeEnd + 1);
            stats.rowsTransferred += page.length;
            for (const row of page) {
              if (habitsById.get(row.habit_id)?.archived) stats.archivedRowsTransferred++;
            }
            resolve({ data: page, count: matched.length, error: null });
            return;
          }

          // Post-fix keyset pagination with composite index seek
          let cursorDate = null;
          let cursorUpdatedAt = null;
          let cursorId = null;
          if (state.orFilter) {
            const fullMatch = /^date\.lt\.([^,]+),and\(date\.eq\.[^,]+,id\.gt\.([^)]+)\)$/.exec(
              state.orFilter
            );
            if (fullMatch) {
              cursorDate = fullMatch[1];
              cursorId = fullMatch[2];
            } else {
              const deltaMatch =
                /^updated_at\.gt\.([^,]+),and\(updated_at\.eq\.[^,]+,id\.gt\.([^)]+)\)$/.exec(
                  state.orFilter
                );
              if (deltaMatch) {
                cursorUpdatedAt = deltaMatch[1];
                cursorId = deltaMatch[2];
              }
            }
          }

          // Binary search index start for updated_at delta seek
          let startIdx = 0;
          if (state.orderCol === 'updated_at' && (cursorUpdatedAt || state.minUpdatedAt)) {
            const target = cursorUpdatedAt ?? state.minUpdatedAt;
            let lo = 0;
            let hi = source.length;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (source[mid].updated_at < target) lo = mid + 1;
              else hi = mid;
            }
            startIdx = lo;
          } else if (state.orderCol === 'date' && cursorDate) {
            let lo = 0;
            let hi = source.length;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (source[mid].date > cursorDate) lo = mid + 1;
              else hi = mid;
            }
            startIdx = lo;
          }

          const limit = state.limitVal ?? PAGE_SIZE;
          for (let i = startIdx; i < source.length && matched.length < limit; i++) {
            const row = source[i];
            stats.rowsScanned++;
            if (row.user_id !== state.userId) continue;
            if (state.minDate && row.date < state.minDate) continue;
            if (state.minUpdatedAt && row.updated_at < state.minUpdatedAt) continue;
            if (state.filterActiveOnly && habitsById.get(row.habit_id)?.archived) continue;
            if (
              cursorDate &&
              !(row.date < cursorDate || (row.date === cursorDate && row.id > cursorId))
            ) {
              continue;
            }
            if (
              cursorUpdatedAt &&
              !(
                row.updated_at > cursorUpdatedAt ||
                (row.updated_at === cursorUpdatedAt && row.id > cursorId)
              )
            ) {
              continue;
            }
            matched.push(row);
          }

          stats.rowsTransferred += matched.length;
          for (const row of matched) {
            if (habitsById.get(row.habit_id)?.archived) stats.archivedRowsTransferred++;
          }
          resolve({ data: matched, error: null });
        },
      };

      return builder;
    },
  };

  return { client, stats };
}

async function runBaselineSync(client, cutoffDateStr) {
  const rows = [];
  for (;;) {
    const page = await client
      .from('habit_logs')
      .select('id, habit_id, date, completed, value, created_at, updated_at', { count: 'exact' })
      .eq('user_id', USER_ID)
      .gte('date', cutoffDateStr)
      .order('date', { ascending: false })
      .order('id')
      .range(rows.length, rows.length + PAGE_SIZE - 1);
    if (!page.data?.length) break;
    rows.push(...page.data);
    if (page.count !== null && rows.length >= page.count) break;
  }
  return rows;
}

const { now, cutoffDateStr, habits, logs } = generateDataset();
const activeOnlyLogs = logs.filter((l) => !habits.find((h) => h.id === l.habit_id).archived);

// 1. Baseline (7,400 active rows — exact 15 pages with 15 exact counts on every sync)
const baseActive = createBenchmarkSupabase(habits, activeOnlyLogs);
const t0 = performance.now();
const baseActiveRows = await runBaselineSync(baseActive.client, cutoffDateStr);
const baseActiveMs = performance.now() - t0;

// 2. Baseline with archived habits present (7,400 active + 1,850 archived = 9,250 rows)
const baseWithArchived = createBenchmarkSupabase(habits, logs);
const t1 = performance.now();
const baseArchivedRows = await runBaselineSync(baseWithArchived.client, cutoffDateStr);
const baseArchivedMs = performance.now() - t1;

// 3. Post-fix initial full sync (7,400 active + 1,850 archived in DB -> 0 archived transferred)
const postFull = createBenchmarkSupabase(habits, logs);
const t2 = performance.now();
const postFullRes = await fetchActiveHabitLogs({
  supabase: postFull.client,
  userId: USER_ID,
  cutoffDateStr,
  now,
  pageSize: PAGE_SIZE,
});
const postFullMs = performance.now() - t2;

// 4. Post-fix idle background sync (delta query with stored cursor)
const postIdle = createBenchmarkSupabase(habits, logs);
const t3 = performance.now();
const postIdleRes = await fetchActiveHabitLogs({
  supabase: postIdle.client,
  userId: USER_ID,
  cutoffDateStr,
  logsSince: postFullRes.logsCursor,
  now: new Date(now.getTime() + 60_000),
  pageSize: PAGE_SIZE,
});
const postIdleMs = performance.now() - t3;

// Verify acceptance criteria invariants
assert.equal(baseActiveRows.length, 7400);
assert.equal(baseActive.stats.queries, 15);
assert.equal(baseActive.stats.exactCounts, 15);

assert.equal(baseArchivedRows.length, 9250);
assert.equal(baseWithArchived.stats.archivedRowsTransferred, 1850);

assert.equal(postFullRes.logsMode, 'full');
assert.equal(postFullRes.data.length, 7400);
assert.equal(postFull.stats.queries, 15);
assert.equal(postFull.stats.exactCounts, 0);
assert.equal(postFull.stats.archivedRowsTransferred, 0);

assert.equal(postIdleRes.logsMode, 'delta');
assert.equal(postIdleRes.data.length, 0);
assert.equal(postIdle.stats.queries, 1);
assert.equal(postIdle.stats.exactCounts, 0);
assert.equal(postIdle.stats.rowsTransferred, 0);

console.log(
  '=== Sync Benchmark (20 active habits x 370 days = 7,400 active rows + 1,850 archived rows) ==='
);
console.table([
  {
    scenario: 'Baseline (7,400 active, every sync)',
    queries: baseActive.stats.queries,
    exactCounts: baseActive.stats.exactCounts,
    rowsScanned: baseActive.stats.rowsScanned,
    rowsTransferred: baseActive.stats.rowsTransferred,
    archivedTransferred: baseActive.stats.archivedRowsTransferred,
    runtimeMs: Number(baseActiveMs.toFixed(2)),
  },
  {
    scenario: 'Baseline (+1,850 archived, every sync)',
    queries: baseWithArchived.stats.queries,
    exactCounts: baseWithArchived.stats.exactCounts,
    rowsScanned: baseWithArchived.stats.rowsScanned,
    rowsTransferred: baseWithArchived.stats.rowsTransferred,
    archivedTransferred: baseWithArchived.stats.archivedRowsTransferred,
    runtimeMs: Number(baseArchivedMs.toFixed(2)),
  },
  {
    scenario: 'Post-fix Initial Full Sync (keyset)',
    queries: postFull.stats.queries,
    exactCounts: postFull.stats.exactCounts,
    rowsScanned: postFull.stats.rowsScanned,
    rowsTransferred: postFull.stats.rowsTransferred,
    archivedTransferred: postFull.stats.archivedRowsTransferred,
    runtimeMs: Number(postFullMs.toFixed(2)),
  },
  {
    scenario: 'Post-fix Idle Background Sync (delta)',
    queries: postIdle.stats.queries,
    exactCounts: postIdle.stats.exactCounts,
    rowsScanned: postIdle.stats.rowsScanned,
    rowsTransferred: postIdle.stats.rowsTransferred,
    archivedTransferred: postIdle.stats.archivedRowsTransferred,
    runtimeMs: Number(postIdleMs.toFixed(2)),
  },
]);
