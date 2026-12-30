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

const { WeeklyGrid } = await import('../src/components/WeeklyGrid.tsx');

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

function renderWeeklyGrid(habits, logs = {}) {
  return renderToStaticMarkup(
    React.createElement(WeeklyGrid, {
      habits,
      logs,
      selectedDate: '2026-01-15',
      onSelectDate: () => {},
      onToggle: () => {},
    })
  );
}

test('WeeklyGrid renders separate tbodies with scope="rowgroup" headers and a named legend region for mixed habits', () => {
  const habits = [
    makeHabit({ id: 'do-1', title: 'Morning Run', nature: 'do' }),
    makeHabit({ id: 'dont-1', title: 'No Doomscrolling', nature: 'dont', icon: 'ShieldAlert' }),
  ];

  const html = renderWeeklyGrid(habits);

  assert.equal(
    html.includes('scope="colgroup"'),
    false,
    'table must not use scope="colgroup" without <colgroup> elements'
  );

  const tbodies = html.match(/<tbody\b[^>]*>[\s\S]*?<\/tbody>/g) ?? [];
  assert.equal(tbodies.length, 2, 'mixed habits must render two separate <tbody> elements');

  assert.match(
    tbodies[0],
    /^<tbody class="divide-y divide-subtle">/,
    'first <tbody> should preserve divide-y divide-subtle without a top border'
  );
  assert.match(
    tbodies[0],
    /<th scope="rowgroup" colSpan="8"[^>]*>Daily habits \(1\)<\/th>/i,
    'do-habits <tbody> must include a scope="rowgroup" Daily habits header'
  );
  assert.match(
    tbodies[0],
    /<th scope="row"[^>]*>[\s\S]*?Morning Run[\s\S]*?<\/th>/,
    'do-habits <tbody> must contain the do habit row header'
  );

  assert.match(
    tbodies[1],
    /^<tbody class="divide-y divide-subtle border-t border-subtle">/,
    'second <tbody> should include border-t border-subtle when both groups render'
  );
  assert.match(
    tbodies[1],
    /<th scope="rowgroup" colSpan="8"[^>]*>Habits to break \(1\)<\/th>/i,
    'dont-habits <tbody> must include a scope="rowgroup" Habits to break header'
  );
  assert.match(
    tbodies[1],
    /<th scope="row"[^>]*>[\s\S]*?No Doomscrolling[\s\S]*?<\/th>/,
    'dont-habits <tbody> must contain the dont habit row header'
  );

  // Column headers remain intact
  const colHeaders = html.match(/<th\b[^>]*scope="col"/g) ?? [];
  assert.equal(
    colHeaders.length,
    8,
    'table header must preserve 1 Habit + 7 day scope="col" cells'
  );

  // Legend exposes role="region" alongside aria-label
  assert.match(
    html,
    /<div[^>]*role="region"[^>]*aria-label="Cell state legend"/,
    'cell state legend must expose role="region" with aria-label="Cell state legend"'
  );
});

test('WeeklyGrid renders a single tbody without section header for do-only habits', () => {
  const habits = [
    makeHabit({ id: 'do-1', title: 'Morning Run', nature: 'do' }),
    makeHabit({ id: 'do-2', title: 'Read 30m', nature: 'do' }),
  ];

  const html = renderWeeklyGrid(habits);

  assert.equal(html.includes('scope="colgroup"'), false, 'must not contain scope="colgroup"');
  assert.equal(
    html.includes('scope="rowgroup"'),
    false,
    'do-only list omits the Daily habits section header row'
  );
  assert.equal(html.includes('Daily habits'), false, 'must not render Daily habits heading');
  assert.equal(html.includes('Habits to break'), false, 'must not render Habits to break heading');

  const tbodies = html.match(/<tbody\b[^>]*>[\s\S]*?<\/tbody>/g) ?? [];
  assert.equal(tbodies.length, 1, 'do-only habits must render a single <tbody>');
  assert.match(
    tbodies[0],
    /^<tbody class="divide-y divide-subtle">/,
    'single do-only <tbody> should not add border-t border-subtle'
  );

  assert.match(
    html,
    /<div[^>]*role="region"[^>]*aria-label="Cell state legend"/,
    'cell state legend must expose role="region" with aria-label="Cell state legend"'
  );
});

test('WeeklyGrid renders a single tbody with scope="rowgroup" and no top divider for dont-only habits', () => {
  const habits = [
    makeHabit({ id: 'dont-1', title: 'No Doomscrolling', nature: 'dont', icon: 'ShieldAlert' }),
  ];

  const html = renderWeeklyGrid(habits);

  assert.equal(html.includes('scope="colgroup"'), false, 'must not contain scope="colgroup"');
  assert.equal(html.includes('Daily habits'), false, 'must not render Daily habits heading');

  const tbodies = html.match(/<tbody\b[^>]*>[\s\S]*?<\/tbody>/g) ?? [];
  assert.equal(tbodies.length, 1, 'dont-only habits must render a single <tbody>');
  assert.match(
    tbodies[0],
    /^<tbody class="divide-y divide-subtle">/,
    'dont-only <tbody> must not have border-t border-subtle'
  );
  assert.match(
    tbodies[0],
    /<th scope="rowgroup" colSpan="8"[^>]*>Habits to break \(1\)<\/th>/i,
    'dont-only <tbody> must include a scope="rowgroup" Habits to break header'
  );

  assert.match(
    html,
    /<div[^>]*role="region"[^>]*aria-label="Cell state legend"/,
    'cell state legend must expose role="region" with aria-label="Cell state legend"'
  );
});

test('WeeklyGrid renders empty state without a table when there are no active habits', () => {
  const habits = [makeHabit({ id: 'arch-1', title: 'Archived', archived: true })];
  const html = renderWeeklyGrid(habits);

  assert.ok(html.includes('No active habits yet'), 'should render empty-state heading');
  assert.equal(html.includes('<table'), false, 'should not render a table when no active habits');
  assert.equal(html.includes('<tbody'), false, 'should not render any tbody when no active habits');
});

test('WeeklyGrid renders 24x24 non-overlapping note buttons with dialog ARIA attributes across do, dont, and skipped cells', () => {
  const habits = [
    makeHabit({ id: 'do-1', title: 'Morning Run', nature: 'do' }),
    makeHabit({ id: 'dont-1', title: 'No Doomscrolling', nature: 'dont', icon: 'ShieldAlert' }),
  ];
  const logs = {
    'do-1_2026-01-13': {
      id: 'log-1',
      habit_id: 'do-1',
      date: '2026-01-13',
      completed: true,
      value: 1,
      status: 'completed',
      note: 'Ran 5k before work',
    },
    'do-1_2026-01-14': {
      id: 'log-2',
      habit_id: 'do-1',
      date: '2026-01-14',
      completed: false,
      value: 0,
      status: 'skipped',
      note: 'Rest day for knee recovery',
    },
    'dont-1_2026-01-15': {
      id: 'log-3',
      habit_id: 'dont-1',
      date: '2026-01-15',
      completed: true,
      value: 0,
      status: 'completed',
      note: 'Left phone in living room',
    },
  };

  const html = renderWeeklyGrid(habits, logs);

  const noteButtons = html.match(/<button\b[^>]*aria-label="View note for [^"]+"[^>]*>/g) ?? [];
  assert.equal(
    noteButtons.length,
    3,
    'do, skipped, and dont cells with notes must each render a note indicator button'
  );

  for (const btn of noteButtons) {
    assert.match(btn, /\bw-6\b/, 'note button must have w-6 (24px width)');
    assert.match(btn, /\bh-6\b/, 'note button must have h-6 (24px height)');
    assert.match(btn, /\bmin-w-6\b/, 'note button must have min-w-6');
    assert.match(btn, /\bmin-h-6\b/, 'note button must have min-h-6');
    assert.doesNotMatch(
      btn,
      /\babsolute\b|-top-1|-right-1/,
      'note button must render in normal flow without absolute negative offsets'
    );
    assert.match(btn, /aria-expanded="false"/, 'unpinned note button must expose aria-expanded');
    assert.match(btn, /aria-haspopup="dialog"/, 'note button must expose aria-haspopup="dialog"');
    assert.doesNotMatch(btn, /\stitle="/, 'note button must omit duplicate native title tooltip');
  }
});

test('WeeklyGrid wires hoverable Escape-dismissible note tooltips and focusManagement.ts dialog focus handoff', () => {
  const source = readFileSync(new URL('../src/components/WeeklyGrid.tsx', import.meta.url), 'utf8');

  // SC 2.5.8: no 16x16 overlapping note indicator
  assert.doesNotMatch(
    source,
    /absolute -top-1 -right-1/,
    'WeeklyGrid must not position note button with absolute -top-1 -right-1'
  );

  // SC 1.4.13 / F95 / SCR39: hoverable tooltip without pointer-events-none, delayed leave, and Escape dismissal
  assert.doesNotMatch(
    source,
    /pointer-events-none/,
    'hover note tooltip must not use pointer-events-none'
  );
  assert.match(
    source,
    /onMouseEnter=\{isPinned \? undefined : clearHoverCloseTimeout\}/,
    'hover note tooltip must cancel pending close timer on mouse enter'
  );
  assert.match(
    source,
    /onMouseLeave=\{isPinned \? undefined : scheduleHoverClose\}/,
    'hover note tooltip must schedule close timer on mouse leave'
  );
  assert.match(
    source,
    /if \(!pinnedNote && !hoveredNote\) return;/,
    'dismissal effect must listen for Escape while either hoveredNote or pinnedNote is active'
  );
  assert.match(
    source,
    /dismissedHoverCellKeyRef/,
    'WeeklyGrid must suppress re-opening hoveredNote after Escape until pointer leaves the cell'
  );

  // SC 2.4.3 / F85 / G59: pinned dialog focus entry and restoration via focusManagement.ts
  assert.match(
    source,
    /from '\.\/ui\/focusManagement'/,
    'WeeklyGrid must import shared focus helpers from focusManagement.ts'
  );
  assert.match(
    source,
    /scheduleFocusFirstAvailable\(\[pinnedCloseButtonRef, pinnedPopoverRef\]\)/,
    'WeeklyGrid must move focus into the pinned dialog when opened'
  );
  assert.match(
    source,
    /tabIndex=\{isPinned \? -1 : undefined\}/,
    'pinned dialog container must set tabIndex={-1} as a programmatic focus fallback'
  );
  assert.match(
    source,
    /focusFirstAvailable\(\[pinnedTriggerRef\]\)/,
    'WeeklyGrid must restore focus to the triggering note button on Escape and Close'
  );
  assert.match(
    source,
    /shouldRestoreFocus\(pinnedPopoverRef\.current\)/,
    'WeeklyGrid must use shouldRestoreFocus when restoring focus on outside/viewport dismissal'
  );
  assert.match(
    source,
    /target\.closest\('button, a, input, select, textarea, \[tabindex\]'\)/,
    'outside pointerdown dismissal must preserve focus on clicked outside interactive controls'
  );
});
