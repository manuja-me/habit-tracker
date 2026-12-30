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

const {
  UNDO_TOAST_DURATION_MS,
  getHabitLogUndoSnapshot,
  isHabitLogMutationAllowed,
  formatArchiveUndoMessage,
  formatHabitToggleUndoMessage,
  createUndoAutoDismissController,
} = await import('../src/lib/utils/undo.ts');

const { isHabitChecked, isHabitSkipped, isHabitSlipped } =
  await import('../src/lib/utils/habit-input.ts');
const { createLiveAnnouncerController } =
  await import('../src/components/ui/liveAnnouncerController.ts');
const {
  HABIT_LIST_CONTAINER_SELECTOR,
  NUMERIC_STEP_ANNOUNCE_DEBOUNCE_MS,
  handleAppShortcutKeyDown,
} = await import('../src/lib/utils/shortcuts.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Read 20 pages',
    category: 'learning',
    color: '#A83B24',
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

function makeLog(overrides = {}) {
  return {
    id: 'log-1',
    habit_id: 'habit-1',
    date: '2026-05-01',
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-05-01T08:00:00.000Z',
    updated_at: '2026-05-01T08:00:00.000Z',
    ...overrides,
  };
}

function createFakeClock() {
  let now = 1000;
  let nextId = 1;
  const timers = new Map();

  return {
    nowFn: () => now,
    setTimeoutFn: (cb, delayMs) => {
      const id = nextId++;
      timers.set(id, { cb, fireAt: now + delayMs });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    advance(ms) {
      now += ms;
      while (true) {
        let nextDue = null;
        for (const [id, timer] of timers.entries()) {
          if (timer.fireAt <= now && (!nextDue || timer.fireAt < nextDue.fireAt)) {
            nextDue = { id, ...timer };
          }
        }
        if (!nextDue) break;
        timers.delete(nextDue.id);
        nextDue.cb();
      }
    },
    activeTimerCount() {
      return timers.size;
    },
  };
}

test('Prior-log snapshots: build habit defaults to incomplete when no prior log exists and preserves exact prior log otherwise', () => {
  const doHabit = makeHabit({ id: 'h-do', nature: 'do', type: 'boolean', target_value: 1 });
  assert.deepEqual(getHabitLogUndoSnapshot(doHabit, undefined), {
    completed: false,
    value: 0,
    status: 'incomplete',
  });

  const numericHabit = makeHabit({ id: 'h-num', nature: 'do', type: 'number', target_value: 10 });
  const priorNumeric = makeLog({
    habit_id: 'h-num',
    completed: false,
    value: 6,
    status: 'incomplete',
  });
  assert.deepEqual(getHabitLogUndoSnapshot(numericHabit, priorNumeric), {
    completed: false,
    value: 6,
    status: 'incomplete',
  });

  const priorSkipped = makeLog({
    habit_id: 'h-do',
    completed: false,
    value: 0,
    status: 'skipped',
  });
  assert.deepEqual(getHabitLogUndoSnapshot(doHabit, priorSkipped), {
    completed: false,
    value: 0,
    status: 'skipped',
  });
});

test('Prior-log snapshots: quit (dont) habit slip-up with no prior log restores default clean state', () => {
  const quitHabit = makeHabit({
    id: 'h-quit',
    title: 'No Smoking',
    nature: 'dont',
    type: 'boolean',
    target_value: 0,
  });

  // Before any log exists, quit habit is clean (checked) and not slipped
  assert.equal(isHabitChecked(quitHabit, undefined), true);
  assert.equal(isHabitSlipped(quitHabit, undefined), false);

  const snapshot = getHabitLogUndoSnapshot(quitHabit, undefined);
  assert.deepEqual(snapshot, {
    completed: true,
    value: 0,
    status: 'completed',
  });

  // Applying the snapshot back preserves clean state
  const restoredLog = makeLog({
    habit_id: quitHabit.id,
    completed: snapshot.completed,
    value: snapshot.value,
    status: snapshot.status,
  });
  assert.equal(isHabitChecked(quitHabit, restoredLog), true);
  assert.equal(isHabitSlipped(quitHabit, restoredLog), false);
  assert.equal(isHabitSkipped(restoredLog), false);
});

test('Undo messages cover archive, toggle, skip, unskip, numeric progress, and quit slip-up actions', () => {
  const doHabit = makeHabit({ title: 'Drink Water', nature: 'do', type: 'boolean' });
  const numericHabit = makeHabit({
    title: 'Pushups',
    nature: 'do',
    type: 'number',
    target_value: 30,
  });
  const quitHabit = makeHabit({ title: 'No Sugar', nature: 'dont', type: 'boolean' });

  assert.equal(formatArchiveUndoMessage(doHabit.title), 'Archived "Drink Water"');
  assert.equal(
    formatHabitToggleUndoMessage({ habit: doHabit, completed: true, value: 1 }),
    'Completed "Drink Water"'
  );
  assert.equal(
    formatHabitToggleUndoMessage({
      habit: doHabit,
      priorLog: makeLog({ completed: true, value: 1, status: 'completed' }),
      completed: false,
      value: 0,
    }),
    'Marked "Drink Water" incomplete'
  );
  assert.equal(
    formatHabitToggleUndoMessage({
      habit: doHabit,
      completed: false,
      value: 0,
      status: 'skipped',
    }),
    'Skipped "Drink Water"'
  );
  assert.equal(
    formatHabitToggleUndoMessage({
      habit: doHabit,
      priorLog: makeLog({ completed: false, value: 0, status: 'skipped' }),
      completed: false,
      value: 0,
      status: 'incomplete',
    }),
    'Unskipped "Drink Water"'
  );
  assert.equal(
    formatHabitToggleUndoMessage({
      habit: numericHabit,
      completed: false,
      value: 15,
    }),
    'Updated "Pushups" (15/30)'
  );
  assert.equal(
    formatHabitToggleUndoMessage({
      habit: quitHabit,
      completed: false,
      value: 1,
      status: 'incomplete',
    }),
    'Logged slip-up for "No Sugar"'
  );
  assert.equal(
    formatHabitToggleUndoMessage({
      habit: quitHabit,
      priorLog: makeLog({ completed: false, value: 1, status: 'incomplete' }),
      completed: true,
      value: 0,
      status: 'completed',
    }),
    'Marked "No Sugar" clean'
  );
});

test('Skip date bounds guard matches store rules so rejected skips do not create undo entries', () => {
  const habit = makeHabit({ created_at: '2026-04-10T00:00:00.000Z' });
  assert.equal(isHabitLogMutationAllowed(habit, '2026-05-01', 'skipped', '2026-05-01'), true);
  assert.equal(isHabitLogMutationAllowed(habit, '2026-05-02', 'skipped', '2026-05-01'), false);
  assert.equal(isHabitLogMutationAllowed(habit, '2026-04-09', 'skipped', '2026-05-01'), false);
  assert.equal(isHabitLogMutationAllowed(habit, '2026-05-02', 'completed', '2026-05-01'), true);
});

test('Auto-dismiss controller: dismisses after 6s, pauses on hover/focus, resumes remaining time, and cancels stale timers on rapid actions', () => {
  const clock = createFakeClock();
  let dismissCount = 0;

  const controller = createUndoAutoDismissController(
    () => {
      dismissCount += 1;
    },
    UNDO_TOAST_DURATION_MS,
    clock
  );

  assert.equal(UNDO_TOAST_DURATION_MS, 6000);

  // Start and advance 2500ms, then pause (hover or focus)
  controller.start();
  clock.advance(2500);
  controller.pause();
  assert.equal(controller.isPaused(), true);
  assert.equal(controller.getRemainingMs(), 3500);

  // Time passes while paused -> must NOT dismiss
  clock.advance(10000);
  assert.equal(dismissCount, 0);
  assert.equal(clock.activeTimerCount(), 0);

  // Resume -> fires after remaining 3500ms
  controller.resume();
  clock.advance(3499);
  assert.equal(dismissCount, 0);
  clock.advance(1);
  assert.equal(dismissCount, 1);

  // Rapid consecutive actions reset the 6-second timer so stale timers cannot dismiss newer entries
  dismissCount = 0;
  controller.start();
  clock.advance(4000);
  // New action replaces toast and resets timer to full 6000ms
  controller.start();
  clock.advance(3000); // 7000ms since first action, only 3000ms since second
  assert.equal(dismissCount, 0);
  clock.advance(3000); // 6000ms since second action
  assert.equal(dismissCount, 1);
});

test('End-to-end undo restoration: archive, toggle, skip, and quit slip-up restore prior state without creating a second toast', () => {
  const habits = [
    makeHabit({ id: 'h-do', title: 'Read', nature: 'do', archived: false }),
    makeHabit({ id: 'h-quit', title: 'No Soda', nature: 'dont', archived: false }),
  ];
  const logs = {};
  let activeToast = null;
  let toastCreationCount = 0;

  const rawArchive = (habitId) => {
    const h = habits.find((item) => item.id === habitId);
    if (h) h.archived = true;
  };
  const rawRestore = (habitId) => {
    const h = habits.find((item) => item.id === habitId);
    if (h) h.archived = false;
  };
  const rawToggle = (habitId, dateStr, completed, value, status) => {
    logs[`${habitId}_${dateStr}`] = makeLog({
      habit_id: habitId,
      date: dateStr,
      completed,
      value,
      status,
    });
  };

  const archiveWithUndo = (habitId) => {
    const habit = habits.find((item) => item.id === habitId);
    rawArchive(habitId);
    if (!habit) return;
    toastCreationCount += 1;
    activeToast = {
      id: toastCreationCount,
      message: formatArchiveUndoMessage(habit.title),
      undo: () => rawRestore(habitId),
    };
  };

  const toggleWithUndo = (habitId, dateStr, completed, value, status) => {
    const habit = habits.find((item) => item.id === habitId);
    const priorLog = logs[`${habitId}_${dateStr}`];
    rawToggle(habitId, dateStr, completed, value, status);
    if (!habit) return;
    const snapshot = getHabitLogUndoSnapshot(habit, priorLog);
    toastCreationCount += 1;
    activeToast = {
      id: toastCreationCount,
      message: formatHabitToggleUndoMessage({ habit, priorLog, completed, value, status }),
      undo: () => rawToggle(habitId, dateStr, snapshot.completed, snapshot.value, snapshot.status),
    };
  };

  const triggerUndo = () => {
    if (!activeToast) return false;
    const { undo } = activeToast;
    activeToast = null;
    undo();
    return true;
  };

  // 1. Archive + Undo
  archiveWithUndo('h-do');
  assert.equal(habits[0].archived, true);
  assert.equal(activeToast?.message, 'Archived "Read"');
  const countBeforeArchiveUndo = toastCreationCount;
  assert.equal(triggerUndo(), true);
  assert.equal(habits[0].archived, false);
  assert.equal(activeToast, null);
  assert.equal(toastCreationCount, countBeforeArchiveUndo);

  // 2. Toggle + Undo
  toggleWithUndo('h-do', '2026-05-01', true, 1, 'completed');
  assert.equal(logs['h-do_2026-05-01'].completed, true);
  assert.equal(triggerUndo(), true);
  assert.equal(logs['h-do_2026-05-01'].completed, false);
  assert.equal(logs['h-do_2026-05-01'].status, 'incomplete');
  assert.equal(activeToast, null);

  // 3. Skip + Undo
  toggleWithUndo('h-do', '2026-05-01', false, 0, 'skipped');
  assert.equal(logs['h-do_2026-05-01'].status, 'skipped');
  assert.equal(triggerUndo(), true);
  assert.equal(logs['h-do_2026-05-01'].status, 'incomplete');
  assert.equal(activeToast, null);

  // 4. Quit slip-up (no prior log) + Undo
  toggleWithUndo('h-quit', '2026-05-01', false, 1, 'incomplete');
  assert.equal(logs['h-quit_2026-05-01'].completed, false);
  assert.equal(activeToast?.message, 'Logged slip-up for "No Soda"');
  assert.equal(triggerUndo(), true);
  assert.equal(logs['h-quit_2026-05-01'].completed, true);
  assert.equal(logs['h-quit_2026-05-01'].value, 0);
  assert.equal(logs['h-quit_2026-05-01'].status, 'completed');
  assert.equal(activeToast, null);
});

test('Undo live announcements: archive, toggle, repeated identical messages, and keyboard shortcut deduplication/debouncing', () => {
  const clock = createFakeClock();
  const slotUpdates = [];
  const announcer = createLiveAnnouncerController((slots) => slotUpdates.push(slots), clock);

  const habits = [
    makeHabit({ id: 'h-do', title: 'Read 20 pages', nature: 'do', type: 'boolean' }),
    makeHabit({
      id: 'h-num',
      title: 'Drink Water',
      nature: 'do',
      type: 'number',
      target_value: 8,
      target_unit: 'cups',
    }),
  ];
  const logs = {};
  let undoId = 0;
  let activeToast = null;

  const archiveWithUndo = (habitId) => {
    const habit = habits.find((item) => item.id === habitId);
    if (!habit) return;
    const message = formatArchiveUndoMessage(habit.title);
    undoId += 1;
    activeToast = { id: undoId, message, undo: () => {} };
    announcer.announcePolite(message);
  };

  const toggleWithUndo = (habitId, dateStr, completed, value, status, shouldAnnounce = true) => {
    const habit = habits.find((item) => item.id === habitId);
    if (!habit || !isHabitLogMutationAllowed(habit, dateStr, status)) return;
    const priorLog = logs[`${habitId}_${dateStr}`];
    logs[`${habitId}_${dateStr}`] = makeLog({
      habit_id: habitId,
      date: dateStr,
      completed: Boolean(completed),
      value: value ?? 0,
      status: status ?? (completed ? 'completed' : 'incomplete'),
    });
    const message = formatHabitToggleUndoMessage({ habit, priorLog, completed, value, status });
    undoId += 1;
    activeToast = { id: undoId, message, undo: () => {} };
    if (shouldAnnounce) {
      announcer.announcePolite(message);
    }
  };

  // 1. Archive announces politely
  archiveWithUndo('h-do');
  assert.equal(activeToast?.message, 'Archived "Read 20 pages"');
  assert.deepEqual(slotUpdates.at(-1)?.polite, ['Archived "Read 20 pages"', '']);

  // 2. Consecutive identical undo messages alternate polite slots so screen readers re-announce them
  archiveWithUndo('h-do');
  assert.deepEqual(slotUpdates.at(-1)?.polite, ['', 'Archived "Read 20 pages"']);

  // 3. UI toggle announces politely
  toggleWithUndo('h-do', '2026-05-01', true, 1, 'completed', true);
  assert.deepEqual(slotUpdates.at(-1)?.polite, ['Completed "Read 20 pages"', '']);

  // 4. Keyboard toggle (x / Space) emits exactly one announcement (no duplicate from undo handler)
  const makeEvent = (key, insideHabitList = false) => ({
    key,
    defaultPrevented: false,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: {
      closest(selector) {
        return selector === HABIT_LIST_CONTAINER_SELECTOR && insideHabitList ? {} : null;
      },
    },
    preventDefault() {},
  });

  const shortcutOptions = {
    activeTab: 'today',
    hasOpenModal: false,
    enableSingleKeyShortcuts: true,
    displayedDailyHabits: habits,
    safeFocusedIndex: 0,
    onNavigateHabit: () => {},
    logs,
    selectedDate: '2026-05-01',
    setSelectedDate: () => {},
    toggleHabit: (habitId, dateStr, completed, value) =>
      toggleWithUndo(habitId, dateStr, completed, value, undefined, false),
    onOpenAddModal: () => {},
    onOpenSettingsModal: () => {},
    onOpenShortcutsModal: () => {},
    setActiveTab: () => {},
    hasAriaModal: () => false,
    onAnnounce: (message, options) => announcer.announcePolite(message, options),
  };

  const countBeforeX = slotUpdates.length;
  handleAppShortcutKeyDown(makeEvent('x'), shortcutOptions);
  assert.equal(slotUpdates.length, countBeforeX + 1);
  assert.deepEqual(slotUpdates.at(-1)?.polite, ['', 'Read 20 pages marked incomplete.']);
  assert.equal(activeToast?.message, 'Marked "Read 20 pages" incomplete');

  const countBeforeSpace = slotUpdates.length;
  handleAppShortcutKeyDown(makeEvent(' ', true), shortcutOptions);
  assert.equal(slotUpdates.length, countBeforeSpace + 1);
  assert.deepEqual(slotUpdates.at(-1)?.polite, ['Read 20 pages marked completed.', '']);
  assert.equal(activeToast?.message, 'Completed "Read 20 pages"');

  // 5. Rapid numeric step shortcuts (+ / -) do not cancel the pending debounceMs timer
  const countBeforeSteps = slotUpdates.length;
  handleAppShortcutKeyDown(makeEvent('+'), { ...shortcutOptions, safeFocusedIndex: 1 });
  clock.advance(100);
  handleAppShortcutKeyDown(makeEvent('+'), { ...shortcutOptions, safeFocusedIndex: 1 });
  clock.advance(100);
  handleAppShortcutKeyDown(makeEvent('-'), { ...shortcutOptions, safeFocusedIndex: 1 });
  assert.equal(slotUpdates.length, countBeforeSteps);
  assert.equal(clock.activeTimerCount(), 1);
  assert.equal(activeToast?.message, 'Updated "Drink Water" (1/8)');

  clock.advance(NUMERIC_STEP_ANNOUNCE_DEBOUNCE_MS - 1);
  assert.equal(slotUpdates.length, countBeforeSteps);

  clock.advance(1);
  assert.equal(slotUpdates.length, countBeforeSteps + 1);
  assert.deepEqual(slotUpdates.at(-1)?.polite, ['', 'Drink Water: 1 of 8 cups.']);
});

test('UI & accessibility wiring: UndoToast, HabitTrackerClient, and ShortcutsModal satisfy contract', () => {
  const undoToastSrc = readFileSync(resolve('src/components/UndoToast.tsx'), 'utf8');
  assert.doesNotMatch(undoToastSrc, /role="status"/);
  assert.doesNotMatch(undoToastSrc, /aria-live=/);
  assert.match(undoToastSrc, /min-h-\[44px\]/);
  assert.match(undoToastSrc, /onMouseEnter=/);
  assert.match(undoToastSrc, /onMouseLeave=/);
  assert.match(undoToastSrc, /onFocus=/);
  assert.match(undoToastSrc, /onBlur=/);

  const clientSrc = readFileSync(resolve('src/components/HabitTrackerClient.tsx'), 'utf8');
  assert.match(clientSrc, /useLiveAnnouncer/);
  assert.match(clientSrc, /restoreHabit/);
  assert.match(clientSrc, /<UndoToast/);
  assert.match(clientSrc, /announcePolite\(message\)/);
  assert.match(clientSrc, /toggleHabit:\s*handleShortcutToggleHabitWithUndo/);
  assert.match(clientSrc, /onToggleHabit=\{handleToggleHabitWithUndo\}/);
  assert.match(clientSrc, /onArchiveHabit=\{handleArchiveHabitWithUndo\}/);
  assert.match(clientSrc, /onToggle=\{handleToggleHabitWithUndo\}/);
  assert.match(clientSrc, /onArchive=\{handleArchiveHabitWithUndo\}/);
  assert.match(clientSrc, /onUndo:\s*undoEntry \? handleUndoAction : undefined/);

  const shortcutsModalSrc = readFileSync(resolve('src/components/ShortcutsModal.tsx'), 'utf8');
  assert.match(shortcutsModalSrc, /Ctrl\+Z/);
  assert.match(shortcutsModalSrc, /Cmd\+Z/);
});
