import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// Track generateHeatmapData invocations to verify unmounted rows and unaffected habits skip work
const heatmapDataCalls = [];
globalThis.__heatmapPerfTestCalls = heatmapDataCalls;

registerHooks({
  resolve(specifier, context, nextResolve) {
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
      if (url.endsWith('/src/lib/utils/streaks.ts')) {
        source = source.replace(
          'export function generateHeatmapData(',
          'export function generateHeatmapData(...__args) { globalThis.__heatmapPerfTestCalls.push({ filterHabitId: __args[3] ?? null, habitCount: __args[0]?.length ?? 0 }); return __generateHeatmapDataImpl(...__args); }\nfunction __generateHeatmapDataImpl('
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

const { MinimalHeatmap, INITIAL_EAGER_HABIT_ROWS, partitionLogsByHabit } =
  await import('../src/components/MinimalHeatmap.tsx');
const { calculateHabitStats } = await import('../src/lib/utils/streaks.ts');

function makeHabit(index, overrides = {}) {
  return {
    id: `habit-${index}`,
    title: `Habit ${index}`,
    category: 'health',
    color: '#FE8019',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: index,
    created_at: '2025-01-01T00:00:00.000Z',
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
    created_at: `${date}T08:00:00.000Z`,
    updated_at: `${date}T08:00:00.000Z`,
    ...overrides,
  };
}

test('MinimalHeatmap bounds initial mounted grids and DOM size across 10, 20, and 40 active habits', () => {
  const counts = [10, 20, 40];
  const buttonCounts = [];

  for (const n of counts) {
    heatmapDataCalls.length = 0;
    const habits = Array.from({ length: n }, (_, i) => makeHabit(i + 1));
    const logs = {};
    const statsMap = {};
    for (const h of habits) {
      logs[`${h.id}_2026-12-20`] = makeLog(h.id, '2026-12-20');
      statsMap[h.id] = calculateHabitStats(h, logs);
    }

    const html = renderToStaticMarkup(
      React.createElement(MinimalHeatmap, { habits, logs, statsMap })
    );

    const grids = html.match(/role="grid"/g) ?? [];
    const placeholders = html.match(/data-heatmap-placeholder="/g) ?? [];
    const buttons = html.match(/<button\b/g) ?? [];
    const elements = html.match(/<[a-zA-Z][a-zA-Z0-9-]*\b/g) ?? [];

    assert.equal(
      grids.length,
      1 + INITIAL_EAGER_HABIT_ROWS,
      `expected 1 overall + ${INITIAL_EAGER_HABIT_ROWS} eager habit grids for ${n} habits`
    );
    assert.equal(
      placeholders.length,
      n - INITIAL_EAGER_HABIT_ROWS,
      `expected ${n - INITIAL_EAGER_HABIT_ROWS} deferred placeholders for ${n} habits`
    );
    assert.equal(
      buttons.length,
      (1 + INITIAL_EAGER_HABIT_ROWS) * 364,
      'initial button count must remain constant regardless of total active habits'
    );
    assert.ok(
      elements.length < 8000,
      `initial DOM elements (${elements.length}) for ${n} habits must stay below 8,000`
    );

    // generateHeatmapData must only run for overall + eager rows (skipped for deferred rows)
    assert.equal(
      heatmapDataCalls.length,
      1 + INITIAL_EAGER_HABIT_ROWS,
      `expected generateHeatmapData to skip all ${n - INITIAL_EAGER_HABIT_ROWS} unmounted rows`
    );
    buttonCounts.push(buttons.length);
  }

  assert.equal(buttonCounts[0], buttonCounts[1]);
  assert.equal(buttonCounts[1], buttonCounts[2]);
});

test('MinimalHeatmap eliminates interleaved scrollWidth/scrollLeft effects and uses CSS right-edge anchoring', () => {
  const source = readFileSync(
    new URL('../src/components/MinimalHeatmap.tsx', import.meta.url),
    'utf8'
  );

  assert.equal(
    source.includes('scrollWidth'),
    false,
    'MinimalHeatmap must not read scrollWidth on mount'
  );
  assert.equal(
    source.includes('scrollLeft'),
    false,
    'MinimalHeatmap must not write scrollLeft on mount'
  );

  const habits = [makeHabit(1), makeHabit(2)];
  const html = renderToStaticMarkup(React.createElement(MinimalHeatmap, { habits, logs: {} }));
  const scrollContainers = html.match(/flex flex-row-reverse overflow-x-auto/g) ?? [];
  assert.equal(
    scrollContainers.length,
    3,
    'each mounted HeatmapGrid scroll container must use flex-row-reverse for CSS right-edge anchoring'
  );
});

test('HeatmapGrid uses delegated handlers with data-day-index and static level classes instead of inline cell styles', () => {
  const source = readFileSync(
    new URL('../src/components/MinimalHeatmap.tsx', import.meta.url),
    'utf8'
  );

  // No per-cell inline handler closures or cellRefs array
  assert.equal(source.includes('cellRefs'), false, 'per-cell ref array must be removed');
  assert.equal(
    source.includes('onClick={() => selectDay'),
    false,
    'inline cell onClick closure must be removed'
  );
  assert.equal(
    source.includes('onFocus={() => selectDay'),
    false,
    'inline cell onFocus closure must be removed'
  );
  assert.equal(
    source.includes('onKeyDown={(event) => handleKeyDown'),
    false,
    'inline cell onKeyDown closure must be removed'
  );

  // Verify rendered markup has data-day-index on every day button and zero inline styles on cells
  const habits = [makeHabit(1)];
  const logs = { 'habit-1_2026-12-20': makeLog('habit-1', '2026-12-20') };
  const html = renderToStaticMarkup(React.createElement(MinimalHeatmap, { habits, logs }));

  const dayIndexAttrs = html.match(/data-day-index="\d+"/g) ?? [];
  assert.equal(dayIndexAttrs.length, 2 * 364, 'every day button must expose data-day-index');

  // Only the 5 intensity legend squares should carry an inline style attribute
  const styleAttrs = html.match(/\bstyle="/g) ?? [];
  assert.equal(
    styleAttrs.length,
    5,
    'day cells must use static CSS level classes rather than inline style objects'
  );

  assert.ok(
    html.includes('bg-[var(--heatmap-0)]') && html.includes('bg-[var(--heatmap-4)]'),
    'rendered cells must use static --heatmap-* token classes'
  );
});

test('partitionLogsByHabit preserves slice references for unaffected habits on historical log merge', () => {
  const habitCount = 40;
  const initialLogs = {};
  for (let i = 1; i <= habitCount; i++) {
    const id = `habit-${i}`;
    initialLogs[`${id}_2026-12-20`] = makeLog(id, '2026-12-20');
  }

  const initialSlices = partitionLogsByHabit(initialLogs);
  assert.equal(initialSlices.size, habitCount);

  // Simulate executeHistoricalLogLoad merging older logs for only 2 out of 40 habits
  const mergedLogs = {
    ...initialLogs,
    'habit-2_2026-06-15': makeLog('habit-2', '2026-06-15'),
    'habit-17_2026-05-01': makeLog('habit-17', '2026-05-01'),
  };

  const nextSlices = partitionLogsByHabit(mergedLogs, initialSlices);

  let unchangedRefs = 0;
  let changedRefs = 0;
  for (let i = 1; i <= habitCount; i++) {
    const id = `habit-${i}`;
    if (nextSlices.get(id) === initialSlices.get(id)) {
      unchangedRefs++;
    } else {
      changedRefs++;
    }
  }

  assert.equal(
    unchangedRefs,
    38,
    '38 unaffected habits must retain identical log slice object references'
  );
  assert.equal(changedRefs, 2, 'only the 2 habits with newly merged logs should get new slices');
  assert.notEqual(nextSlices.get('habit-2'), initialSlices.get('habit-2'));
  assert.notEqual(nextSlices.get('habit-17'), initialSlices.get('habit-17'));
});

test('MinimalHeatmap keeps focus-retention and selected-cell guards against unmounting active rows', () => {
  const source = readFileSync(
    new URL('../src/components/MinimalHeatmap.tsx', import.meta.url),
    'utf8'
  );

  assert.ok(
    source.includes(
      'const shouldMountGrid = isIntersecting || isFocused || selectedDate !== null;'
    ),
    'HabitHeatmapRow must keep its grid mounted while focused or containing the selected day'
  );
  assert.ok(
    source.includes('onFocusCapture') && source.includes('onBlurCapture'),
    'HabitHeatmapRow must track focus state via focus/blur capture handlers'
  );
  assert.ok(
    source.includes('IntersectionObserver'),
    'MinimalHeatmap must use native IntersectionObserver for viewport-lazy row mounting'
  );
});
