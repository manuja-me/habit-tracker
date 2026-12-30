'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useModalPortalContainer } from './ModalShell';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectOptionGroup {
  label: string;
  options: SelectOption[];
}

export type SelectItem = SelectOption | SelectOptionGroup;

export interface SelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectItem[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
}

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUpward: boolean;
}

const MAX_MENU_HEIGHT = 260;
const VIEWPORT_MARGIN = 8;
const MENU_OFFSET = 4;

function isOptionGroup(item: SelectItem): item is SelectOptionGroup {
  return 'options' in item;
}

export function Select({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select…',
  disabled = false,
  className = '',
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}: SelectProps) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const listboxId = `${triggerId}-listbox`;
  const modalPortalContainer = useModalPortalContainer();

  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const typeaheadRef = useRef<{ buffer: string; timer: number | null }>({
    buffer: '',
    timer: null,
  });

  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const [fallbackListboxLabel, setFallbackListboxLabel] = useState<{
    labelledBy?: string;
    label?: string;
  }>({});

  const { flatOptions, renderItems } = useMemo(() => {
    const flat: SelectOption[] = [];
    const items: Array<
      | { kind: 'option'; option: SelectOption; flatIndex: number }
      | {
          kind: 'group';
          label: string;
          isFirst: boolean;
          options: Array<{ option: SelectOption; flatIndex: number }>;
        }
    > = [];
    let groupCount = 0;

    for (const item of options) {
      if (isOptionGroup(item)) {
        if (item.options.length === 0) continue;
        const mapped = item.options.map((opt) => {
          const flatIndex = flat.length;
          flat.push(opt);
          return { option: opt, flatIndex };
        });
        items.push({
          kind: 'group',
          label: item.label,
          isFirst: groupCount === 0 && items.length === 0,
          options: mapped,
        });
        groupCount += 1;
      } else {
        const flatIndex = flat.length;
        flat.push(item);
        items.push({ kind: 'option', option: item, flatIndex });
      }
    }

    return { flatOptions: flat, renderItems: items };
  }, [options]);

  const selectedIndex = useMemo(
    () => flatOptions.findIndex((opt) => opt.value === value),
    [flatOptions, value]
  );
  const selectedOption = selectedIndex >= 0 ? flatOptions[selectedIndex] : undefined;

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

    const groupHeaderCount = renderItems.filter((item) => item.kind === 'group').length;
    const estimatedHeight = Math.min(
      MAX_MENU_HEIGHT,
      flatOptions.length * 38 + groupHeaderCount * 28 + 10
    );
    const spaceBelow = Math.max(
      0,
      window.innerHeight - rect.bottom - MENU_OFFSET - VIEWPORT_MARGIN
    );
    const spaceAbove = Math.max(0, rect.top - MENU_OFFSET - VIEWPORT_MARGIN);
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const maxHeight = Math.max(80, Math.min(MAX_MENU_HEIGHT, openUpward ? spaceAbove : spaceBelow));
    const width = Math.min(rect.width, window.innerWidth - VIEWPORT_MARGIN * 2);
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN)
    );
    const top = openUpward
      ? Math.max(VIEWPORT_MARGIN, rect.top - MENU_OFFSET)
      : Math.min(window.innerHeight - VIEWPORT_MARGIN, rect.bottom + MENU_OFFSET);

    return { top, left, width, maxHeight, openUpward };
  }, [flatOptions.length, renderItems]);

  const findEnabledIndex = useCallback(
    (start: number, step: 1 | -1): number => {
      const len = flatOptions.length;
      if (len === 0) return -1;
      for (let i = 0; i < len; i += 1) {
        const idx = (start + i * step + len) % len;
        if (!flatOptions[idx].disabled) return idx;
      }
      return -1;
    },
    [flatOptions]
  );

  const resolveExternalLabel = useCallback((): { labelledBy?: string; label?: string } => {
    if (ariaLabelledBy || ariaLabel || typeof document === 'undefined') {
      return {};
    }
    const escapedId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(triggerId)
        : triggerId.replace(/["\\]/g, '\\$&');
    const labelEl = document.querySelector<HTMLLabelElement>(`label[for="${escapedId}"]`);
    if (!labelEl) return {};
    if (labelEl.id) {
      return { labelledBy: labelEl.id };
    }
    const text = labelEl.textContent?.trim();
    return text ? { label: text } : {};
  }, [ariaLabelledBy, ariaLabel, triggerId]);

  const openMenu = useCallback(
    (preferred: 'selected' | 'first' | 'last' = 'selected') => {
      if (disabled) return;
      const pos = computeMenuPosition();
      if (!pos) return;
      setFallbackListboxLabel(resolveExternalLabel());
      setMenuPos(pos);
      let nextIdx = -1;
      if (preferred === 'selected' && selectedIndex >= 0 && !flatOptions[selectedIndex]?.disabled) {
        nextIdx = selectedIndex;
      } else if (preferred === 'last') {
        nextIdx = findEnabledIndex(flatOptions.length - 1, -1);
      } else {
        nextIdx = findEnabledIndex(0, 1);
      }
      setHighlightedIndex(nextIdx);
      setIsOpen(true);
    },
    [
      disabled,
      computeMenuPosition,
      resolveExternalLabel,
      selectedIndex,
      flatOptions,
      findEnabledIndex,
    ]
  );

  const closeMenu = useCallback(() => {
    setIsOpen(false);
    setHighlightedIndex(-1);
  }, []);

  const commitIndex = useCallback(
    (idx: number) => {
      const opt = flatOptions[idx];
      if (!opt || opt.disabled) return;
      if (opt.value !== value) {
        onChange(opt.value);
      }
      closeMenu();
    },
    [flatOptions, value, onChange, closeMenu]
  );

  // Keep highlighted option visible when navigating via keyboard.
  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, highlightedIndex]);

  // Clear pending typeahead timer on unmount.
  useEffect(() => {
    const state = typeaheadRef.current;
    return () => {
      if (state.timer !== null) {
        window.clearTimeout(state.timer);
      }
    };
  }, []);

  // Outside click, capture-phase Escape (so ModalShell stays open), scroll & resize tracking.
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || listboxRef.current?.contains(target)) return;
      closeMenu();
    };

    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        triggerRef.current?.focus();
      }
    };

    const handleReposition = (event: Event) => {
      if (
        event.type === 'scroll' &&
        event.target instanceof Node &&
        listboxRef.current?.contains(event.target)
      ) {
        return;
      }
      const next = computeMenuPosition();
      if (!next) {
        closeMenu();
        return;
      }
      setMenuPos(next);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleCaptureKeyDown, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleCaptureKeyDown, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, closeMenu, computeMenuPosition]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const { key } = event;

    if (!isOpen) {
      if (key === 'ArrowDown') {
        event.preventDefault();
        openMenu('selected');
      } else if (key === 'ArrowUp') {
        event.preventDefault();
        openMenu(selectedIndex >= 0 ? 'selected' : 'last');
      } else if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        openMenu('selected');
      }
      return;
    }

    if (key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((prev) => findEnabledIndex(prev < 0 ? 0 : prev + 1, 1));
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((prev) =>
        findEnabledIndex(prev < 0 ? flatOptions.length - 1 : prev - 1, -1)
      );
    } else if (key === 'Home') {
      event.preventDefault();
      setHighlightedIndex(findEnabledIndex(0, 1));
    } else if (key === 'End') {
      event.preventDefault();
      setHighlightedIndex(findEnabledIndex(flatOptions.length - 1, -1));
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (highlightedIndex >= 0) {
        commitIndex(highlightedIndex);
      } else {
        closeMenu();
      }
    } else if (key === 'Tab') {
      closeMenu();
    } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const state = typeaheadRef.current;
      state.buffer += key.toLowerCase();
      if (state.timer !== null) {
        window.clearTimeout(state.timer);
      }
      state.timer = window.setTimeout(() => {
        state.buffer = '';
        state.timer = null;
      }, 500);

      const start = highlightedIndex >= 0 ? highlightedIndex + 1 : 0;
      const len = flatOptions.length;
      for (let i = 0; i < len; i += 1) {
        const idx = (start + i) % len;
        const opt = flatOptions[idx];
        if (!opt.disabled && opt.label.toLowerCase().startsWith(state.buffer)) {
          setHighlightedIndex(idx);
          break;
        }
      }
    }
  };

  const activeDescendant =
    isOpen && highlightedIndex >= 0 && flatOptions[highlightedIndex]
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  const listboxAriaLabelledBy =
    ariaLabelledBy ?? (!ariaLabel ? fallbackListboxLabel.labelledBy : undefined);
  const listboxAriaLabel = !listboxAriaLabelledBy
    ? (ariaLabel ?? fallbackListboxLabel.label)
    : undefined;

  const renderOption = (option: SelectOption, flatIndex: number) => {
    const isSelected = option.value === value;
    const isHighlighted = highlightedIndex === flatIndex;

    return (
      <div
        key={`${option.value}-${flatIndex}`}
        ref={(el) => {
          optionRefs.current[flatIndex] = el;
        }}
        id={`${listboxId}-opt-${flatIndex}`}
        role="option"
        aria-selected={isSelected}
        aria-disabled={option.disabled || undefined}
        onMouseDown={(e) => {
          // Keep DOM focus on trigger button inside ModalShell focus trap.
          e.preventDefault();
        }}
        onMouseEnter={() => {
          if (!option.disabled) setHighlightedIndex(flatIndex);
        }}
        onClick={() => {
          if (!option.disabled) commitIndex(flatIndex);
        }}
        className={`flex min-h-[38px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors ${
          option.disabled
            ? 'cursor-not-allowed opacity-50'
            : isSelected
              ? 'cursor-pointer bg-accent-soft font-medium text-accent'
              : isHighlighted
                ? 'cursor-pointer bg-subtle text-main'
                : 'cursor-pointer text-main'
        }`}
      >
        <span className="truncate">{option.label}</span>
        {isSelected ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
        ) : null}
      </div>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={activeDescendant}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        disabled={disabled}
        onClick={() => {
          if (isOpen) {
            closeMenu();
          } else {
            openMenu('selected');
          }
        }}
        onKeyDown={handleKeyDown}
        className={`input-editorial flex items-center justify-between gap-2 text-left ${
          isOpen ? 'border-accent' : ''
        } ${disabled ? 'opacity-60' : ''} ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate ${selectedOption ? 'text-main' : 'text-muted'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-accent' : 'text-muted'
          }`}
          aria-hidden="true"
        />
      </button>

      {isOpen && menuPos && (modalPortalContainer || typeof document !== 'undefined')
        ? createPortal(
            <div
              ref={listboxRef}
              id={listboxId}
              role="listbox"
              aria-labelledby={listboxAriaLabelledBy}
              aria-label={listboxAriaLabel}
              style={{
                top: menuPos.top,
                left: menuPos.left,
                width: menuPos.width,
                maxHeight: menuPos.maxHeight,
                transform: menuPos.openUpward ? 'translateY(-100%)' : undefined,
              }}
              className="fixed z-[60] overflow-y-auto rounded-[8px] border border-main bg-card py-1 text-main shadow-dialog"
            >
              {renderItems.map((item, idx) =>
                item.kind === 'option' ? (
                  renderOption(item.option, item.flatIndex)
                ) : (
                  <div key={`group-${item.label}-${idx}`} role="group" aria-label={item.label}>
                    <div
                      aria-hidden="true"
                      className={`select-none px-3 pt-2 pb-1 text-[11px] font-medium text-muted ${
                        item.isFirst ? '' : 'mt-1 border-t border-subtle'
                      }`}
                    >
                      {item.label}
                    </div>
                    {item.options.map(({ option, flatIndex }) => renderOption(option, flatIndex))}
                  </div>
                )
              )}
            </div>,
            modalPortalContainer ?? document.body
          )
        : null}
    </>
  );
}
