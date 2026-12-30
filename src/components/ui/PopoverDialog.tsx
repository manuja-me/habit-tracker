'use client';

import React, { useEffect, useRef, type RefObject } from 'react';
import { getPanelFocusables } from './modalStack';
import {
  isElementFocusable,
  scheduleFocusFirstAvailable,
  useFocusRestore,
  type FocusTarget,
} from './focusManagement';

const FOCUSABLE_INTERACTIVE_SELECTOR =
  'button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]';

function resolveFocusTarget(candidate: FocusTarget): HTMLElement | null {
  if (!candidate) return null;
  if (typeof candidate === 'function') {
    return candidate() ?? null;
  }
  if (typeof candidate === 'object' && 'current' in candidate) {
    return candidate.current ?? null;
  }
  return candidate;
}

export function isOutsideFocusableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  if (isElementFocusable(target as HTMLElement)) return true;
  const maybeElement = target as { closest?: (selector: string) => HTMLElement | null };
  if (typeof maybeElement.closest === 'function') {
    const interactive = maybeElement.closest(FOCUSABLE_INTERACTIVE_SELECTOR);
    if (interactive && isElementFocusable(interactive)) {
      return true;
    }
  }
  return false;
}

export interface UsePopoverDialogOptions {
  isOpen: boolean;
  onClose: () => void;
  containerRef?: RefObject<HTMLDivElement | null>;
  initialFocusRef?: FocusTarget;
  onInitialFocus?: (element: HTMLElement) => void;
  returnFocusTo?: FocusTarget;
  fallbackTargets?: readonly FocusTarget[];
  ignoreOutsideRefs?: readonly FocusTarget[];
  focusOptions?: FocusOptions;
}

export function usePopoverDialog({
  isOpen,
  onClose,
  containerRef: externalContainerRef,
  initialFocusRef,
  onInitialFocus,
  returnFocusTo,
  fallbackTargets = [],
  ignoreOutsideRefs = [],
  focusOptions,
}: UsePopoverDialogOptions): { containerRef: RefObject<HTMLDivElement | null> } {
  const internalContainerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = externalContainerRef ?? internalContainerRef;

  const onCloseRef = useRef(onClose);
  const initialFocusRefCurrent = useRef(initialFocusRef);
  const onInitialFocusRef = useRef(onInitialFocus);
  const ignoreOutsideRefsCurrent = useRef(ignoreOutsideRefs);
  const focusOptionsRef = useRef(focusOptions);
  const suppressRestoreRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
    initialFocusRefCurrent.current = initialFocusRef;
    onInitialFocusRef.current = onInitialFocus;
    ignoreOutsideRefsCurrent.current = ignoreOutsideRefs;
    focusOptionsRef.current = focusOptions;
  });

  useFocusRestore({
    isOpen,
    returnFocusTo,
    fallbackTargets,
    containerRef,
    focusOptions,
    shouldRestore: () => {
      if (suppressRestoreRef.current) {
        suppressRestoreRef.current = false;
        return false;
      }
      return true;
    },
  });

  // Move focus into the popover when opened.
  useEffect(() => {
    if (!isOpen) return;
    suppressRestoreRef.current = false;

    return scheduleFocusFirstAvailable(
      [
        () => resolveFocusTarget(initialFocusRefCurrent.current),
        () => {
          const container = containerRef.current;
          if (!container) return null;
          return getPanelFocusables(container)[0] ?? null;
        },
        containerRef,
      ],
      focusOptionsRef.current,
      (focused) => {
        onInitialFocusRef.current?.(focused);
      }
    );
  }, [isOpen, containerRef]);

  // Attach container-level Escape handler and document outside-pointerdown dismissal.
  useEffect(() => {
    if (!isOpen) return;
    const container = containerRef.current;
    if (!container) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        suppressRestoreRef.current = false;
        onCloseRef.current();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;

      for (const ignored of ignoreOutsideRefsCurrent.current) {
        const el = resolveFocusTarget(ignored);
        if (el && el.contains(target)) {
          return;
        }
      }

      suppressRestoreRef.current = isOutsideFocusableTarget(event.target);
      onCloseRef.current();
    };

    container.addEventListener('keydown', handleKeyDown);
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', handlePointerDown);
    }

    return () => {
      container.removeEventListener('keydown', handleKeyDown);
      if (typeof document !== 'undefined') {
        document.removeEventListener('pointerdown', handlePointerDown);
      }
    };
  }, [isOpen, containerRef]);

  return { containerRef };
}

export interface PopoverDialogProps
  extends
    Omit<React.HTMLAttributes<HTMLDivElement>, 'role'>,
    Omit<UsePopoverDialogOptions, 'containerRef'> {
  containerRef?: RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}

export function PopoverDialog({
  isOpen,
  onClose,
  containerRef: externalContainerRef,
  initialFocusRef,
  onInitialFocus,
  returnFocusTo,
  fallbackTargets,
  ignoreOutsideRefs,
  focusOptions,
  children,
  tabIndex = -1,
  ...rest
}: PopoverDialogProps) {
  const { containerRef } = usePopoverDialog({
    isOpen,
    onClose,
    containerRef: externalContainerRef,
    initialFocusRef,
    onInitialFocus,
    returnFocusTo,
    fallbackTargets,
    ignoreOutsideRefs,
    focusOptions,
  });

  if (!isOpen) return null;

  return (
    <div ref={containerRef} role="dialog" tabIndex={tabIndex} {...rest}>
      {children}
    </div>
  );
}
