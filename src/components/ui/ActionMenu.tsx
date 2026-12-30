'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModalPortalContainer } from './ModalShell';

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  onSelect: () => void;
  /** Keep the menu open after activating this item and maintain focus on it (or fallback to an enabled item). */
  keepOpen?: boolean;
}

export interface ActionMenuProps {
  items: readonly ActionMenuItem[];
  triggerLabel: string;
  triggerTitle?: string;
  triggerContent: React.ReactNode;
  triggerClassName?: string;
  menuLabel?: string;
  disabled?: boolean;
  /** Value that changes when the trigger's layout position may have moved, triggering menu repositioning. */
  anchorKey?: string | number;
  /** Optional guard called before opening via trigger click; return false to suppress opening (e.g. after a drag). */
  onBeforeOpen?: () => boolean;
  onTriggerPointerDown?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onTriggerPointerMove?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onTriggerPointerUp?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onTriggerPointerCancel?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  align?: 'start' | 'end';
}

interface MenuPosition {
  top: number;
  left: number;
  minWidth: number;
  maxHeight: number;
  openUpward: boolean;
}

const MIN_MENU_WIDTH = 148;
const MAX_MENU_HEIGHT = 240;
const VIEWPORT_MARGIN = 8;
const MENU_OFFSET = 4;

export function ActionMenu({
  items,
  triggerLabel,
  triggerTitle,
  triggerContent,
  triggerClassName = '',
  menuLabel,
  disabled = false,
  anchorKey,
  onBeforeOpen,
  onTriggerPointerDown,
  onTriggerPointerMove,
  onTriggerPointerUp,
  onTriggerPointerCancel,
  align = 'start',
}: ActionMenuProps) {
  const generatedId = useId();
  const triggerId = `${generatedId}-trigger`;
  const menuId = `${generatedId}-menu`;
  const modalPortalContainer = useModalPortalContainer();

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef<{ kind: 'first' | 'last' } | { kind: 'item'; id: string } | null>(
    null
  );

  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);

  const hasEnabledItem = items.some((item) => !item.disabled);
  const isTriggerDisabled = disabled || !hasEnabledItem;

  const computeMenuPosition = useCallback((): MenuPosition | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    if (
      rect.bottom < 0 ||
      rect.top > window.innerHeight ||
      rect.right < 0 ||
      rect.left > window.innerWidth
    ) {
      return null;
    }

    const estimatedHeight = Math.min(MAX_MENU_HEIGHT, items.length * 40 + 10);
    const spaceBelow = Math.max(
      0,
      window.innerHeight - rect.bottom - MENU_OFFSET - VIEWPORT_MARGIN
    );
    const spaceAbove = Math.max(0, rect.top - MENU_OFFSET - VIEWPORT_MARGIN);
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const maxHeight = Math.max(80, Math.min(MAX_MENU_HEIGHT, openUpward ? spaceAbove : spaceBelow));
    const minWidth = Math.min(
      Math.max(MIN_MENU_WIDTH, rect.width),
      window.innerWidth - VIEWPORT_MARGIN * 2
    );
    const rawLeft = align === 'end' ? rect.right - minWidth : rect.left;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rawLeft, window.innerWidth - minWidth - VIEWPORT_MARGIN)
    );
    const top = openUpward
      ? Math.max(VIEWPORT_MARGIN, rect.top - MENU_OFFSET)
      : Math.min(window.innerHeight - VIEWPORT_MARGIN, rect.bottom + MENU_OFFSET);

    return { top, left, minWidth, maxHeight, openUpward };
  }, [align, items.length]);

  const findEnabledIndex = useCallback(
    (start: number, step: 1 | -1): number => {
      const len = items.length;
      if (len === 0) return -1;
      for (let i = 0; i < len; i += 1) {
        const idx = (start + i * step + len) % len;
        if (!items[idx].disabled) return idx;
      }
      return -1;
    },
    [items]
  );

  const closeMenu = useCallback((restoreFocus = false) => {
    pendingFocusRef.current = null;
    setIsOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(
    (focusTarget: 'first' | 'last' = 'first') => {
      if (isTriggerDisabled) return;
      if (onBeforeOpen && !onBeforeOpen()) return;
      const pos = computeMenuPosition();
      if (!pos) return;
      setMenuPos(pos);
      pendingFocusRef.current = { kind: focusTarget };
      setIsOpen(true);
    },
    [isTriggerDisabled, onBeforeOpen, computeMenuPosition]
  );

  // Reposition the portaled menu whenever anchorKey changes (e.g. after row reorder)
  // and resolve pending focus after React commits the updated DOM.
  useEffect(() => {
    if (!isOpen) return;

    const frameId = window.requestAnimationFrame(() => {
      const nextPos = computeMenuPosition();
      if (!nextPos) {
        setIsOpen(false);
        pendingFocusRef.current = null;
        return;
      }
      setMenuPos(nextPos);

      const pending = pendingFocusRef.current;
      if (!pending) return;
      pendingFocusRef.current = null;

      let targetItem: ActionMenuItem | undefined;
      if (pending.kind === 'item') {
        const exact = items.find((item) => item.id === pending.id && !item.disabled);
        if (exact) {
          targetItem = exact;
        } else {
          const fallbackIdx = findEnabledIndex(0, 1);
          targetItem = fallbackIdx >= 0 ? items[fallbackIdx] : undefined;
        }
      } else if (pending.kind === 'last') {
        const lastIdx = findEnabledIndex(items.length - 1, -1);
        targetItem = lastIdx >= 0 ? items[lastIdx] : undefined;
      } else {
        const firstIdx = findEnabledIndex(0, 1);
        targetItem = firstIdx >= 0 ? items[firstIdx] : undefined;
      }

      if (targetItem) {
        itemRefs.current.get(targetItem.id)?.focus();
      } else {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [isOpen, anchorKey, items, computeMenuPosition, findEnabledIndex]);

  // Outside click, capture-phase Escape, dragstart dismissal, and scroll/resize tracking.
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu(false);
    };

    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };

    const handleDragStart = () => {
      closeMenu(false);
    };

    const handleReposition = (event: Event) => {
      if (
        event.type === 'scroll' &&
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      const next = computeMenuPosition();
      if (!next) {
        closeMenu(false);
        return;
      }
      setMenuPos(next);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleCaptureKeyDown, true);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleCaptureKeyDown, true);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, closeMenu, computeMenuPosition]);

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (isTriggerDisabled) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      openMenu('first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      openMenu('last');
    }
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const activeElement = document.activeElement;
    const currentIndex = items.findIndex((item) => itemRefs.current.get(item.id) === activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      const nextIdx = findEnabledIndex(currentIndex < 0 ? 0 : currentIndex + 1, 1);
      if (nextIdx >= 0) {
        itemRefs.current.get(items[nextIdx].id)?.focus();
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const prevIdx = findEnabledIndex(currentIndex < 0 ? items.length - 1 : currentIndex - 1, -1);
      if (prevIdx >= 0) {
        itemRefs.current.get(items[prevIdx].id)?.focus();
      }
    } else if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      const firstIdx = findEnabledIndex(0, 1);
      if (firstIdx >= 0) {
        itemRefs.current.get(items[firstIdx].id)?.focus();
      }
    } else if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      const lastIdx = findEnabledIndex(items.length - 1, -1);
      if (lastIdx >= 0) {
        itemRefs.current.get(items[lastIdx].id)?.focus();
      }
    } else if (event.key === 'Tab') {
      closeMenu(false);
    }
  };

  const handleItemActivate = (item: ActionMenuItem) => {
    if (item.disabled) return;
    if (item.keepOpen) {
      pendingFocusRef.current = { kind: 'item', id: item.id };
      item.onSelect();
      return;
    }
    item.onSelect();
    closeMenu(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={triggerLabel}
        title={triggerTitle ?? triggerLabel}
        disabled={isTriggerDisabled}
        onClick={(e) => {
          e.stopPropagation();
          if (isOpen) {
            closeMenu(false);
          } else {
            openMenu('first');
          }
        }}
        onPointerDown={onTriggerPointerDown}
        onPointerMove={onTriggerPointerMove}
        onPointerUp={onTriggerPointerUp}
        onPointerCancel={onTriggerPointerCancel}
        onKeyDown={handleTriggerKeyDown}
        className={triggerClassName}
      >
        {triggerContent}
      </button>

      {isOpen && menuPos && (modalPortalContainer || typeof document !== 'undefined')
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={menuLabel ?? triggerLabel}
              tabIndex={-1}
              onKeyDown={handleMenuKeyDown}
              style={{
                top: menuPos.top,
                left: menuPos.left,
                minWidth: menuPos.minWidth,
                maxHeight: menuPos.maxHeight,
                transform: menuPos.openUpward ? 'translateY(-100%)' : undefined,
              }}
              className="fixed z-[60] overflow-y-auto rounded-[8px] border border-main bg-card py-1 text-main shadow-dialog"
            >
              {items.map((item) => (
                <button
                  key={item.id}
                  ref={(el) => {
                    if (el) {
                      itemRefs.current.set(item.id, el);
                    } else {
                      itemRefs.current.delete(item.id);
                    }
                  }}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleItemActivate(item);
                  }}
                  className="flex min-h-[38px] w-full items-center gap-2 px-3 py-2 text-left text-sm text-main transition-colors hover:bg-subtle focus-visible:bg-subtle focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>,
            modalPortalContainer ?? document.body
          )
        : null}
    </>
  );
}
