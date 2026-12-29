export const MODAL_ROOT_ID = 'modal-root';
export const APP_SHELL_ID = 'app-shell';
export const LIVE_REGION_ROOT_ID = 'live-region-root';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'textarea:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface ModalStackEntry {
  id: string;
  getContainer: () => HTMLElement | null;
  getPanel: () => HTMLElement | null;
  onClose: () => void;
}

interface SavedSiblingState {
  element: HTMLElement;
  inert: boolean;
  ariaHidden: string | null;
}

const NON_ISOLATED_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'LINK', 'META']);

const modalStack: ModalStackEntry[] = [];
let previousBodyOverflow = '';
let savedSiblings: SavedSiblingState[] = [];
let keydownListenerAttached = false;

export function getOrCreateModalRoot(doc: Document = document): HTMLElement {
  const existing = doc.getElementById(MODAL_ROOT_ID);
  if (existing) return existing;
  const root = doc.createElement('div');
  root.id = MODAL_ROOT_ID;
  doc.body.appendChild(root);
  return root;
}

function setElementIsolated(element: HTMLElement, isolated: boolean): void {
  if (isolated) {
    element.inert = true;
    element.setAttribute('aria-hidden', 'true');
  } else {
    element.inert = false;
    element.removeAttribute('aria-hidden');
  }
}

function isolateBackgroundSiblings(doc: Document): void {
  const modalRoot = doc.getElementById(MODAL_ROOT_ID);
  const liveRegionRoot = doc.getElementById(LIVE_REGION_ROOT_ID);
  const siblings = Array.from(doc.body.children).filter((child): child is HTMLElement => {
    if (!(child instanceof HTMLElement)) return false;
    if (child === modalRoot || child.id === MODAL_ROOT_ID) return false;
    if (child === liveRegionRoot || child.id === LIVE_REGION_ROOT_ID) return false;
    if (NON_ISOLATED_TAGS.has(child.tagName)) return false;
    return true;
  });

  savedSiblings = siblings.map((element) => ({
    element,
    inert: element.inert,
    ariaHidden: element.getAttribute('aria-hidden'),
  }));

  for (const { element } of savedSiblings) {
    setElementIsolated(element, true);
  }
}

function restoreBackgroundSiblings(): void {
  for (const { element, inert, ariaHidden } of savedSiblings) {
    element.inert = inert;
    if (ariaHidden === null) {
      element.removeAttribute('aria-hidden');
    } else {
      element.setAttribute('aria-hidden', ariaHidden);
    }
  }
  savedSiblings = [];
}

function isVisibleFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    if ('offsetParent' in el && el.offsetParent === null && style.position !== 'fixed') {
      return false;
    }
  }
  return true;
}

export function getPanelFocusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isVisibleFocusable
  );
}

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  const top = modalStack[modalStack.length - 1];
  if (!top) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    top.onClose();
    return;
  }

  if (event.key === 'Tab') {
    const panel = top.getPanel();
    if (!panel) return;
    const focusables = getPanelFocusables(panel);
    if (focusables.length === 0) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey) {
      if (!active || active === first || !panel.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !panel.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }
}

export function syncModalStackState(): void {
  const topIndex = modalStack.length - 1;
  modalStack.forEach((entry, index) => {
    const container = entry.getContainer();
    if (!container) return;
    container.style.zIndex = String(50 + index * 10);
    setElementIsolated(container, index < topIndex);
  });
}

export function pushModal(entry: ModalStackEntry, doc: Document = document): void {
  const existingIndex = modalStack.findIndex((item) => item.id === entry.id);
  if (existingIndex !== -1) {
    modalStack.splice(existingIndex, 1);
  }

  const wasEmpty = modalStack.length === 0;
  modalStack.push(entry);

  if (wasEmpty) {
    previousBodyOverflow = doc.body.style.overflow;
    doc.body.style.overflow = 'hidden';
    isolateBackgroundSiblings(doc);
    if (!keydownListenerAttached) {
      doc.addEventListener('keydown', handleGlobalKeyDown);
      keydownListenerAttached = true;
    }
  }

  syncModalStackState();
}

export function removeModal(id: string, doc: Document = document): void {
  const index = modalStack.findIndex((item) => item.id === id);
  if (index === -1) return;

  const [removed] = modalStack.splice(index, 1);
  const removedContainer = removed.getContainer();
  if (removedContainer) {
    setElementIsolated(removedContainer, false);
  }

  if (modalStack.length === 0) {
    if (keydownListenerAttached) {
      doc.removeEventListener('keydown', handleGlobalKeyDown);
      keydownListenerAttached = false;
    }
    doc.body.style.overflow = previousBodyOverflow;
    restoreBackgroundSiblings();
  } else {
    syncModalStackState();
  }
}

export function isTopModal(id: string): boolean {
  return modalStack.length > 0 && modalStack[modalStack.length - 1].id === id;
}

export function getModalStackSize(): number {
  return modalStack.length;
}

export function resetModalStackForTest(doc?: Document): void {
  if (keydownListenerAttached && doc) {
    doc.removeEventListener('keydown', handleGlobalKeyDown);
  }
  keydownListenerAttached = false;
  modalStack.length = 0;
  restoreBackgroundSiblings();
  previousBodyOverflow = '';
}
