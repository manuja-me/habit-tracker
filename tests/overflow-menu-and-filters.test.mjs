import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts')) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const { filterDailyHabits, getActiveHabitCategories, getDailyEmptyState } =
  await import('../src/lib/utils/habit-filters.ts');

const rootDir = process.cwd();

function makeHabit(overrides = {}) {
  return {
    id: overrides.id ?? 'h-1',
    title: overrides.title ?? 'Morning run',
    description: overrides.description ?? '',
    category: overrides.category ?? 'health',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: overrides.nature ?? 'do',
    target_value: 1,
    frequency: 'daily',
    created_at: '2026-01-01T00:00:00.000Z',
    order: 0,
    archived: false,
    ...overrides,
  };
}

test('filterDailyHabits composes statusFilter and categoryFilter independently and sorts Build before Quit', () => {
  const dateStr = '2026-05-10';
  const habits = [
    makeHabit({ id: 'quit-health', title: 'No sugar', category: 'health', nature: 'dont' }),
    makeHabit({ id: 'do-health-pending', title: 'Morning run', category: 'health', nature: 'do' }),
    makeHabit({ id: 'do-health-done', title: 'Hydrate', category: 'health', nature: 'do' }),
    makeHabit({ id: 'do-health-skipped', title: 'Stretch', category: 'health', nature: 'do' }),
    makeHabit({ id: 'do-learning-pending', title: 'Read', category: 'learning', nature: 'do' }),
  ];

  const logs = {
    [`do-health-done_${dateStr}`]: {
      habit_id: 'do-health-done',
      date: dateStr,
      completed: true,
      value: 1,
      status: 'completed',
    },
    [`do-health-skipped_${dateStr}`]: {
      habit_id: 'do-health-skipped',
      date: dateStr,
      completed: false,
      value: 0,
      status: 'skipped',
    },
    // quit-health has no slip log -> clean -> successful on dateStr
  };

  // All + All -> all 5 habits, Build before Quit
  const allAll = filterDailyHabits(habits, 'all', 'all', dateStr, logs);
  assert.equal(allAll.length, 5);
  assert.equal(allAll[allAll.length - 1].id, 'quit-health');

  // Pending + Health -> only pending health build habit (excludes completed, skipped, and learning)
  const pendingHealth = filterDailyHabits(habits, 'pending', 'health', dateStr, logs);
  assert.deepEqual(
    pendingHealth.map((h) => h.id),
    ['do-health-pending']
  );

  // Clearing category while keeping Pending -> includes both health and learning pending habits
  const pendingAll = filterDailyHabits(habits, 'pending', 'all', dateStr, logs);
  assert.deepEqual(
    pendingAll.map((h) => h.id),
    ['do-health-pending', 'do-learning-pending']
  );

  // Completed + Health -> completed build habit + clean quit habit, Build before Quit
  const completedHealth = filterDailyHabits(habits, 'completed', 'health', dateStr, logs);
  assert.deepEqual(
    completedHealth.map((h) => h.id),
    ['do-health-done', 'quit-health']
  );

  // Completed + Learning -> empty
  const completedLearning = filterDailyHabits(habits, 'completed', 'learning', dateStr, logs);
  assert.deepEqual(completedLearning, []);
});

test('getActiveHabitCategories returns only categories used by active habits in canonical order', () => {
  assert.deepEqual(getActiveHabitCategories([]), []);

  const habits = [
    makeHabit({ id: '1', category: 'learning' }),
    makeHabit({ id: '2', category: 'health' }),
    makeHabit({ id: '3', category: 'health' }),
  ];

  assert.deepEqual(
    getActiveHabitCategories(habits).map((c) => c.id),
    ['health', 'learning']
  );
});

test('getDailyEmptyState describes combined status and category filters with Reset filters action', () => {
  const firstRun = getDailyEmptyState({
    totalHabitsCount: 0,
    statusFilter: 'all',
    categoryFilter: 'all',
  });
  assert.equal(firstRun.title, 'No habits yet');
  assert.equal(firstRun.actionLabel, 'Add habit');
  assert.equal(firstRun.isFilteredEmpty, false);
  assert.equal(firstRun.primary, true);

  const pendingHealth = getDailyEmptyState({
    totalHabitsCount: 3,
    statusFilter: 'pending',
    categoryFilter: 'health',
  });
  assert.equal(pendingHealth.title, 'No pending health habits');
  assert.equal(pendingHealth.actionLabel, 'Reset filters');
  assert.equal(pendingHealth.isFilteredEmpty, true);

  const completedLearning = getDailyEmptyState({
    totalHabitsCount: 3,
    statusFilter: 'completed',
    categoryFilter: 'learning',
  });
  assert.equal(completedLearning.title, 'No completed learning habits');
  assert.equal(completedLearning.actionLabel, 'Reset filters');
  assert.equal(completedLearning.isFilteredEmpty, true);

  const onlyCategory = getDailyEmptyState({
    totalHabitsCount: 3,
    statusFilter: 'all',
    categoryFilter: 'finance',
  });
  assert.equal(onlyCategory.title, 'No finance habits due');
  assert.equal(onlyCategory.actionLabel, 'Reset filters');
  assert.equal(onlyCategory.isFilteredEmpty, true);

  const unscheduled = getDailyEmptyState({
    totalHabitsCount: 3,
    statusFilter: 'all',
    categoryFilter: 'all',
  });
  assert.equal(unscheduled.title, 'Nothing scheduled for today');
  assert.equal(unscheduled.actionLabel, 'Add habit');
  assert.equal(unscheduled.isFilteredEmpty, false);
});

test('MinimalHabitItem collapses row actions into a single 44x44px More overflow menu with inline delete confirmation', () => {
  const source = fs.readFileSync(path.join(rootDir, 'src/components/MinimalHabitItem.tsx'), 'utf8');

  // Single 44x44px More button trigger
  assert.match(source, /MoreHorizontal/);
  assert.match(source, /aria-haspopup="menu"/);
  assert.match(source, /aria-expanded=\{isMenuOpen\}/);
  assert.match(source, /min-w-\[44px\] min-h-\[44px\]/);

  // Accessible menu with four actions + inline two-step delete confirmation
  assert.match(source, /role="menu"/);
  assert.match(source, /Skip today/);
  assert.match(source, /Clear skip/);
  assert.match(source, /Edit habit/);
  assert.match(source, /Archive habit/);
  assert.match(source, /Delete habit/);
  assert.match(source, /Delete this habit\?/);

  // Escape dismissal, outside click dismissal, and focus return
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /pointerdown/);
  assert.match(source, /moreButtonRef\.current\?\.focus\(\)/);
});

test('HabitTrackerClient splits status/category filters and wires 6s archive undo toast to restoreHabit', () => {
  const source = fs.readFileSync(
    path.join(rootDir, 'src/components/HabitTrackerClient.tsx'),
    'utf8'
  );
  const undoToastSource = fs.readFileSync(
    path.join(rootDir, 'src/components/UndoToast.tsx'),
    'utf8'
  );

  assert.doesNotMatch(source, /filterCategory/);
  assert.match(source, /const \[statusFilter, setStatusFilter\] = useState<HabitStatusFilter>/);
  assert.match(
    source,
    /const \[categoryFilter, setCategoryFilter\] = useState<HabitCategoryFilter>/
  );
  assert.match(source, /restoreHabit/);
  assert.match(source, /handleArchiveHabitWithUndo/);
  assert.match(source, /handleUndoAction/);
  assert.match(source, /onArchiveHabit=\{handleArchiveHabitWithUndo\}/);
  assert.match(source, /onArchive=\{handleArchiveHabitWithUndo\}/);
  assert.match(source, /<UndoToast/);
  assert.match(undoToastSource, /UNDO_TOAST_DURATION_MS/);
  assert.doesNotMatch(undoToastSource, /role="status"/);
  assert.doesNotMatch(undoToastSource, /aria-live=/);
  assert.match(source, /announcePolite\(/);
});
