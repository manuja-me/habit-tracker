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

const {
  APP_SHELL_ID,
  MODAL_ROOT_ID,
  getModalStackSize,
  getOrCreateModalRoot,
  getPanelFocusables,
  isTopModal,
  pushModal,
  removeModal,
  resetModalStackForTest,
} = await import('../src/components/ui/modalStack.ts');

const { ALL_VIEW_TAB_IDS, getNextViewTab, getViewTabId, getViewTabPanelId } =
  await import('../src/lib/utils/viewTabs.ts');

const { Switch } = await import('../src/components/ui/Switch.tsx');
const { CycleStateButton, buildCycleStateAriaLabel } =
  await import('../src/components/ui/CycleStateButton.tsx');
const { DaySelectorButton } = await import('../src/components/ui/DaySelectorButton.tsx');
const { formatFullDateDescription } = await import('../src/lib/utils/date.ts');
const { MinimalHabitItem } = await import('../src/components/MinimalHabitItem.tsx');
const { WeeklyGrid } = await import('../src/components/WeeklyGrid.tsx');

class FakeHTMLElement {
  constructor(tagName, id = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.inert = false;
    this.style = { overflow: '', zIndex: '' };
    this.attributes = new Map();
    this.children = [];
    this.focusables = [];
    this.focused = false;
    this.ownerDoc = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  appendChild(child) {
    child.ownerDoc = this.ownerDoc;
    this.children.push(child);
    return child;
  }

  querySelectorAll() {
    return this.focusables;
  }

  contains(target) {
    return target === this || this.focusables.includes(target);
  }

  focus() {
    this.focused = true;
    if (this.ownerDoc) {
      this.ownerDoc.activeElement = this;
    }
  }
}

function createFakeDocument() {
  const listeners = new Map();
  const body = new FakeHTMLElement('body');
  const appShell = new FakeHTMLElement('div', APP_SHELL_ID);
  const scriptEl = new FakeHTMLElement('script');
  const modalRoot = new FakeHTMLElement('div', MODAL_ROOT_ID);

  const doc = {
    body,
    activeElement: null,
    getElementById(id) {
      return body.children.find((child) => child.id === id) ?? null;
    },
    createElement(tag) {
      const el = new FakeHTMLElement(tag);
      el.ownerDoc = doc;
      return el;
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchKeyDown({ key, shiftKey = false, defaultPrevented = false }) {
      const event = {
        key,
        shiftKey,
        defaultPrevented,
        propagationStopped: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          this.propagationStopped = true;
        },
      };
      for (const listener of listeners.get('keydown') ?? []) {
        listener(event);
      }
      return event;
    },
  };

  body.ownerDoc = doc;
  body.appendChild(appShell);
  body.appendChild(scriptEl);
  body.appendChild(modalRoot);

  return { doc, appShell, scriptEl, modalRoot };
}

test('modalStack isolates background siblings, handles nested Escape/Tab, and restores state in order', () => {
  const prevHTMLElement = globalThis.HTMLElement;
  const prevDocument = globalThis.document;
  globalThis.HTMLElement = FakeHTMLElement;

  const { doc, appShell, scriptEl, modalRoot } = createFakeDocument();
  globalThis.document = doc;
  doc.body.style.overflow = 'auto';

  try {
    assert.equal(getOrCreateModalRoot(doc), modalRoot);

    const outerContainer = doc.createElement('div');
    const outerPanel = doc.createElement('div');
    const hiddenFileInput = doc.createElement('input');
    hiddenFileInput.setAttribute('aria-hidden', 'true');
    const outerBtn1 = doc.createElement('button');
    const outerBtn2 = doc.createElement('button');
    outerPanel.focusables = [hiddenFileInput, outerBtn1, outerBtn2];
    assert.deepEqual(getPanelFocusables(outerPanel), [outerBtn1, outerBtn2]);

    const innerContainer = doc.createElement('div');
    const innerPanel = doc.createElement('div');
    const innerBtn1 = doc.createElement('button');
    const innerBtn2 = doc.createElement('button');
    innerPanel.focusables = [innerBtn1, innerBtn2];

    let outerClosed = 0;
    let innerClosed = 0;

    pushModal(
      {
        id: 'outer',
        getContainer: () => outerContainer,
        getPanel: () => outerPanel,
        onClose: () => {
          outerClosed += 1;
        },
      },
      doc
    );

    assert.equal(getModalStackSize(), 1);
    assert.equal(isTopModal('outer'), true);
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(appShell.inert, true);
    assert.equal(appShell.getAttribute('aria-hidden'), 'true');
    assert.equal(scriptEl.inert, false);
    assert.equal(modalRoot.inert, false);
    assert.equal(outerContainer.inert, false);
    assert.equal(outerContainer.getAttribute('aria-hidden'), null);

    // Push nested modal on top
    pushModal(
      {
        id: 'inner',
        getContainer: () => innerContainer,
        getPanel: () => innerPanel,
        onClose: () => {
          innerClosed += 1;
        },
      },
      doc
    );

    assert.equal(getModalStackSize(), 2);
    assert.equal(isTopModal('outer'), false);
    assert.equal(isTopModal('inner'), true);
    assert.equal(outerContainer.inert, true);
    assert.equal(outerContainer.getAttribute('aria-hidden'), 'true');
    assert.equal(innerContainer.inert, false);
    assert.equal(innerContainer.getAttribute('aria-hidden'), null);
    assert.ok(Number(innerContainer.style.zIndex) > Number(outerContainer.style.zIndex));

    // Pre-handled Escape (e.g. Select capture-phase listener) must not close either modal
    doc.dispatchKeyDown({ key: 'Escape', defaultPrevented: true });
    assert.equal(innerClosed, 0);
    assert.equal(outerClosed, 0);

    // Tab wraps within inner modal only
    innerBtn2.focus();
    const tabEvent = doc.dispatchKeyDown({ key: 'Tab' });
    assert.equal(tabEvent.defaultPrevented, true);
    assert.equal(doc.activeElement, innerBtn1);

    // Shift+Tab from first wraps to last within inner modal
    const shiftTabEvent = doc.dispatchKeyDown({ key: 'Tab', shiftKey: true });
    assert.equal(shiftTabEvent.defaultPrevented, true);
    assert.equal(doc.activeElement, innerBtn2);

    // Escape closes ONLY inner modal
    const escInner = doc.dispatchKeyDown({ key: 'Escape' });
    assert.equal(escInner.defaultPrevented, true);
    assert.equal(innerClosed, 1);
    assert.equal(outerClosed, 0);

    // Removing inner un-inerts outer while keeping #app-shell isolated
    removeModal('inner', doc);
    assert.equal(getModalStackSize(), 1);
    assert.equal(isTopModal('outer'), true);
    assert.equal(outerContainer.inert, false);
    assert.equal(outerContainer.getAttribute('aria-hidden'), null);
    assert.equal(appShell.inert, true);
    assert.equal(appShell.getAttribute('aria-hidden'), 'true');
    assert.equal(doc.body.style.overflow, 'hidden');

    // Escape now closes outer modal
    doc.dispatchKeyDown({ key: 'Escape' });
    assert.equal(outerClosed, 1);

    // Removing outer restores #app-shell and body overflow
    removeModal('outer', doc);
    assert.equal(getModalStackSize(), 0);
    assert.equal(appShell.inert, false);
    assert.equal(appShell.getAttribute('aria-hidden'), null);
    assert.equal(doc.body.style.overflow, 'auto');
  } finally {
    resetModalStackForTest(doc);
    globalThis.HTMLElement = prevHTMLElement;
    globalThis.document = prevDocument;
  }
});

test('viewTabs helpers produce deterministic IDs and wrap keyboard navigation on Arrow/Home/End', () => {
  for (const tab of ALL_VIEW_TAB_IDS) {
    assert.equal(getViewTabId(tab), `view-tab-${tab}`);
    assert.equal(getViewTabPanelId(tab), `view-tabpanel-${tab}`);
  }

  assert.equal(getNextViewTab(ALL_VIEW_TAB_IDS, 'today', 'ArrowRight'), 'week');
  assert.equal(getNextViewTab(ALL_VIEW_TAB_IDS, 'analytics', 'ArrowRight'), 'today');
  assert.equal(getNextViewTab(ALL_VIEW_TAB_IDS, 'today', 'ArrowLeft'), 'analytics');
  assert.equal(getNextViewTab(ALL_VIEW_TAB_IDS, 'projects', 'ArrowLeft'), 'planner');
  assert.equal(getNextViewTab(ALL_VIEW_TAB_IDS, 'projects', 'Home'), 'today');
  assert.equal(getNextViewTab(ALL_VIEW_TAB_IDS, 'today', 'End'), 'analytics');
  assert.equal(getNextViewTab(ALL_VIEW_TAB_IDS, 'today', 'Enter'), null);
});

test('component sources preserve required ARIA, portal, and semantic list contracts', () => {
  const root = process.cwd();
  const layoutSrc = readFileSync(resolve(root, 'src/app/(app)/layout.tsx'), 'utf8');
  const modalSrc = readFileSync(resolve(root, 'src/components/ui/ModalShell.tsx'), 'utf8');
  const selectSrc = readFileSync(resolve(root, 'src/components/ui/Select.tsx'), 'utf8');
  const viewTabsSrc = readFileSync(resolve(root, 'src/components/ViewTabs.tsx'), 'utf8');
  const pageSrc = readFileSync(resolve(root, 'src/components/HabitTrackerClient.tsx'), 'utf8');
  const importModalSrc = readFileSync(resolve(root, 'src/components/ImportDataModal.tsx'), 'utf8');
  const globalsCssSrc = readFileSync(resolve(root, 'src/app/globals.css'), 'utf8');

  // Root layout exposes #app-shell and #modal-root
  assert.match(layoutSrc, /id="app-shell"/);
  assert.match(layoutSrc, /id="modal-root"/);

  // ModalShell portals into modalRoot, uses aria-hidden div scrim, and exposes portal slot inside dialog
  assert.match(modalSrc, /createPortal\(/);
  assert.match(modalSrc, /aria-hidden="true"\s+onClick=\{onClose\}/);
  assert.doesNotMatch(modalSrc, /<button[\s\S]*?var\(--scrim\)/);
  assert.match(modalSrc, /data-modal-portal-slot/);
  assert.match(modalSrc, /export function useModalPortalContainer/);

  // Select portals into ModalShell container with document.body fallback
  assert.match(selectSrc, /useModalPortalContainer\(\)/);
  assert.match(selectSrc, /modalPortalContainer \?\? document\.body/);

  // ViewTabs uses semantic nav + list + aria-current="page" on desktop without tablist/tab ARIA
  assert.match(viewTabsSrc, /<nav[\s\S]*?aria-label="Primary views"/);
  assert.match(viewTabsSrc, /<ul className="flex items-center gap-1 border-b border-main/);
  assert.match(viewTabsSrc, /aria-current=\{isActive \? 'page' : undefined\}/);
  assert.doesNotMatch(viewTabsSrc, /role="tablist"/);
  assert.doesNotMatch(viewTabsSrc, /role="tab"/);
  assert.doesNotMatch(viewTabsSrc, /aria-selected/);
  assert.doesNotMatch(viewTabsSrc, /aria-controls/);
  assert.doesNotMatch(viewTabsSrc, /tabIndex=\{isActive \? 0 : -1\}/);

  // ViewTabs mobile More trigger exposes aria-current="true" and sr-only active secondary view label
  assert.match(viewTabsSrc, /aria-current=\{isSecondaryActive \? 'true' : undefined\}/);
  assert.match(viewTabsSrc, /aria-expanded=\{isMoreOpen\}/);
  assert.match(viewTabsSrc, /aria-haspopup="dialog"/);
  assert.match(
    viewTabsSrc,
    /<span className="sr-only">,\s*\{activeSecondaryTab\.label\} selected<\/span>/
  );
  assert.match(viewTabsSrc, /<ul className="divide-y divide-subtle/);
  assert.match(viewTabsSrc, /<li key=\{tab\.id\}>/);
  assert.doesNotMatch(viewTabsSrc, /role="listitem"/);

  // HabitTrackerClient relies on <main id="main-content"> without an orphaned role="tabpanel"
  assert.match(pageSrc, /<main id="main-content"/);
  assert.doesNotMatch(pageSrc, /role="tabpanel"/);
  assert.doesNotMatch(pageSrc, /getViewTabPanelId/);
  assert.doesNotMatch(pageSrc, /aria-labelledby=\{getViewTabId\(/);

  // ImportDataModal removes the hidden file input from keyboard/SR order and exposes disclosure, required, and table semantics
  assert.match(
    importModalSrc,
    /<input[^<>]*id="import-file-input"[^<>]*type="file"[^<>]*className="hidden"[^<>]*tabIndex=\{-1\}[^<>]*aria-hidden="true"/
  );
  assert.doesNotMatch(
    importModalSrc,
    /<input[^<>]*id="import-file-input"[^<>]*className="sr-only"/
  );
  assert.match(
    importModalSrc,
    /<button[^<>]*aria-expanded=\{showAdvancedMapping\}[^<>]*aria-controls="import-advanced-mapping"/
  );
  assert.match(importModalSrc, /<div[^<>]*id="import-advanced-mapping"/);
  assert.match(
    importModalSrc,
    /<button[^<>]*aria-expanded=\{showInvalidDetails\}[^<>]*aria-controls="import-invalid-rows"/
  );
  assert.match(importModalSrc, /<ul[^<>]*id="import-invalid-rows"/);
  assert.match(
    importModalSrc,
    /<span className="text-destructive" aria-hidden="true">\s*\*\s*<\/span>/
  );
  assert.match(
    importModalSrc,
    /<select[\s\S]*?id=\{selectId\}[\s\S]*?required=\{Boolean\(required\)\}[\s\S]*?aria-required=\{required \? 'true' : undefined\}/
  );
  assert.match(importModalSrc, /field:\s*'title'[\s\S]*?required:\s*true/);
  assert.match(importModalSrc, /field:\s*'date'[\s\S]*?required:\s*true/);
  assert.match(importModalSrc, /<span id="import-csv-sample-label">Sample rows from CSV<\/span>/);
  assert.match(importModalSrc, /<table[^<>]*aria-labelledby="import-csv-sample-label"/);
  assert.match(importModalSrc, /<th[^<>]*scope="col"/);

  // globals.css reserves bottom scroll padding below 768px for the fixed mobile nav bar
  assert.match(
    globalsCssSrc,
    /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*?html\s*\{[\s\S]*?scroll-padding-bottom:\s*calc\(4\.5rem \+ env\(safe-area-inset-bottom\)\);/
  );
});

test('Switch primitive renders role="switch", aria-checked, label associations, and 44px target without aria-pressed', () => {
  const checkedHtml = renderToStaticMarkup(
    React.createElement(Switch, {
      checked: true,
      onCheckedChange: () => {},
      'aria-labelledby': 'reminder-label',
      'aria-describedby': 'reminder-desc',
      checkedLabel: 'Enabled',
      uncheckedLabel: 'Disabled',
    })
  );

  assert.match(checkedHtml, /<button[^>]*type="button"/);
  assert.match(checkedHtml, /role="switch"/);
  assert.match(checkedHtml, /aria-checked="true"/);
  assert.match(checkedHtml, /aria-labelledby="reminder-label"/);
  assert.match(checkedHtml, /aria-describedby="reminder-desc"/);
  assert.match(checkedHtml, /min-h-\[44px\]/);
  assert.match(checkedHtml, /min-w-\[44px\]/);
  assert.match(checkedHtml, /Enabled/);
  assert.doesNotMatch(checkedHtml, /aria-pressed/);

  const uncheckedHtml = renderToStaticMarkup(
    React.createElement(Switch, {
      checked: false,
      onCheckedChange: () => {},
      'aria-labelledby': 'reminder-label',
      'aria-describedby': 'reminder-desc',
      checkedLabel: 'Enabled',
      uncheckedLabel: 'Disabled',
    })
  );

  assert.match(uncheckedHtml, /aria-checked="false"/);
  assert.match(uncheckedHtml, /Disabled/);

  // Verify onCheckedChange toggles value on click
  let nextValue = null;
  const element = Switch({
    checked: false,
    onCheckedChange: (val) => {
      nextValue = val;
    },
    'aria-labelledby': 'reminder-label',
  });
  element.props.onClick();
  assert.equal(nextValue, true);
});

test('CycleStateButton renders structured aria-label without aria-pressed and invokes onCycle and onAnnounce', () => {
  assert.equal(
    buildCycleStateAriaLabel('Coffee, Dec 27', 'clean', 'Mark slipped'),
    'Coffee, Dec 27: clean. Mark slipped.'
  );

  const html = renderToStaticMarkup(
    React.createElement(
      CycleStateButton,
      {
        subjectLabel: 'Coffee, Dec 27',
        currentStateLabel: 'clean',
        nextActionLabel: 'Mark slipped',
        nextStateLabel: 'slipped',
        onCycle: () => {},
        onAnnounce: () => {},
      },
      '27'
    )
  );

  assert.match(html, /<button[^>]*type="button"/);
  assert.match(html, /aria-label="Coffee, Dec 27: clean\. Mark slipped\."/);
  assert.match(html, /min-h-\[44px\]/);
  assert.match(html, /min-w-\[44px\]/);
  assert.doesNotMatch(html, /aria-pressed/);

  let cycled = 0;
  let announced = '';
  const element = CycleStateButton({
    subjectLabel: 'Coffee, Dec 27',
    currentStateLabel: 'clean',
    nextActionLabel: 'Mark slipped',
    nextStateLabel: 'slipped',
    onCycle: () => {
      cycled += 1;
    },
    onAnnounce: (msg) => {
      announced = msg;
    },
    children: '27',
  });
  element.props.onClick({});
  assert.equal(cycled, 1);
  assert.equal(announced, 'Coffee, Dec 27 marked as slipped.');
});

test('MinimalHabitItem renders one composite toggle button with accurate build, quit, and skipped semantics', () => {
  const baseStats = {
    currentStreak: 3,
    longestStreak: 5,
    totalCompletions: 10,
    completionRate30Days: 80,
  };
  const dateStr = '2026-12-28';

  const buildHabit = {
    id: 'h-build',
    title: 'Read 20 pages',
    description: 'Before bed',
    category: 'learning',
    color: '#FE8019',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    target_unit: '',
    frequency: 'daily',
    created_at: '2026-12-01T00:00:00Z',
    archived: false,
    sort_order: 0,
  };

  // Build habit: incomplete
  const incompleteHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: buildHabit,
      stats: baseStats,
      dateStr,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );
  assert.match(incompleteHtml, /aria-pressed="false"/);
  assert.match(incompleteHtml, /aria-label="Read 20 pages: not completed"/);
  // Title is inside the composite button, not a separate unlabeled button
  assert.doesNotMatch(incompleteHtml, /<button[^>]*>Read 20 pages<\/button>/);

  // Build habit: completed
  const completedHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: buildHabit,
      log: {
        id: 'l-1',
        habit_id: 'h-build',
        date: dateStr,
        completed: true,
        value: 1,
        status: 'completed',
      },
      stats: baseStats,
      dateStr,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );
  assert.match(completedHtml, /aria-pressed="true"/);
  assert.match(completedHtml, /aria-label="Read 20 pages: completed"/);

  // Build habit: skipped (composite toggle omits aria-pressed, announces skipped status)
  const skippedHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: buildHabit,
      log: {
        id: 'l-2',
        habit_id: 'h-build',
        date: dateStr,
        completed: false,
        value: 0,
        status: 'skipped',
      },
      stats: baseStats,
      dateStr,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );
  assert.match(skippedHtml, /aria-label="Read 20 pages: skipped\. Mark complete"/);
  assert.doesNotMatch(
    skippedHtml,
    /<button[^>]*aria-pressed="[^"]*"[^>]*aria-label="Read 20 pages: skipped\. Mark complete"/
  );

  // Quit habit: clean & slipped (composite toggle omits aria-pressed, announces clean/slipped)
  const quitHabit = {
    ...buildHabit,
    id: 'h-quit',
    title: 'No caffeine',
    nature: 'dont',
  };

  const cleanHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: quitHabit,
      stats: baseStats,
      dateStr,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );
  assert.match(cleanHtml, /aria-label="No caffeine: clean today\. Mark as slipped"/);
  assert.doesNotMatch(
    cleanHtml,
    /<button[^>]*aria-pressed="[^"]*"[^>]*aria-label="No caffeine: clean today\. Mark as slipped"/
  );

  const slippedHtml = renderToStaticMarkup(
    React.createElement(MinimalHabitItem, {
      habit: quitHabit,
      log: {
        id: 'l-3',
        habit_id: 'h-quit',
        date: dateStr,
        completed: false,
        value: 1,
        status: 'incomplete',
      },
      stats: baseStats,
      dateStr,
      onToggle: () => {},
      onEdit: () => {},
      onDelete: () => {},
    })
  );
  assert.match(slippedHtml, /aria-label="No caffeine: slipped today\. Mark as clean"/);
  assert.doesNotMatch(
    slippedHtml,
    /<button[^>]*aria-pressed="[^"]*"[^>]*aria-label="No caffeine: slipped today\. Mark as clean"/
  );
});

test('updated components adopt Switch, CycleStateButton, and non-conflicting toggle semantics', () => {
  const root = process.cwd();
  const urgeSurferSrc = readFileSync(resolve(root, 'src/components/UrgeSurferModal.tsx'), 'utf8');
  const notificationSrc = readFileSync(
    resolve(root, 'src/components/NotificationModal.tsx'),
    'utf8'
  );
  const settingsSrc = readFileSync(resolve(root, 'src/components/SettingsModal.tsx'), 'utf8');
  const absenceSrc = readFileSync(resolve(root, 'src/components/AbsenceCatchUpModal.tsx'), 'utf8');
  const habitItemSrc = readFileSync(resolve(root, 'src/components/MinimalHabitItem.tsx'), 'utf8');

  // UrgeSurferModal: Pause/Resume action button omits aria-pressed
  assert.doesNotMatch(urgeSurferSrc, /aria-pressed/);
  assert.match(urgeSurferSrc, /<span>Pause<\/span>/);
  assert.match(urgeSurferSrc, /<span>Resume<\/span>/);

  // NotificationModal: uses shared Switch with stable aria-labelledby and aria-describedby IDs
  assert.match(notificationSrc, /import\s+\{\s*Switch\s*\}\s+from\s+['"]\.\/ui\/Switch['"]/);
  assert.match(
    notificationSrc,
    /<Switch[\s\S]*?aria-labelledby="notification-reminder-status-label"/
  );
  assert.match(notificationSrc, /aria-describedby="notification-reminder-status-desc"/);
  assert.match(notificationSrc, /id="notification-reminder-status-label"/);
  assert.match(notificationSrc, /id="notification-reminder-status-desc"/);
  assert.doesNotMatch(notificationSrc, /aria-pressed/);

  // SettingsModal: reuses shared Switch primitive
  assert.match(settingsSrc, /import\s+\{\s*Switch\s*\}\s+from\s+['"]\.\/ui\/Switch['"]/);
  assert.match(settingsSrc, /<Switch[\s\S]*?aria-labelledby="settings-single-key-shortcuts-label"/);
  assert.match(settingsSrc, /aria-describedby="settings-single-key-shortcuts-desc"/);
  assert.doesNotMatch(settingsSrc, /role="switch"/);

  // AbsenceCatchUpModal: uses CycleStateButton for both quit & build dates, omits aria-pressed, renders polite live region
  assert.match(
    absenceSrc,
    /import\s+\{\s*CycleStateButton\s*\}\s+from\s+['"]\.\/ui\/CycleStateButton['"]/
  );
  const cycleButtonMatches = absenceSrc.match(/<CycleStateButton\b/g) ?? [];
  assert.equal(
    cycleButtonMatches.length,
    2,
    'AbsenceCatchUpModal must use CycleStateButton for both quit and build habit dates'
  );
  assert.doesNotMatch(absenceSrc, /aria-pressed/);
  assert.match(absenceSrc, /aria-live="polite"/);
  assert.match(absenceSrc, /className="sr-only"/);

  // MinimalHabitItem: preserves setToggleButtonRef and uses one handleToggleClick button
  assert.match(habitItemSrc, /ref=\{setToggleButtonRef\}/);
  const toggleClickMatches = habitItemSrc.match(/onClick=\{handleToggleClick\}/g) ?? [];
  assert.equal(
    toggleClickMatches.length,
    1,
    'MinimalHabitItem must have only one composite toggle button bound to handleToggleClick'
  );
});

function extractButtonText(buttonHtml) {
  return buttonHtml
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

test('formatFullDateDescription formats full spoken dates consistently', () => {
  assert.equal(formatFullDateDescription('2026-12-26'), 'Saturday, December 26, 2026');
  assert.equal(formatFullDateDescription('2026-12-28'), 'Monday, December 28, 2026');
  assert.equal(formatFullDateDescription('2026-12-05'), 'Saturday, December 5, 2026');
});

test('DaySelectorButton preserves native visible labels and links sr-only full date via aria-describedby', () => {
  const cases = [
    {
      variant: 'compact',
      dateStr: '2026-12-28',
      isSelected: false,
      isToday: false,
      expectedText: 'Mon 28',
      expectedDescription: 'Select Monday, December 28, 2026',
    },
    {
      variant: 'compact',
      dateStr: '2026-12-28',
      isSelected: true,
      isToday: true,
      expectedText: 'Mon 28 Today',
      expectedDescription: 'Select Monday, December 28, 2026',
    },
    {
      variant: 'compact',
      dateStr: '2026-12-05',
      isSelected: false,
      isToday: false,
      expectedText: 'Sat 5',
      expectedDescription: 'Select Saturday, December 5, 2026',
    },
    {
      variant: 'ledger',
      dateStr: '2026-12-26',
      isSelected: false,
      isToday: false,
      expectedText: '26 Sat Dec',
      expectedDescription: 'Select Saturday, December 26, 2026',
    },
    {
      variant: 'ledger',
      dateStr: '2026-12-26',
      isSelected: true,
      isToday: true,
      expectedText: '26 Sat Dec Today',
      expectedDescription: 'Select Saturday, December 26, 2026',
    },
    {
      variant: 'ledger',
      dateStr: '2026-12-05',
      isSelected: false,
      isToday: false,
      expectedText: '05 Sat Dec',
      expectedDescription: 'Select Saturday, December 5, 2026',
    },
  ];

  for (const tc of cases) {
    const html = renderToStaticMarkup(
      React.createElement(DaySelectorButton, {
        variant: tc.variant,
        dateStr: tc.dateStr,
        isSelected: tc.isSelected,
        isToday: tc.isToday,
        onSelect: () => {},
      })
    );

    const buttonMatch = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/);
    assert.ok(buttonMatch, `Expected <button> in ${tc.variant} markup`);
    const buttonHtml = buttonMatch[0];

    // No aria-label override (WCAG 2.2 SC 2.5.3 Label in Name)
    assert.doesNotMatch(buttonHtml, /\baria-label=/);
    assert.match(buttonHtml, /type="button"/);
    assert.match(buttonHtml, new RegExp(`aria-pressed="${tc.isSelected}"`));
    assert.match(buttonHtml, /min-h-\[44px\]/);

    // Native accessible name matches visible text tokens
    assert.equal(extractButtonText(buttonHtml), tc.expectedText);

    // aria-describedby points to a sibling sr-only span outside the button
    const describedByMatch = buttonHtml.match(/aria-describedby="([^"]+)"/);
    assert.ok(describedByMatch, `Expected aria-describedby on ${tc.variant} button`);
    const descId = describedByMatch[1];
    assert.doesNotMatch(
      buttonHtml,
      new RegExp(`id="${descId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`),
      'sr-only description must be a sibling outside <button> so it does not pollute the accessible name'
    );

    const siblingAfterButton = html.slice(buttonHtml.length);
    assert.match(
      siblingAfterButton,
      new RegExp(
        `<span id="${descId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" class="sr-only">${tc.expectedDescription}</span>`
      )
    );
  }
});

test('WeeklyGrid and DailyPlanner enforce WCAG 2.2 SC 2.5.3 Label in Name without aria-label overrides', () => {
  const sampleHabit = {
    id: 'h-1',
    title: 'Walk 20m',
    description: '',
    category: 'health',
    color: '#FE8019',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    target_unit: '',
    frequency: 'daily',
    created_at: '2026-12-01T00:00:00Z',
    archived: false,
    sort_order: 0,
  };

  const gridHtml = renderToStaticMarkup(
    React.createElement(WeeklyGrid, {
      habits: [sampleHabit],
      logs: {},
      selectedDate: '2026-12-28',
      onSelectDate: () => {},
      onToggle: () => {},
    })
  );

  // Skip-mode toggle uses native visible label and aria-describedby -> instruction paragraph
  const skipBtnMatch = gridHtml.match(/<button\b[^>]*>[\s\S]*?Skip day[\s\S]*?<\/button>/);
  assert.ok(skipBtnMatch, 'Expected Skip day button in WeeklyGrid');
  assert.doesNotMatch(skipBtnMatch[0], /\baria-label=/);
  assert.match(skipBtnMatch[0], /aria-pressed="false"/);
  assert.match(skipBtnMatch[0], /aria-describedby="weekly-skip-mode-description"/);
  assert.equal(extractButtonText(skipBtnMatch[0]), 'Skip day');
  assert.match(gridHtml, /<p id="weekly-skip-mode-description">/);

  // Empty state omits dangling aria-describedby on Skip day button
  const emptyGridHtml = renderToStaticMarkup(
    React.createElement(WeeklyGrid, {
      habits: [],
      logs: {},
      selectedDate: '2026-12-28',
      onSelectDate: () => {},
      onToggle: () => {},
    })
  );
  const emptySkipBtnMatch = emptyGridHtml.match(
    /<button\b[^>]*>[\s\S]*?Skip day[\s\S]*?<\/button>/
  );
  assert.ok(emptySkipBtnMatch, 'Expected Skip day button in empty WeeklyGrid');
  assert.doesNotMatch(emptySkipBtnMatch[0], /\baria-label=/);
  assert.doesNotMatch(emptySkipBtnMatch[0], /\baria-describedby=/);

  // Every day header button in WeeklyGrid uses native visible label + aria-describedby
  const theadMatch = gridHtml.match(/<thead>[\s\S]*?<\/thead>/);
  assert.ok(theadMatch, 'Expected <thead> in WeeklyGrid');
  const dayHeaderButtons = theadMatch[0].match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.equal(dayHeaderButtons.length, 7, 'Expected 7 weekday header buttons');
  for (const btnHtml of dayHeaderButtons) {
    assert.doesNotMatch(btnHtml, /\baria-label=/);
    assert.match(btnHtml, /aria-pressed="(true|false)"/);
    assert.match(btnHtml, /aria-describedby="day-selector-desc-\d{4}-\d{2}-\d{2}-/);
  }
  assert.equal(extractButtonText(dayHeaderButtons[0]), 'Mon 28');

  // Source contracts for WeeklyGrid and DailyPlanner
  const root = process.cwd();
  const weeklyGridSrc = readFileSync(resolve(root, 'src/components/WeeklyGrid.tsx'), 'utf8');
  const dailyPlannerSrc = readFileSync(resolve(root, 'src/components/DailyPlanner.tsx'), 'utf8');

  assert.match(
    weeklyGridSrc,
    /import\s+\{\s*DaySelectorButton\s*\}\s+from\s+['"]\.\/ui\/DaySelectorButton['"]/
  );
  assert.match(weeklyGridSrc, /<DaySelectorButton[\s\S]*?variant="compact"/);
  assert.doesNotMatch(weeklyGridSrc, /Enter skip mode to mark rest days/);
  assert.doesNotMatch(weeklyGridSrc, /Exit skip mode/);
  assert.doesNotMatch(weeklyGridSrc, /aria-label=\{`Select /);
  // Icon-only navigation buttons keep their aria-label
  assert.match(weeklyGridSrc, /aria-label="Previous week"/);
  assert.match(weeklyGridSrc, /aria-label="Next week"/);

  assert.match(
    dailyPlannerSrc,
    /import\s+\{\s*DaySelectorButton\s*\}\s+from\s+['"]\.\/ui\/DaySelectorButton['"]/
  );
  assert.match(dailyPlannerSrc, /<DaySelectorButton[\s\S]*?variant="ledger"/);
  assert.doesNotMatch(dailyPlannerSrc, /aria-label=\{`Select /);
  // Icon-only navigation and edit buttons keep their aria-label
  assert.match(dailyPlannerSrc, /aria-label="Previous 7 days"/);
  assert.match(dailyPlannerSrc, /aria-label="Next 7 days"/);
  assert.match(dailyPlannerSrc, /aria-label=\{`Edit notes for \$\{fullLabel\}`\}/);
});

test('auth routes export unique page titles via shared template and expose focusable main landmarks', async () => {
  const root = process.cwd();
  const { sharedMetadata } = await import('../src/app/layout-metadata.ts');
  const { LoadingScreen } = await import('../src/components/LoadingScreen.tsx');

  // layout-metadata.ts defines title default and template
  assert.deepEqual(sharedMetadata.title, {
    default: 'Zenith: Daily Habit Ledger',
    template: '%s | Zenith',
  });

  // Each auth route layout exports static metadata matching its heading
  const authRoutes = [
    { path: 'src/app/(auth)/login/layout.tsx', title: 'Sign in' },
    { path: 'src/app/(auth)/register/layout.tsx', title: 'Create account' },
    { path: 'src/app/(auth)/forgot-password/layout.tsx', title: 'Reset password' },
    { path: 'src/app/(auth)/reset-password/layout.tsx', title: 'Set new password' },
  ];

  for (const route of authRoutes) {
    const layoutSrc = readFileSync(resolve(root, route.path), 'utf8');
    assert.match(
      layoutSrc,
      new RegExp(
        `export const metadata:\\s*Metadata\\s*=\\s*\\{[\\s\\S]*?title:\\s*'${route.title}'`
      ),
      `${route.path} must export static metadata with title '${route.title}'`
    );
  }

  // AuthCard and LoadingScreen both expose focusable <main id="main-content" tabIndex={-1}>
  const authCardSrc = readFileSync(resolve(root, 'src/components/AuthCard.tsx'), 'utf8');
  assert.match(authCardSrc, /<main[\s\S]*?id="main-content"[\s\S]*?tabIndex=\{-1\}/);

  const loadingScreenSrc = readFileSync(resolve(root, 'src/components/LoadingScreen.tsx'), 'utf8');
  assert.match(loadingScreenSrc, /<main[\s\S]*?id="main-content"[\s\S]*?tabIndex=\{-1\}/);

  const prevReact = globalThis.React;
  globalThis.React = React;
  try {
    const loadingHtml = renderToStaticMarkup(React.createElement(LoadingScreen));
    assert.match(loadingHtml, /<main[^>]*id="main-content"[^>]*tabindex="-1"/);
  } finally {
    globalThis.React = prevReact;
  }
});

test('SettingsModal accent picker uses native fieldset, legend, and radio inputs with peer focus indicator', () => {
  const root = process.cwd();
  const settingsSrc = readFileSync(resolve(root, 'src/components/SettingsModal.tsx'), 'utf8');

  // Native fieldset/legend grouping linked to helper description
  assert.match(settingsSrc, /const accentGroupName = useId\(\);/);
  assert.match(
    settingsSrc,
    /<fieldset[\s\S]*?aria-describedby=\{accentDescriptionId\}[\s\S]*?>[\s\S]*?<legend[^>]*>Accent color<\/legend>/
  );
  assert.match(settingsSrc, /<p id=\{accentDescriptionId\}/);

  // Native radio inputs with shared name and sr-only label text
  assert.match(
    settingsSrc,
    /<input[\s\S]*?type="radio"[\s\S]*?name=\{accentGroupName\}[\s\S]*?value=\{acc\.id\}[\s\S]*?checked=\{isSelected\}[\s\S]*?onChange=\{\(\) => setAccent\(acc\.id\)\}[\s\S]*?className="peer sr-only"/
  );
  assert.match(settingsSrc, /<span className="sr-only">\{acc\.label\}<\/span>/);

  // No custom ARIA radiogroup/radio markup remains
  assert.doesNotMatch(settingsSrc, /role="radiogroup"/);
  assert.doesNotMatch(settingsSrc, /role="radio"/);

  // Preserves visible keyboard focus ring on swatch and 44px touch target
  assert.match(
    settingsSrc,
    /peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-\(--accent\)/
  );
  assert.match(settingsSrc, /relative flex h-11 w-11 min-h-\[44px\] min-w-\[44px\] cursor-pointer/);
});
