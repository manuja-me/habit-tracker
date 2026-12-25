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
