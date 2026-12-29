import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// Resolve extensionless TypeScript imports and transpile TSX when running under Node's test runner
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const cookies = async () => ({ getAll: () => [], set: () => {} }); export const headers = async () => new Headers();',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/dynamic') {
      return {
        url: 'data:text/javascript,export default () => () => null;',
        shortCircuit: true,
      };
    }
    if (specifier === './ui/ModalShell') {
      return {
        url: 'data:text/javascript,export function ModalShell({ isOpen, children, footer }) { return isOpen ? [children, footer] : null; }',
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
      const source = readFileSync(fileURLToPath(url), 'utf8');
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

const { MinimalHeatmap, getNextHeatmapCellIndex } =
  await import('../src/components/MinimalHeatmap.tsx');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Read 30m',
    category: 'learning',
    color: '#FE8019',
    icon: 'BookOpen',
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

test('getNextHeatmapCellIndex navigates across days and weeks and clamps at boundaries', () => {
  const totalDays = 364;

  // Within a week and across week boundaries
  assert.equal(getNextHeatmapCellIndex(10, 'ArrowUp', totalDays), 9);
  assert.equal(getNextHeatmapCellIndex(10, 'ArrowDown', totalDays), 11);
  assert.equal(getNextHeatmapCellIndex(10, 'ArrowLeft', totalDays), 3);
  assert.equal(getNextHeatmapCellIndex(10, 'ArrowRight', totalDays), 17);

  // Day-by-day movement across a week boundary (row 6 -> next week row 0 and vice versa)
  assert.equal(getNextHeatmapCellIndex(6, 'ArrowDown', totalDays), 7);
  assert.equal(getNextHeatmapCellIndex(7, 'ArrowUp', totalDays), 6);

  // Home and End jump to first and last valid day indices
  assert.equal(getNextHeatmapCellIndex(120, 'Home', totalDays), 0);
  assert.equal(getNextHeatmapCellIndex(120, 'End', totalDays), 363);

  // Clamping at lower bound (index 0 and first week column)
  assert.equal(getNextHeatmapCellIndex(0, 'ArrowUp', totalDays), 0);
  assert.equal(getNextHeatmapCellIndex(0, 'ArrowLeft', totalDays), 0);
  assert.equal(getNextHeatmapCellIndex(3, 'ArrowLeft', totalDays), 0);

  // Clamping at upper bound (index 363 and final week column)
  assert.equal(getNextHeatmapCellIndex(363, 'ArrowDown', totalDays), 363);
  assert.equal(getNextHeatmapCellIndex(363, 'ArrowRight', totalDays), 363);
  assert.equal(getNextHeatmapCellIndex(360, 'ArrowRight', totalDays), 363);

  // Unhandled keys and empty grids return null
  assert.equal(getNextHeatmapCellIndex(10, 'Tab', totalDays), null);
  assert.equal(getNextHeatmapCellIndex(10, 'Enter', totalDays), null);
  assert.equal(getNextHeatmapCellIndex(0, 'ArrowRight', 0), null);
});

test('MinimalHeatmap renders accessible ARIA grids, roving tabIndex, 24px button targets, legend region, and h2 heading', () => {
  const habits = [
    makeHabit({ id: 'h-1', title: 'Morning Run' }),
    makeHabit({ id: 'h-2', title: 'Read 30m' }),
  ];

  const html = renderToStaticMarkup(React.createElement(MinimalHeatmap, { habits, logs: {} }));

  // 1 overall grid + 2 per-habit grids = 3 grids
  const grids = html.match(/role="grid"/g) ?? [];
  assert.equal(grids.length, 3, 'should render one overall grid and one grid per active habit');

  // Each grid has 7 role="row" containers and 52 role="gridcell" entries per row (364 per grid)
  const rows = html.match(/role="row"/g) ?? [];
  assert.equal(rows.length, 3 * 7, 'each grid must render 7 row containers');

  const gridcells = html.match(/role="gridcell"/g) ?? [];
  assert.equal(gridcells.length, 3 * 364, 'each grid must render 364 gridcell entries');

  // Roving tabIndex: 1 tabIndex=0 and 363 tabIndex=-1 per grid
  const tabZero = html.match(/tabindex="0"/gi) ?? [];
  const tabMinusOne = html.match(/tabindex="-1"/gi) ?? [];
  assert.equal(tabZero.length, 3, 'each grid must expose exactly one tabIndex=0 cell');
  assert.equal(tabMinusOne.length, 3 * 363, 'all other 363 cells per grid must have tabIndex=-1');

  // Every day button uses 24x24px sizing classes (min-w-6 min-h-6) with decorative w-3.5 h-3.5 span
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 3 * 364, 'should render 364 day buttons per grid');
  for (const buttonTag of buttons) {
    assert.ok(
      buttonTag.includes('min-w-6') && buttonTag.includes('min-h-6'),
      `day button must include 24px target classes (min-w-6 min-h-6): ${buttonTag}`
    );
    assert.ok(buttonTag.includes('aria-label='), 'day button must preserve aria-label');
    assert.ok(buttonTag.includes('aria-pressed='), 'day button must preserve aria-pressed');
  }

  const decorativeSquares = html.match(/<span[^>]*aria-hidden="true"[^>]*w-3\.5 h-3\.5/g) ?? [];
  assert.equal(
    decorativeSquares.length,
    3 * 364,
    'each day button should render a decorative w-3.5 h-3.5 square'
  );

  // Legend div has role="region" alongside its aria-label
  assert.match(
    html,
    /<div[^>]*role="region"[^>]*aria-label="Heatmap intensity legend from less to more completions"/,
    'intensity legend must expose role="region" with its aria-label'
  );

  // By habit uses <h2> directly under the page <h1>, preserving its id and styles
  assert.match(
    html,
    /<h2[^>]*id="individual-heatmaps-heading"[^>]*>By habit<\/h2>/,
    'By habit section heading must be an <h2>'
  );
  assert.doesNotMatch(
    html,
    /<h3[^>]*id="individual-heatmaps-heading"/,
    'By habit section heading must not be an <h3>'
  );

  // Existing aria-live="polite" day details container remains intact
  assert.ok(
    html.includes('aria-live="polite"'),
    'existing aria-live="polite" day details region must be preserved'
  );
});

test('MinimalHeatmap empty state renders without initializing any heatmap grids', () => {
  const archivedHabit = makeHabit({ id: 'h-arch', title: 'Archived', archived: true });
  const html = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, { habits: [archivedHabit], logs: {} })
  );

  assert.ok(html.includes('No habits to plot yet'), 'should render empty-state heading');
  assert.equal(
    html.includes('role="grid"'),
    false,
    'should not render any grid when no active habits'
  );
  assert.equal(html.includes('By habit'), false, 'should not render By habit section when empty');
});

test('MinimalHeatmap announces skipped days as skipped and renders w/d streak units per habit frequency', () => {
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const dailyHabit = makeHabit({
    id: 'h-hm-daily',
    title: 'Morning Run',
    frequency: 'daily',
    created_at: todayStr,
  });
  const weeklyHabit = makeHabit({
    id: 'h-hm-weekly',
    title: 'Strength Training',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: todayStr,
  });

  const logs = {
    [`h-hm-daily_${todayStr}`]: {
      id: 'skip-daily',
      habit_id: 'h-hm-daily',
      date: todayStr,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: todayStr,
      updated_at: todayStr,
    },
    [`h-hm-weekly_${todayStr}`]: {
      id: 'skip-weekly',
      habit_id: 'h-hm-weekly',
      date: todayStr,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: todayStr,
      updated_at: todayStr,
    },
  };

  const statsMap = {
    'h-hm-daily': {
      currentStreak: 4,
      longestStreak: 4,
      totalCompletions: 4,
      completionRate30Days: 100,
      isCompletedToday: false,
      todayValue: 0,
    },
    'h-hm-weekly': {
      currentStreak: 2,
      longestStreak: 3,
      totalCompletions: 6,
      completionRate30Days: 100,
      isCompletedToday: false,
      todayValue: 0,
    },
  };

  const html = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, {
      habits: [dailyHabit, weeklyHabit],
      logs,
      statsMap,
    })
  );

  // Overall grid and detail bar announce skipped habits instead of "No habits due"
  assert.ok(html.includes('2 habits skipped'), 'overall heatmap should announce 2 habits skipped');
  assert.ok(
    html.includes('Rest day — skipped habits protect streaks.'),
    'detail bar should explain skipped rest day'
  );
  // Per-habit grid announces "Skipped" instead of "Not scheduled"
  assert.ok(
    html.includes('Morning Run, ') && html.includes(': Skipped"'),
    'per-habit heatmap should announce skipped date as Skipped'
  );
  // Streak units match habit frequency
  assert.ok(html.includes('4d streak'), 'daily habit should render d streak');
  assert.ok(html.includes('2w streak'), 'weekly habit should render w streak');
});

test('DailyHabitsList passes allLogs to MinimalHabitItem and renders real weekly quota counts on Today', async () => {
  const { DailyHabitsList } = await import('../src/components/DailyHabitsList.tsx');
  const weeklyHabit = makeHabit({
    id: 'h-today-weekly',
    title: 'Yoga',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-21',
  });

  const logs = {
    'h-today-weekly_2026-12-21': {
      id: 'y1',
      habit_id: 'h-today-weekly',
      date: '2026-12-21',
      completed: true,
      value: 1,
      created_at: '2026-12-21',
      updated_at: '2026-12-21',
    },
    'h-today-weekly_2026-12-22': {
      id: 'y2',
      habit_id: 'h-today-weekly',
      date: '2026-12-22',
      completed: true,
      value: 1,
      created_at: '2026-12-22',
      updated_at: '2026-12-22',
    },
  };

  const statsMap = {
    'h-today-weekly': {
      currentStreak: 1,
      longestStreak: 1,
      totalCompletions: 2,
      completionRate30Days: 67,
      isCompletedToday: false,
      todayValue: 0,
    },
  };

  const html = renderToStaticMarkup(
    React.createElement(DailyHabitsList, {
      habits: [weeklyHabit],
      displayedDailyHabits: [weeklyHabit],
      doHabits: [weeklyHabit],
      dontHabits: [],
      filterCategory: 'all',
      onSelectFilterCategory: () => {},
      logs,
      statsMap,
      selectedDate: '2026-12-24',
      safeFocusedIndex: 0,
      onToggleHabit: () => {},
      onEditHabit: () => {},
      onArchiveHabit: () => {},
      onDeleteHabit: () => {},
      onReorderHabits: () => {},
      onOpenAddModal: () => {},
    })
  );

  assert.ok(
    html.includes('2/3 this week'),
    'DailyHabitsList must pass allLogs so weekly habit shows 2/3 this week on Today'
  );
  assert.ok(html.includes('1w streak'), 'weekly habit should render 1w streak on Today');
});

test('ShareStreakModal renders w for weekly habit streaks and d for daily habit streaks across preview, text, and PNG export', async () => {
  const { ShareStreakModal } = await import('../src/components/ShareStreakModal.tsx');
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const dailyHabit = makeHabit({
    id: 'h-share-daily',
    title: 'Meditate',
    frequency: 'daily',
    created_at: todayStr,
  });
  const weeklyHabit = makeHabit({
    id: 'h-share-weekly',
    title: 'Long Run',
    frequency: 'weekly',
    weekly_target: 1,
    created_at: todayStr,
  });

  const logs = {
    [`h-share-daily_${todayStr}`]: {
      id: 'sd1',
      habit_id: 'h-share-daily',
      date: todayStr,
      completed: true,
      value: 1,
      created_at: todayStr,
      updated_at: todayStr,
    },
    [`h-share-weekly_${todayStr}`]: {
      id: 'sw1',
      habit_id: 'h-share-weekly',
      date: todayStr,
      completed: true,
      value: 1,
      created_at: todayStr,
      updated_at: todayStr,
    },
  };

  const html = renderToStaticMarkup(
    React.createElement(ShareStreakModal, {
      isOpen: true,
      onClose: () => {},
      habits: [dailyHabit, weeklyHabit],
      logs,
    })
  );

  // Cross-habit normalized summary shows 7d (1 week = 7 days > 1 day)
  assert.ok(html.includes('7d'), 'Summary active streak should show normalized 7d');
  // Per-habit preview rows show 1d for daily and 1w for weekly
  assert.ok(html.includes('1d (100%)'), 'Daily habit row in ShareStreakModal should show 1d');
  assert.ok(html.includes('1w (100%)'), 'Weekly habit row in ShareStreakModal should show 1w');

  // Verify clipboard text and canvas export paths both use formatHabitStreak
  const shareSrc = readFileSync(
    new URL('../src/components/ShareStreakModal.tsx', import.meta.url),
    'utf8'
  );
  const formatCalls = shareSrc.match(/formatHabitStreak\(/g) ?? [];
  assert.equal(
    formatCalls.length,
    3,
    'ShareStreakModal must use formatHabitStreak in clipboard text, PNG canvas, and preview rows'
  );
});
