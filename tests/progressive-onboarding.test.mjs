import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// Resolve extensionless TypeScript imports, transpile TSX, and render ModalShell inline for SSR assertions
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
    if (url.endsWith('/src/components/ui/ModalShell.tsx')) {
      return {
        format: 'module',
        source: `import React from 'react';
export function useModalPortalContainer() { return null; }
export function ModalShell({ isOpen, title, description, children, footer }) {
  if (!isOpen) return null;
  return React.createElement(
    'div',
    { role: 'dialog' },
    React.createElement('h2', null, title),
    description ? React.createElement('p', null, description) : null,
    children,
    footer
  );
}`,
        shortCircuit: true,
      };
    }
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

const { EmptyHabitsState } = await import('../src/components/EmptyHabitsState.tsx');
const { WeeklyGrid } = await import('../src/components/WeeklyGrid.tsx');
const { MinimalHeatmap } = await import('../src/components/MinimalHeatmap.tsx');
const { AnalyticsView } = await import('../src/components/AnalyticsView.tsx');
const { DailyHabitsList, STARTER_HABITS } = await import('../src/components/DailyHabitsList.tsx');
const { HabitModal, shouldExpandHabitDetails } = await import('../src/components/HabitModal.tsx');
const { AVAILABLE_ICONS } = await import('../src/lib/utils/icons.ts');
const { DEFAULT_HABIT_COLOR, isHabitCategory } = await import('../src/lib/utils/categories.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Morning walk',
    description: '',
    category: 'productivity',
    color: DEFAULT_HABIT_COLOR,
    icon: 'Flame',
    type: 'boolean',
    target_value: 1,
    frequency: 'daily',
    nature: 'do',
    created_at: '2026-01-01T00:00:00.000Z',
    archived: false,
    ...overrides,
  };
}

test('EmptyHabitsState renders Add habit and Import data buttons with 44px touch targets', () => {
  const html = renderToStaticMarkup(
    React.createElement(EmptyHabitsState, {
      title: 'No habits yet',
      description: 'Add a habit to get started.',
      onOpenAddModal: () => {},
      onOpenImportModal: () => {},
    })
  );

  assert.ok(html.includes('No habits yet'));
  assert.ok(html.includes('Add habit'));
  assert.ok(html.includes('Import data'));
  assert.ok(html.includes('min-h-[44px]'));
});

test('WeeklyGrid, MinimalHeatmap, and AnalyticsView empty states render Add habit and Import data actions', () => {
  const weeklyHtml = renderToStaticMarkup(
    React.createElement(WeeklyGrid, {
      habits: [],
      logs: {},
      selectedDate: '2026-12-29',
      onSelectDate: () => {},
      onToggle: () => {},
      onOpenAddModal: () => {},
      onOpenImportModal: () => {},
    })
  );
  assert.ok(weeklyHtml.includes('No active habits yet'));
  assert.ok(weeklyHtml.includes('Add habit'));
  assert.ok(weeklyHtml.includes('Import data'));
  assert.equal(weeklyHtml.includes('from the Today view'), false);

  const heatmapHtml = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, {
      habits: [],
      logs: {},
      onOpenAddModal: () => {},
      onOpenImportModal: () => {},
    })
  );
  assert.ok(heatmapHtml.includes('No habits to plot yet'));
  assert.ok(heatmapHtml.includes('Add habit'));
  assert.ok(heatmapHtml.includes('Import data'));
  assert.equal(heatmapHtml.includes('from the Today view'), false);

  const analyticsHtml = renderToStaticMarkup(
    React.createElement(AnalyticsView, {
      habits: [],
      logs: {},
      onOpenAddModal: () => {},
      onOpenImportModal: () => {},
    })
  );
  assert.ok(analyticsHtml.includes('No habit data yet'));
  assert.ok(analyticsHtml.includes('Add habit'));
  assert.ok(analyticsHtml.includes('Import data'));
  assert.equal(analyticsHtml.includes('from the Today view'), false);
});

test('STARTER_HABITS defines four valid daily presets and DailyHabitsList renders them on first run', () => {
  assert.equal(STARTER_HABITS.length, 4);
  for (const starter of STARTER_HABITS) {
    assert.equal(starter.nature, 'do');
    assert.equal(starter.frequency, 'daily');
    assert.equal(starter.type, 'boolean');
    assert.equal(starter.target_value, 1);
    assert.equal(starter.color, DEFAULT_HABIT_COLOR);
    assert.equal(isHabitCategory(starter.category), true);
    assert.ok(
      Object.prototype.hasOwnProperty.call(AVAILABLE_ICONS, starter.icon),
      `Starter icon ${starter.icon} must exist in AVAILABLE_ICONS`
    );
  }

  const html = renderToStaticMarkup(
    React.createElement(DailyHabitsList, {
      habits: [],
      displayedDailyHabits: [],
      doHabits: [],
      dontHabits: [],
      filterCategory: 'all',
      onSelectFilterCategory: () => {},
      logs: {},
      statsMap: {},
      selectedDate: '2026-12-29',
      safeFocusedIndex: 0,
      onToggleHabit: () => {},
      onEditHabit: () => {},
      onArchiveHabit: () => {},
      onDeleteHabit: () => {},
      onReorderHabits: () => {},
      onOpenAddModal: () => {},
      onOpenImportModal: () => {},
      onQuickAddHabit: () => {},
    })
  );

  assert.ok(html.includes('aria-label="Starter habits"'));
  for (const starter of STARTER_HABITS) {
    assert.ok(html.includes(starter.title), `Expected starter chip "${starter.title}"`);
  }
  assert.ok(html.includes('Add habit'));
  assert.ok(html.includes('Import data'));
});

test('shouldExpandHabitDetails collapses new/default habits and expands habits with customized fields', () => {
  assert.equal(shouldExpandHabitDetails(null), false);
  assert.equal(shouldExpandHabitDetails(undefined), false);
  assert.equal(shouldExpandHabitDetails(makeHabit()), false);
  assert.equal(
    shouldExpandHabitDetails(makeHabit({ nature: 'dont', category: 'health', icon: 'ShieldOff' })),
    false
  );

  assert.equal(shouldExpandHabitDetails(makeHabit({ description: 'After coffee' })), true);
  assert.equal(shouldExpandHabitDetails(makeHabit({ type: 'number', target_value: 20 })), true);
  assert.equal(shouldExpandHabitDetails(makeHabit({ category: 'fitness' })), true);
  assert.equal(shouldExpandHabitDetails(makeHabit({ icon: 'BookOpen' })), true);
  assert.equal(
    shouldExpandHabitDetails(
      makeHabit({
        nature: 'dont',
        category: 'health',
        icon: 'ShieldOff',
        replacement_habit_id: 'build-1',
      })
    ),
    true
  );
});

test('HabitModal collapses optional fields for new Build habits and auto-expands when editing customized habits', () => {
  const newBuildHtml = renderToStaticMarkup(
    React.createElement(HabitModal, {
      isOpen: true,
      onClose: () => {},
      onSave: () => {},
      editingHabit: null,
      initialNature: 'do',
    })
  );

  assert.ok(newBuildHtml.includes('Routine type'));
  assert.ok(newBuildHtml.includes('Habit name'));
  assert.ok(newBuildHtml.includes('Frequency'));
  assert.ok(newBuildHtml.includes('Customize details'));
  assert.ok(newBuildHtml.includes('aria-expanded="false"'));
  assert.equal(newBuildHtml.includes('habit-description'), false);
  assert.equal(newBuildHtml.includes('Tracking type'), false);
  assert.equal(newBuildHtml.includes('aria-label="Flame"'), false);

  const newQuitHtml = renderToStaticMarkup(
    React.createElement(HabitModal, {
      isOpen: true,
      onClose: () => {},
      onSave: () => {},
      editingHabit: null,
      initialNature: 'dont',
    })
  );

  assert.ok(newQuitHtml.includes('Weaning schedule'));
  assert.ok(newQuitHtml.includes('Frequency'));
  assert.ok(newQuitHtml.includes('aria-expanded="false"'));
  assert.equal(newQuitHtml.includes('habit-replacement'), false);

  // Editing a habit with Notes/Count/non-default Category expands Customize details,
  // while still omitting the 30-icon Symbol picker below sm (SSR/mobile snapshot is false)
  const editingHtml = renderToStaticMarkup(
    React.createElement(HabitModal, {
      isOpen: true,
      onClose: () => {},
      onSave: () => {},
      editingHabit: makeHabit({
        description: 'Read before sleep',
        category: 'learning',
        type: 'number',
        target_value: 20,
        target_unit: 'pages',
      }),
    })
  );

  assert.ok(editingHtml.includes('aria-expanded="true"'));
  assert.ok(editingHtml.includes('habit-description'));
  assert.ok(editingHtml.includes('Read before sleep'));
  assert.ok(editingHtml.includes('Category'));
  assert.ok(editingHtml.includes('Tracking type'));
  assert.ok(editingHtml.includes('habit-target-value'));
  assert.equal(
    editingHtml.includes('aria-label="Flame"'),
    false,
    'Symbol picker must not render below sm breakpoint'
  );
});

test('HabitTrackerClient wires onOpenAddModal, onOpenImportModal, and onQuickAddHabit across all core tabs', () => {
  const clientSrc = readFileSync(
    new URL('../src/components/HabitTrackerClient.tsx', import.meta.url),
    'utf8'
  );

  assert.match(
    clientSrc,
    /<DailyHabitsList[\s\S]*?onOpenImportModal=\{handleOpenImportModal(?:Inline)?\}/
  );
  assert.match(clientSrc, /<DailyHabitsList[\s\S]*?onQuickAddHabit=\{handleSaveHabit\}/);
  assert.match(clientSrc, /<WeeklyGrid[\s\S]*?onOpenAddModal=\{handleOpenAddModal\}/);
  assert.match(
    clientSrc,
    /<WeeklyGrid[\s\S]*?onOpenImportModal=\{handleOpenImportModal(?:Inline)?\}/
  );
  assert.match(clientSrc, /<MinimalHeatmap[\s\S]*?onOpenAddModal=\{handleOpenAddModal\}/);
  assert.match(
    clientSrc,
    /<MinimalHeatmap[\s\S]*?onOpenImportModal=\{handleOpenImportModal(?:Inline)?\}/
  );
  assert.match(clientSrc, /<AnalyticsView[\s\S]*?onOpenAddModal=\{handleOpenAddModal\}/);
  assert.match(
    clientSrc,
    /<AnalyticsView[\s\S]*?onOpenImportModal=\{handleOpenImportModal(?:Inline)?\}/
  );
});
