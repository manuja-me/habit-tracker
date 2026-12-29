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
  focusFirstAvailable,
  focusModalTransitionTarget,
  isElementFocusable,
  scheduleFocusFirstAvailable,
  shouldRestoreFocus,
} = await import('../src/components/ui/focusManagement.ts');

class FakeElement {
  constructor(tagName, { id = '', connected = true, disabled = false, inert = false } = {}) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.isConnected = connected;
    this.disabled = disabled;
    this.inert = inert;
    this.attributes = new Map();
    if (disabled) this.attributes.set('disabled', '');
    this.children = [];
    this.parent = null;
    this.ownerDoc = null;
    this.focusCalls = 0;
    this.lastFocusOptions = undefined;
    this.style = { display: 'block', visibility: 'visible', position: 'static' };
    this.offsetParent = {};
    this._queryMap = new Map();
    this._focusables = [];
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'disabled') this.disabled = true;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'disabled') this.disabled = false;
  }

  appendChild(child) {
    child.parent = this;
    child.ownerDoc = this.ownerDoc;
    this.children.push(child);
    return child;
  }

  contains(target) {
    if (!target) return false;
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parent;
    }
    return false;
  }

  closest(selector) {
    const matches = (node) =>
      (selector.includes('[inert]') && node.inert) ||
      (selector.includes('[aria-hidden="true"]') && node.getAttribute('aria-hidden') === 'true');
    if (matches(this)) return this;
    let cur = this.parent;
    while (cur) {
      if (matches(cur)) return cur;
      cur = cur.parent;
    }
    return null;
  }

  querySelector(selector) {
    return this._queryMap.get(selector) ?? null;
  }

  querySelectorAll() {
    return this._focusables;
  }

  focus(options) {
    this.focusCalls += 1;
    this.lastFocusOptions = options;
    if (this.ownerDoc) {
      this.ownerDoc.activeElement = this;
    }
  }
}

function createFakeEnv() {
  const body = new FakeElement('body');
  const documentElement = new FakeElement('html');
  const doc = {
    body,
    documentElement,
    activeElement: body,
    create(tag, opts) {
      const el = new FakeElement(tag, opts);
      el.ownerDoc = doc;
      return el;
    },
  };
  body.ownerDoc = doc;
  documentElement.ownerDoc = doc;
  return { doc, body, documentElement };
}

test('isElementFocusable and focusFirstAvailable skip invalid candidates and focus first valid target', () => {
  const prevWindow = globalThis.window;
  const { doc } = createFakeEnv();

  globalThis.window = {
    getComputedStyle(el) {
      return el.style;
    },
  };

  try {
    const disconnectedBtn = doc.create('button', { id: 'disconnected', connected: false });
    const disabledBtn = doc.create('button', { id: 'disabled', disabled: true });
    const hiddenBtn = doc.create('button', { id: 'hidden' });
    hiddenBtn.style.display = 'none';
    const inertWrapper = doc.create('div', { id: 'inert-wrap', inert: true });
    const inertBtn = doc.create('button', { id: 'inert-btn' });
    inertWrapper.appendChild(inertBtn);
    const plainDiv = doc.create('div', { id: 'plain-div' });
    const headingTarget = doc.create('h3', { id: 'step-heading' });
    headingTarget.setAttribute('tabindex', '-1');
    const validBtn = doc.create('button', { id: 'valid-btn' });

    assert.equal(isElementFocusable(null), false);
    assert.equal(isElementFocusable(disconnectedBtn), false);
    assert.equal(isElementFocusable(disabledBtn), false);
    assert.equal(isElementFocusable(hiddenBtn), false);
    assert.equal(isElementFocusable(inertBtn), false);
    assert.equal(isElementFocusable(plainDiv), false);
    assert.equal(isElementFocusable(headingTarget), true);
    assert.equal(isElementFocusable(validBtn), true);

    // Supports raw elements, React RefObjects, and lazy resolver functions
    const focused = focusFirstAvailable([
      null,
      undefined,
      disconnectedBtn,
      { current: disabledBtn },
      () => hiddenBtn,
      () => inertBtn,
      plainDiv,
      () => headingTarget,
      validBtn,
    ]);

    assert.equal(focused, headingTarget);
    assert.equal(doc.activeElement, headingTarget);
    assert.equal(headingTarget.focusCalls, 1);
    assert.equal(validBtn.focusCalls, 0);

    // Falls back to RefObject when heading is disconnected
    headingTarget.isConnected = false;
    const focusedFallback = focusFirstAvailable([() => headingTarget, { current: validBtn }]);
    assert.equal(focusedFallback, validBtn);
    assert.equal(doc.activeElement, validBtn);
  } finally {
    globalThis.window = prevWindow;
  }
});

test('scheduleFocusFirstAvailable runs via requestAnimationFrame and supports cancellation', () => {
  const prevWindow = globalThis.window;
  const { doc } = createFakeEnv();
  const callbacks = new Map();
  let nextId = 1;

  globalThis.window = {
    getComputedStyle(el) {
      return el.style;
    },
    requestAnimationFrame(cb) {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      callbacks.delete(id);
    },
  };

  try {
    const btnA = doc.create('button', { id: 'btn-a' });
    const btnB = doc.create('button', { id: 'btn-b' });

    const cancelA = scheduleFocusFirstAvailable([btnA]);
    cancelA();
    assert.equal(callbacks.size, 0);
    assert.equal(btnA.focusCalls, 0);

    scheduleFocusFirstAvailable([btnB]);
    assert.equal(callbacks.size, 1);
    for (const cb of callbacks.values()) cb();
    assert.equal(doc.activeElement, btnB);
    assert.equal(btnB.focusCalls, 1);
  } finally {
    globalThis.window = prevWindow;
  }
});

test('shouldRestoreFocus allows restoration on body/disconnected/in-container focus but never steals external focus', () => {
  const { doc, body, documentElement } = createFakeEnv();
  const container = doc.create('div', { id: 'popover' });
  const insideBtn = doc.create('button', { id: 'inside' });
  const outsideBtn = doc.create('button', { id: 'outside' });
  const detachedBtn = doc.create('button', { id: 'detached', connected: false });
  container.appendChild(insideBtn);

  doc.activeElement = body;
  assert.equal(shouldRestoreFocus(container, doc), true);

  doc.activeElement = documentElement;
  assert.equal(shouldRestoreFocus(container, doc), true);

  doc.activeElement = null;
  assert.equal(shouldRestoreFocus(container, doc), true);

  doc.activeElement = detachedBtn;
  assert.equal(shouldRestoreFocus(container, doc), true);

  insideBtn.focus();
  assert.equal(shouldRestoreFocus(container, doc), true);

  outsideBtn.focus();
  assert.equal(shouldRestoreFocus(container, doc), false);
});

test('focusModalTransitionTarget prioritizes explicit data-modal-focus-target, then modal body, then panel focusables, then panel', () => {
  const prevWindow = globalThis.window;
  const { doc } = createFakeEnv();

  globalThis.window = {
    getComputedStyle(el) {
      return el.style;
    },
  };

  try {
    const panel = doc.create('div', { id: 'panel' });
    panel.setAttribute('tabindex', '-1');
    const closeBtn = doc.create('button', { id: 'close' });
    const body = doc.create('div', { id: 'body' });
    const stepHeading = doc.create('h3', { id: 'step-heading' });
    stepHeading.setAttribute('tabindex', '-1');
    const stepInput = doc.create('input', { id: 'step-input' });

    panel._queryMap.set('[data-modal-focus-target]', stepHeading);
    panel._queryMap.set('[data-modal-body]', body);
    body._focusables = [stepInput];
    panel._focusables = [closeBtn, stepInput];

    // 1. Explicit [data-modal-focus-target] wins
    assert.equal(focusModalTransitionTarget(panel), stepHeading);
    assert.equal(doc.activeElement, stepHeading);

    // 2. Falls back to first focusable inside [data-modal-body] when no explicit target
    panel._queryMap.delete('[data-modal-focus-target]');
    assert.equal(focusModalTransitionTarget(panel), stepInput);
    assert.equal(doc.activeElement, stepInput);

    // 3. Falls back to first focusable in panel when body has no focusables
    body._focusables = [];
    assert.equal(focusModalTransitionTarget(panel), closeBtn);
    assert.equal(doc.activeElement, closeBtn);

    // 4. Falls back to panel itself (tabIndex=-1) when no focusable controls exist
    panel._focusables = [];
    assert.equal(focusModalTransitionTarget(panel), panel);
    assert.equal(doc.activeElement, panel);
  } finally {
    globalThis.window = prevWindow;
  }
});

test('all seven focus-handoff sites wire shared primitives without positive tabindex values', () => {
  const root = process.cwd();
  const files = {
    inlineConfirm: readFileSync(resolve(root, 'src/components/ui/InlineConfirm.tsx'), 'utf8'),
    modalShell: readFileSync(resolve(root, 'src/components/ui/ModalShell.tsx'), 'utf8'),
    minimalHabitItem: readFileSync(resolve(root, 'src/components/MinimalHabitItem.tsx'), 'utf8'),
    dailyHabitsList: readFileSync(resolve(root, 'src/components/DailyHabitsList.tsx'), 'utf8'),
    settingsModal: readFileSync(resolve(root, 'src/components/SettingsModal.tsx'), 'utf8'),
    projectsView: readFileSync(resolve(root, 'src/components/ProjectsView.tsx'), 'utf8'),
    importDataModal: readFileSync(resolve(root, 'src/components/ImportDataModal.tsx'), 'utf8'),
    urgeSurferModal: readFileSync(resolve(root, 'src/components/UrgeSurferModal.tsx'), 'utf8'),
    absenceCatchUpModal: readFileSync(
      resolve(root, 'src/components/AbsenceCatchUpModal.tsx'),
      'utf8'
    ),
    header: readFileSync(resolve(root, 'src/components/Header.tsx'), 'utf8'),
  };

  // WCAG F44 guardrail: never use positive tabIndex values
  for (const [name, src] of Object.entries(files)) {
    assert.doesNotMatch(src, /tabIndex=\{\s*[1-9]/, `${name} must not use positive tabIndex`);
    assert.doesNotMatch(src, /tabindex="[1-9]/i, `${name} must not use positive tabindex`);
  }

  // InlineConfirm focuses cancelButtonRef on mount and intercepts Escape before modalStack
  assert.match(files.inlineConfirm, /scheduleFocusFirstAvailable\(\[cancelButtonRef\]\)/);
  assert.match(files.inlineConfirm, /event\.key === 'Escape'/);
  assert.match(files.inlineConfirm, /event\.stopPropagation\(\)/);

  // MinimalHabitItem & DailyHabitsList wire InlineConfirm + deleteTriggerRef + neighbor fallback
  assert.match(files.minimalHabitItem, /<InlineConfirm/);
  assert.match(files.minimalHabitItem, /returnFocusTo=\{deleteTriggerRef\}/);
  assert.match(files.dailyHabitsList, /getDeleteFocusFallback/);

  // SettingsModal wires InlineConfirm + archivedHeadingRef + neighbor fallback
  assert.match(files.settingsModal, /<InlineConfirm/);
  assert.match(files.settingsModal, /archivedHeadingRef/);
  assert.match(files.settingsModal, /archivedDeleteTriggerRefs/);

  // ModalShell wires focusTransitionKey and focusModalTransitionTarget
  assert.match(files.modalShell, /focusTransitionKey\?:/);
  assert.match(files.modalShell, /focusModalTransitionTarget\(panel\)/);

  // ImportDataModal and UrgeSurferModal wire focusTransitionKey + data-modal-focus-target
  assert.match(files.importDataModal, /focusTransitionKey=\{step\}/);
  assert.match(files.importDataModal, /data-modal-focus-target/);
  assert.match(files.urgeSurferModal, /focusTransitionKey=\{isCompleted\}/);
  assert.match(files.urgeSurferModal, /data-modal-focus-target/);

  // ProjectsView wires scheduleFocusFirstAvailable on editor close, add close, and removeTask
  assert.match(files.projectsView, /scheduleFocusFirstAvailable/);
  assert.match(files.projectsView, /editButtonRefs/);
  assert.match(files.projectsView, /checkboxButtonRefs/);
  assert.match(files.projectsView, /addTaskButtonRef/);

  // AbsenceCatchUpModal uses aria-disabled instead of disabled on Skip all unlogged
  assert.match(files.absenceCatchUpModal, /aria-disabled=\{unloggedDoPairs\.length === 0\}/);
  assert.doesNotMatch(files.absenceCatchUpModal, /\sdisabled=\{unloggedDoPairs\.length === 0\}/);

  // Header keeps syncTriggerRef mounted with aria-busy and transfers focus when syncError clears
  assert.match(files.header, /aria-busy=\{isSyncing\}/);
  assert.match(files.header, /aria-disabled=\{isSyncing\}/);
  assert.match(files.header, /settingsButtonRef/);
  assert.match(files.header, /shouldRestoreFocus\(syncContainerRef\.current\)/);
});
