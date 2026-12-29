import test from 'node:test';
import assert from 'node:assert/strict';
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
  SINGLE_KEY_SHORTCUTS_STORAGE_KEY,
  HABIT_LIST_CONTAINER_SELECTOR,
  readSingleKeyShortcutsEnabled,
  writeSingleKeyShortcutsEnabled,
  handleAppShortcutKeyDown,
} = await import('../src/lib/utils/shortcuts.ts');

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

function makeTarget({ insideHabitList = false, isEditable = false, isNativeSpace = false } = {}) {
  return {
    closest(selector) {
      if (selector === HABIT_LIST_CONTAINER_SELECTOR) {
        return insideHabitList ? {} : null;
      }
      if (selector.includes('input') && isEditable) {
        return {};
      }
      if (selector.includes('button') && isNativeSpace) {
        return {};
      }
      return null;
    },
  };
}

function makeEvent(key, { target = makeTarget(), ...overrides } = {}) {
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
    ...overrides,
  };
}

function createHarness(overrides = {}) {
  const calls = {
    navigate: [],
    reorder: [],
    toggle: [],
    setSelectedDate: [],
    setActiveTab: [],
    openAdd: 0,
    openSettings: 0,
    openShortcuts: 0,
  };

  const habits = overrides.displayedDailyHabits ?? [
    makeHabit({ id: 'h-1', title: 'Read', type: 'number', target_value: 10 }),
    makeHabit({ id: 'h-2', title: 'Walk', type: 'boolean', target_value: 1 }),
    makeHabit({ id: 'h-3', title: 'Stretch', type: 'boolean', target_value: 1 }),
  ];

  const options = {
    activeTab: 'today',
    hasOpenModal: false,
    enableSingleKeyShortcuts: true,
    displayedDailyHabits: habits,
    safeFocusedIndex: 0,
    onNavigateHabit: (idx) => calls.navigate.push(idx),
    onReorderFocusedHabit: (habitId, delta) => calls.reorder.push({ habitId, delta }),
    logs: {},
    selectedDate: '2026-05-01',
    setSelectedDate: (date) => calls.setSelectedDate.push(date),
    toggleHabit: (id, date, completed, value) => calls.toggle.push({ id, date, completed, value }),
    onOpenAddModal: () => {
      calls.openAdd += 1;
    },
    onOpenSettingsModal: () => {
      calls.openSettings += 1;
    },
    onOpenShortcutsModal: () => {
      calls.openShortcuts += 1;
    },
    setActiveTab: (tab) => calls.setActiveTab.push(tab),
    hasAriaModal: () => false,
    ...overrides,
  };

  return { calls, options };
}

test('Preference persistence: defaults to true, persists boolean under zenith_ key, and survives restricted storage', () => {
  const storage = makeMemoryStorage();

  assert.ok(SINGLE_KEY_SHORTCUTS_STORAGE_KEY.startsWith('zenith_'));
  assert.equal(readSingleKeyShortcutsEnabled(storage), true);

  writeSingleKeyShortcutsEnabled(false, storage);
  assert.equal(storage.getItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY), 'false');
  assert.equal(readSingleKeyShortcutsEnabled(storage), false);

  writeSingleKeyShortcutsEnabled(true, storage);
  assert.equal(storage.getItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY), 'true');
  assert.equal(readSingleKeyShortcutsEnabled(storage), true);

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(readSingleKeyShortcutsEnabled(throwingStorage), true);
  assert.doesNotThrow(() => writeSingleKeyShortcutsEnabled(false, throwingStorage));
});

test('Single-key shortcuts: all 16 single-character bindings are blocked when enableSingleKeyShortcuts is false', () => {
  const singleCharKeys = [
    'j',
    'k',
    'x',
    '+',
    '=',
    '-',
    '_',
    'n',
    's',
    ',',
    't',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '?',
  ];

  const { calls, options } = createHarness({
    enableSingleKeyShortcuts: false,
    safeFocusedIndex: 0,
  });

  for (const key of singleCharKeys) {
    const event = makeEvent(key, { target: makeTarget({ insideHabitList: true }) });
    const handled = handleAppShortcutKeyDown(event, options);
    assert.equal(handled, false, `Expected key "${key}" to be ignored when disabled`);
    assert.equal(event.wasPrevented, false, `Expected key "${key}" not to call preventDefault`);
  }

  assert.deepEqual(calls.navigate, []);
  assert.deepEqual(calls.toggle, []);
  assert.deepEqual(calls.setSelectedDate, []);
  assert.deepEqual(calls.setActiveTab, []);
  assert.equal(calls.openAdd, 0);
  assert.equal(calls.openSettings, 0);
  assert.equal(calls.openShortcuts, 0);
});

test('Single-key shortcuts: all single-character bindings fire when enableSingleKeyShortcuts is true', () => {
  const { calls, options } = createHarness({
    enableSingleKeyShortcuts: true,
    safeFocusedIndex: 0,
  });

  const keys = [
    'j',
    'k',
    'x',
    '+',
    '=',
    '-',
    '_',
    'n',
    's',
    ',',
    't',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '?',
  ];
  for (const key of keys) {
    const event = makeEvent(key);
    const handled = handleAppShortcutKeyDown(event, options);
    assert.equal(handled, true, `Expected key "${key}" to be handled when enabled`);
    assert.equal(event.wasPrevented, true, `Expected key "${key}" to call preventDefault`);
  }

  assert.deepEqual(calls.navigate, [1, 0]);
  assert.equal(calls.toggle.length, 5); // x, +, =, -, _
  assert.equal(calls.openAdd, 1);
  assert.equal(calls.openSettings, 2); // s and ,
  assert.equal(calls.setSelectedDate.length, 1);
  assert.deepEqual(calls.setActiveTab, [
    'today',
    'week',
    'planner',
    'projects',
    'heatmap',
    'analytics',
  ]);
  assert.equal(calls.openShortcuts, 1);
});

test('Arrow and Space scoping: ArrowDown, ArrowUp, and Space are ignored outside the habit list container', () => {
  for (const enabled of [true, false]) {
    const { calls, options } = createHarness({
      enableSingleKeyShortcuts: enabled,
      safeFocusedIndex: 1,
    });

    for (const key of ['ArrowDown', 'ArrowUp', ' ']) {
      const event = makeEvent(key, { target: makeTarget({ insideHabitList: false }) });
      const handled = handleAppShortcutKeyDown(event, options);
      assert.equal(handled, false, `Expected "${key}" outside list to be ignored`);
      assert.equal(event.wasPrevented, false);
    }

    assert.deepEqual(calls.navigate, []);
    assert.deepEqual(calls.toggle, []);
  }
});

test('Arrow and Space scoping: ArrowDown and ArrowUp work inside the habit list even when single-key shortcuts are disabled', () => {
  const { calls, options } = createHarness({
    enableSingleKeyShortcuts: false,
    safeFocusedIndex: 1,
  });

  const listTarget = makeTarget({ insideHabitList: true });

  const downEvent = makeEvent('ArrowDown', { target: listTarget });
  assert.equal(handleAppShortcutKeyDown(downEvent, options), true);
  assert.equal(downEvent.wasPrevented, true);

  const upEvent = makeEvent('ArrowUp', { target: listTarget });
  assert.equal(handleAppShortcutKeyDown(upEvent, options), true);
  assert.equal(upEvent.wasPrevented, true);

  assert.deepEqual(calls.navigate, [2, 0]);

  // Space on a non-button element inside the habit list toggles the focused habit
  const spaceRowEvent = makeEvent(' ', { target: listTarget });
  assert.equal(handleAppShortcutKeyDown(spaceRowEvent, options), true);
  assert.equal(spaceRowEvent.wasPrevented, true);
  assert.equal(calls.toggle.length, 1);

  // Space on a native button inside the habit list defers to native button activation
  const spaceButtonEvent = makeEvent(' ', {
    target: makeTarget({ insideHabitList: true, isNativeSpace: true }),
  });
  assert.equal(handleAppShortcutKeyDown(spaceButtonEvent, options), false);
  assert.equal(spaceButtonEvent.wasPrevented, false);
});

test('Focus synchronization: navigation clamps at list boundaries and ignores editable inputs inside the list', () => {
  const { calls, options } = createHarness({
    enableSingleKeyShortcuts: false,
    safeFocusedIndex: 0,
  });

  const listTarget = makeTarget({ insideHabitList: true });

  // ArrowUp at index 0 clamps to 0
  const upAtStart = makeEvent('ArrowUp', { target: listTarget });
  assert.equal(handleAppShortcutKeyDown(upAtStart, options), true);
  assert.deepEqual(calls.navigate, [0]);

  // ArrowDown at last index clamps to length - 1
  const atEnd = createHarness({ enableSingleKeyShortcuts: false, safeFocusedIndex: 2 });
  const downAtEnd = makeEvent('ArrowDown', { target: listTarget });
  assert.equal(handleAppShortcutKeyDown(downAtEnd, atEnd.options), true);
  assert.deepEqual(atEnd.calls.navigate, [2]);

  // ArrowDown inside a numeric input inside the habit list is not intercepted
  const inputEvent = makeEvent('ArrowDown', {
    target: makeTarget({ insideHabitList: true, isEditable: true }),
  });
  assert.equal(handleAppShortcutKeyDown(inputEvent, options), false);
  assert.equal(inputEvent.wasPrevented, false);
});

test('Keyboard reorder shortcuts: Alt+ArrowUp and Alt+ArrowDown reorder focused habit inside the habit list', () => {
  const { calls, options } = createHarness({
    enableSingleKeyShortcuts: false,
    safeFocusedIndex: 1,
  });
  const listTarget = makeTarget({ insideHabitList: true });

  const moveUpEvent = makeEvent('ArrowUp', { altKey: true, target: listTarget });
  assert.equal(handleAppShortcutKeyDown(moveUpEvent, options), true);
  assert.equal(moveUpEvent.wasPrevented, true);

  const moveDownEvent = makeEvent('ArrowDown', { altKey: true, target: listTarget });
  assert.equal(handleAppShortcutKeyDown(moveDownEvent, options), true);
  assert.equal(moveDownEvent.wasPrevented, true);

  assert.deepEqual(calls.reorder, [
    { habitId: 'h-2', delta: -1 },
    { habitId: 'h-2', delta: 1 },
  ]);
  assert.deepEqual(calls.navigate, []);
});

test('Keyboard reorder shortcuts: Alt+ArrowUp/Down are ignored outside list, in editable inputs, with open modals, or on other tabs', () => {
  const listTarget = makeTarget({ insideHabitList: true });

  // Outside habit list container
  const outside = createHarness({ safeFocusedIndex: 1 });
  const outsideEvent = makeEvent('ArrowDown', {
    altKey: true,
    target: makeTarget({ insideHabitList: false }),
  });
  assert.equal(handleAppShortcutKeyDown(outsideEvent, outside.options), false);
  assert.equal(outsideEvent.wasPrevented, false);
  assert.deepEqual(outside.calls.reorder, []);

  // Inside editable input
  const editable = createHarness({ safeFocusedIndex: 1 });
  const editableEvent = makeEvent('ArrowUp', {
    altKey: true,
    target: makeTarget({ insideHabitList: true, isEditable: true }),
  });
  assert.equal(handleAppShortcutKeyDown(editableEvent, editable.options), false);
  assert.equal(editableEvent.wasPrevented, false);
  assert.deepEqual(editable.calls.reorder, []);

  // Open modal
  const modal = createHarness({ hasOpenModal: true, safeFocusedIndex: 1 });
  const modalEvent = makeEvent('ArrowUp', { altKey: true, target: listTarget });
  assert.equal(handleAppShortcutKeyDown(modalEvent, modal.options), false);
  assert.equal(modalEvent.wasPrevented, false);
  assert.deepEqual(modal.calls.reorder, []);

  // Non-today tab
  const otherTab = createHarness({ activeTab: 'week', safeFocusedIndex: 1 });
  const tabEvent = makeEvent('ArrowDown', { altKey: true, target: listTarget });
  assert.equal(handleAppShortcutKeyDown(tabEvent, otherTab.options), false);
  assert.equal(tabEvent.wasPrevented, false);
  assert.deepEqual(otherTab.calls.reorder, []);

  // Other Alt+key combinations remain ignored
  const otherAlt = createHarness({ safeFocusedIndex: 1 });
  const altJEvent = makeEvent('j', { altKey: true, target: listTarget });
  assert.equal(handleAppShortcutKeyDown(altJEvent, otherAlt.options), false);
  assert.equal(altJEvent.wasPrevented, false);
  assert.deepEqual(otherAlt.calls.navigate, []);
  assert.deepEqual(otherAlt.calls.reorder, []);
});
