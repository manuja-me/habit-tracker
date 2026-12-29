import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const storage = new Map();
let historicalFetchCalls = 0;
let historicalFetchImpl = async () => ({
  success: true,
  isConfigured: true,
  logs: {},
});

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

globalThis.__historyTestHooks = {
  getHistoricalHabitLogsAction: (...args) => {
    historicalFetchCalls++;
    return historicalFetchImpl(...args);
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './server/actions') {
      return {
        url: 'data:text/javascript,export const getHabitsAndLogsAction = async () => ({ success: true, isConfigured: true, habits: [], logs: {}, dayNotes: {}, lastActiveAt: null }); export const getHistoricalHabitLogsAction = (...a) => globalThis.__historyTestHooks.getHistoricalHabitLogsAction(...a); export const saveHabitAction = async () => ({ success: true }); export const deleteHabitAction = async () => ({ success: true }); export const saveHabitLogAction = async () => ({ success: true }); export const saveHabitLogsBatchAction = async () => ({ success: true }); export const reorderHabitsAction = async () => ({ success: true }); export const saveDayNoteAction = async () => ({ success: true }); export const savePausePeriodsAction = async () => ({ success: true, pausePeriods: [] });',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const cookies = async () => ({ getAll: () => [], set: () => {} }); export const headers = async () => new Headers();',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/server') {
      return nextResolve('next/server.js', context);
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.')) {
        for (const ext of ['.ts', '.tsx']) {
          try {
            return nextResolve(`${specifier}${ext}`, context);
          } catch {
            // Try next extension
          }
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.tsx') || (url.endsWith('.ts') && url.includes('/src/'))) {
      let source = readFileSync(fileURLToPath(url), 'utf8');
      if (url.endsWith('/src/lib/store.ts')) {
        source = source.replace(
          'function getServerSnapshot() {\n  return INITIAL_STATE;\n}',
          'function getServerSnapshot() {\n  return storeSnapshot;\n}'
        );
      }
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
        fileName: fileURLToPath(url),
      });
      return {
        format: 'module',
        source: transpiled.outputText,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { hydrateHabitStore, reconcileHydratedLocalData, clearLocalUserData, useHabitStore } =
  await import('../src/lib/store.ts');
const { getTodayDateString, getRecentHistoryWindowStartDate } =
  await import('../src/lib/utils/date.ts');
const { MinimalHeatmap } = await import('../src/components/MinimalHeatmap.tsx');
const { AnalyticsView } = await import('../src/components/AnalyticsView.tsx');

const USER_ID = '22222222-2222-4222-8222-222222222222';
const HABIT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const BASE_USER = {
  id: USER_ID,
  username: 'Jordan',
  email: 'jordan@example.com',
  avatarUrl: null,
  provider: 'email',
};

function makeHabit(overrides = {}) {
  return {
    id: HABIT_ID,
    title: 'Daily Walk',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeLog(habitId, date, overrides = {}) {
  return {
    id: `log-${habitId}-${date}`,
    habit_id: habitId,
    date,
    completed: true,
    value: 1,
    status: 'completed',
    created_at: `${date}T08:00:00.000Z`,
    updated_at: `${date}T08:00:00.000Z`,
    ...overrides,
  };
}

function readStoreSnapshot() {
  let captured = null;
  function Probe() {
    captured = useHabitStore();
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  return captured;
}

test('HabitTrackerPage passes windowStartDate from loadInitialHabitData into HabitTrackerClient', () => {
  const pageSource = readFileSync(new URL('../src/app/(app)/page.tsx', import.meta.url), 'utf8');
  assert.match(
    pageSource,
    /windowStartDate:\s*data\.windowStartDate/,
    'HabitTrackerPage must pass windowStartDate into HabitTrackerClient initialData'
  );
});

test('hydrateHabitStore + reconcileHydratedLocalData restores cached older logs when windowStartDate is passed', async () => {
  clearLocalUserData();
  storage.clear();
  historicalFetchCalls = 0;

  const today = getTodayDateString();
  const windowStartDate = getRecentHistoryWindowStartDate();
  const olderDate = '2026-04-15';
  const olderKey = `${HABIT_ID}_${olderDate}`;
  const recentKey = `${HABIT_ID}_${today}`;
  const habit = makeHabit();

  // Seed localStorage with previously cached history
  storage.set(`zenith_history_loaded_${USER_ID}`, 'true');
  storage.set(`zenith_habits_${USER_ID}`, JSON.stringify([habit]));
  storage.set(
    `zenith_logs_${USER_ID}`,
    JSON.stringify({
      [olderKey]: makeLog(HABIT_ID, olderDate),
      [recentKey]: makeLog(HABIT_ID, today),
    })
  );

  // SSR only sends logs within the recent 60-day window + windowStartDate
  hydrateHabitStore({
    user: BASE_USER,
    habits: [habit],
    logs: { [recentKey]: makeLog(HABIT_ID, today) },
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
    windowStartDate,
  });

  reconcileHydratedLocalData(USER_ID);

  const store = readStoreSnapshot();
  assert.equal(store.isHistoryLoaded, true, 'cached history flag should mark isHistoryLoaded true');
  assert.equal(store.historyError, null);
  assert.ok(store.logs[olderKey], 'older cached log should be restored from localStorage');
  assert.ok(store.logs[recentKey], 'recent SSR log should be preserved');

  // Calling loadHistoricalLogs must be a no-op because history is already hydrated
  await store.loadHistoricalLogs();
  assert.equal(historicalFetchCalls, 0, 'must not trigger duplicate history fetch when cached');
});

test('loadHistoricalLogs records plain user-facing errors on failure/unconfigured/exception and recovers on retry', async () => {
  clearLocalUserData();
  storage.clear();
  historicalFetchCalls = 0;

  const today = getTodayDateString();
  const windowStartDate = getRecentHistoryWindowStartDate();
  const olderDate = '2026-03-10';
  const olderKey = `${HABIT_ID}_${olderDate}`;
  const habit = makeHabit();

  hydrateHabitStore({
    user: BASE_USER,
    habits: [habit],
    logs: { [`${HABIT_ID}_${today}`]: makeLog(HABIT_ID, today) },
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
    windowStartDate,
  });

  // 1. Server returns !res.success with raw backend details -> must expose plain user-facing message
  historicalFetchImpl = async () => ({
    success: false,
    isConfigured: true,
    error: 'PGRST301: JWT expired at stack frame 0xdeadbeef',
  });

  await readStoreSnapshot().loadHistoricalLogs();
  let store = readStoreSnapshot();
  assert.equal(store.isHistoryLoaded, false);
  assert.equal(store.isLoadingHistory, false);
  assert.ok(store.historyError, 'historyError should be populated on !res.success');
  assert.equal(
    store.historyError.includes('PGRST301'),
    false,
    'historyError must not leak raw backend codes'
  );
  assert.ok(
    store.historyError.includes('60 days'),
    'historyError should note that visible figures are limited to 60 days'
  );

  // 2. Server returns !res.isConfigured -> plain user-facing message
  historicalFetchImpl = async () => ({
    success: false,
    isConfigured: false,
    error: 'Missing NEXT_PUBLIC_SUPABASE_URL',
  });

  await readStoreSnapshot().loadHistoricalLogs();
  store = readStoreSnapshot();
  assert.equal(store.isHistoryLoaded, false);
  assert.ok(store.historyError, 'historyError should be populated on !res.isConfigured');
  assert.equal(store.historyError.includes('NEXT_PUBLIC_SUPABASE_URL'), false);

  // 3. Action throws an exception -> plain user-facing message
  historicalFetchImpl = async () => {
    throw new Error('ECONNRESET: socket hang up');
  };

  await readStoreSnapshot().loadHistoricalLogs();
  store = readStoreSnapshot();
  assert.equal(store.isHistoryLoaded, false);
  assert.ok(store.historyError, 'historyError should be populated when action throws');
  assert.equal(store.historyError.includes('ECONNRESET'), false);

  // 4. Retry succeeds -> clears historyError, merges older logs, sets isHistoryLoaded true
  let resolveRetry = null;
  historicalFetchImpl = () =>
    new Promise((resolve) => {
      resolveRetry = resolve;
    });

  const retryPromise = readStoreSnapshot().loadHistoricalLogs();
  const inFlightStore = readStoreSnapshot();
  assert.equal(
    inFlightStore.isLoadingHistory,
    true,
    'isLoadingHistory should be true while retrying'
  );
  assert.equal(
    inFlightStore.historyError,
    null,
    'historyError should clear as soon as retry starts'
  );

  resolveRetry({
    success: true,
    isConfigured: true,
    logs: { [olderKey]: makeLog(HABIT_ID, olderDate) },
  });
  await retryPromise;

  store = readStoreSnapshot();
  assert.equal(store.isLoadingHistory, false);
  assert.equal(store.isHistoryLoaded, true);
  assert.equal(store.historyError, null);
  assert.ok(store.logs[olderKey], 'older historical log should merge cleanly on retry');
  assert.equal(historicalFetchCalls, 4);
});

test('MinimalHeatmap and AnalyticsView show skeletons while loading for older habits, omit for recent habits, and show retry banner on error', async () => {
  clearLocalUserData();
  storage.clear();

  const today = getTodayDateString();
  const windowStartDate = getRecentHistoryWindowStartDate();
  const olderHabit = makeHabit({ id: HABIT_ID, created_at: '2026-01-01T00:00:00.000Z' });
  const recentHabit = makeHabit({ id: 'recent-habit', created_at: `${today}T08:00:00.000Z` });
  const recentLogs = { [`${HABIT_ID}_${today}`]: makeLog(HABIT_ID, today) };

  // Hydrate authenticated user with uncached history (isHistoryLoaded: false)
  hydrateHabitStore({
    user: BASE_USER,
    habits: [olderHabit],
    logs: recentLogs,
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
    windowStartDate,
  });

  // 1. Loading state for habits older than 60 days
  const loadingHeatmapHtml = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, { habits: [olderHabit], logs: recentLogs })
  );
  assert.ok(
    loadingHeatmapHtml.includes('Loading 52-week completion totals'),
    'MinimalHeatmap should show 52-week totals skeleton while history loads'
  );
  assert.ok(
    loadingHeatmapHtml.includes('Loading history'),
    'MinimalHeatmap should mark older grid cells as loading history'
  );
  assert.ok(
    loadingHeatmapHtml.includes('aria-busy="true"'),
    'MinimalHeatmap grid should expose aria-busy while loading'
  );

  const loadingAnalyticsHtml = renderToStaticMarkup(
    React.createElement(AnalyticsView, { habits: [olderHabit], logs: recentLogs })
  );
  assert.ok(
    loadingAnalyticsHtml.includes('30-day rate'),
    'AnalyticsView must keep 30-day rate visible while history loads'
  );
  assert.ok(
    loadingAnalyticsHtml.includes('Loading longest streak'),
    'AnalyticsView should show skeleton for Longest streak while history loads'
  );
  assert.ok(
    loadingAnalyticsHtml.includes('Loading total check-ins'),
    'AnalyticsView should show skeleton for Total check-ins while history loads'
  );
  assert.ok(
    loadingAnalyticsHtml.includes('Loading 90-day completion rate by day of week'),
    'AnalyticsView should show skeleton for 90-day weekday chart while history loads'
  );

  // 2. Recent habits (<= 60 days old) must NOT show unnecessary history loading skeletons
  const recentHeatmapHtml = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, { habits: [recentHabit], logs: {} })
  );
  assert.equal(
    recentHeatmapHtml.includes('Loading 52-week completion totals'),
    false,
    'MinimalHeatmap must not show history skeleton when all habits are <= 60 days old'
  );
  assert.equal(recentHeatmapHtml.includes('Loading history'), false);

  const recentAnalyticsHtml = renderToStaticMarkup(
    React.createElement(AnalyticsView, { habits: [recentHabit], logs: {} })
  );
  assert.equal(
    recentAnalyticsHtml.includes('Loading longest streak'),
    false,
    'AnalyticsView must not show history skeleton when all habits are <= 60 days old'
  );
  assert.equal(recentAnalyticsHtml.includes('Loading total check-ins'), false);
  assert.equal(
    recentAnalyticsHtml.includes('Loading 90-day completion rate by day of week'),
    false
  );

  // 3. Error state renders inline retry banner and 60-day scope labels in both views
  historicalFetchImpl = async () => ({
    success: false,
    isConfigured: true,
    error: 'Internal DB error',
  });
  await readStoreSnapshot().loadHistoricalLogs();

  const errorHeatmapHtml = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, { habits: [olderHabit], logs: recentLogs })
  );
  assert.ok(
    errorHeatmapHtml.includes('role="alert"'),
    'MinimalHeatmap should render an inline alert banner when historyError is set'
  );
  assert.ok(
    errorHeatmapHtml.includes('Retry'),
    'MinimalHeatmap error banner should include Retry button'
  );
  assert.ok(
    errorHeatmapHtml.includes('last 60 days'),
    'MinimalHeatmap should mark visible figures as limited to the last 60 days on error'
  );

  const errorAnalyticsHtml = renderToStaticMarkup(
    React.createElement(AnalyticsView, { habits: [olderHabit], logs: recentLogs })
  );
  assert.ok(
    errorAnalyticsHtml.includes('role="alert"'),
    'AnalyticsView should render an inline alert banner when historyError is set'
  );
  assert.ok(
    errorAnalyticsHtml.includes('Retry'),
    'AnalyticsView error banner should include Retry button'
  );
  assert.ok(
    errorAnalyticsHtml.includes('Last 60 days only'),
    'AnalyticsView should mark history-dependent metrics as limited to the last 60 days on error'
  );
  assert.ok(
    errorAnalyticsHtml.includes('Completion rate by weekday (last 60 days)'),
    'AnalyticsView should update weekday chart label to last 60 days on error'
  );

  // 4. After retry succeeds, skeletons and error banner disappear
  historicalFetchImpl = async () => ({
    success: true,
    isConfigured: true,
    logs: {},
  });
  await readStoreSnapshot().loadHistoricalLogs();

  const loadedHeatmapHtml = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, { habits: [olderHabit], logs: recentLogs })
  );
  assert.equal(loadedHeatmapHtml.includes('role="alert"'), false);
  assert.equal(loadedHeatmapHtml.includes('Loading 52-week completion totals'), false);
  assert.ok(loadedHeatmapHtml.includes('past 52 weeks'));

  const loadedAnalyticsHtml = renderToStaticMarkup(
    React.createElement(AnalyticsView, { habits: [olderHabit], logs: recentLogs })
  );
  assert.equal(loadedAnalyticsHtml.includes('role="alert"'), false);
  assert.equal(loadedAnalyticsHtml.includes('Loading longest streak'), false);
  assert.ok(loadedAnalyticsHtml.includes('Completion rate by weekday (90 days)'));
});
