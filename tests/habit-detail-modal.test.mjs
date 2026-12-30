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
  assert.match(
    html,
    /<button[^>]*type="button"[^>]*>Strength training<span class="sr-only">, inspect details<\/span><\/button>/,
    'Heatmap row header must expose an accessible inspect button starting with the habit title'
  );
  assert.doesNotMatch(
    html,
    /aria-label="Inspect Strength training details"/,
    'Heatmap row inspect button must not override descendant semantics with aria-label'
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
  const inspectButtons =
    html.match(
      /<button[^>]*type="button"[^>]*>Read 30 minutes<span class="sr-only">, inspect details<\/span><\/button>/g
    ) ?? [];
  assert.equal(
    inspectButtons.length,
    2,
    'Both Current streaks and By habit rows must expose inspect buttons starting with the habit title'
  );
  assert.doesNotMatch(
    html,
    /aria-label="Inspect Read 30 minutes details"/,
    'AnalyticsView inspect buttons must not override descendant semantics with aria-label'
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
