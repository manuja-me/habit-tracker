'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Search, X } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus, HabitTimeOfDay } from '../lib/types';
import { reorderHabitInSection, type ReorderDirection } from '../lib/utils/habit-reorder';
import { calculateHabitStats, isDaySuccessful } from '../lib/utils/streaks';
import { calculateWeaningStatusMap } from '../lib/utils/tapering';
import { getHabitCategoryLabel, HABIT_CATEGORIES, isHabitCategory } from '../lib/utils/categories';
import {
  groupBuildHabitsByTimeOfDay,
  hasNonDefaultTimeOfDay,
  normalizeHabitTimeOfDay,
  type CollapsedSectionsMap,
  type HabitCategoryFilter,
  type HabitFilterStatus,
} from '../lib/utils/time-of-day';
import { MinimalHabitItem } from './MinimalHabitItem';
import type { FocusTarget } from './ui/focusManagement';

interface DailyHabitsListProps {
  habits: Habit[];
  displayedDailyHabits: Habit[];
  navigableDailyHabits?: Habit[];
  doHabits: Habit[];
  dontHabits: Habit[];
  filterStatus?: HabitFilterStatus;
  onSelectFilterStatus?: (status: HabitFilterStatus) => void;
  filterCategory: HabitCategoryFilter | string;
  onSelectFilterCategory: (category: HabitCategoryFilter) => void;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  onResetFilters?: () => void;
  collapsedSections?: CollapsedSectionsMap;
  onToggleSection?: (section: HabitTimeOfDay) => void;
  onChangeHabitTimeOfDay?: (habitId: string, timeOfDay: HabitTimeOfDay) => void;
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

const STATUS_FILTER_OPTIONS: readonly { id: HabitFilterStatus; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'completed', label: 'Completed' },
];

const EMPTY_COLLAPSED_SECTIONS: CollapsedSectionsMap = {};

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
  navigableDailyHabits,
  doHabits,
  dontHabits,
  filterStatus = 'all',
  onSelectFilterStatus,
  filterCategory,
  onSelectFilterCategory,
  searchQuery = '',
  onSearchQueryChange,
  onResetFilters,
  collapsedSections = EMPTY_COLLAPSED_SECTIONS,
  onToggleSection,
  onChangeHabitTimeOfDay,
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
  const [reorderAnnouncement, setReorderAnnouncement] = useState('');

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

  const effectiveNavigableHabits = navigableDailyHabits ?? displayedDailyHabits;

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
    const targetHabit = effectiveNavigableHabits[safeFocusedIndex];
    if (!targetHabit) return;
    toggleButtonRefs.current.get(targetHabit.id)?.focus();
  }, [focusRequestId, effectiveNavigableHabits, safeFocusedIndex]);

  const weaningStatusMap = useMemo(
    () => calculateWeaningStatusMap(dontHabits, logs),
    [dontHabits, logs]
  );

  const habitIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    effectiveNavigableHabits.forEach((h, index) => {
      map.set(h.id, index);
    });
    return map;
  }, [effectiveNavigableHabits]);

  const habitsById = useMemo(() => {
    const map = new Map<string, Habit>();
    habits.forEach((h) => {
      map.set(h.id, h);
    });
    return map;
  }, [habits]);

  const useTimeOfDaySections = useMemo(() => hasNonDefaultTimeOfDay(doHabits), [doHabits]);

  const buildSections = useMemo(() => {
    if (!useTimeOfDaySections) return [];
    return groupBuildHabitsByTimeOfDay(doHabits);
  }, [useTimeOfDaySections, doHabits]);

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
        const targetItem = habits[toIndex];
        updated.splice(toIndex, 0, movedItem);
        onReorderHabits(updated);

        if (
          movedItem.nature !== 'dont' &&
          targetItem &&
          targetItem.nature !== 'dont' &&
          normalizeHabitTimeOfDay(movedItem.time_of_day) !==
            normalizeHabitTimeOfDay(targetItem.time_of_day)
        ) {
          onChangeHabitTimeOfDay?.(movedItem.id, normalizeHabitTimeOfDay(targetItem.time_of_day));
        }
      }
      draggedHabitIdRef.current = null;
    },
    [habits, onReorderHabits, onChangeHabitTimeOfDay]
  );

  const handleDragEnd = useCallback(() => {
    draggedHabitIdRef.current = null;
  }, []);

  const handleReset = useCallback(() => {
    if (onResetFilters) {
      onResetFilters();
      return;
    }
    onSelectFilterStatus?.('all');
    onSelectFilterCategory('all');
    onSearchQueryChange?.('');
  }, [onResetFilters, onSelectFilterStatus, onSelectFilterCategory, onSearchQueryChange]);

  const handleMoveHabit = useCallback(
    (habitId: string, direction: ReorderDirection) => {
      const isQuitSection = dontHabits.some((h) => h.id === habitId);
      let sectionHabits: Habit[];
      let sectionLabel: string;

      if (isQuitSection) {
        sectionHabits = dontHabits;
        sectionLabel = 'Quit';
      } else if (useTimeOfDaySections) {
        const matchedSection = buildSections.find((section) =>
          section.habits.some((h) => h.id === habitId)
        );
        if (!matchedSection) return;
        sectionHabits = matchedSection.habits;
        sectionLabel = matchedSection.label;
      } else {
        sectionHabits = doHabits;
        sectionLabel = 'Build';
      }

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
    [habits, doHabits, dontHabits, useTimeOfDaySections, buildSections, onReorderHabits]
  );

  const isFirstRun = habits.length === 0;
  const trimmedSearch = searchQuery.trim();
  const isCategoryFilter = isHabitCategory(filterCategory);
  const activeCategoryLabel = isCategoryFilter ? getHabitCategoryLabel(filterCategory) : null;
  const hasActiveFilters =
    filterStatus !== 'all' || filterCategory !== 'all' || trimmedSearch.length > 0;
  const isFilteredEmpty = !isFirstRun && hasActiveFilters;

  const emptyState = isFirstRun
    ? {
        title: 'No habits yet',
        body: 'Add a daily routine to build or a habit you want to quit to start today’s ledger.',
        actionLabel: 'Add habit',
        onAction: () => onOpenAddModal('do'),
        primary: true,
      }
    : isFilteredEmpty
      ? {
          title: trimmedSearch
            ? `No habits match “${trimmedSearch}”`
            : filterStatus === 'completed' && activeCategoryLabel
              ? `No completed ${activeCategoryLabel.toLowerCase()} habits`
              : filterStatus === 'pending' && activeCategoryLabel
                ? `No pending ${activeCategoryLabel.toLowerCase()} habits`
                : filterStatus === 'completed'
                  ? 'No completed habits'
                  : filterStatus === 'pending'
                    ? 'Nothing pending'
                    : activeCategoryLabel
                      ? `No ${activeCategoryLabel.toLowerCase()} habits due`
                      : 'No matching habits',
          body: trimmedSearch
            ? 'Try a different search term or reset your active filters.'
            : 'No due habits match your active status and category filters for this date.',
          actionLabel: 'Reset filters',
          onAction: handleReset,
          primary: false,
        }
      : {
          title: 'Nothing scheduled for today',
          body: 'Your existing habits are scheduled for other days of the week.',
          actionLabel: 'Add habit',
          onAction: () => onOpenAddModal('do'),
          primary: false,
        };

  const renderHabitRows = (sectionHabits: Habit[]) => (
    <div
      role="list"
      className="divide-y divide-[var(--border-subtle)] rounded-[12px] border border-main bg-card overflow-hidden"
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
  );

  const countCompletedInSection = (sectionHabits: Habit[]) => {
    let completed = 0;
    for (const habit of sectionHabits) {
      if (isDaySuccessful(habit, selectedDate, logs)) {
        completed++;
      }
    }
    return completed;
  };

  const renderStaticLedgerSection = (
    sectionHabits: Habit[],
    heading: string,
    headingId: string
  ) => {
    const completedInSection = countCompletedInSection(sectionHabits);
    return (
      <section aria-labelledby={headingId} className="space-y-2">
        <div className="flex items-baseline justify-between gap-2 px-0.5">
          <h2
            id={headingId}
            className="font-serif text-lg font-medium tracking-[-0.01em] text-main"
          >
            {heading}
          </h2>
          <span className="font-mono text-xs tabular-nums text-muted">
            {completedInSection}/{sectionHabits.length}
          </span>
        </div>

        {renderHabitRows(sectionHabits)}
      </section>
    );
  };

  const renderCollapsibleTimeOfDaySection = (
    sectionId: HabitTimeOfDay,
    sectionHabits: Habit[],
    heading: string
  ) => {
    const headingId = `habits-section-${sectionId}`;
    const panelId = `habits-panel-${sectionId}`;
    const isCollapsed = Boolean(collapsedSections[sectionId]);
    const completedInSection = countCompletedInSection(sectionHabits);

    return (
      <section key={sectionId} aria-labelledby={headingId} className="space-y-2">
        <h2 id={headingId} className="m-0">
          <button
            type="button"
            aria-expanded={!isCollapsed}
            aria-controls={panelId}
            onClick={() => onToggleSection?.(sectionId)}
            className="group flex w-full min-h-[44px] sm:min-h-[36px] items-center justify-between gap-2 rounded-[8px] px-1 py-1 text-left transition-colors hover:bg-subtle/40"
          >
            <span className="flex items-center gap-1.5">
              {isCollapsed ? (
                <ChevronRight
                  className="h-4 w-4 text-muted transition-colors group-hover:text-main"
                  aria-hidden="true"
                />
              ) : (
                <ChevronDown
                  className="h-4 w-4 text-muted transition-colors group-hover:text-main"
                  aria-hidden="true"
                />
              )}
              <span className="font-serif text-lg font-medium tracking-[-0.01em] text-main">
                {heading}
              </span>
            </span>
            <span className="font-mono text-xs tabular-nums text-muted">
              {completedInSection}/{sectionHabits.length}
            </span>
          </button>
        </h2>

        {!isCollapsed && <div id={panelId}>{renderHabitRows(sectionHabits)}</div>}
      </section>
    );
  };

  return (
    <div
      ref={listContainerRef}
      tabIndex={-1}
      className="xl:col-span-7 space-y-5 focus:outline-none"
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {reorderAnnouncement}
      </div>
      {/* Filter Controls, Search & Count */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle pb-2">
          <div
            role="group"
            aria-label="Filter habits by status"
            className="flex items-center gap-1"
          >
            {STATUS_FILTER_OPTIONS.map((option) => {
              const active = filterStatus === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectFilterStatus?.(option.id)}
                  className={`relative min-h-[44px] sm:min-h-[38px] px-3 text-sm font-sans font-medium rounded-t-[6px] transition-colors ${
                    active
                      ? 'text-accent bg-subtle/60 border-b-2 border-accent'
                      : 'text-sub hover:text-main hover:bg-subtle/40 border-b-2 border-transparent'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-1 sm:flex-initial items-center justify-end gap-3 min-w-[200px]">
            <div className="relative flex-1 sm:flex-initial sm:w-52">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange?.(e.target.value)}
                placeholder="Search habits..."
                aria-label="Search habits"
                className="w-full min-h-[44px] sm:min-h-[36px] rounded-[8px] border border-main bg-input pl-8 pr-11 sm:pr-9 text-sm font-sans text-main placeholder:text-muted transition-colors focus:border-accent focus:outline-none"
              />
              {searchQuery.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => onSearchQueryChange?.('')}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 flex min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] items-center justify-center rounded-[6px] text-muted hover:text-main transition-colors"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <span className="shrink-0 font-mono text-xs tabular-nums text-muted pr-0.5">
              {displayedDailyHabits.length} {displayedDailyHabits.length === 1 ? 'habit' : 'habits'}
            </span>
          </div>
        </div>

        <div
          role="group"
          aria-label="Filter habits by category"
          className="flex flex-wrap items-center gap-1.5"
        >
          {HABIT_CATEGORIES.map((category) => {
            const active = filterCategory === category.id;
            return (
              <button
                key={category.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectFilterCategory(active ? 'all' : category.id)}
                className={`min-h-[44px] sm:min-h-[32px] rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                  active
                    ? 'border-accent bg-accent text-[var(--accent-fg)]'
                    : 'border-control bg-card text-sub hover:border-strong hover:text-main'
                }`}
              >
                {category.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty States or Editorial Ledger */}
      {displayedDailyHabits.length === 0 ? (
        <div className="rounded-[12px] border border-main bg-card px-6 py-12 text-center">
          <h2 className="font-serif text-xl font-medium text-main">{emptyState.title}</h2>
          <p className="mt-2 text-sm text-sub max-w-sm mx-auto leading-relaxed">
            {emptyState.body}
          </p>
          <div className="mt-5">
            <button
              ref={emptyStateActionRef}
              type="button"
              onClick={emptyState.onAction}
              className={
                emptyState.primary ? 'btn-primary min-h-[44px]' : 'btn-secondary min-h-[44px]'
              }
            >
              {!isFilteredEmpty && <Plus className="w-4 h-4" aria-hidden="true" />}
              <span>{emptyState.actionLabel}</span>
            </button>
          </div>
        </div>
      ) : (
        <div data-habit-list-container="true" className="space-y-6">
          {doHabits.length > 0 &&
            (useTimeOfDaySections
              ? buildSections.map((section) =>
                  renderCollapsibleTimeOfDaySection(section.id, section.habits, section.label)
                )
              : renderStaticLedgerSection(doHabits, 'Build', 'habits-section-build'))}

          {dontHabits.length > 0 &&
            renderStaticLedgerSection(dontHabits, 'Quit', 'habits-section-quit')}
        </div>
      )}
    </div>
  );
}
