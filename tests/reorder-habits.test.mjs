import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

const { reorderHabitInSection } = await import('../src/lib/utils/habit-reorder.ts');
const { HABIT_LIST_CONTAINER_SELECTOR, handleAppShortcutKeyDown } =
  await import('../src/lib/utils/shortcuts.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Drink Water',
    category: 'health',
    color: '#A83B24',
    icon: 'Droplets',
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

function makeEvent(key, target) {
  let prevented = false;
  return {
    key,
    defaultPrevented: false,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target,
    preventDefault() {
      prevented = true;
    },
    get wasPrevented() {
      return prevented;
    },
  };
}

test('reorderHabitInSection swaps adjacent habits in Build and Quit sections without mutating inputs', () => {
  const b1 = makeHabit({ id: 'b1', title: 'Read', nature: 'do', order: 0 });
  const b2 = makeHabit({ id: 'b2', title: 'Walk', nature: 'do', order: 1 });
  const q1 = makeHabit({ id: 'q1', title: 'No Soda', nature: 'dont', order: 2 });
  const q2 = makeHabit({ id: 'q2', title: 'No Doomscroll', nature: 'dont', order: 3 });

  const allHabits = [b1, b2, q1, q2];
  const doHabits = [b1, b2];
  const dontHabits = [q1, q2];

  const movedBuildDown = reorderHabitInSection(allHabits, doHabits, 'b1', 'down');
  assert.deepEqual(
    movedBuildDown?.map((h) => h.id),
    ['b2', 'b1', 'q1', 'q2']
  );

  const movedQuitUp = reorderHabitInSection(allHabits, dontHabits, 'q2', 'up');
  assert.deepEqual(
    movedQuitUp?.map((h) => h.id),
    ['b1', 'b2', 'q2', 'q1']
  );

  // Original arrays must remain untouched
  assert.deepEqual(
    allHabits.map((h) => h.id),
    ['b1', 'b2', 'q1', 'q2']
  );
  assert.deepEqual(
    doHabits.map((h) => h.id),
    ['b1', 'b2']
  );
});

test('reorderHabitInSection preserves exact positions and relative order of filtered-out habits', () => {
  const h1 = makeHabit({ id: 'h1', title: 'Run', category: 'fitness', order: 0 });
  const hidden1 = makeHabit({ id: 'hidden1', title: 'Budget', category: 'finance', order: 1 });
  const hidden2 = makeHabit({ id: 'hidden2', title: 'Journal', category: 'mindfulness', order: 2 });
  const h2 = makeHabit({ id: 'h2', title: 'Stretch', category: 'fitness', order: 3 });
  const hidden3 = makeHabit({ id: 'hidden3', title: 'Read', category: 'learning', order: 4 });
  const h3 = makeHabit({ id: 'h3', title: 'Lift', category: 'fitness', order: 5 });

  const allHabits = [h1, hidden1, hidden2, h2, hidden3, h3];
  const visibleFitness = [h1, h2, h3];

  // Move h2 up one visible slot (swapping with h1 across hidden1 & hidden2)
  const afterUp = reorderHabitInSection(allHabits, visibleFitness, 'h2', 'up');
  assert.deepEqual(
    afterUp?.map((h) => h.id),
    ['h2', 'hidden1', 'hidden2', 'h1', 'hidden3', 'h3']
  );

  // Move h2 down one visible slot (swapping with h3 across hidden3)
  const afterDown = reorderHabitInSection(allHabits, visibleFitness, 'h2', 'down');
  assert.deepEqual(
    afterDown?.map((h) => h.id),
    ['h1', 'hidden1', 'hidden2', 'h3', 'hidden3', 'h2']
  );
});

test('reorderHabitInSection returns null at section boundaries, single-item sections, or unknown IDs', () => {
  const a = makeHabit({ id: 'a', order: 0 });
  const b = makeHabit({ id: 'b', order: 1 });
  const allHabits = [a, b];

  assert.equal(reorderHabitInSection(allHabits, [a, b], 'a', 'up'), null);
  assert.equal(reorderHabitInSection(allHabits, [a, b], 'b', 'down'), null);
  assert.equal(reorderHabitInSection(allHabits, [a], 'a', 'up'), null);
  assert.equal(reorderHabitInSection(allHabits, [a], 'a', 'down'), null);
  assert.equal(reorderHabitInSection(allHabits, [a, b], 'missing', 'up'), null);
});

test('Global shortcuts are suppressed when focus is inside [role="menu"] or on [role="menuitem"]', () => {
  const habits = [makeHabit({ id: 'h-1', title: 'Read' }), makeHabit({ id: 'h-2', title: 'Walk' })];

  const makeMenuTarget = (role) => ({
    closest(selector) {
      if (selector === HABIT_LIST_CONTAINER_SELECTOR) {
        return {};
      }
      if (selector.includes(`[role="${role}"]`)) {
        return {};
      }
      return null;
    },
  });

  for (const role of ['menu', 'menuitem']) {
    let navigateCount = 0;
    let toggleCount = 0;
    let openAddCount = 0;

    const options = {
      activeTab: 'today',
      hasOpenModal: false,
      enableSingleKeyShortcuts: true,
      displayedDailyHabits: habits,
      safeFocusedIndex: 0,
      onNavigateHabit: () => {
        navigateCount += 1;
      },
      logs: {},
      selectedDate: '2026-05-01',
      setSelectedDate: () => {},
      toggleHabit: () => {
        toggleCount += 1;
      },
      onOpenAddModal: () => {
        openAddCount += 1;
      },
      onOpenSettingsModal: () => {},
      onOpenShortcutsModal: () => {},
      setActiveTab: () => {},
      hasAriaModal: () => false,
    };

    for (const key of ['ArrowUp', 'ArrowDown', ' ', 'j', 'k', 'x', 'n']) {
      const event = makeEvent(key, makeMenuTarget(role));
      const handled = handleAppShortcutKeyDown(event, options);
      assert.equal(handled, false, `Expected "${key}" inside role="${role}" to be suppressed`);
      assert.equal(event.wasPrevented, false);
    }

    assert.equal(navigateCount, 0);
    assert.equal(toggleCount, 0);
    assert.equal(openAddCount, 0);
  }
});

test('Accessible reorder menu components preserve WCAG 2.2 ARIA, target sizing, and portal contracts', () => {
  const root = process.cwd();
  const actionMenuSrc = readFileSync(resolve(root, 'src/components/ui/ActionMenu.tsx'), 'utf8');
  const itemSrc = readFileSync(resolve(root, 'src/components/MinimalHabitItem.tsx'), 'utf8');
  const listSrc = readFileSync(resolve(root, 'src/components/DailyHabitsList.tsx'), 'utf8');

  // ActionMenu uses ModalShell portal container, ARIA menu roles, and Escape handling
  assert.match(actionMenuSrc, /useModalPortalContainer\(\)/);
  assert.match(actionMenuSrc, /modalPortalContainer \?\? document\.body/);
  assert.match(actionMenuSrc, /aria-haspopup="menu"/);
  assert.match(actionMenuSrc, /aria-expanded=\{isOpen\}/);
  assert.match(actionMenuSrc, /role="menu"/);
  assert.match(actionMenuSrc, /role="menuitem"/);
  assert.match(actionMenuSrc, /event\.key === 'Escape'/);

  // MinimalHabitItem exposes ActionMenu at all breakpoints with >=28x44px target size and keeps draggable row
  assert.match(itemSrc, /draggable=\{isDraggable(?:\s*&&\s*!isNoteOpen)?\}/);
  assert.match(itemSrc, /<ActionMenu/);
  assert.match(itemSrc, /min-w-\[28px\]/);
  assert.match(itemSrc, /min-h-\[44px\]/);
  assert.doesNotMatch(itemSrc, /title="Drag to reorder"/);

  // DailyHabitsList exposes a polite role="status" live region for reorder announcements
  assert.match(listSrc, /role="status"/);
  assert.match(listSrc, /aria-live="polite"/);
  assert.match(listSrc, /aria-atomic="true"/);
});
