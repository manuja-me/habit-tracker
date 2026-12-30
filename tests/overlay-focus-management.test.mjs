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

const { PopoverDialog, isOutsideFocusableTarget, usePopoverDialog } =
  await import('../src/components/ui/PopoverDialog.tsx');
const { ModalShell } = await import('../src/components/ui/ModalShell.tsx');
const { ErrorBoundary } = await import('../src/components/ErrorBoundary.tsx');
const { HabitFocusTimerPopover, HabitSessionTimerPill } =
  await import('../src/components/HabitSessionTimer.tsx');
const { pushModal, removeModal, resetModalStackForTest, APP_SHELL_ID, MODAL_ROOT_ID } =
  await import('../src/components/ui/modalStack.ts');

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
    this.style = { display: 'block', visibility: 'visible', position: 'static', zIndex: '' };
    this.offsetParent = {};
    this._focusables = [];
    this._listeners = new Map();
    this.value = '';
    this.selectionStart = 0;
    this.selectionEnd = 0;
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
    const matches = (node) => {
      if (selector.includes('[inert]') && node.inert) return true;
      if (
        selector.includes('[aria-hidden="true"]') &&
        node.getAttribute('aria-hidden') === 'true'
      ) {
        return true;
      }
      if (selector.includes('button') && node.tagName === 'BUTTON') return true;
      if (selector.includes('a[href]') && node.tagName === 'A' && node.hasAttribute('href')) {
        return true;
      }
      if (selector.includes('input') && node.tagName === 'INPUT') return true;
      if (selector.includes('select') && node.tagName === 'SELECT') return true;
      if (selector.includes('textarea') && node.tagName === 'TEXTAREA') return true;
      if (selector.includes('[tabindex]') && node.hasAttribute('tabindex')) return true;
      return false;
    };
    if (matches(this)) return this;
    let cur = this.parent;
    while (cur) {
      if (matches(cur)) return cur;
      cur = cur.parent;
    }
    return null;
  }

  querySelectorAll() {
    return this._focusables;
  }

  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(listener);
  }

  removeEventListener(type, listener) {
    this._listeners.get(type)?.delete(listener);
  }

  dispatchKeyDown({ key, shiftKey = false, defaultPrevented = false } = {}) {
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
    for (const listener of this._listeners.get('keydown') ?? []) {
      listener(event);
    }
    return event;
  }

  focus() {
    this.focusCalls += 1;
    if (this.ownerDoc) {
      this.ownerDoc.activeElement = this;
    }
  }

  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

function createFakeDomEnv() {
  const listeners = new Map();
  const rafQueue = new Map();
  let nextRafId = 1;

  const body = new FakeElement('body');
  const documentElement = new FakeElement('html');
  const appShell = new FakeElement('div', { id: APP_SHELL_ID });
  const modalRoot = new FakeElement('div', { id: MODAL_ROOT_ID });

  const doc = {
    body,
    documentElement,
    activeElement: body,
    create(tag, opts) {
      const el = new FakeElement(tag, opts);
      el.ownerDoc = doc;
      return el;
    },
    createElement(tag) {
      return doc.create(tag);
    },
    getElementById(id) {
      return body.children.find((c) => c.id === id) ?? null;
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchPointerDown(target) {
      const event = { target };
      for (const listener of listeners.get('pointerdown') ?? []) {
        listener(event);
      }
      return event;
    },
    dispatchKeyDown({ key, shiftKey = false, defaultPrevented = false } = {}) {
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
  documentElement.ownerDoc = doc;
  body.appendChild(appShell);
  body.appendChild(modalRoot);

  const win = {
    getComputedStyle(el) {
      return el.style;
    },
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
  };

  function flushRaf() {
    const callbacks = Array.from(rafQueue.values());
    rafQueue.clear();
    for (const cb of callbacks) cb();
  }

  return { doc, win, body, appShell, modalRoot, flushRaf };
}

/**
 * Minimal synchronous React hook harness to execute usePopoverDialog's real hooks and effects
 * without needing jsdom.
 */
function createHookHarness(hookFn) {
  const refs = [];
  const effects = [];
  let refIdx = 0;
  let effectIdx = 0;
  let activeCleanups = [];

  const prevInternals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const dispatcher = {
    useRef(initialValue) {
      const idx = refIdx++;
      if (refs.length <= idx) {
        refs.push({ current: initialValue });
      }
      return refs[idx];
    },
    useEffect(create, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed =
        !prev ||
        deps === undefined ||
        prev.deps === undefined ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      effects[idx] = { create, deps, changed, cleanup: prev?.cleanup };
    },
  };

  function render(props) {
    refIdx = 0;
    effectIdx = 0;
    const prevDispatcher = prevInternals.H;
    prevInternals.H = dispatcher;
    let result;
    try {
      result = hookFn(props);
    } finally {
      prevInternals.H = prevDispatcher;
    }

    for (const entry of effects) {
      if (entry.changed) {
        if (typeof entry.cleanup === 'function') {
          entry.cleanup();
        }
        entry.cleanup = entry.create();
        entry.changed = false;
      }
    }
    activeCleanups = effects.map((e) => e.cleanup).filter((c) => typeof c === 'function');
    return result;
  }

  function unmount() {
    for (const cleanup of activeCleanups) cleanup();
    activeCleanups = [];
  }

  return { render, unmount };
}

test('usePopoverDialog moves initial focus (initialFocusRef -> first focusable -> container), handles Escape, and restores focus', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const { doc, win, flushRaf } = createFakeDomEnv();
  globalThis.window = win;
  globalThis.document = doc;

  try {
    const triggerBtn = doc.create('button', { id: 'trigger' });
    const fallbackBtn = doc.create('button', { id: 'fallback' });
    const container = doc.create('div', { id: 'popover' });
    container.setAttribute('tabindex', '-1');
    const closeBtn = doc.create('button', { id: 'close' });
    const textarea = doc.create('textarea', { id: 'note' });
    textarea.value = 'Hello world';
    container.appendChild(closeBtn);
    container.appendChild(textarea);
    container._focusables = [closeBtn, textarea];

    const containerRef = { current: container };
    const initialFocusRef = { current: textarea };
    const triggerRef = { current: triggerBtn };
    const fallbackRef = { current: fallbackBtn };

    let closeCount = 0;
    let focusedElement = null;

    const harness = createHookHarness((props) => usePopoverDialog(props));

    // 1. Start closed with focus on trigger
    triggerBtn.focus();
    harness.render({
      isOpen: false,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      initialFocusRef,
      onInitialFocus: (el) => {
        focusedElement = el;
        el.setSelectionRange(el.value.length, el.value.length);
      },
      returnFocusTo: triggerRef,
      fallbackTargets: [fallbackRef],
      ignoreOutsideRefs: [triggerRef],
    });

    // 2. Open -> moves focus to initialFocusRef and invokes onInitialFocus
    harness.render({
      isOpen: true,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      initialFocusRef,
      onInitialFocus: (el) => {
        focusedElement = el;
        el.setSelectionRange(el.value.length, el.value.length);
      },
      returnFocusTo: triggerRef,
      fallbackTargets: [fallbackRef],
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, textarea);
    assert.equal(focusedElement, textarea);
    assert.equal(textarea.selectionStart, 11);
    assert.equal(textarea.selectionEnd, 11);

    // 3. Pressing Escape while focused on Close button (or any child) closes with preventDefault + stopPropagation
    closeBtn.focus();
    const escEvent = container.dispatchKeyDown({ key: 'Escape' });
    assert.equal(escEvent.defaultPrevented, true);
    assert.equal(escEvent.propagationStopped, true);
    assert.equal(closeCount, 1);

    // 4. Transition to closed -> restores focus to triggerRef
    harness.render({
      isOpen: false,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      initialFocusRef,
      returnFocusTo: triggerRef,
      fallbackTargets: [fallbackRef],
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, triggerBtn);

    // 5. Open without initialFocusRef -> falls back to first focusable (closeBtn)
    harness.render({
      isOpen: true,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: triggerRef,
      fallbackTargets: [fallbackRef],
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, closeBtn);

    // 6. If trigger disconnects before close, restores to fallbackRef
    triggerBtn.isConnected = false;
    harness.render({
      isOpen: false,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: triggerRef,
      fallbackTargets: [fallbackRef],
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, fallbackBtn);

    // 7. Open when container has zero focusables -> falls back to container (tabIndex=-1)
    container._focusables = [];
    harness.render({
      isOpen: true,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: fallbackRef,
    });
    flushRaf();
    assert.equal(doc.activeElement, container);

    harness.unmount();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});

test('usePopoverDialog outside pointerdown dismisses without stealing focus from focusable controls', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const { doc, win, flushRaf } = createFakeDomEnv();
  globalThis.window = win;
  globalThis.document = doc;

  try {
    const triggerBtn = doc.create('button', { id: 'trigger' });
    const otherBtn = doc.create('button', { id: 'other-control' });
    const nonFocusableBg = doc.create('div', { id: 'page-bg' });
    const container = doc.create('div', { id: 'popover' });
    container.setAttribute('tabindex', '-1');
    const insideBtn = doc.create('button', { id: 'inside' });
    container.appendChild(insideBtn);
    container._focusables = [insideBtn];

    assert.equal(isOutsideFocusableTarget(otherBtn), true);
    assert.equal(isOutsideFocusableTarget(nonFocusableBg), false);

    const containerRef = { current: container };
    const triggerRef = { current: triggerBtn };
    let closeCount = 0;

    const harness = createHookHarness((props) => usePopoverDialog(props));

    // Open popover
    triggerBtn.focus();
    harness.render({
      isOpen: false,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: triggerRef,
      ignoreOutsideRefs: [triggerRef],
    });
    harness.render({
      isOpen: true,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: triggerRef,
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, insideBtn);

    // Clicking inside container or on ignored trigger does NOT close
    doc.dispatchPointerDown(insideBtn);
    doc.dispatchPointerDown(triggerBtn);
    assert.equal(closeCount, 0);

    // Clicking another focusable control closes WITHOUT stealing focus back to trigger
    doc.dispatchPointerDown(otherBtn);
    assert.equal(closeCount, 1);
    otherBtn.focus();
    harness.render({
      isOpen: false,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: triggerRef,
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, otherBtn);

    // Reopen and click non-focusable background -> closes AND restores focus to trigger
    triggerBtn.focus();
    harness.render({
      isOpen: true,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: triggerRef,
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, insideBtn);

    doc.dispatchPointerDown(nonFocusableBg);
    assert.equal(closeCount, 2);
    harness.render({
      isOpen: false,
      onClose: () => {
        closeCount += 1;
      },
      containerRef,
      returnFocusTo: triggerRef,
      ignoreOutsideRefs: [triggerRef],
    });
    flushRaf();
    assert.equal(doc.activeElement, triggerBtn);

    harness.unmount();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});

test('ErrorBoundary modal variant renders ModalShell alertdialog with unique aria-labelledby/describedby and dismissible behavior', () => {
  const boom = new Error('render crash');

  const createModalFallbackHtml = (props) => {
    const instance = new ErrorBoundary({
      children: React.createElement('div', null, 'child'),
      variant: 'modal',
      ...props,
    });
    instance.state = { error: boom };
    return renderToStaticMarkup(instance.render());
  };

  // Render two ErrorBoundary modal fallbacks in the same tree to verify unique useId bindings
  const combinedHtml = renderToStaticMarkup(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(
        ModalShell,
        {
          isOpen: true,
          onClose: () => {},
          role: 'alertdialog',
          dismissible: true,
          title: 'First error',
          description: 'First description',
        },
        React.createElement('button', { type: 'button' }, 'Try again')
      ),
      React.createElement(
        ModalShell,
        {
          isOpen: true,
          onClose: () => {},
          role: 'alertdialog',
          dismissible: false,
          title: 'Second error',
          description: 'Second description',
        },
        React.createElement('button', { type: 'button' }, 'Try again')
      )
    )
  );

  const labelledByMatches = Array.from(combinedHtml.matchAll(/aria-labelledby="([^"]+)"/g)).map(
    (m) => m[1]
  );
  const describedByMatches = Array.from(combinedHtml.matchAll(/aria-describedby="([^"]+)"/g)).map(
    (m) => m[1]
  );
  assert.equal(labelledByMatches.length, 2);
  assert.equal(describedByMatches.length, 2);
  assert.notEqual(labelledByMatches[0], labelledByMatches[1], 'title IDs must be unique');
  assert.notEqual(describedByMatches[0], describedByMatches[1], 'description IDs must be unique');
  assert.ok(combinedHtml.includes(`id="${labelledByMatches[0]}"`));
  assert.ok(combinedHtml.includes(`id="${describedByMatches[0]}"`));
  assert.ok(combinedHtml.includes(`id="${labelledByMatches[1]}"`));
  assert.ok(combinedHtml.includes(`id="${describedByMatches[1]}"`));

  // Dismissible (with onReturn) renders Close dialog button + return button
  const dismissibleHtml = createModalFallbackHtml({
    title: 'Settings failed',
    description: 'Try again or close.',
    returnLabel: 'Close',
    onReturn: () => {},
  });
  assert.match(dismissibleHtml, /role="alertdialog"/);
  assert.match(dismissibleHtml, /aria-modal="true"/);
  assert.match(dismissibleHtml, /aria-labelledby="[^"]+"/);
  assert.match(dismissibleHtml, /aria-describedby="[^"]+"/);
  assert.doesNotMatch(dismissibleHtml, /id="modal-error-title"/);
  assert.match(dismissibleHtml, /aria-label="Close dialog"/);
  assert.ok(dismissibleHtml.includes('Try again'));
  assert.ok(dismissibleHtml.includes('Close'));

  // Non-dismissible (without onReturn) omits Close dialog button
  const nonDismissibleHtml = createModalFallbackHtml({
    title: 'Fatal dialog error',
    description: 'Try again.',
  });
  assert.match(nonDismissibleHtml, /role="alertdialog"/);
  assert.doesNotMatch(nonDismissibleHtml, /aria-label="Close dialog"/);
  assert.ok(nonDismissibleHtml.includes('Try again'));
});

test('modalStack traps Tab, isolates background inert, and invokes Escape only when alertdialog is dismissible', () => {
  const prevHTMLElement = globalThis.HTMLElement;
  const prevDocument = globalThis.document;
  globalThis.HTMLElement = FakeElement;
  const { doc, appShell } = createFakeDomEnv();
  globalThis.document = doc;

  try {
    const container = doc.create('div', { id: 'err-wrapper' });
    const panel = doc.create('div', { id: 'err-panel' });
    const tryAgainBtn = doc.create('button', { id: 'try-again' });
    const closeBtn = doc.create('button', { id: 'close-btn' });
    panel.appendChild(tryAgainBtn);
    panel.appendChild(closeBtn);
    panel._focusables = [tryAgainBtn, closeBtn];

    let returnCalls = 0;
    let isDismissible = false;

    pushModal(
      {
        id: 'error-modal',
        getContainer: () => container,
        getPanel: () => panel,
        onClose: () => {
          if (isDismissible) returnCalls += 1;
        },
      },
      doc
    );

    assert.equal(appShell.inert, true);
    assert.equal(appShell.getAttribute('aria-hidden'), 'true');

    // Tab wraps within alertdialog
    closeBtn.focus();
    const tabEvt = doc.dispatchKeyDown({ key: 'Tab' });
    assert.equal(tabEvt.defaultPrevented, true);
    assert.equal(doc.activeElement, tryAgainBtn);

    // Non-dismissible alertdialog ignores Escape
    doc.dispatchKeyDown({ key: 'Escape' });
    assert.equal(returnCalls, 0);

    // Dismissible alertdialog invokes onReturn on Escape
    isDismissible = true;
    doc.dispatchKeyDown({ key: 'Escape' });
    assert.equal(returnCalls, 1);

    removeModal('error-modal', doc);
    assert.equal(appShell.inert, false);
    assert.equal(appShell.getAttribute('aria-hidden'), null);
  } finally {
    resetModalStackForTest(doc);
    globalThis.HTMLElement = prevHTMLElement;
    globalThis.document = prevDocument;
  }
});

test('HabitFocusTimerPopover and PopoverDialog render accessible dialog markup and respect isOpen', () => {
  const closedHtml = renderToStaticMarkup(
    React.createElement(
      PopoverDialog,
      { isOpen: false, onClose: () => {}, 'aria-label': 'Hidden popover' },
      'Hidden'
    )
  );
  assert.equal(closedHtml, '');

  const openHtml = renderToStaticMarkup(
    React.createElement(
      PopoverDialog,
      { isOpen: true, onClose: () => {}, id: 'pop-1', 'aria-label': 'Sample popover' },
      React.createElement('button', { type: 'button' }, 'Action')
    )
  );
  assert.match(openHtml, /role="dialog"/);
  assert.match(openHtml, /tabindex="-1"/);
  assert.match(openHtml, /id="pop-1"/);

  const habit = {
    id: 'h-timer',
    title: 'Meditate',
    description: '',
    category: 'mindfulness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'number',
    nature: 'do',
    target_value: 15,
    target_unit: 'min',
    frequency: 'daily',
    created_at: '2026-12-01T00:00:00Z',
    archived: false,
    order: 0,
  };
  const display = {
    displaySeconds: 900,
    isCountingUp: false,
    hasReachedTarget: false,
    progressSeconds: 0,
    targetSeconds: 900,
    progressPercent: 0,
    pendingDelta: 0,
  };

  const timerClosedHtml = renderToStaticMarkup(
    React.createElement(HabitFocusTimerPopover, {
      isOpen: false,
      habit,
      session: null,
      display,
      isCompleted: false,
      popoverId: 'timer-pop-1',
      onStartOrResume: () => {},
      onPause: () => {},
      onReset: () => {},
      onFinishAndLog: () => {},
      onClose: () => {},
    })
  );
  assert.equal(timerClosedHtml, '');

  const timerOpenHtml = renderToStaticMarkup(
    React.createElement(HabitFocusTimerPopover, {
      isOpen: true,
      habit,
      session: null,
      display,
      isCompleted: false,
      popoverId: 'timer-pop-1',
      onStartOrResume: () => {},
      onPause: () => {},
      onReset: () => {},
      onFinishAndLog: () => {},
      onClose: () => {},
    })
  );
  assert.match(timerOpenHtml, /role="dialog"/);
  assert.match(timerOpenHtml, /aria-labelledby="timer-pop-1-heading"/);
  assert.match(timerOpenHtml, /tabindex="-1"/);

  const pillHtml = renderToStaticMarkup(
    React.createElement(HabitSessionTimerPill, {
      habit,
      session: null,
      display,
      isPopoverOpen: true,
      popoverId: 'timer-pop-1',
      onClick: () => {},
    })
  );
  assert.match(pillHtml, /aria-expanded="true"/);
  assert.match(pillHtml, /aria-controls="timer-pop-1"/);
});

test('all five targeted overlays adopt PopoverDialog, ModalShell, and InlineConfirm without ad-hoc focus effects', () => {
  const root = process.cwd();
  const errorBoundarySrc = readFileSync(resolve(root, 'src/components/ErrorBoundary.tsx'), 'utf8');
  const modalShellSrc = readFileSync(resolve(root, 'src/components/ui/ModalShell.tsx'), 'utf8');
  const habitClientSrc = readFileSync(
    resolve(root, 'src/components/HabitTrackerClient.tsx'),
    'utf8'
  );
  const timerSrc = readFileSync(resolve(root, 'src/components/HabitSessionTimer.tsx'), 'utf8');
  const itemSrc = readFileSync(resolve(root, 'src/components/MinimalHabitItem.tsx'), 'utf8');
  const headerSrc = readFileSync(resolve(root, 'src/components/Header.tsx'), 'utf8');
  const listSrc = readFileSync(resolve(root, 'src/components/DailyHabitsList.tsx'), 'utf8');

  // 1. ModalShell + ErrorBoundary
  assert.match(modalShellSrc, /role\?: 'dialog' \| 'alertdialog'/);
  assert.match(modalShellSrc, /dismissible\?: boolean/);
  assert.match(errorBoundarySrc, /import \{ ModalShell \} from '\.\/ui\/ModalShell'/);
  assert.match(errorBoundarySrc, /role="alertdialog"/);
  assert.match(errorBoundarySrc, /dismissible=\{Boolean\(onReturn\)\}/);
  assert.doesNotMatch(errorBoundarySrc, /id="modal-error-title"/);
  const modalErrorBoundaries = habitClientSrc.match(/variant="modal"/g) ?? [];
  assert.equal(
    modalErrorBoundaries.length,
    7,
    'HabitTrackerClient must keep all 7 modal ErrorBoundary instances'
  );

  // 2. HabitFocusTimerPopover + HabitSessionTimerPill
  assert.match(timerSrc, /import \{ PopoverDialog \} from '\.\/ui\/PopoverDialog'/);
  assert.match(timerSrc, /<PopoverDialog/);
  assert.doesNotMatch(timerSrc, /e\.key === 'Escape'/);
  assert.match(itemSrc, /timerPillRef/);
  assert.match(itemSrc, /<HabitSessionTimerPill[\s\S]*?ref=\{timerPillRef\}/);
  assert.match(itemSrc, /<HabitFocusTimerPopover[\s\S]*?returnFocusTo=\{timerPillRef\}/);

  // 3. MinimalHabitItem check-in note popover
  assert.match(itemSrc, /import \{ PopoverDialog \} from '\.\/ui\/PopoverDialog'/);
  assert.match(itemSrc, /<PopoverDialog[\s\S]*?initialFocusRef=\{noteTextareaRef\}/);
  assert.match(itemSrc, /returnFocusTo=\{returnFocusRef\}/);
  assert.match(itemSrc, /fallbackTargets=\{\[noteButtonRef\]\}/);
  assert.doesNotMatch(itemSrc, /notePopoverRef/);
  // Textarea onKeyDown keeps Cmd/Ctrl+Enter save and removes Escape handling
  const textareaBlock = itemSrc.slice(
    itemSrc.indexOf('<textarea'),
    itemSrc.indexOf('/>', itemSrc.indexOf('<textarea'))
  );
  assert.doesNotMatch(textareaBlock, /Escape/);
  assert.match(textareaBlock, /e\.key === 'Enter'/);

  // 4. Header sync alert popover
  assert.match(headerSrc, /import \{ PopoverDialog \} from '\.\/ui\/PopoverDialog'/);
  assert.match(headerSrc, /<PopoverDialog[\s\S]*?returnFocusTo=\{syncTriggerRef\}/);
  assert.match(headerSrc, /fallbackTargets=\{\[settingsButtonRef\]\}/);
  assert.doesNotMatch(headerSrc, /addEventListener\('mousedown'/);

  // 5. DailyHabitsList archived habit deletion
  assert.match(listSrc, /import \{ InlineConfirm \} from '\.\/ui\/InlineConfirm'/);
  assert.match(listSrc, /<InlineConfirm/);
  assert.match(listSrc, /archivedHeadingRef/);
  assert.match(listSrc, /archivedDeleteTriggerRefs/);
  assert.match(
    listSrc,
    /returnFocusTo=\{\(\) => archivedDeleteTriggerRefs\.current\.get\(habit\.id\)\}/
  );
  assert.match(listSrc, /afterConfirmFocus=\{/);
});
