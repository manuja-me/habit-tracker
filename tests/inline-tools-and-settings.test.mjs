import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { registerHooks } from 'node:module';
import ts from 'typescript';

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
        url: 'data:text/javascript,export default function dynamic() { return () => null; }',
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
            // try next extension
          }
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.tsx') || (url.endsWith('.ts') && url.includes('/src/'))) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf8');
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

const { DailyHabitsList } = await import('../src/components/DailyHabitsList.tsx');
const { MinimalHeatmap } = await import('../src/components/MinimalHeatmap.tsx');
const { AnalyticsView } = await import('../src/components/AnalyticsView.tsx');

const rootDir = process.cwd();

function makeHabit(overrides = {}) {
  return {
    id: 'h-1',
    title: 'Morning pages',
    icon: 'BookOpen',
    color: '#A83B24',
    category: 'mindfulness',
    frequency: 'daily',
    target_days: [0, 1, 2, 3, 4, 5, 6],
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    unit: '',
    created_at: '2026-01-01T00:00:00.000Z',
    archived: false,
    ...overrides,
  };
}

test('DailyHabitsList renders Import data alongside Add habit in first-run empty state', () => {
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
    })
  );

  assert.match(html, /No habits yet/);
  assert.match(html, /Add habit/);
  assert.match(html, /Import data/);
});

test('DailyHabitsList exposes Archived filter when archivedHabits exist and renders restore/delete controls', () => {
  const archivedHabit = makeHabit({
    id: 'h-arch-1',
    title: 'Evening journaling',
    archived: true,
    category: 'lifestyle',
  });

  const allViewHtml = renderToStaticMarkup(
    React.createElement(DailyHabitsList, {
      habits: [makeHabit()],
      displayedDailyHabits: [makeHabit()],
      doHabits: [makeHabit()],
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
      onRestoreHabit: () => {},
      onDeleteHabit: () => {},
      onReorderHabits: () => {},
      onOpenAddModal: () => {},
      archivedHabits: [archivedHabit],
    })
  );

  assert.match(allViewHtml, /Archived/);

  const archivedViewHtml = renderToStaticMarkup(
    React.createElement(DailyHabitsList, {
      habits: [makeHabit()],
      displayedDailyHabits: [],
      doHabits: [],
      dontHabits: [],
      filterCategory: 'archived',
      onSelectFilterCategory: () => {},
      logs: {},
      statsMap: {},
      selectedDate: '2026-12-29',
      safeFocusedIndex: 0,
      onToggleHabit: () => {},
      onEditHabit: () => {},
      onArchiveHabit: () => {},
      onRestoreHabit: () => {},
      onDeleteHabit: () => {},
      onReorderHabits: () => {},
      onOpenAddModal: () => {},
      archivedHabits: [archivedHabit],
    })
  );

  assert.match(archivedViewHtml, /Evening journaling/);
  assert.match(archivedViewHtml, /aria-label="Restore Evening journaling"/);
  assert.match(archivedViewHtml, /aria-label="Delete Evening journaling"/);

  const withoutArchivedHtml = renderToStaticMarkup(
    React.createElement(DailyHabitsList, {
      habits: [makeHabit()],
      displayedDailyHabits: [makeHabit()],
      doHabits: [makeHabit()],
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
      archivedHabits: [],
    })
  );

  assert.doesNotMatch(withoutArchivedHtml, />Archived</);
});

test('AnalyticsView and MinimalHeatmap render Share summary button when onOpenShareModal is provided', () => {
  const habits = [makeHabit()];

  const analyticsHtml = renderToStaticMarkup(
    React.createElement(AnalyticsView, {
      habits,
      logs: {},
      onOpenShareModal: () => {},
    })
  );

  assert.match(analyticsHtml, /30-day consistency/);
  assert.match(analyticsHtml, /Share summary/);

  const heatmapHtml = renderToStaticMarkup(
    React.createElement(MinimalHeatmap, {
      habits,
      logs: {},
      onOpenShareModal: () => {},
    })
  );

  assert.match(heatmapHtml, /Consistency heatmap/);
  assert.match(heatmapHtml, /Share summary/);
});

test('SettingsModal organizes controls into Preferences, Data & Archive, and Account without duplicate chrome controls', () => {
  const settingsSource = fs.readFileSync(
    path.join(rootDir, 'src/components/SettingsModal.tsx'),
    'utf8'
  );

  // Three focused tabs with ARIA tablist semantics
  assert.match(settingsSource, /label:\s*'Preferences'/);
  assert.match(settingsSource, /label:\s*'Data & Archive'/);
  assert.match(settingsSource, /label:\s*'Account'/);
  assert.match(settingsSource, /role="tablist"/);
  assert.match(settingsSource, /role="tab"/);
  assert.match(settingsSource, /role="tabpanel"/);

  // Removed redundant header/footer controls
  assert.doesNotMatch(settingsSource, /Cloud and sync/);
  assert.doesNotMatch(settingsSource, /Sync now/);
  assert.doesNotMatch(settingsSource, /Color mode/);
  assert.doesNotMatch(settingsSource, /onOpenShortcutsModal/);
  assert.doesNotMatch(settingsSource, /Keyboard shortcuts/);

  // Preserved key controls across tabs
  assert.match(settingsSource, /Accent color/);
  assert.match(settingsSource, /Daily reminder/);
  assert.match(settingsSource, /Enable single-key shortcuts/);
  assert.match(settingsSource, /24-hour absence check/);
  assert.match(settingsSource, /Export JSON/);
  assert.match(settingsSource, /Export CSV/);
  assert.match(settingsSource, /Import data/);
  assert.match(settingsSource, /Share summary/);
  assert.match(settingsSource, /Archived habits/);
  assert.match(settingsSource, /settings-current-password/);
});

test('HabitTrackerClient tracks returnToSettingsTab for Settings sub-dialogs and clears it for inline entry points', () => {
  const clientSource = fs.readFileSync(
    path.join(rootDir, 'src/components/HabitTrackerClient.tsx'),
    'utf8'
  );

  assert.match(clientSource, /returnToSettingsTab/);
  assert.match(clientSource, /setReturnToSettingsTab\(settingsTab\)/);
  assert.match(clientSource, /setSettingsTab\(returnToSettingsTab\)/);
  assert.match(clientSource, /onOpenImportModal=\{handleOpenImportModalInline\}/);
  assert.match(clientSource, /onOpenShareModal=\{handleOpenShareModalInline\}/);
  assert.match(clientSource, /archivedHabits=\{archivedHabits\}/);
  assert.match(clientSource, /onRestoreHabit=\{restoreHabit\}/);
});
