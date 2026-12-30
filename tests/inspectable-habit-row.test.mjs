import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const storage = new Map();
globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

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

const { InspectableHabitRow } = await import('../src/components/ui/InspectableHabitRow.tsx');
const { AnalyticsView } = await import('../src/components/AnalyticsView.tsx');
const { MinimalHeatmap } = await import('../src/components/MinimalHeatmap.tsx');
const { Progress } = await import('../src/components/ui/progress.tsx');
const { hydrateHabitStore, clearLocalUserData } = await import('../src/lib/store.ts');
const { getTodayDateString, getRecentHistoryWindowStartDate } =
  await import('../src/lib/utils/date.ts');

function extractButtons(html) {
  return html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

function stripTags(html) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeHabit(overrides = {}) {
  return {
    id: 'h-inspect-1',
    title: 'Morning Meditation',
    category: 'mindfulness',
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

test('InspectableHabitRow renders stretched title-only button with sr-only suffix and keeps metrics and footer outside <button>', () => {
  const html = renderToStaticMarkup(
    React.createElement(InspectableHabitRow, {
      title: 'Morning Meditation',
      onInspect: () => {},
      leadingIcon: React.createElement('span', { 'aria-hidden': 'true' }, 'icon'),
      subtitle: React.createElement('div', null, 'Best: 14 days'),
      titleBadge: React.createElement('span', null, 'mindfulness'),
      trailingMetrics: React.createElement('span', null, '82% str'),
      footer: React.createElement(Progress, {
        value: 80,
        max: 100,
        label: 'Morning Meditation 30-day completion rate',
      }),
    })
  );

  const buttons = extractButtons(html);
  assert.equal(buttons.length, 1, 'should render exactly one native button');

  const buttonHtml = buttons[0];
  assert.match(buttonHtml, /type="button"/);
  assert.doesNotMatch(
    buttonHtml,
    /\baria-label=/,
    'must not override accessible name with aria-label'
  );
  assert.equal(
    stripTags(buttonHtml),
    'Morning Meditation, inspect details',
    'accessible name must start with the visible habit title followed by the inspect action'
  );
  assert.match(
    buttonHtml,
    /after:content-\[(?:'|&#x27;){2}\]/,
    'button must declare ::after pseudo-element'
  );
  assert.match(buttonHtml, /after:absolute/, '::after overlay must be absolutely positioned');
  assert.match(
    buttonHtml,
    /after:inset-0/,
    '::after overlay must stretch across the row container'
  );
  assert.match(
    buttonHtml,
    /focus-visible:outline-2/,
    'button must keep direct focus-visible fallback'
  );

  // Container must be position: relative and show a keyboard focus ring via :has(:focus-visible)
  assert.match(html, /^<div class="relative\b/);
  assert.match(html, /has-\[:focus-visible\]:ring-2/);
  assert.match(html, /has-\[:focus-visible\]:ring-\(--accent\)/);

  // Subtitle, badge, trailing metrics, and progressbar must all be outside the <button>
  assert.equal(buttonHtml.includes('Best: 14 days'), false);
  assert.equal(buttonHtml.includes('mindfulness'), false);
  assert.equal(buttonHtml.includes('82% str'), false);
  assert.equal(buttonHtml.includes('role="progressbar"'), false);

  assert.ok(html.includes('Best: 14 days'));
  assert.ok(html.includes('mindfulness'));
  assert.ok(html.includes('82% str'));
  assert.ok(html.includes('role="progressbar"'));
  assert.match(
    html,
    /<svg[^>]*aria-hidden="true"/,
    'chevron icon should be present and aria-hidden'
  );
});

test('InspectableHabitRow renders plain non-interactive title span without button or chevron when onInspect is omitted', () => {
  const html = renderToStaticMarkup(
    React.createElement(InspectableHabitRow, {
      title: 'Evening Walk',
      leadingIcon: React.createElement('span', { 'aria-hidden': 'true' }, 'icon'),
      trailingMetrics: React.createElement('span', null, '5 days'),
    })
  );

  assert.equal(
    extractButtons(html).length,
    0,
    'must not render a button when onInspect is omitted'
  );
  assert.equal(html.includes('inspect details'), false, 'must not render sr-only inspect text');
  assert.equal(html.includes('<svg'), false, 'must not render ChevronRight when non-inspectable');
  assert.match(html, /<span[^>]*>Evening Walk<\/span>/);
  assert.ok(html.includes('5 days'));
});

test('AnalyticsView keeps streaks, metrics, and role="progressbar" outside inspect buttons', () => {
  const habit = makeHabit({ id: 'h-analytics', title: 'Read 30 minutes' });
  const statsMap = {
    'h-analytics': {
      currentStreak: 7,
      longestStreak: 14,
      totalCompletions: 42,
      completionRate30Days: 90,
      habitStrength: 84,
      isCompletedToday: true,
      todayValue: 1,
    },
  };

  const html = renderToStaticMarkup(
    React.createElement(AnalyticsView, {
      habits: [habit],
      logs: {},
      statsMap,
      onInspectHabit: () => {},
    })
  );

  const buttons = extractButtons(html);
  const inspectButtons = buttons.filter((b) => stripTags(b) === 'Read 30 minutes, inspect details');
  assert.equal(
    inspectButtons.length,
    2,
    'Current streaks and By habit rows must each expose a title-first inspect button'
  );

  for (const buttonHtml of inspectButtons) {
    assert.doesNotMatch(buttonHtml, /\baria-label=/);
    assert.equal(buttonHtml.includes('role="progressbar"'), false);
    assert.equal(buttonHtml.includes('Best:'), false);
    assert.equal(buttonHtml.includes('7 days'), false);
    assert.equal(buttonHtml.includes('84% str'), false);
    assert.equal(buttonHtml.includes('90%'), false);
    assert.equal(buttonHtml.includes('42 logged'), false);
  }

  // Metrics and progressbar are still rendered in the document outside <button>
  assert.ok(html.includes('Best: 14 days'));
  assert.ok(html.includes('7 days'));
  assert.ok(html.includes('84% str'));
  assert.ok(html.includes('42 logged'));
  assert.match(
    html,
    /<div role="progressbar" aria-label="Read 30 minutes 30-day completion rate" aria-valuenow="90"/
  );
});

test('MinimalHeatmap keeps category badge, summary stats, and role="status" loading indicator outside inspect buttons', () => {
  clearLocalUserData();
  storage.clear();

  const today = getTodayDateString();
  const windowStartDate = getRecentHistoryWindowStartDate();
  const habit = makeHabit({
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    title: 'Daily Walk',
    category: 'fitness',
    created_at: '2026-01-01T00:00:00.000Z',
  });
  const logs = {
    [`${habit.id}_${today}`]: {
      id: 'log-1',
      habit_id: habit.id,
      date: today,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: `${today}T08:00:00.000Z`,
      updated_at: `${today}T08:00:00.000Z`,
    },
  };
  const statsMap = {
    [habit.id]: {
      currentStreak: 3,
      longestStreak: 9,
      totalCompletions: 12,
      completionRate30Days: 75,
      habitStrength: 68,
      isCompletedToday: true,
      todayValue: 1,
    },
  };

  // Hydrate authenticated user with uncached history so role="status" loading indicator renders
  hydrateHabitStore({
    user: {
      id: '22222222-2222-4222-8222-222222222222',
      username: 'Alex',
      email: 'alex@example.com',
      avatarUrl: null,
      provider: 'email',
    },
    habits: [habit],
    logs,
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
    windowStartDate,
  });

  const html = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, {
      habits: [habit],
      logs,
      statsMap,
      onInspectHabit: () => {},
    })
  );

  const buttons = extractButtons(html);
  const inspectButtons = buttons.filter((b) => stripTags(b) === 'Daily Walk, inspect details');
  assert.equal(
    inspectButtons.length,
    1,
    'HabitHeatmapRow must expose one title-first inspect button'
  );

  const inspectButton = inspectButtons[0];
  assert.doesNotMatch(inspectButton, /\baria-label=/);
  assert.equal(inspectButton.includes('role="status"'), false);
  assert.equal(inspectButton.includes('fitness'), false);
  assert.equal(inspectButton.includes('3d streak'), false);
  assert.equal(inspectButton.includes('68% strength'), false);
  assert.equal(inspectButton.includes('75% (30d)'), false);

  // Sibling stats and role="status" loading indicator remain exposed outside the button
  assert.ok(html.includes('fitness'));
  assert.ok(html.includes('3d streak'));
  assert.ok(html.includes('68% strength'));
  assert.ok(html.includes('75% (30d)'));
  assert.match(
    html,
    /<span role="status" aria-label="Loading Daily Walk total completions"/,
    'role="status" loading indicator must remain exposed outside the inspect button'
  );

  clearLocalUserData();
});

test('AnalyticsView and MinimalHeatmap reuse InspectableHabitRow and preserve HabitHeatmapRow onFocusCapture', () => {
  const analyticsSrc = readFileSync(
    new URL('../src/components/AnalyticsView.tsx', import.meta.url),
    'utf8'
  );
  const heatmapSrc = readFileSync(
    new URL('../src/components/MinimalHeatmap.tsx', import.meta.url),
    'utf8'
  );

  assert.match(
    analyticsSrc,
    /import\s+\{\s*InspectableHabitRow\s*\}\s+from\s+['"]\.\/ui\/InspectableHabitRow['"]/
  );
  assert.equal(
    (analyticsSrc.match(/<InspectableHabitRow\b/g) ?? []).length,
    2,
    'AnalyticsView must use InspectableHabitRow for both Current streaks and By habit'
  );

  assert.match(
    heatmapSrc,
    /import\s+\{\s*InspectableHabitRow\s*\}\s+from\s+['"]\.\/ui\/InspectableHabitRow['"]/
  );
  assert.equal(
    (heatmapSrc.match(/<InspectableHabitRow\b/g) ?? []).length,
    1,
    'MinimalHeatmap must use InspectableHabitRow in HabitHeatmapRow'
  );
  assert.match(
    heatmapSrc,
    /data-habit-row=\{habit\.id\}[\s\S]*?onFocusCapture=\{handleFocusCapture\}/,
    'HabitHeatmapRow must preserve onFocusCapture so focusing the inspect button mounts off-screen grids'
  );
});
