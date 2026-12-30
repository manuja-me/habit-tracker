'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { getPanelFocusables } from './modalStack';

export type FocusTarget =
  | HTMLElement
  | null
  | undefined
  | RefObject<HTMLElement | null>
  | (() => HTMLElement | null | undefined);

const NATIVELY_FOCUSABLE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);

function resolveTarget(candidate: FocusTarget): HTMLElement | null {
  if (!candidate) return null;
  if (typeof candidate === 'function') {
    return candidate() ?? null;
  }
  if (typeof candidate === 'object' && 'current' in candidate) {
    return candidate.current ?? null;
  }
  return candidate;
}

function isHiddenByComputedStyle(el: HTMLElement): boolean {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (!style) return false;
  if (style.display === 'none' || style.visibility === 'hidden') {
    return true;
  }
  if ('offsetParent' in el && el.offsetParent === null && style.position !== 'fixed') {
    return true;
  }
  return false;
}

function hasNativeOrExplicitFocusability(el: HTMLElement): boolean {
  const tag = el.tagName?.toUpperCase?.() ?? '';
  if (tag === 'A' || tag === 'AREA') {
    return el.hasAttribute('href');
  }
  if (tag === 'INPUT') {
    return el.getAttribute('type') !== 'hidden';
  }
  if (NATIVELY_FOCUSABLE_TAGS.has(tag)) {
    return true;
  }
  if (el.hasAttribute('tabindex')) {
    return true;
  }
  if (el.getAttribute('contenteditable') === 'true') {
    return true;
  }
  return false;
}

export function isElementFocusable(el: HTMLElement | null | undefined): el is HTMLElement {
  if (!el || typeof el.focus !== 'function') return false;
  if ('isConnected' in el && !el.isConnected) return false;
  if (el.hasAttribute('disabled') || (el as HTMLButtonElement).disabled === true) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if ('inert' in el && el.inert) return false;
  if (typeof el.closest === 'function' && el.closest('[inert], [aria-hidden="true"]')) {
    return false;
  }
  if (!hasNativeOrExplicitFocusability(el)) return false;
  if (isHiddenByComputedStyle(el)) return false;
  return true;
}

export function focusFirstAvailable(
  candidates: readonly FocusTarget[],
  options?: FocusOptions
): HTMLElement | null {
  for (const candidate of candidates) {
    const el = resolveTarget(candidate);
    if (isElementFocusable(el)) {
      el.focus(options);
      return el;
    }
  }
  return null;
}

export function scheduleFocusFirstAvailable(
  candidates: readonly FocusTarget[],
  options?: FocusOptions,
  onFocused?: (element: HTMLElement) => void
): () => void {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    const focused = focusFirstAvailable(candidates, options);
    if (focused) {
      onFocused?.(focused);
    }
    return () => {};
  }

  const frameId = window.requestAnimationFrame(() => {
    const focused = focusFirstAvailable(candidates, options);
    if (focused) {
      onFocused?.(focused);
    }
  });

  return () => {
    window.cancelAnimationFrame(frameId);
  };
}

export function shouldRestoreFocus(
  container?: HTMLElement | null,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined
): boolean {
  if (!doc) return false;
  const active = doc.activeElement as HTMLElement | null;
  if (!active || active === doc.body || active === doc.documentElement) {
    return true;
  }
  if ('isConnected' in active && !active.isConnected) {
    return true;
  }
  if (container && typeof container.contains === 'function' && container.contains(active)) {
    return true;
  }
  return false;
}

export function focusModalTransitionTarget(panel: HTMLElement): HTMLElement | null {
  const explicitTarget = panel.querySelector<HTMLElement>('[data-modal-focus-target]');
  const body = panel.querySelector<HTMLElement>('[data-modal-body]');
  const firstBodyFocusable = body ? getPanelFocusables(body)[0] : null;
  const firstPanelFocusable = getPanelFocusables(panel)[0] ?? null;

  return focusFirstAvailable([explicitTarget, firstBodyFocusable, firstPanelFocusable, panel]);
}

export interface UseFocusRestoreOptions {
  isOpen: boolean;
  returnFocusTo?: FocusTarget;
  fallbackTargets?: readonly FocusTarget[];
  containerRef?: RefObject<HTMLElement | null>;
  focusOptions?: FocusOptions;
  shouldRestore?: () => boolean;
}

export function useFocusRestore({
  isOpen,
  returnFocusTo,
  fallbackTargets = [],
  containerRef,
  focusOptions,
  shouldRestore,
}: UseFocusRestoreOptions): void {
  const wasOpenRef = useRef(isOpen);
  const capturedActiveRef = useRef<HTMLElement | null>(null);
  const returnFocusToRef = useRef(returnFocusTo);
  const fallbackTargetsRef = useRef(fallbackTargets);
  const focusOptionsRef = useRef(focusOptions);
  const shouldRestoreRef = useRef(shouldRestore);

  useEffect(() => {
    returnFocusToRef.current = returnFocusTo;
    fallbackTargetsRef.current = fallbackTargets;
    focusOptionsRef.current = focusOptions;
    shouldRestoreRef.current = shouldRestore;
  });

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (!wasOpen && isOpen) {
      if (typeof document !== 'undefined') {
        const active = document.activeElement as HTMLElement | null;
        capturedActiveRef.current =
          active && active !== document.body && active !== document.documentElement ? active : null;
      }
      return;
    }

    if (wasOpen && !isOpen) {
      const captured = capturedActiveRef.current;
      capturedActiveRef.current = null;

      if (shouldRestoreRef.current && !shouldRestoreRef.current()) {
        return;
      }

      if (!shouldRestoreFocus(containerRef?.current)) {
        return;
      }

      const candidates: FocusTarget[] = [
        returnFocusToRef.current,
        captured,
        ...fallbackTargetsRef.current,
      ];

      return scheduleFocusFirstAvailable(candidates, focusOptionsRef.current);
    }
  }, [isOpen, containerRef]);
}
