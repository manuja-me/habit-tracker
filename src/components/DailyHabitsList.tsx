'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, X } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus } from '../lib/types';
import { reorderHabitInSection, type ReorderDirection } from '../lib/utils/habit-reorder';
import { calculateHabitStats } from '../lib/utils/streaks';
import { calculateWeaningStatusMap } from '../lib/utils/tapering';
import { getHabitCategoryLabel } from '../lib/utils/categories';
import {
  getActiveHabitCategories,
  getDailyEmptyState,
  type HabitCategoryFilter,
  type HabitStatusFilter,
} from '../lib/utils/habit-filters';
import { MinimalHabitItem } from './MinimalHabitItem';
import type { FocusTarget } from './ui/focusManagement';

interface DailyHabitsListProps {
  habits: Habit[];
  displayedDailyHabits: Habit[];
  doHabits: Habit[];
  dontHabits: Habit[];
  statusFilter?: HabitStatusFilter;
  categoryFilter?: HabitCategoryFilter;
  onSelectStatusFilter?: (status: HabitStatusFilter) => void;
  onSelectCategoryFilter?: (category: HabitCategoryFilter) => void;
  onResetFilters?: () => void;
  logs: Record<string, HabitLog>;
  statsMap: Record<string, ReturnType<typeof calculateHabitStats>>;
  selectedDate: string;
  safeFocusedIndex: number;
  focusRequestId?: number;
  onFocusIndex?: (index: number) => void;
  onToggleHabit: (
    habitId: string,
    date: string,
    completed?: boolean,
    value?: number,
    status?: HabitLogStatus
  ) => void;
  onEditHabit: (habit: Habit) => void;
  onArchiveHabit: (habitId: string) => void;
  onDeleteHabit: (habitId: string) => void;
  onReorderHabits: (habits: Habit[]) => void;
  onOpenAddModal: (nature?: 'do' | 'dont') => void;
}

const STATUS_FILTER_OPTIONS: readonly { id: HabitStatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'completed', label: 'Completed' },
];

const CATEGORY_POPOVER_ID = 'daily-category-filter-popover';

const EMPTY_STATS = {
  currentStreak: 0,
  longestStreak: 0,
  totalCompletions: 0,
  completionRate30Days: 0,
  isCompletedToday: false,
  todayValue: 0,
};

export function DailyHabitsList({
  habits,
  displayedDailyHabits,
  doHabits,
  dontHabits,
  statusFilter = 'all',
  categoryFilter = 'all',
  onSelectStatusFilter,
  onSelectCategoryFilter,
  onResetFilters,
  logs,
  statsMap,
  selectedDate,
  safeFocusedIndex,
  focusRequestId = 0,
  onFocusIndex,
  onToggleHabit,
  onEditHabit,
  onArchiveHabit,
  onDeleteHabit,
  onReorderHabits,
  onOpenAddModal,
}: DailyHabitsListProps) {
  const draggedHabitIdRef = useRef<string | null>(null);
  const toggleButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const listContainerRef = useRef<HTMLDivElement>(null);
  const emptyStateActionRef = useRef<HTMLButtonElement>(null);
  const displayedHabitsRef = useRef<Habit[]>(displayedDailyHabits);
  const lastHandledFocusRequestIdRef = useRef<number>(0);
  const [isCategoryMenuOpen, setIsCategoryMenuOpen] = useState(false);
  const [reorderAnnouncement, setReorderAnnouncement] = useState('');
  const categoryContainerRef = useRef<HTMLDivElement>(null);
  const categoryTriggerRef = useRef<HTMLButtonElement>(null);
  const categoryMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    displayedHabitsRef.current = displayedDailyHabits;
  }, [displayedDailyHabits]);

  const getDeleteFocusFallback = useCallback((habitId: string): FocusTarget[] => {
    const list = displayedHabitsRef.current;
    const index = list.findIndex((item) => item.id === habitId);
    const nextHabitId = index >= 0 ? list[index + 1]?.id : undefined;
    const prevHabitId = index > 0 ? list[index - 1]?.id : undefined;

    return [
      () => (nextHabitId ? (toggleButtonRefs.current.get(nextHabitId) ?? null) : null),
      () => (prevHabitId ? (toggleButtonRefs.current.get(prevHabitId) ?? null) : null),
      emptyStateActionRef,
      listContainerRef,
    ];
  }, []);

  const closeCategoryMenu = useCallback((returnFocus = false) => {
    setIsCategoryMenuOpen(false);
    if (returnFocus) {
      categoryTriggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!isCategoryMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || categoryContainerRef.current?.contains(target)) return;
      closeCategoryMenu(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeCategoryMenu(true);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isCategoryMenuOpen, closeCategoryMenu]);

  useEffect(() => {
    if (!isCategoryMenuOpen) return;
    const selectedItem =
      categoryMenuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    const firstItem = categoryMenuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitemradio"], [role="menuitem"]'
    );
    (selectedItem ?? firstItem)?.focus();
  }, [isCategoryMenuOpen]);

  const handleCategoryMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Tab') {
        closeCategoryMenu(false);
        return;
      }

      const items = Array.from(
        categoryMenuRef.current?.querySelectorAll<HTMLButtonElement>(
          '[role="menuitemradio"], [role="menuitem"]'
        ) ?? []
      );
      if (items.length === 0) return;

      const currentIndex = items.findIndex((item) => item === document.activeElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        items[(currentIndex + 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        items[(currentIndex - 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        event.stopPropagation();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        event.stopPropagation();
        items[items.length - 1]?.focus();
      }
    },
    [closeCategoryMenu]
  );

  const registerToggleButton = useCallback((habitId: string, el: HTMLButtonElement | null) => {
    if (el) {
      toggleButtonRefs.current.set(habitId, el);
    } else {
      toggleButtonRefs.current.delete(habitId);
    }
  }, []);

  useEffect(() => {
    if (focusRequestId === 0 || focusRequestId === lastHandledFocusRequestIdRef.current) {
      return;
    }
    lastHandledFocusRequestIdRef.current = focusRequestId;
    const targetHabit = displayedDailyHabits[safeFocusedIndex];
    if (!targetHabit) return;
    toggleButtonRefs.current.get(targetHabit.id)?.focus();
  }, [focusRequestId, displayedDailyHabits, safeFocusedIndex]);

  const weaningStatusMap = useMemo(
    () => calculateWeaningStatusMap(dontHabits, logs),
    [dontHabits, logs]
  );

  const habitIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    displayedDailyHabits.forEach((h, index) => {
      map.set(h.id, index);
    });
    return map;
  }, [displayedDailyHabits]);

  const habitsById = useMemo(() => {
    const map = new Map<string, Habit>();
    habits.forEach((h) => {
      map.set(h.id, h);
    });
    return map;
  }, [habits]);

  const handleFocusRow = useCallback(
    (habitId: string) => {
      const idx = habitIndexMap.get(habitId);
      if (idx !== undefined) {
        onFocusIndex?.(idx);
      }
    },
    [habitIndexMap, onFocusIndex]
  );

  const handleDragStart = useCallback((habitId: string) => {
    draggedHabitIdRef.current = habitId;
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  }, []);

  const handleDrop = useCallback(
    (targetHabitId: string) => {
      const draggedHabitId = draggedHabitIdRef.current;
      if (!draggedHabitId || draggedHabitId === targetHabitId) return;

      const updated = [...habits];
      const fromIndex = updated.findIndex((h) => h.id === draggedHabitId);
      const toIndex = updated.findIndex((h) => h.id === targetHabitId);

      if (fromIndex !== -1 && toIndex !== -1) {
        const [movedItem] = updated.splice(fromIndex, 1);
        updated.splice(toIndex, 0, movedItem);
        onReorderHabits(updated);
      }
      draggedHabitIdRef.current = null;
    },
    [habits, onReorderHabits]
  );

  const handleDragEnd = useCallback(() => {
    draggedHabitIdRef.current = null;
  }, []);

  const handleMoveHabit = useCallback(
    (habitId: string, direction: ReorderDirection) => {
      const isQuitSection = dontHabits.some((h) => h.id === habitId);
      const sectionHabits = isQuitSection ? dontHabits : doHabits;
      const sectionLabel = isQuitSection ? 'Quit' : 'Build';
      const currentIndex = sectionHabits.findIndex((h) => h.id === habitId);
      if (currentIndex === -1) return;

      const updated = reorderHabitInSection(habits, sectionHabits, habitId, direction);
      if (!updated) return;

      const nextPosition = direction === 'up' ? currentIndex : currentIndex + 2;
      const movedHabit = sectionHabits[currentIndex];
      onReorderHabits(updated);
      setReorderAnnouncement(
        `Moved ${movedHabit.title} to position ${nextPosition} of ${sectionHabits.length} in ${sectionLabel}.`
      );
    },
    [habits, doHabits, dontHabits, onReorderHabits]
  );

  const activeCategories = useMemo(() => getActiveHabitCategories(habits), [habits]);

  const popoverCategories = useMemo(() => {
    if (
      categoryFilter !== 'all' &&
      !activeCategories.some((category) => category.id === categoryFilter)
    ) {
      return [
        ...activeCategories,
        { id: categoryFilter, label: getHabitCategoryLabel(categoryFilter) },
      ];
    }
    return activeCategories;
  }, [activeCategories, categoryFilter]);

  const isFirstRun = habits.length === 0;
  const activeCategoryLabel =
    categoryFilter !== 'all' ? getHabitCategoryLabel(categoryFilter) : null;

  const emptyStateData = getDailyEmptyState({
    totalHabitsCount: habits.length,
    statusFilter,
    categoryFilter,
  });

  const handleEmptyStateAction = () => {
    if (emptyStateData.isFilteredEmpty) {
      if (onResetFilters) {
        onResetFilters();
      } else {
        onSelectStatusFilter?.('all');
        onSelectCategoryFilter?.('all');
      }
      return;
    }
    onOpenAddModal('do');
  };

  const renderLedgerSection = (sectionHabits: Habit[], heading: string, headingId: string) => (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex items-baseline justify-between gap-2 px-0.5">
        <h2 id={headingId} className="font-serif text-lg font-medium tracking-[-0.01em] text-main">
          {heading}
        </h2>
        <span className="font-mono text-xs tabular-nums text-muted">{sectionHabits.length}</span>
      </div>

      <div
        role="list"
        className="divide-y divide-[var(--border-subtle)] border-t border-b border-main bg-card"
      >
        {sectionHabits.map((habit, sectionIndex) => {
          const globalIdx = habitIndexMap.get(habit.id);
          const replacementHabit =
            habit.nature === 'dont' && habit.replacement_habit_id
              ? (habitsById.get(habit.replacement_habit_id) ?? null)
              : null;
          const isReplacementCompleted = replacementHabit
            ? Boolean(logs[`${replacementHabit.id}_${selectedDate}`]?.completed)
            : false;

          return (
            <MinimalHabitItem
              key={habit.id}
              habit={habit}
              log={logs[`${habit.id}_${selectedDate}`]}
              stats={statsMap[habit.id] || EMPTY_STATS}
              weaningStatus={weaningStatusMap[habit.id]}
              replacementHabit={replacementHabit}
              isReplacementCompleted={isReplacementCompleted}
              dateStr={selectedDate}
              isFocused={globalIdx === safeFocusedIndex}
              isDraggable={true}
              canMoveUp={sectionIndex > 0}
              canMoveDown={sectionIndex < sectionHabits.length - 1}
              sectionIndex={sectionIndex}
              onRegisterToggleButton={registerToggleButton}
              onFocusRow={handleFocusRow}
              onMoveHabit={handleMoveHabit}
              onToggle={onToggleHabit}
              onEdit={onEditHabit}
              onArchive={onArchiveHabit}
              onDelete={onDeleteHabit}
              getDeleteFocusFallback={getDeleteFocusFallback}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onDragEnd={handleDragEnd}
            />
          );
        })}
      </div>
    </section>
  );

  return (
    <div
      ref={listContainerRef}
      tabIndex={-1}
      className="xl:col-span-7 space-y-5 focus:outline-none"
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {reorderAnnouncement}
      </div>

      {/* Single-line Composable Filter Bar (hidden when zero habits exist) */}
      {!isFirstRun && (
        <div className="flex items-center justify-between gap-2 border-b border-subtle pb-1">
          <div
            role="group"
            aria-label="Filter habits by status"
            className="flex items-center gap-0.5 sm:gap-1 min-w-0"
          >
            {STATUS_FILTER_OPTIONS.map((option) => {
              const active = statusFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectStatusFilter?.(option.id)}
                  className={`relative min-h-[44px] min-w-[44px] px-2 sm:px-3 text-[13px] sm:text-sm font-sans font-medium whitespace-nowrap transition-colors touch-manipulation -mb-[5px] border-b-2 ${
                    active
                      ? 'text-accent border-accent'
                      : 'text-sub hover:text-main border-transparent'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div ref={categoryContainerRef} className="relative">
              <button
                ref={categoryTriggerRef}
                type="button"
                aria-haspopup="menu"
                aria-expanded={isCategoryMenuOpen}
                aria-controls={isCategoryMenuOpen ? CATEGORY_POPOVER_ID : undefined}
                aria-label={
                  activeCategoryLabel
                    ? `Category: ${activeCategoryLabel}. Change category filter`
                    : 'Filter habits by category'
                }
                onClick={() => setIsCategoryMenuOpen((open) => !open)}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-full border px-2.5 sm:px-3 text-xs font-medium whitespace-nowrap transition-colors touch-manipulation ${
                  activeCategoryLabel
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-control bg-card text-sub hover:border-strong hover:text-main'
                }`}
              >
                {activeCategoryLabel ? (
                  <>
                    <span className="hidden sm:inline">Category: </span>
                    <span className="max-w-[78px] sm:max-w-none truncate">
                      {activeCategoryLabel}
                    </span>
                  </>
                ) : (
                  <span>Category</span>
                )}
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    isCategoryMenuOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {isCategoryMenuOpen && (
                <div
                  ref={categoryMenuRef}
                  id={CATEGORY_POPOVER_ID}
                  role="menu"
                  aria-label="Filter habits by category"
                  onKeyDown={handleCategoryMenuKeyDown}
                  className="absolute right-0 top-12 z-30 w-52 rounded-[12px] border border-main bg-card py-1 shadow-dialog dialog-panel-in"
                >
                  {popoverCategories.map((category) => {
                    const isSelected = categoryFilter === category.id;
                    return (
                      <button
                        key={category.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        onClick={() => {
                          onSelectCategoryFilter?.(isSelected ? 'all' : category.id);
                          closeCategoryMenu(true);
                        }}
                        className={`flex w-full min-h-[44px] items-center justify-between gap-2 px-3.5 text-left text-sm transition-colors touch-manipulation ${
                          isSelected
                            ? 'bg-accent-soft font-medium text-accent'
                            : 'text-main hover:bg-subtle'
                        }`}
                      >
                        <span className="truncate">{category.label}</span>
                        {isSelected && <Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
                      </button>
                    );
                  })}

                  {categoryFilter !== 'all' && (
                    <>
                      <div role="separator" className="my-1 border-t border-subtle" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSelectCategoryFilter?.('all');
                          closeCategoryMenu(true);
                        }}
                        className="flex w-full min-h-[44px] items-center justify-between gap-2 px-3.5 text-left text-sm font-medium text-accent hover:bg-subtle transition-colors touch-manipulation"
                      >
                        <span>Clear</span>
                        <X className="w-4 h-4 shrink-0" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <span className="font-mono text-[11px] sm:text-xs tabular-nums text-muted whitespace-nowrap">
              {displayedDailyHabits.length} {displayedDailyHabits.length === 1 ? 'habit' : 'habits'}
            </span>
          </div>
        </div>
      )}

      {/* Empty States or Editorial Ledger */}
      {displayedDailyHabits.length === 0 ? (
        <div className="border-t border-b border-main bg-card px-6 py-12 text-center">
          <h2 className="font-serif text-xl font-medium text-main">{emptyStateData.title}</h2>
          <p className="mt-2 text-sm text-sub max-w-sm mx-auto leading-relaxed">
            {emptyStateData.body}
          </p>
          <div className="mt-5">
            <button
              ref={emptyStateActionRef}
              type="button"
              onClick={handleEmptyStateAction}
              className={
                emptyStateData.primary ? 'btn-primary min-h-[44px]' : 'btn-secondary min-h-[44px]'
              }
            >
              {!emptyStateData.isFilteredEmpty && <Plus className="w-4 h-4" aria-hidden="true" />}
              <span>{emptyStateData.actionLabel}</span>
            </button>
          </div>
        </div>
      ) : (
        <div data-habit-list-container="true" className="space-y-7">
          {doHabits.length > 0 && renderLedgerSection(doHabits, 'Build', 'habits-section-build')}

          {dontHabits.length > 0 && renderLedgerSection(dontHabits, 'Quit', 'habits-section-quit')}
        </div>
      )}
    </div>
  );
}
