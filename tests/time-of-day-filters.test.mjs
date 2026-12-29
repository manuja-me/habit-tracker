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
      if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.tsx')) {
        try {
          return nextResolve(`${specifier}.ts`, context);
        } catch {
          return nextResolve(`${specifier}.tsx`, context);
        }
      }
      throw err;
    }
  },
});

const {
  COLLAPSED_SECTIONS_STORAGE_KEY,
  DEFAULT_HABIT_TIME_OF_DAY,
  HABIT_TIME_OF_DAY_OPTIONS,
  filterDailyHabits,
  getHabitTimeOfDayLabel,
  getVisibleNavigableHabits,
  groupBuildHabitsByTimeOfDay,
  hasNonDefaultTimeOfDay,
  isHabitTimeOfDay,
  normalizeHabitTimeOfDay,
  readCollapsedSections,
  writeCollapsedSections,
} = await import('../src/lib/utils/time-of-day.ts');

const { buildJsonBackup, previewJsonImport, validateHabitRecord } =
  await import('../src/lib/utils/export-import.ts');

const { handleAppShortcutKeyDown } = await import('../src/lib/utils/shortcuts.ts');

function makeHabit(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Morning Stretch',
    description: '10 minutes of mobility work',
    category: 'health',
    time_of_day: 'anytime',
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

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('time_of_day utilities normalize, validate, and label all four allowed values', () => {
  assert.equal(DEFAULT_HABIT_TIME_OF_DAY, 'anytime');
  assert.deepEqual(
    HABIT_TIME_OF_DAY_OPTIONS.map((o) => o.id),
    ['morning', 'afternoon', 'evening', 'anytime']
  );

  for (const opt of HABIT_TIME_OF_DAY_OPTIONS) {
    assert.equal(isHabitTimeOfDay(opt.id), true);
    assert.equal(normalizeHabitTimeOfDay(opt.id), opt.id);
    assert.equal(getHabitTimeOfDayLabel(opt.id), opt.label);
  }

  assert.equal(isHabitTimeOfDay('night'), false);
  assert.equal(isHabitTimeOfDay(undefined), false);
  assert.equal(normalizeHabitTimeOfDay(undefined), 'anytime');
  assert.equal(normalizeHabitTimeOfDay('invalid'), 'anytime');
  assert.equal(getHabitTimeOfDayLabel(undefined), 'Anytime');
});

test('filterDailyHabits decouples status, category, and case-insensitive title/notes search', () => {
  const dateStr = '2026-05-10';
  const habits = [
    makeHabit({
      id: 'h-morning-done',
      title: 'Stretch 10 min',
      description: 'Lower back mobility',
      category: 'health',
      time_of_day: 'morning',
    }),
    makeHabit({
      id: 'h-afternoon-pending',
      title: 'Post-lunch walk',
      description: 'Screen-free stroll outside',
      category: 'health',
      time_of_day: 'afternoon',
    }),
    makeHabit({
      id: 'h-evening-pending',
      title: 'Read 20 pages',
      description: 'Non-fiction book before bed',
      category: 'learning',
      time_of_day: 'evening',
    }),
    makeHabit({
      id: 'h-quit-clean',
      title: 'No sugary drinks',
      description: 'Drink sparkling water instead',
      category: 'health',
      nature: 'dont',
      time_of_day: 'anytime',
    }),
  ];

  const logs = {
    [`h-morning-done_${dateStr}`]: {
      id: 'log-1',
      habit_id: 'h-morning-done',
      date: dateStr,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: '2026-05-10T08:00:00.000Z',
      updated_at: '2026-05-10T08:00:00.000Z',
    },
  };

  // Pending + Health keeps both filters active together
  const pendingHealth = filterDailyHabits({
    dueHabits: habits,
    filterStatus: 'pending',
    filterCategory: 'health',
    searchQuery: '',
    selectedDate: dateStr,
    logs,
  });
  assert.deepEqual(
    pendingHealth.map((h) => h.id),
    ['h-afternoon-pending']
  );

  // Completed + Health includes completed Build and clean Quit habits
  const completedHealth = filterDailyHabits({
    dueHabits: habits,
    filterStatus: 'completed',
    filterCategory: 'health',
    searchQuery: '',
    selectedDate: dateStr,
    logs,
  });
  assert.deepEqual(
    completedHealth.map((h) => h.id),
    ['h-morning-done', 'h-quit-clean']
  );

  // Search matches description/notes case-insensitively across sections
  const noteSearch = filterDailyHabits({
    dueHabits: habits,
    filterStatus: 'pending',
    filterCategory: 'all',
    searchQuery: 'NON-FICTION',
    selectedDate: dateStr,
    logs,
  });
  assert.deepEqual(
    noteSearch.map((h) => h.id),
    ['h-evening-pending']
  );

  // Search + status + category yielding no matches returns empty array
  const noMatches = filterDailyHabits({
    dueHabits: habits,
    filterStatus: 'pending',
    filterCategory: 'health',
    searchQuery: 'non-fiction',
    selectedDate: dateStr,
    logs,
  });
  assert.deepEqual(noMatches, []);
});

test('time-of-day grouping orders Morning, Afternoon, Evening, Anytime, hides empty sections, and keeps Quit last', () => {
  const dateStr = '2026-05-10';
  const habits = [
    makeHabit({ id: 'h-any', title: 'Journal', time_of_day: 'anytime', order: 0 }),
    makeHabit({ id: 'h-eve', title: 'Wind down', time_of_day: 'evening', order: 1 }),
    makeHabit({ id: 'h-quit', title: 'No soda', nature: 'dont', time_of_day: 'morning', order: 2 }),
    makeHabit({ id: 'h-morn', title: 'Meditate', time_of_day: 'morning', order: 3 }),
  ];

  // Visual/keyboard order sorts Build habits by time-of-day section order, with Quit last
  const displayed = filterDailyHabits({
    dueHabits: habits,
    filterStatus: 'all',
    filterCategory: 'all',
    searchQuery: '',
    selectedDate: dateStr,
    logs: {},
  });
  assert.deepEqual(
    displayed.map((h) => h.id),
    ['h-morn', 'h-eve', 'h-any', 'h-quit']
  );

  const buildHabits = displayed.filter((h) => h.nature !== 'dont');
  assert.equal(hasNonDefaultTimeOfDay(buildHabits), true);

  const sections = groupBuildHabitsByTimeOfDay(buildHabits);
  assert.deepEqual(
    sections.map((s) => s.id),
    ['morning', 'evening', 'anytime']
  );
  assert.equal(
    sections.some((s) => s.id === 'afternoon'),
    false,
    'Empty Afternoon section should be hidden'
  );

  // Collapsing evening removes it from keyboard navigation while preserving Morning, Anytime, Quit order
  const navigable = getVisibleNavigableHabits(displayed, { evening: true });
  assert.deepEqual(
    navigable.map((h) => h.id),
    ['h-morn', 'h-any', 'h-quit']
  );

  // When all Build habits are 'anytime', hasNonDefaultTimeOfDay is false
  const allAnytime = [
    makeHabit({ id: 'a1', time_of_day: 'anytime' }),
    makeHabit({ id: 'a2', time_of_day: undefined }),
  ];
  assert.equal(hasNonDefaultTimeOfDay(allAnytime), false);
});

test('collapsed section state persists to localStorage and handles malformed or restricted storage', () => {
  const storage = makeMemoryStorage();
  assert.ok(COLLAPSED_SECTIONS_STORAGE_KEY.startsWith('zenith_'));
  assert.deepEqual(readCollapsedSections(storage), {});

  writeCollapsedSections({ afternoon: true, evening: true, morning: false }, storage);
  assert.deepEqual(readCollapsedSections(storage), { afternoon: true, evening: true });

  const malformedStorage = makeMemoryStorage({
    [COLLAPSED_SECTIONS_STORAGE_KEY]: '{not-valid-json',
  });
  assert.deepEqual(readCollapsedSections(malformedStorage), {});

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(readCollapsedSections(throwingStorage), {});
  assert.doesNotThrow(() => writeCollapsedSections({ morning: true }, throwingStorage));
});

test('JSON export and import preserve time_of_day and default legacy backups to anytime', () => {
  const habitMorning = makeHabit({
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Morning Walk',
    time_of_day: 'morning',
  });
  const habitLegacy = makeHabit({
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Legacy Habit',
    time_of_day: undefined,
  });

  const backup = buildJsonBackup({
    habits: [habitMorning, habitLegacy],
    logs: [],
    dayNotes: {},
  });

  assert.equal(backup.habits[0].time_of_day, 'morning');
  assert.equal(backup.habits[1].time_of_day, 'anytime');

  const preview = previewJsonImport(JSON.stringify(backup), [], {});
  assert.equal(preview.ok, true);
  assert.equal(preview.preview.habitsToImport[0].time_of_day, 'morning');
  assert.equal(preview.preview.habitsToImport[1].time_of_day, 'anytime');

  // Legacy record without time_of_day validates cleanly with default 'anytime'
  const checked = validateHabitRecord({
    id: '44444444-4444-4444-8444-444444444444',
    title: 'Old Backup Habit',
    category: 'fitness',
  });
  assert.equal(checked.valid, true);
  assert.equal(checked.habit.time_of_day, 'anytime');
});

test('typing into the habit search input never triggers global single-key shortcuts', () => {
  let triggered = false;
  const searchInputTarget = {
    closest(selector) {
      return selector.includes('input') ? {} : null;
    },
  };

  for (const key of ['n', 'j', 'k', 'x', 's', 't', '1', '?']) {
    const handled = handleAppShortcutKeyDown(
      {
        key,
        defaultPrevented: false,
        isComposing: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target: searchInputTarget,
        preventDefault() {
          triggered = true;
        },
      },
      {
        activeTab: 'today',
        hasOpenModal: false,
        enableSingleKeyShortcuts: true,
        displayedDailyHabits: [makeHabit()],
        safeFocusedIndex: 0,
        onNavigateHabit: () => {
          triggered = true;
        },
        logs: {},
        selectedDate: '2026-05-10',
        setSelectedDate: () => {
          triggered = true;
        },
        toggleHabit: () => {
          triggered = true;
        },
        onOpenAddModal: () => {
          triggered = true;
        },
        onOpenSettingsModal: () => {
          triggered = true;
        },
        onOpenShortcutsModal: () => {
          triggered = true;
        },
        setActiveTab: () => {
          triggered = true;
        },
        hasAriaModal: () => false,
      }
    );
    assert.equal(handled, false, `Key "${key}" must not trigger shortcut inside search input`);
  }
  assert.equal(triggered, false);
});

test('Supabase schema and additive migration define validated time_of_day column with default anytime', () => {
  const rootDir = process.cwd();
  const schema = fs.readFileSync(path.join(rootDir, 'supabase/schema.sql'), 'utf8');
  const migration = fs.readFileSync(
    path.join(rootDir, 'supabase/migrations/20261229000000_add_habit_time_of_day.sql'),
    'utf8'
  );

  assert.match(schema, /time_of_day\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'anytime'/);
  assert.match(schema, /'morning',\s*'afternoon',\s*'evening',\s*'anytime'/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS time_of_day TEXT NOT NULL DEFAULT 'anytime'/);
  assert.match(
    migration,
    /CHECK \(time_of_day IN \('morning', 'afternoon', 'evening', 'anytime'\)\)/
  );
});
