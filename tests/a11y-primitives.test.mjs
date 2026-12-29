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
      if (specifier.startsWith('.') && !specifier.endsWith('.ts')) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const {
  APP_SHELL_ID,
  MODAL_ROOT_ID,
  getModalStackSize,
  getOrCreateModalRoot,
  isTopModal,
  pushModal,
  removeModal,
  resetModalStackForTest,
} = await import('../src/components/ui/modalStack.ts');

const { ALL_VIEW_TAB_IDS, getNextViewTab, getViewTabId, getViewTabPanelId } =
  await import('../src/lib/utils/viewTabs.ts');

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
    const outerBtn1 = doc.createElement('button');
    const outerBtn2 = doc.createElement('button');
    outerPanel.focusables = [outerBtn1, outerBtn2];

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

  // globals.css reserves bottom scroll padding below 768px for the fixed mobile nav bar
  assert.match(
    globalsCssSrc,
    /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*?html\s*\{[\s\S]*?scroll-padding-bottom:\s*calc\(4\.5rem \+ env\(safe-area-inset-bottom\)\);/
  );
});
