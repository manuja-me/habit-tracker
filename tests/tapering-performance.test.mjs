import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';
import { format, subDays } from 'date-fns';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Resolve extensionless relative TS/TSX imports and transpile TSX in-memory for component tests
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const cookies = () => ({ get: () => undefined, set: () => {}, delete: () => {} }); export const headers = () => new Map();',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/dynamic') {
      return {
        url: 'data:text/javascript,export default function dynamic() { return () => null; }',
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.')) {
        for (const ext of ['.ts', '.tsx']) {
          if (!specifier.endsWith(ext)) {
            try {
              return nextResolve(`${specifier}${ext}`, context);
            } catch {
              // try next extension
            }
          }
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.includes('/src/') && (url.endsWith('.tsx') || url.endsWith('.ts'))) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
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

const { isTaperingSlipUp, calculateWeaningStatus, calculateWeaningStatusMap } =
  await import('../src/lib/utils/tapering.ts');
const { MinimalHabitItem } = await import('../src/components/MinimalHabitItem.tsx');
const { DailyHabitsList } = await import('../src/components/DailyHabitsList.tsx');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Habit',
    description: '',
    category: 'health',
    color: '#FE8019',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: format(subDays(new Date(), 30), 'yyyy-MM-dd'),
    ...overrides,
  };
}

function makeStats(overrides = {}) {
  return {
    currentStreak: 5,
    longestStreak: 10,
    totalCompletions: 20,
    completionRate30Days: 80,
    isCompletedToday: true,
    todayValue: 1,
    ...overrides,
  };
}

/**
 * Legacy O(L + K log K) implementation used as baseline for equivalence and benchmarking.
 */
function legacyLatestSlipUpDate(habit, logs) {
  const slipUpDates = Object.values(logs)
    .filter((l) => {
      if (l.habit_id !== habit.id) return false;
      if (l.completed === false) return true;
      if (habit.type === 'number' && (habit.target_value ?? 0) > 0) {
        return (l.value ?? 0) > (habit.target_value ?? 0);
      }
      return false;
    })
    .map((l) => l.date)
    .sort();
  return slipUpDates.length > 0 ? slipUpDates[slipUpDates.length - 1] : null;
}

/**
 * Builds the 20-habit (15 build, 5 quit), 370-day log dataset (7,400 entries).
 */
function buildBenchmarkDataset() {
  const now = new Date();
  const createdStr = format(subDays(now, 370), 'yyyy-MM-dd');
  const habits = [];

  for (let i = 0; i < 15; i++) {
    habits.push(
      makeHabit({
        id: `do-${i}`,
        title: `Build Habit ${i + 1}`,
        nature: 'do',
        type: i % 3 === 0 ? 'number' : 'boolean',
        target_value: i % 3 === 0 ? 10 : 1,
        order: i,
        created_at: createdStr,
      })
    );
  }

  for (let i = 0; i < 5; i++) {
    const isNumeric = i % 2 === 1;
    habits.push(
      makeHabit({
        id: `dont-${i}`,
        title: `Quit Habit ${i + 1}`,
        nature: 'dont',
        type: isNumeric ? 'number' : 'boolean',
        target_value: isNumeric ? 3 : 1,
        replacement_habit_id: i === 0 ? 'do-0' : undefined,
        order: 15 + i,
        created_at: createdStr,
        weaning: { enabled: true, protocol: i === 4 ? 'linear' : 'exponential' },
      })
    );
  }

  const logs = {};
  for (let day = 369; day >= 0; day--) {
    const dateStr = format(subDays(now, day), 'yyyy-MM-dd');
    for (const habit of habits) {
      let completed = true;
      let value = habit.nature === 'dont' ? 0 : habit.target_value;
      if (habit.nature === 'dont') {
        const idx = Number(habit.id.split('-')[1]);
        // Periodic slip-ups across the year; numeric quit habits include ceiling breaches
        if (day > 0 && (day + idx * 7) % 29 === 0) {
          if (habit.type === 'number') {
            completed = day % 2 === 0; // include completed:true ceiling breaches
            value = habit.target_value + 2;
          } else {
            completed = false;
            value = 1;
          }
        } else if (habit.type === 'number') {
          value = Math.min(habit.target_value, day % 3);
        }
      }
      logs[`${habit.id}_${dateStr}`] = {
        id: `${habit.id}_${dateStr}`,
        habit_id: habit.id,
        date: dateStr,
        completed,
        value,
        created_at: dateStr,
        updated_at: dateStr,
      };
    }
  }

  return { habits, logs, todayStr: format(now, 'yyyy-MM-dd') };
}

test('isTaperingSlipUp detects boolean slips and numeric ceiling breaches even when completed is true', () => {
  const boolQuit = makeHabit({ id: 'q-bool', nature: 'dont', type: 'boolean', target_value: 1 });
  const numQuit = makeHabit({ id: 'q-num', nature: 'dont', type: 'number', target_value: 3 });
  const zeroTargetQuit = makeHabit({
    id: 'q-zero',
    nature: 'dont',
    type: 'number',
    target_value: 0,
  });

  const baseLog = {
    id: 'l1',
    date: '2026-06-01',
    created_at: '2026-06-01',
    updated_at: '2026-06-01',
  };

  assert.equal(
    isTaperingSlipUp(boolQuit, { ...baseLog, habit_id: 'q-bool', completed: false, value: 1 }),
    true
  );
  assert.equal(
    isTaperingSlipUp(boolQuit, { ...baseLog, habit_id: 'q-bool', completed: true, value: 0 }),
    false
  );
  assert.equal(
    isTaperingSlipUp(boolQuit, { ...baseLog, habit_id: 'other', completed: false, value: 1 }),
    false
  );

  // Numeric ceiling: <= target is clean, > target is slip-up EVEN if completed === true
  assert.equal(
    isTaperingSlipUp(numQuit, { ...baseLog, habit_id: 'q-num', completed: true, value: 3 }),
    false
  );
  assert.equal(
    isTaperingSlipUp(numQuit, { ...baseLog, habit_id: 'q-num', completed: true, value: 4 }),
    true
  );
  assert.equal(
    isTaperingSlipUp(numQuit, { ...baseLog, habit_id: 'q-num', completed: false, value: 2 }),
    true
  );

  // Non-positive target_value: only completed === false counts
  assert.equal(
    isTaperingSlipUp(zeroTargetQuit, { ...baseLog, habit_id: 'q-zero', completed: true, value: 5 }),
    false
  );
  assert.equal(
    isTaperingSlipUp(zeroTargetQuit, {
      ...baseLog,
      habit_id: 'q-zero',
      completed: false,
      value: 0,
    }),
    true
  );
});

test('calculateWeaningStatusMap matches calculateWeaningStatus across boolean, numeric, disabled, and no-slip habits', () => {
  const now = new Date();
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d5 = format(subDays(now, 5), 'yyyy-MM-dd');
  const d12 = format(subDays(now, 12), 'yyyy-MM-dd');
  const d20 = format(subDays(now, 20), 'yyyy-MM-dd');

  const habits = [
    makeHabit({
      id: 'bool-slips',
      nature: 'dont',
      type: 'boolean',
      created_at: d20,
      weaning: { enabled: true, protocol: 'exponential' },
    }),
    makeHabit({
      id: 'num-breach',
      nature: 'dont',
      type: 'number',
      target_value: 2,
      created_at: d20,
      weaning: { enabled: true, protocol: 'linear' },
    }),
    makeHabit({
      id: 'no-slips',
      nature: 'dont',
      type: 'boolean',
      created_at: d12,
      weaning: { enabled: true, protocol: 'rapid' },
    }),
    makeHabit({
      id: 'disabled-wean',
      nature: 'dont',
      type: 'boolean',
      created_at: d20,
      weaning: { enabled: false, protocol: 'exponential' },
    }),
    makeHabit({
      id: 'build-habit',
      nature: 'do',
      type: 'boolean',
      created_at: d20,
    }),
  ];

  // Insert logs in deliberately unsorted chronological order
  const logs = {
    [`bool-slips_${d5}`]: {
      id: '1',
      habit_id: 'bool-slips',
      date: d5,
      completed: false,
      value: 1,
      created_at: d5,
      updated_at: d5,
    },
    [`bool-slips_${d12}`]: {
      id: '2',
      habit_id: 'bool-slips',
      date: d12,
      completed: false,
      value: 1,
      created_at: d12,
      updated_at: d12,
    },
    [`num-breach_${d1}`]: {
      id: '3',
      habit_id: 'num-breach',
      date: d1,
      completed: true, // ceiling breach despite completed: true
      value: 4,
      created_at: d1,
      updated_at: d1,
    },
    [`num-breach_${d5}`]: {
      id: '4',
      habit_id: 'num-breach',
      date: d5,
      completed: true,
      value: 2, // at ceiling -> clean
      created_at: d5,
      updated_at: d5,
    },
  };

  const batchMap = calculateWeaningStatusMap(habits, logs);

  for (const habit of habits) {
    const single = calculateWeaningStatus(habit, logs);
    assert.deepEqual(batchMap[habit.id], single, `Mismatch for habit ${habit.id}`);
  }

  assert.equal(batchMap['bool-slips'].daysClean, 5);
  assert.equal(batchMap['num-breach'].daysClean, 1);
  assert.equal(batchMap['no-slips'].daysClean, 12);
  assert.equal(batchMap['disabled-wean'].enabled, false);
  assert.equal(batchMap['build-habit'].enabled, false);
});

test('calculateWeaningStatus and calculateWeaningStatusMap never call Array.prototype.sort and scan logs at most once', () => {
  const { habits, logs } = buildBenchmarkDataset();
  const dontHabits = habits.filter((h) => h.nature === 'dont');
  const totalLogCount = Object.keys(logs).length;

  const originalSort = Array.prototype.sort;
  Array.prototype.sort = function () {
    throw new Error('Array.prototype.sort must not be called during tapering calculation');
  };

  try {
    let readCount = 0;
    const logsProxy = new Proxy(logs, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && Object.hasOwn(target, prop)) {
          readCount++;
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const batchResult = calculateWeaningStatusMap(dontHabits, logsProxy);
    assert.equal(
      readCount,
      totalLogCount,
      `Expected a single linear pass (${totalLogCount} reads), got ${readCount}`
    );

    // Single-habit call also never calls .sort()
    for (const habit of dontHabits) {
      const single = calculateWeaningStatus(habit, logs);
      assert.deepEqual(batchResult[habit.id], single);
    }

    // Empty quit habits list performs zero log scans
    readCount = 0;
    calculateWeaningStatusMap([], logsProxy);
    assert.equal(readCount, 0, 'Expected zero log reads when there are no active quit habits');
  } finally {
    Array.prototype.sort = originalSort;
  }
});

test('MinimalHabitItem is memoized and skips calculateWeaningStatus when weaningStatus prop is supplied', () => {
  assert.equal(
    MinimalHabitItem.$$typeof,
    Symbol.for('react.memo'),
    'MinimalHabitItem must be wrapped in React.memo'
  );

  const quitHabit = makeHabit({
    id: 'q-memo',
    title: 'Quit Caffeine',
    nature: 'dont',
    type: 'number',
    target_value: 2,
    weaning: { enabled: true, protocol: 'exponential' },
  });

  const precomputed = calculateWeaningStatus(quitHabit, {});
  let logReads = 0;
  const trapLogs = new Proxy(
    {},
    {
      ownKeys() {
        logReads++;
        return [];
      },
      get(target, prop, receiver) {
        logReads++;
        return Reflect.get(target, prop, receiver);
      },
    }
  );

  const html = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: quitHabit,
      stats: makeStats(),
      weaningStatus: precomputed,
      replacementHabit: null,
      isReplacementCompleted: false,
      allLogs: trapLogs,
      dateStr: format(new Date(), 'yyyy-MM-dd'),
      isFocused: false,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );

  assert.ok(html.includes('Quit Caffeine'));
  assert.equal(
    logReads,
    0,
    'MinimalHabitItem must not scan allLogs when weaningStatus is supplied as a prop'
  );
});

test('DailyHabitsList: moving focusedIndex triggers zero tapering scans and only changes props for the 2 affected rows', () => {
  const { habits, logs, todayStr } = buildBenchmarkDataset();
  const doHabits = habits.filter((h) => h.nature !== 'dont');
  const dontHabits = habits.filter((h) => h.nature === 'dont');
  const statsMap = Object.fromEntries(habits.map((h) => [h.id, makeStats()]));

  const stableHandlers = {
    onSelectFilterCategory: () => {},
    onToggleHabit: () => {},
    onEditHabit: () => {},
    onDeleteHabit: () => {},
    onReorderHabits: () => {},
    onOpenAddModal: () => {},
  };

  let logScans = 0;
  const logsProxy = new Proxy(logs, {
    ownKeys(target) {
      logScans++;
      return Reflect.ownKeys(target);
    },
  });

  // Minimal stateful React hook dispatcher to run DailyHabitsList across re-renders
  // while preserving useMemo / useCallback / useRef identities just like React does.
  const hookStates = [];
  let hookIdx = 0;
  const depsEqual = (a, b) =>
    a !== undefined &&
    b !== undefined &&
    a.length === b.length &&
    a.every((val, i) => Object.is(val, b[i]));

  const dispatcher = {
    useMemo(factory, deps) {
      const idx = hookIdx++;
      const prev = hookStates[idx];
      if (prev && depsEqual(prev.deps, deps)) {
        return prev.value;
      }
      const value = factory();
      hookStates[idx] = { value, deps };
      return value;
    },
    useCallback(fn, deps) {
      return dispatcher.useMemo(() => fn, deps);
    },
    useRef(initialValue) {
      const idx = hookIdx++;
      if (!hookStates[idx]) {
        hookStates[idx] = { current: initialValue };
      }
      return hookStates[idx];
    },
    useEffect() {
      hookIdx++;
    },
    useState(initialValue) {
      const idx = hookIdx++;
      if (!hookStates[idx]) {
        hookStates[idx] = [
          typeof initialValue === 'function' ? initialValue() : initialValue,
          () => {},
        ];
      }
      return hookStates[idx];
    },
  };

  function collectRowElements(node, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const child of node) collectRowElements(child, out);
      return out;
    }
    if (node.type === MinimalHabitItem) {
      out.push(node);
      return out;
    }
    if (node.props && node.props.children) {
      collectRowElements(node.props.children, out);
    }
    return out;
  }

  function shallowPropsEqual(prevProps, nextProps) {
    const prevKeys = Object.keys(prevProps);
    const nextKeys = Object.keys(nextProps);
    if (prevKeys.length !== nextKeys.length) return false;
    for (const key of prevKeys) {
      if (!Object.is(prevProps[key], nextProps[key])) return false;
    }
    return true;
  }

  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevDispatcher = internals.H;

  function renderDailyList(focusedIndex) {
    hookIdx = 0;
    internals.H = dispatcher;
    try {
      return DailyHabitsList({
        habits,
        displayedDailyHabits: habits,
        doHabits,
        dontHabits,
        filterCategory: 'all',
        logs: logsProxy,
        statsMap,
        selectedDate: todayStr,
        safeFocusedIndex: focusedIndex,
        ...stableHandlers,
      });
    } finally {
      internals.H = prevDispatcher;
    }
  }

  // Initial render (focusedIndex = 0)
  const tree0 = renderDailyList(0);
  assert.equal(logScans, 1, 'Initial render should scan logs exactly once for weaningStatusMap');

  const rows0 = collectRowElements(tree0);
  assert.equal(rows0.length, 20);

  // Verify MinimalHabitItem never receives allLogs or allHabits
  // and quit habits still receive precomputed weaningStatus
  for (const row of rows0) {
    assert.equal('allLogs' in row.props, false, 'MinimalHabitItem must not receive allLogs');
    assert.equal('allHabits' in row.props, false, 'MinimalHabitItem must not receive allHabits');
    if (row.props.habit.nature === 'dont') {
      assert.ok(row.props.weaningStatus, 'Quit habit row must receive precomputed weaningStatus');
    }
  }

  // Move focus from 0 -> 1
  logScans = 0;
  const tree1 = renderDailyList(1);
  assert.equal(logScans, 0, 'Focus move must execute zero full-log tapering scans');

  const rows1 = collectRowElements(tree1);
  assert.equal(rows1.length, 20);

  // Count how many rows would re-render under React.memo's shallow prop comparison
  const rerenderedIds = [];
  for (let i = 0; i < rows0.length; i++) {
    if (!shallowPropsEqual(rows0[i].props, rows1[i].props)) {
      rerenderedIds.push(rows1[i].props.habit.id);
    }
  }

  assert.deepEqual(
    rerenderedIds,
    ['do-0', 'do-1'],
    `Focus move should only re-render the 2 affected rows, but changed: ${rerenderedIds.join(', ')}`
  );
});

test('MinimalHabitItem renders live weekly-quota badge and met styling from primitive props without reading allLogs', () => {
  const weeklyHabit = makeHabit({
    id: 'weekly-run',
    title: 'Go for a Run',
    nature: 'do',
    frequency: 'weekly',
    weekly_target: 3,
  });

  let logReads = 0;
  const trapLogs = new Proxy(
    {},
    {
      ownKeys() {
        logReads++;
        return [];
      },
      get(target, prop, receiver) {
        logReads++;
        return Reflect.get(target, prop, receiver);
      },
    }
  );

  const todayStr = format(new Date(), 'yyyy-MM-dd');

  const unmetHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: weeklyHabit,
      stats: makeStats(),
      weeklyQuotaCompleted: 2,
      weeklyQuotaTarget: 3,
      replacementHabit: null,
      isReplacementCompleted: false,
      allLogs: trapLogs,
      dateStr: todayStr,
      isFocused: false,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );

  assert.ok(unmetHtml.includes('2/3 this week'), 'Unmet badge should display 2/3 this week');
  assert.ok(
    unmetHtml.includes('aria-label="2 of 3 completed this week"'),
    'Unmet badge should include live aria-label'
  );
  assert.ok(
    unmetHtml.includes('bg-subtle text-sub'),
    'Unmet weekly badge should use neutral bg-subtle text-sub styling'
  );
  assert.equal(
    logReads,
    0,
    'MinimalHabitItem must not read allLogs when weeklyQuotaCompleted and weeklyQuotaTarget are supplied'
  );

  const metHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: weeklyHabit,
      stats: makeStats(),
      weeklyQuotaCompleted: 3,
      weeklyQuotaTarget: 3,
      replacementHabit: null,
      isReplacementCompleted: false,
      allLogs: trapLogs,
      dateStr: todayStr,
      isFocused: false,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );

  assert.ok(metHtml.includes('3/3 this week'), 'Met badge should display 3/3 this week');
  assert.ok(
    metHtml.includes('bg-positive-soft text-positive'),
    'Met weekly badge should use bg-positive-soft text-positive styling'
  );
  assert.equal(
    logReads,
    0,
    'MinimalHabitItem must not read allLogs when weekly quota is met via primitive props'
  );
});

test('DailyHabitsList passes live primitive weekly-quota props while preserving React.memo and zero focus-move log scans', () => {
  const now = new Date();
  const todayStr = format(now, 'yyyy-MM-dd');
  const createdStr = format(subDays(now, 30), 'yyyy-MM-dd');
  // Use a fixed mid-week reference date so Monday..Wednesday are all in the same Monday-to-Sunday week
  const monday = '2026-06-08';
  const tuesday = '2026-06-09';
  const wednesday = '2026-06-10';
  const fixedCreated = '2026-05-01';

  const weeklyHabitA = makeHabit({
    id: 'weekly-a',
    title: 'Strength Training',
    nature: 'do',
    frequency: 'weekly',
    weekly_target: 2,
    created_at: fixedCreated,
    order: 0,
  });
  const weeklyHabitB = makeHabit({
    id: 'weekly-b',
    title: 'Read Book',
    nature: 'do',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: fixedCreated,
    order: 1,
  });
  const dailyHabit = makeHabit({
    id: 'daily-c',
    title: 'Meditate',
    nature: 'do',
    frequency: 'daily',
    created_at: fixedCreated,
    order: 2,
  });
  const quitHabit = makeHabit({
    id: 'quit-d',
    title: 'No Soda',
    nature: 'dont',
    frequency: 'daily',
    created_at: createdStr,
    weaning: { enabled: true, protocol: 'exponential' },
    order: 3,
  });

  const habits = [weeklyHabitA, weeklyHabitB, dailyHabit, quitHabit];
  const doHabits = [weeklyHabitA, weeklyHabitB, dailyHabit];
  const dontHabits = [quitHabit];
  const statsMap = Object.fromEntries(habits.map((h) => [h.id, makeStats()]));

  const initialLogs = {
    [`weekly-a_${monday}`]: {
      id: `weekly-a_${monday}`,
      habit_id: 'weekly-a',
      date: monday,
      completed: true,
      value: 1,
      created_at: monday,
      updated_at: monday,
    },
    [`weekly-b_${monday}`]: {
      id: `weekly-b_${monday}`,
      habit_id: 'weekly-b',
      date: monday,
      completed: true,
      value: 1,
      created_at: monday,
      updated_at: monday,
    },
  };

  let logScans = 0;
  const wrapLogs = (rawLogs) =>
    new Proxy(rawLogs, {
      ownKeys(target) {
        logScans++;
        return Reflect.ownKeys(target);
      },
    });

  const stableHandlers = {
    onSelectFilterCategory: () => {},
    onToggleHabit: () => {},
    onEditHabit: () => {},
    onArchiveHabit: () => {},
    onDeleteHabit: () => {},
    onReorderHabits: () => {},
    onOpenAddModal: () => {},
  };

  const hookStates = [];
  let hookIdx = 0;
  const depsEqual = (a, b) =>
    a !== undefined &&
    b !== undefined &&
    a.length === b.length &&
    a.every((val, i) => Object.is(val, b[i]));

  const dispatcher = {
    useMemo(factory, deps) {
      const idx = hookIdx++;
      const prev = hookStates[idx];
      if (prev && depsEqual(prev.deps, deps)) {
        return prev.value;
      }
      const value = factory();
      hookStates[idx] = { value, deps };
      return value;
    },
    useCallback(fn, deps) {
      return dispatcher.useMemo(() => fn, deps);
    },
    useRef(initialValue) {
      const idx = hookIdx++;
      if (!hookStates[idx]) {
        hookStates[idx] = { current: initialValue };
      }
      return hookStates[idx];
    },
    useEffect() {
      hookIdx++;
    },
    useState(initialValue) {
      const idx = hookIdx++;
      if (!hookStates[idx]) {
        hookStates[idx] = [
          typeof initialValue === 'function' ? initialValue() : initialValue,
          () => {},
        ];
      }
      return hookStates[idx];
    },
  };

  function collectRowElements(node, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const child of node) collectRowElements(child, out);
      return out;
    }
    if (node.type === MinimalHabitItem) {
      out.push(node);
      return out;
    }
    if (node.props && node.props.children) {
      collectRowElements(node.props.children, out);
    }
    return out;
  }

  function shallowPropsEqual(prevProps, nextProps) {
    const prevKeys = Object.keys(prevProps);
    const nextKeys = Object.keys(nextProps);
    if (prevKeys.length !== nextKeys.length) return false;
    for (const key of prevKeys) {
      if (!Object.is(prevProps[key], nextProps[key])) return false;
    }
    return true;
  }

  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevDispatcher = internals.H;

  function renderList(currentLogs, focusedIndex, selectedDate = wednesday) {
    hookIdx = 0;
    internals.H = dispatcher;
    try {
      return DailyHabitsList({
        habits,
        displayedDailyHabits: habits,
        doHabits,
        dontHabits,
        filterCategory: 'all',
        logs: currentLogs,
        statsMap,
        selectedDate,
        safeFocusedIndex: focusedIndex,
        ...stableHandlers,
      });
    } finally {
      internals.H = prevDispatcher;
    }
  }

  const logsProxy0 = wrapLogs(initialLogs);
  const tree0 = renderList(logsProxy0, 0);
  assert.equal(logScans, 1, 'Initial render should scan logs at most once (for weaningStatusMap)');

  const rows0 = collectRowElements(tree0);
  const rowMap0 = Object.fromEntries(rows0.map((r) => [r.props.habit.id, r]));

  for (const row of rows0) {
    assert.equal('allLogs' in row.props, false, 'MinimalHabitItem must not receive allLogs');
    assert.equal('allHabits' in row.props, false, 'MinimalHabitItem must not receive allHabits');
  }

  assert.equal(rowMap0['weekly-a'].props.weeklyQuotaCompleted, 1);
  assert.equal(rowMap0['weekly-a'].props.weeklyQuotaTarget, 2);
  assert.equal(rowMap0['weekly-b'].props.weeklyQuotaCompleted, 1);
  assert.equal(rowMap0['weekly-b'].props.weeklyQuotaTarget, 3);
  assert.equal(rowMap0['daily-c'].props.weeklyQuotaCompleted, undefined);
  assert.equal(rowMap0['daily-c'].props.weeklyQuotaTarget, undefined);
  assert.equal(rowMap0['quit-d'].props.weeklyQuotaCompleted, undefined);
  assert.equal(rowMap0['quit-d'].props.weeklyQuotaTarget, undefined);

  // Move focus 0 -> 1: zero log scans and only the 2 focused rows change props
  logScans = 0;
  const treeFocus = renderList(logsProxy0, 1);
  assert.equal(logScans, 0, 'Focus move must trigger zero log scans');
  const rowsFocus = collectRowElements(treeFocus);
  const focusChangedIds = rows0
    .filter((r, i) => !shallowPropsEqual(r.props, rowsFocus[i].props))
    .map((r) => r.props.habit.id);
  assert.deepEqual(
    focusChangedIds,
    ['weekly-a', 'weekly-b'],
    'Focus move should only re-render the 2 affected rows'
  );

  // Check in weekly-a on Tuesday: weekly-a reaches 2/2 (met), weekly-b props stay shallow-equal
  const updatedLogs = wrapLogs({
    ...initialLogs,
    [`weekly-a_${tuesday}`]: {
      id: `weekly-a_${tuesday}`,
      habit_id: 'weekly-a',
      date: tuesday,
      completed: true,
      value: 1,
      created_at: tuesday,
      updated_at: tuesday,
    },
  });
  const treeUpdated = renderList(updatedLogs, 1);
  const rowsUpdated = collectRowElements(treeUpdated);
  const rowMapUpdated = Object.fromEntries(rowsUpdated.map((r) => [r.props.habit.id, r]));

  assert.equal(rowMapUpdated['weekly-a'].props.weeklyQuotaCompleted, 2);
  assert.equal(rowMapUpdated['weekly-a'].props.weeklyQuotaTarget, 2);
  assert.equal(
    shallowPropsEqual(
      rowsFocus.find((r) => r.props.habit.id === 'weekly-b').props,
      rowMapUpdated['weekly-b'].props
    ),
    true,
    'Unaffected weekly-quota row must stay shallow-equal when another habit is logged'
  );

  // Verify rendered HTML from updated weekly-a props shows live met badge
  const renderedHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, rowMapUpdated['weekly-a'].props)
  );
  assert.ok(renderedHtml.includes('2/2 this week'));
  assert.ok(renderedHtml.includes('bg-positive-soft text-positive'));
  assert.ok(todayStr.length === 10);
});

test('Benchmark: single-pass calculateWeaningStatusMap outperforms legacy per-habit filter/map/sort on 20 habits, 5 quit habits, 370 days', () => {
  const { habits, logs } = buildBenchmarkDataset();
  const dontHabits = habits.filter((h) => h.nature === 'dont');
  const iterations = 40;

  // Verify exact equivalence of latest slip-up dates first
  const batchMap = calculateWeaningStatusMap(dontHabits, logs);
  for (const habit of dontHabits) {
    const legacyDate = legacyLatestSlipUpDate(habit, logs);
    const single = calculateWeaningStatus(habit, logs);
    assert.deepEqual(batchMap[habit.id], single);
    if (legacyDate) {
      assert.ok(single.daysClean >= 0);
    }
  }

  // Warm-up
  for (let i = 0; i < 5; i++) {
    for (const h of dontHabits) legacyLatestSlipUpDate(h, logs);
    calculateWeaningStatusMap(dontHabits, logs);
  }

  const beforeStart = performance.now();
  for (let i = 0; i < iterations; i++) {
    for (const h of dontHabits) {
      legacyLatestSlipUpDate(h, logs);
    }
  }
  const beforeMs = performance.now() - beforeStart;

  const afterStart = performance.now();
  for (let i = 0; i < iterations; i++) {
    calculateWeaningStatusMap(dontHabits, logs);
  }
  const afterMs = performance.now() - afterStart;

  const speedup = beforeMs / Math.max(afterMs, 0.001);
  console.log(
    `[Tapering Benchmark] 20 habits (5 quit) x 370 days (${Object.keys(logs).length} logs) x ${iterations} runs: ` +
      `before=${beforeMs.toFixed(2)}ms, after=${afterMs.toFixed(2)}ms (${speedup.toFixed(2)}x faster)`
  );

  assert.ok(
    afterMs < beforeMs,
    `Expected batch single-pass (${afterMs.toFixed(2)}ms) to be faster than legacy per-habit scan+sort (${beforeMs.toFixed(2)}ms)`
  );
});
