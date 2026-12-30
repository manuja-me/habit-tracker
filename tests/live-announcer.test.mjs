import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.')) {
        for (const ext of ['.ts', '.tsx']) {
          if (!specifier.endsWith(ext)) {
            try {
              return nextResolve(`${specifier}${ext}`, context);
            } catch {
              // try next extension
            }
          }
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.includes('/src/') && (url.endsWith('.tsx') || url.endsWith('.ts'))) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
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

const { createLiveAnnouncerController } =
  await import('../src/components/ui/liveAnnouncerController.ts');
const { LiveAnnouncerProvider, useLiveAnnouncer } =
  await import('../src/components/ui/LiveAnnouncer.tsx');
const { UndoToast } = await import('../src/components/UndoToast.tsx');
const {
  APP_SHELL_ID,
  LIVE_REGION_ROOT_ID,
  MODAL_ROOT_ID,
  pushModal,
  removeModal,
  resetModalStackForTest,
} = await import('../src/components/ui/modalStack.ts');
const {
  HABIT_LIST_CONTAINER_SELECTOR,
  NUMERIC_STEP_ANNOUNCE_DEBOUNCE_MS,
  handleAppShortcutKeyDown,
} = await import('../src/lib/utils/shortcuts.ts');
const { formatDisplayDate, getTodayDateString } = await import('../src/lib/utils/date.ts');
const {
  MILESTONE_AUTO_DISMISS_STORAGE_KEY,
  MILESTONE_TOAST_AUTO_DISMISS_MS,
  createMilestoneToastTimerController,
  formatMilestoneToastAnnouncement,
  readMilestoneAutoDismissEnabled,
  writeMilestoneAutoDismissEnabled,
} = await import('../src/lib/utils/milestone-feedback.ts');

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

test('LiveAnnouncerProvider renders persistent visually hidden polite and assertive regions in #live-region-root', () => {
  let hookValue = null;
  function Probe() {
    hookValue = useLiveAnnouncer();
    return React.createElement('div', { id: 'probe' }, 'ok');
  }

  const html = renderToStaticMarkup(
    React.createElement(LiveAnnouncerProvider, null, React.createElement(Probe))
  );

  assert.equal(typeof hookValue?.announcePolite, 'function');
  assert.equal(typeof hookValue?.announceAssertive, 'function');

  assert.match(html, /id="live-region-root"/);
  assert.match(html, /id="live-region-root"[^>]*class="sr-only"/);

  const politeMatches =
    html.match(/role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/g) ?? [];
  const assertiveMatches =
    html.match(/role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"/g) ?? [];
  assert.equal(politeMatches.length, 2, 'Expected two alternating polite live-region slots');
  assert.equal(assertiveMatches.length, 2, 'Expected two alternating assertive live-region slots');
});

test('createLiveAnnouncerController alternates slots for repeated identical messages and debounces rapid polite updates', () => {
  const clock = createFakeClock();
  const updates = [];
  const controller = createLiveAnnouncerController((slots) => updates.push(slots), clock);

  // Repeated identical polite messages alternate between slot 0 and slot 1
  controller.announcePolite('Synced.');
  assert.deepEqual(updates.at(-1)?.polite, ['Synced.', '']);

  controller.announcePolite('Synced.');
  assert.deepEqual(updates.at(-1)?.polite, ['', 'Synced.']);

  controller.announcePolite('Synced.');
  assert.deepEqual(updates.at(-1)?.polite, ['Synced.', '']);

  // Whitespace-only messages are ignored
  const countBeforeBlank = updates.length;
  controller.announcePolite('   ');
  controller.announceAssertive('');
  assert.equal(updates.length, countBeforeBlank);

  // Repeated identical assertive messages alternate independently of polite slots
  controller.announceAssertive('Sync error.');
  assert.deepEqual(updates.at(-1)?.assertive, ['Sync error.', '']);
  assert.deepEqual(updates.at(-1)?.polite, ['Synced.', '']);

  controller.announceAssertive('Sync error.');
  assert.deepEqual(updates.at(-1)?.assertive, ['', 'Sync error.']);

  // Debounced polite messages coalesce rapid numeric steps and speak only the final value
  const countBeforeDebounce = updates.length;
  controller.announcePolite('Water: 1 of 8 cups.', { debounceMs: 250 });
  clock.advance(100);
  controller.announcePolite('Water: 2 of 8 cups.', { debounceMs: 250 });
  clock.advance(100);
  controller.announcePolite('Water: 3 of 8 cups.', { debounceMs: 250 });
  assert.equal(updates.length, countBeforeDebounce);

  clock.advance(249);
  assert.equal(updates.length, countBeforeDebounce);

  clock.advance(1);
  assert.equal(updates.length, countBeforeDebounce + 1);
  assert.deepEqual(updates.at(-1)?.polite, ['', 'Water: 3 of 8 cups.']);

  // Immediate polite call cancels any pending debounced polite message
  controller.announcePolite('Water: 4 of 8 cups.', { debounceMs: 250 });
  controller.announcePolite('Jumped to today.');
  clock.advance(500);
  assert.deepEqual(updates.at(-1)?.polite, ['Jumped to today.', '']);
  assert.equal(clock.activeTimerCount(), 0);
});

test('modalStack excludes #live-region-root from inert and aria-hidden while isolating #app-shell', () => {
  class FakeHTMLElement {
    constructor(tagName, id = '') {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.inert = false;
      this.style = { overflow: '', zIndex: '' };
      this.attributes = new Map();
      this.children = [];
      this.ownerDoc = null;
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    removeAttribute(name) {
      this.attributes.delete(name);
    }
    appendChild(child) {
      child.ownerDoc = this.ownerDoc;
      this.children.push(child);
      return child;
    }
  }

  const prevHTMLElement = globalThis.HTMLElement;
  const prevDocument = globalThis.document;
  globalThis.HTMLElement = FakeHTMLElement;

  const body = new FakeHTMLElement('body');
  const appShell = new FakeHTMLElement('div', APP_SHELL_ID);
  const modalRoot = new FakeHTMLElement('div', MODAL_ROOT_ID);
  const liveRegionRoot = new FakeHTMLElement('div', LIVE_REGION_ROOT_ID);

  const doc = {
    body,
    getElementById(id) {
      return body.children.find((child) => child.id === id) ?? null;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  body.ownerDoc = doc;
  body.appendChild(appShell);
  body.appendChild(modalRoot);
  body.appendChild(liveRegionRoot);
  globalThis.document = doc;

  try {
    const dialog1 = new FakeHTMLElement('div');
    const dialog2 = new FakeHTMLElement('div');

    pushModal(
      {
        id: 'settings',
        getContainer: () => dialog1,
        getPanel: () => dialog1,
        onClose: () => {},
      },
      doc
    );

    assert.equal(appShell.inert, true);
    assert.equal(appShell.getAttribute('aria-hidden'), 'true');
    assert.equal(modalRoot.inert, false);
    assert.equal(modalRoot.getAttribute('aria-hidden'), null);
    assert.equal(liveRegionRoot.inert, false);
    assert.equal(liveRegionRoot.getAttribute('aria-hidden'), null);

    // Nested modal still preserves #live-region-root accessibility
    pushModal(
      {
        id: 'nested',
        getContainer: () => dialog2,
        getPanel: () => dialog2,
        onClose: () => {},
      },
      doc
    );

    assert.equal(liveRegionRoot.inert, false);
    assert.equal(liveRegionRoot.getAttribute('aria-hidden'), null);

    removeModal('nested', doc);
    removeModal('settings', doc);

    assert.equal(appShell.inert, false);
    assert.equal(appShell.getAttribute('aria-hidden'), null);
    assert.equal(liveRegionRoot.inert, false);
    assert.equal(liveRegionRoot.getAttribute('aria-hidden'), null);
  } finally {
    resetModalStackForTest(doc);
    globalThis.HTMLElement = prevHTMLElement;
    globalThis.document = prevDocument;
  }
});

test('handleAppShortcutKeyDown announces x, Space, +, -, and t outcomes via onAnnounce', () => {
  const announcements = [];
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

  const habits = [
    {
      id: 'h-num',
      title: 'Drink Water',
      category: 'health',
      color: '#A83B24',
      icon: 'Droplets',
      type: 'number',
      nature: 'do',
      target_value: 8,
      target_unit: 'cups',
      frequency: 'daily',
      archived: false,
      order: 0,
      created_at: '2026-01-01',
    },
    {
      id: 'h-bool',
      title: 'Morning Walk',
      category: 'fitness',
      color: '#A83B24',
      icon: 'Sun',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      frequency: 'daily',
      archived: false,
      order: 1,
      created_at: '2026-01-01',
    },
    {
      id: 'h-quit',
      title: 'No Caffeine',
      category: 'health',
      color: '#A83B24',
      icon: 'Flame',
      type: 'boolean',
      nature: 'dont',
      target_value: 0,
      frequency: 'daily',
      archived: false,
      order: 2,
      created_at: '2026-01-01',
    },
  ];

  const baseOptions = {
    activeTab: 'today',
    hasOpenModal: false,
    enableSingleKeyShortcuts: true,
    displayedDailyHabits: habits,
    safeFocusedIndex: 0,
    onNavigateHabit: () => {},
    logs: {},
    selectedDate: '2026-05-01',
    setSelectedDate: () => {},
    toggleHabit: () => {},
    onOpenAddModal: () => {},
    onOpenSettingsModal: () => {},
    onOpenShortcutsModal: () => {},
    setActiveTab: () => {},
    hasAriaModal: () => false,
    onAnnounce: (message, options) => announcements.push({ message, options }),
  };

  // Numeric step up (+) and down (-) include value, target, unit, and debounceMs
  handleAppShortcutKeyDown(makeEvent('+'), baseOptions);
  assert.deepEqual(announcements.at(-1), {
    message: 'Drink Water: 1 of 8 cups.',
    options: { debounceMs: NUMERIC_STEP_ANNOUNCE_DEBOUNCE_MS },
  });

  handleAppShortcutKeyDown(makeEvent('-'), {
    ...baseOptions,
    logs: {
      'h-num_2026-05-01': {
        id: 'l-1',
        habit_id: 'h-num',
        date: '2026-05-01',
        completed: false,
        value: 3,
      },
    },
  });
  assert.deepEqual(announcements.at(-1), {
    message: 'Drink Water: 2 of 8 cups.',
    options: { debounceMs: NUMERIC_STEP_ANNOUNCE_DEBOUNCE_MS },
  });

  // Boolean build habit toggle via x
  handleAppShortcutKeyDown(makeEvent('x'), { ...baseOptions, safeFocusedIndex: 1 });
  assert.deepEqual(announcements.at(-1), {
    message: 'Morning Walk marked completed.',
    options: undefined,
  });

  // Quit habit toggle via Space inside habit list
  handleAppShortcutKeyDown(makeEvent(' ', true), { ...baseOptions, safeFocusedIndex: 2 });
  assert.deepEqual(announcements.at(-1), {
    message: 'No Caffeine marked slipped.',
    options: undefined,
  });

  // Jump to today via t
  handleAppShortcutKeyDown(makeEvent('t'), baseOptions);
  const expectedToday = formatDisplayDate(getTodayDateString());
  assert.deepEqual(announcements.at(-1), {
    message: `Jumped to today, ${expectedToday}.`,
    options: undefined,
  });
});

test('Milestone toast auto-dismiss preference defaults to true, persists under zenith_ key, and survives restricted storage', () => {
  const storage = makeMemoryStorage();

  assert.ok(MILESTONE_AUTO_DISMISS_STORAGE_KEY.startsWith('zenith_'));
  assert.equal(readMilestoneAutoDismissEnabled(storage), true);

  writeMilestoneAutoDismissEnabled(false, storage);
  assert.equal(storage.getItem(MILESTONE_AUTO_DISMISS_STORAGE_KEY), 'false');
  assert.equal(readMilestoneAutoDismissEnabled(storage), false);

  writeMilestoneAutoDismissEnabled(true, storage);
  assert.equal(storage.getItem(MILESTONE_AUTO_DISMISS_STORAGE_KEY), 'true');
  assert.equal(readMilestoneAutoDismissEnabled(storage), true);

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(readMilestoneAutoDismissEnabled(throwingStorage), true);
  assert.doesNotThrow(() => writeMilestoneAutoDismissEnabled(false, throwingStorage));
});

test('Milestone/level-up toast timer pauses on hover/focus, resumes remaining time, and stays open when auto-dismiss is disabled', () => {
  const clock = createFakeClock();
  let dismissCount = 0;

  assert.equal(MILESTONE_TOAST_AUTO_DISMISS_MS, 4550);
  assert.equal(
    formatMilestoneToastAnnouncement({
      id: 'level-up-4',
      kind: 'level-up',
      eyebrow: 'Level reached',
      title: 'Level 4, Steady',
      level: 4,
      tierName: 'Steady',
    }),
    'Level reached. Level 4, Steady.'
  );

  const controller = createMilestoneToastTimerController(
    () => {
      dismissCount += 1;
    },
    MILESTONE_TOAST_AUTO_DISMISS_MS,
    clock
  );

  // 1. Default auto-dismiss pauses on hover/focus and resumes for remaining duration
  controller.start({ paused: false, autoDismiss: true });
  clock.advance(2000);
  controller.pause();
  assert.equal(controller.isPaused(), true);
  assert.equal(controller.getRemainingMs(), 2550);

  // Does not dismiss while hovered or focused
  clock.advance(10000);
  assert.equal(dismissCount, 0);
  assert.equal(clock.activeTimerCount(), 0);

  // Resumes for remaining 2550ms
  controller.resume();
  clock.advance(2549);
  assert.equal(dismissCount, 0);
  clock.advance(1);
  assert.equal(dismissCount, 1);

  // 2. When auto-dismiss is disabled, toast stays open indefinitely until manually dismissed
  dismissCount = 0;
  controller.start({ paused: false, autoDismiss: false });
  assert.equal(controller.isAutoDismissEnabled(), false);
  assert.equal(clock.activeTimerCount(), 0);
  clock.advance(60000);
  assert.equal(dismissCount, 0);

  // Toggling auto-dismiss off while an active timer is running cancels auto-dismissal
  controller.start({ paused: false, autoDismiss: true });
  clock.advance(1500);
  controller.setAutoDismiss(false);
  assert.equal(clock.activeTimerCount(), 0);
  clock.advance(30000);
  assert.equal(dismissCount, 0);

  // Re-enabling auto-dismiss resumes the remaining 3050ms
  controller.setAutoDismiss(true);
  clock.advance(3049);
  assert.equal(dismissCount, 0);
  clock.advance(1);
  assert.equal(dismissCount, 1);
});

test('UndoToast renders visual status and controls without a remounted live region', () => {
  const html = renderToStaticMarkup(
    React.createElement(UndoToast, {
      entry: {
        id: 1,
        message: 'Archived "Morning Walk"',
        undo: () => {},
      },
      onUndo: () => {},
      onDismiss: () => {},
    })
  );

  assert.match(html, /Archived &quot;Morning Walk&quot;/);
  assert.match(html, />Undo</);
  assert.match(html, /aria-label="Dismiss notification"/);
  assert.doesNotMatch(html, /role="status"/);
  assert.doesNotMatch(html, /aria-live=/);
});

test('Component sources satisfy WCAG 2.2 SC 4.1.3 and SC 2.2.1 live-region and alert contracts', () => {
  const root = process.cwd();
  const layoutSrc = readFileSync(resolve(root, 'src/app/(app)/layout.tsx'), 'utf8');
  const dailyListSrc = readFileSync(resolve(root, 'src/components/DailyHabitsList.tsx'), 'utf8');
  const urgeSurferSrc = readFileSync(resolve(root, 'src/components/UrgeSurferModal.tsx'), 'utf8');
  const shareModalSrc = readFileSync(resolve(root, 'src/components/ShareStreakModal.tsx'), 'utf8');
  const headerSrc = readFileSync(resolve(root, 'src/components/Header.tsx'), 'utf8');
  const settingsSrc = readFileSync(resolve(root, 'src/components/SettingsModal.tsx'), 'utf8');
  const absenceSrc = readFileSync(resolve(root, 'src/components/AbsenceCatchUpModal.tsx'), 'utf8');
  const importSrc = readFileSync(resolve(root, 'src/components/ImportDataModal.tsx'), 'utf8');
  const undoToastSrc = readFileSync(resolve(root, 'src/components/UndoToast.tsx'), 'utf8');
  const clientSrc = readFileSync(resolve(root, 'src/components/HabitTrackerClient.tsx'), 'utf8');

  // Layout mounts LiveAnnouncerProvider around #app-shell and #modal-root
  assert.match(
    layoutSrc,
    /<LiveAnnouncerProvider>[\s\S]*?id="app-shell"[\s\S]*?id="modal-root"[\s\S]*?<\/LiveAnnouncerProvider>/
  );

  // DailyHabitsList announces filter changes politely via shared announcer
  assert.match(dailyListSrc, /useLiveAnnouncer/);
  assert.match(dailyListSrc, /announcePolite\(/);

  // UrgeSurferModal removes per-second aria-live="polite" and announces phase/pause/completion
  assert.doesNotMatch(urgeSurferSrc, /aria-live=/);
  assert.match(urgeSurferSrc, /useLiveAnnouncer/);
  assert.match(urgeSurferSrc, /announcePolite\(['"`]Urge passed/);
  assert.match(urgeSurferSrc, /announcePolite\([\s\S]*?Paused/);

  // Modals and Header announce confirmations politely through shared announcer
  assert.match(shareModalSrc, /announcePolite\(['"`]Summary copied/);
  assert.match(shareModalSrc, /announcePolite\(['"`]Summary PNG downloaded/);
  assert.match(headerSrc, /announcePolite\(['"`]Synced\.['"`]\)/);
  assert.match(absenceSrc, /announcePolite\([\s\S]*?`Marked \$\{count\}/);
  assert.match(importSrc, /announcePolite\([\s\S]*?Import complete\./);

  // SettingsModal never pairs role="alert" with static aria-live="polite"
  assert.doesNotMatch(settingsSrc, /role=\{[^}]*'alert'[^}]*\}\s+aria-live="polite"/);
  assert.match(settingsSrc, /settings-milestone-auto-dismiss-label/);
  assert.match(settingsSrc, /checked=\{autoDismissMilestoneToast\}/);

  // UndoToast omits local remounted live-region attributes; HabitTrackerClient routes undo announcements through LiveAnnouncer
  assert.doesNotMatch(undoToastSrc, /role="status"/);
  assert.doesNotMatch(undoToastSrc, /aria-live=/);
  assert.match(clientSrc, /announcePolite\(message\)/);
  assert.match(clientSrc, /toggleHabit:\s*handleShortcutToggleHabitWithUndo/);

  // HabitTrackerClient wires pause-on-hover/focus and shared announcer for milestone toast & shortcuts
  assert.match(clientSrc, /useLiveAnnouncer/);
  assert.match(clientSrc, /onAnnounce:\s*announcePolite/);
  assert.match(clientSrc, /onMouseEnter=\{handleMilestoneMouseEnter\}/);
  assert.match(clientSrc, /onMouseLeave=\{handleMilestoneMouseLeave\}/);
  assert.match(clientSrc, /onFocus=\{handleMilestoneFocus\}/);
  assert.match(clientSrc, /onBlur=\{handleMilestoneBlur\}/);
  assert.match(clientSrc, /autoDismissMilestoneToast/);
});
