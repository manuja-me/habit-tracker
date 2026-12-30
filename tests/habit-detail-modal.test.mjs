import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const cookies = async () => ({ getAll: () => [], set: () => {} }); export const headers = async () => new Headers();',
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

const { MinimalHeatmap } = await import('../src/components/MinimalHeatmap.tsx');
const { AnalyticsView } = await import('../src/components/AnalyticsView.tsx');
const { HabitDetailModal } = await import('../src/components/HabitDetailModal.tsx');
const { calculateHabitStats } = await import('../src/lib/utils/streaks.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Workout',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Dumbbell',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: '2026-01-01',
    ...overrides,
  };
}

test('MinimalHeatmap renders w streak for weekly-quota habits, surfaces habitStrength, and exposes inspect button when onInspectHabit is provided', () => {
  const weeklyHabit = makeHabit({
    id: 'h-weekly',
    title: 'Strength training',
    frequency: 'weekly',
    weekly_target: 3,
  });
  const statsMap = {
    'h-weekly': {
      currentStreak: 4,
      longestStreak: 6,
      totalCompletions: 18,
      completionRate30Days: 100,
      habitStrength: 78,
      isCompletedToday: true,
      todayValue: 1,
    },
  };

  const html = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, {
      habits: [weeklyHabit],
      logs: {},
      statsMap,
      onInspectHabit: () => {},
    })
  );

  assert.ok(html.includes('4w streak'), 'Weekly-quota habit must display 4w streak in heatmap row');
  assert.equal(html.includes('4d streak'), false, 'Weekly-quota habit must not display 4d streak');
  assert.ok(html.includes('78% strength'), 'Heatmap row must display habitStrength');
  assert.ok(
    html.includes('aria-label="Inspect Strength training details"'),
    'Heatmap row header must be a clickable inspect button when onInspectHabit is provided'
  );
});

test('AnalyticsView surfaces habitStrength and renders inspect buttons on By habit and Current streaks rows', () => {
  const habit = makeHabit({ id: 'h-read', title: 'Read 30 minutes', category: 'learning' });
  const stats = {
    ...calculateHabitStats(habit, {}),
    currentStreak: 5,
    longestStreak: 10,
    totalCompletions: 25,
    completionRate30Days: 83,
    habitStrength: 74,
  };

  const html = renderToStaticMarkup(
    React.createElement(AnalyticsView, {
      habits: [habit],
      logs: {},
      statsMap: { 'h-read': stats },
      onInspectHabit: () => {},
    })
  );

  assert.ok(html.includes('74% str'), 'By habit row must surface habitStrength');
  assert.ok(html.includes('83%'), 'By habit row must surface 30-day rate');
  const inspectButtons = html.match(/aria-label="Inspect Read 30 minutes details"/g) ?? [];
  assert.equal(
    inspectButtons.length,
    2,
    'Both Current streaks and By habit rows must expose inspect buttons'
  );
});

test('HabitDetailModal, HabitTrackerClient, and ShareStreakModal satisfy structural and weekly-quota unit contracts', () => {
  const detailSrc = readFileSync(
    new URL('../src/components/HabitDetailModal.tsx', import.meta.url),
    'utf8'
  );
  const clientSrc = readFileSync(
    new URL('../src/components/HabitTrackerClient.tsx', import.meta.url),
    'utf8'
  );
  const shareSrc = readFileSync(
    new URL('../src/components/ShareStreakModal.tsx', import.meta.url),
    'utf8'
  );

  // HabitDetailModal uses ModalShell and loads historical logs automatically
  assert.match(detailSrc, /import\s+\{\s*ModalShell\s*\}\s+from\s+['"]\.\/ui\/ModalShell['"]/);
  assert.match(detailSrc, /if\s*\(isOpen\s*&&\s*!isHistoryLoaded\)/);
  assert.match(detailSrc, /loadHistoricalLogs\(\)/);
  assert.ok(detailSrc.includes('Weekday consistency (90 days)'));
  assert.ok(detailSrc.includes('30-day volume trend'));
  assert.ok(detailSrc.includes('Previous month'));
  assert.ok(detailSrc.includes('Next month'));

  // HabitTrackerClient dynamically imports HabitDetailModal and wires onInspectHabit
  assert.match(
    clientSrc,
    /const\s+HabitDetailModal\s*=\s*dynamic\([\s\S]*?import\(['"]\.\/HabitDetailModal['"]\)/
  );
  assert.match(clientSrc, /\{inspectedHabit\s*&&\s*\(\s*<HabitDetailModal/);
  assert.match(clientSrc, /onInspectHabit=\{handleInspectHabit\}/);

  // ShareStreakModal uses formatHabitStreak (backed by isWeeklyQuotaHabit) for copy text, canvas export, and preview rows
  assert.match(shareSrc, /formatHabitStreak/);
  assert.doesNotMatch(shareSrc, /currentStreak \|\| 0\}d streak/);
  assert.doesNotMatch(shareSrc, /currentStreak \|\| 0\}d \(/);
});

test('HabitDetailModal renders a semantic HTML table calendar with weekday headers, 7-cell rows, and text-muted inactive days', () => {
  const habit = makeHabit({
    id: 'h-meditate',
    title: 'Meditate',
    created_at: '2026-04-05',
  });
  const referenceDate = new Date(2026, 3, 15, 12, 0, 0); // April 2026 (5-week month)
  const logs = {
    'h-meditate_2026-04-15': {
      id: 'log-1',
      habit_id: 'h-meditate',
      date: '2026-04-15',
      completed: true,
      value: 1,
      status: 'completed',
    },
  };
  const stats = calculateHabitStats(habit, logs, referenceDate);

  const html = renderToStaticMarkup(
    React.createElement(HabitDetailModal, {
      isOpen: true,
      onClose: () => {},
      habit,
      logs,
      stats,
      referenceDate,
    })
  );

  // Semantic table with accessible name and native table layout classes
  assert.match(
    html,
    /<table[^>]*class="[^"]*w-full table-fixed border-separate border-spacing-1\.5[^"]*"[^>]*aria-label="Meditate April 2026 completion calendar"/
  );
  assert.equal(html.includes('role="grid"'), false, 'Calendar must not use role="grid"');
  assert.equal(html.includes('role="gridcell"'), false, 'Calendar must not use role="gridcell"');

  // thead with 7 <th scope="col"> weekday headers pairing aria-hidden initial with sr-only full name
  assert.ok(html.includes('<thead>'), 'Calendar must include <thead>');
  const thMatches = html.match(/<th\s[^>]*scope="col"[^>]*>[\s\S]*?<\/th>/g) ?? [];
  assert.equal(thMatches.length, 7, 'Calendar header must have 7 <th scope="col"> cells');

  const expectedWeekdays = [
    ['S', 'Sunday'],
    ['M', 'Monday'],
    ['T', 'Tuesday'],
    ['W', 'Wednesday'],
    ['T', 'Thursday'],
    ['F', 'Friday'],
    ['S', 'Saturday'],
  ];
  for (const [idx, [initial, full]] of expectedWeekdays.entries()) {
    assert.ok(
      thMatches[idx].includes(`<span aria-hidden="true">${initial}</span>`),
      `Header ${idx} must hide visible initial "${initial}" from AT`
    );
    assert.ok(
      thMatches[idx].includes(`<span class="sr-only">${full}</span>`),
      `Header ${idx} must expose full weekday name "${full}" via sr-only`
    );
  }

  // tbody with 5 week rows (April 2026: 3 leading + 30 days + 2 trailing = 35 cells)
  const tbodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/);
  assert.ok(tbodyMatch, 'Calendar must include <tbody>');
  const rowMatches = tbodyMatch[1].match(/<tr>([\s\S]*?)<\/tr>/g) ?? [];
  assert.equal(rowMatches.length, 5, 'April 2026 must render 5 week rows');

  for (const [rowIdx, rowHtml] of rowMatches.entries()) {
    const tdMatches = rowHtml.match(/<td\b[^>]*>[\s\S]*?<\/td>/g) ?? [];
    assert.equal(tdMatches.length, 7, `Week row ${rowIdx} must contain exactly 7 <td> cells`);
    for (const tdHtml of tdMatches) {
      assert.doesNotMatch(
        tdHtml,
        /^<td\b[^>]*aria-hidden="true"/,
        'Empty and populated <td> cells must stay in the accessibility tree for column alignment'
      );
    }
  }

  // Day cell exposes sr-only status label, hides numeric label from AT, and keeps tooltip/today ring
  assert.ok(
    html.includes('title="2026-04-15: Completed"'),
    'Completed day cell must preserve title tooltip'
  );
  assert.ok(
    html.includes(
      '<span aria-hidden="true">15</span><span class="sr-only">2026-04-15: Completed</span>'
    ),
    'Day cell must pair aria-hidden day number with sr-only status label'
  );
  assert.ok(html.includes('ring-2 ring-(--accent)'), 'Today cell must retain today ring styling');

  // Inactive days (before_creation / future) use text-muted instead of ungenerated text-muted/60
  assert.ok(
    html.includes('bg-subtle/45 text-muted'),
    'Inactive calendar days must apply bg-subtle/45 text-muted'
  );
  assert.equal(
    html.includes('text-muted/60'),
    false,
    'Calendar must not use ungenerated text-muted/60 class'
  );
});

test('HabitDetailModal calendar handles 4-week, 5-week, and 6-week months cleanly', () => {
  const habit = makeHabit({ id: 'h-weeks', title: 'Journal', created_at: '2026-01-01' });

  const cases = [
    {
      label: 'February 2026 (4-week month)',
      date: new Date(2026, 1, 14, 12, 0, 0),
      expectedRows: 4,
    },
    { label: 'April 2026 (5-week month)', date: new Date(2026, 3, 15, 12, 0, 0), expectedRows: 5 },
    { label: 'May 2026 (6-week month)', date: new Date(2026, 4, 15, 12, 0, 0), expectedRows: 6 },
  ];

  for (const { label, date, expectedRows } of cases) {
    const stats = calculateHabitStats(habit, {}, date);
    const html = renderToStaticMarkup(
      React.createElement(HabitDetailModal, {
        isOpen: true,
        onClose: () => {},
        habit,
        logs: {},
        stats,
        referenceDate: date,
      })
    );

    const tbodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/);
    assert.ok(tbodyMatch, `${label}: must render <tbody>`);
    const rowMatches = tbodyMatch[1].match(/<tr>([\s\S]*?)<\/tr>/g) ?? [];
    assert.equal(rowMatches.length, expectedRows, `${label}: expected ${expectedRows} week rows`);
    for (const rowHtml of rowMatches) {
      const tdMatches = rowHtml.match(/<td\b[^>]*>[\s\S]*?<\/td>/g) ?? [];
      assert.equal(tdMatches.length, 7, `${label}: every week row must have 7 <td> cells`);
    }
  }
});
