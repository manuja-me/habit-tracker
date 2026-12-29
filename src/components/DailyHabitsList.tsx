'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus } from '../lib/types';
import { reorderHabitInSection, type ReorderDirection } from '../lib/utils/habit-reorder';
import { calculateHabitStats } from '../lib/utils/streaks';
import { calculateWeaningStatusMap } from '../lib/utils/tapering';
import { getHabitCategoryLabel, HABIT_CATEGORIES, isHabitCategory } from '../lib/utils/categories';
import { MinimalHabitItem } from './MinimalHabitItem';
import type { FocusTarget } from './ui/focusManagement';

interface DailyHabitsListProps {
  habits: Habit[];
  displayedDailyHabits: Habit[];
  doHabits: Habit[];
  dontHabits: Habit[];
  filterCategory: string;
  onSelectFilterCategory: (category: string) => void;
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
  archivedHabits?: Habit[];
  onRestoreHabit?: (habitId: string) => void;
  onOpenImportModal?: () => void;
}

const FILTER_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'completed', label: 'Completed' },
] as const;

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
  filterCategory,
  onSelectFilterCategory,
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
  archivedHabits = [],
  onRestoreHabit,
  onOpenImportModal,
}: DailyHabitsListProps) {
  const draggedHabitIdRef = useRef<string | null>(null);
  const toggleButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const listContainerRef = useRef<HTMLDivElement>(null);
  const emptyStateActionRef = useRef<HTMLButtonElement>(null);
  const displayedHabitsRef = useRef<Habit[]>(displayedDailyHabits);
  const lastHandledFocusRequestIdRef = useRef<number>(0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reorderAnnouncement, setReorderAnnouncement] = useState('');

  useEffect(() => {
    if (filterCategory === 'archived' && archivedHabits.length === 0) {
      onSelectFilterCategory('all');
    }
  }, [filterCategory, archivedHabits.length, onSelectFilterCategory]);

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

  const isArchivedFilter = filterCategory === 'archived';
  const isFirstRun = habits.length === 0 && !isArchivedFilter;
  const isCategoryFilter = isHabitCategory(filterCategory);
  const activeCategoryLabel = isCategoryFilter ? getHabitCategoryLabel(filterCategory) : null;
  const isFilteredEmpty = !isFirstRun && filterCategory !== 'all';

  const emptyState = isFirstRun
    ? {
        title: 'No habits yet',
        body: 'Add a daily routine to build or a habit you want to quit to start today’s ledger.',
        actionLabel: 'Add habit',
        onAction: () => onOpenAddModal('do'),
        primary: true,
      }
    : filterCategory === 'completed'
      ? {
          title: 'No completed habits',
          body: 'Nothing scheduled for this date is marked complete yet.',
          actionLabel: 'Show all habits',
          onAction: () => onSelectFilterCategory('all'),
          primary: false,
        }
      : filterCategory === 'pending'
        ? {
            title: 'Nothing pending',
            body: 'All habits scheduled for this date are already complete.',
            actionLabel: 'Show all habits',
            onAction: () => onSelectFilterCategory('all'),
            primary: false,
          }
        : activeCategoryLabel
          ? {
              title: `No ${activeCategoryLabel.toLowerCase()} habits due`,
              body: `No ${activeCategoryLabel.toLowerCase()} habits are scheduled for this date.`,
              actionLabel: 'Show all habits',
              onAction: () => onSelectFilterCategory('all'),
              primary: false,
            }
          : {
              title: 'Nothing scheduled for today',
              body: 'Your existing habits are scheduled for other days of the week.',
              actionLabel: 'Add habit',
              onAction: () => onOpenAddModal('do'),
              primary: false,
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
      {/* Filter Controls & Count */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle pb-1">
          <div
            role="group"
            aria-label="Filter habits by status"
            className="flex items-center gap-1"
          >
            {FILTER_OPTIONS.map((option) => {
              const active = filterCategory === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectFilterCategory(option.id)}
                  className={`relative min-h-[44px] sm:min-h-[38px] px-3 text-sm font-sans font-medium rounded-t-[6px] transition-colors ${
                    active
                      ? 'text-main bg-subtle/60 border-b-2 border-accent'
                      : 'text-sub hover:text-main hover:bg-subtle/40 border-b-2 border-transparent'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
            {archivedHabits.length > 0 ? (
              <button
                type="button"
                aria-pressed={isArchivedFilter}
                onClick={() => onSelectFilterCategory('archived')}
                className={`relative inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3 text-sm font-sans font-medium rounded-t-[6px] transition-colors ${
                  isArchivedFilter
                    ? 'text-main bg-subtle/60 border-b-2 border-accent'
                    : 'text-sub hover:text-main hover:bg-subtle/40 border-b-2 border-transparent'
                }`}
              >
                <span>Archived</span>
                <span className="font-mono text-xs tabular-nums text-muted">
                  {archivedHabits.length}
                </span>
              </button>
            ) : null}
          </div>

          <span className="font-mono text-xs tabular-nums text-muted pr-1">
            {isArchivedFilter
              ? `${archivedHabits.length} ${archivedHabits.length === 1 ? 'archived habit' : 'archived habits'}`
              : `${displayedDailyHabits.length} ${displayedDailyHabits.length === 1 ? 'habit' : 'habits'}`}
          </span>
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

      {/* Archived View, Empty States, or Editorial Ledger */}
      {isArchivedFilter && archivedHabits.length > 0 ? (
        <section aria-labelledby="habits-section-archived" className="space-y-2">
          <div className="flex items-baseline justify-between gap-2 px-0.5">
            <h2
              id="habits-section-archived"
              className="font-serif text-lg font-medium tracking-[-0.01em] text-main"
            >
              Archived
            </h2>
            <span className="font-mono text-xs tabular-nums text-muted">
              {archivedHabits.length}
            </span>
          </div>

          <div
            role="list"
            className="divide-y divide-[var(--border-subtle)] border-t border-b border-main bg-card"
          >
            {archivedHabits.map((habit) => {
              const isConfirming = confirmDeleteId === habit.id;
              const natureLabel = habit.nature === 'dont' ? 'Quit' : 'Build';
              return (
                <div
                  key={habit.id}
                  role="listitem"
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-main">{habit.title}</div>
                    <div className="text-xs capitalize text-sub">
                      {natureLabel} · {habit.category}
                    </div>
                  </div>

                  {isConfirming ? (
                    <div className="flex items-center gap-1.5 rounded-[8px] border border-[var(--destructive)]/40 bg-destructive-soft px-2.5 py-1">
                      <span className="text-xs font-medium text-destructive">Delete?</span>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteHabit(habit.id);
                          setConfirmDeleteId(null);
                        }}
                        className="min-h-[44px] rounded-[6px] bg-destructive px-3 text-xs font-medium text-[var(--destructive-fg)] transition-opacity hover:opacity-90"
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[44px] rounded-[6px] px-3 text-xs font-medium text-sub transition-colors hover:bg-subtle hover:text-main"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onRestoreHabit ? (
                        <button
                          type="button"
                          onClick={() => onRestoreHabit(habit.id)}
                          aria-label={`Restore ${habit.title}`}
                          className="btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Restore</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(habit.id)}
                        aria-label={`Delete ${habit.title}`}
                        title={`Delete ${habit.title}`}
                        className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-destructive-soft hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : displayedDailyHabits.length === 0 ? (
        <div className="border-t border-b border-main bg-card px-6 py-12 text-center">
          <h2 className="font-serif text-xl font-medium text-main">{emptyState.title}</h2>
          <p className="mt-2 text-sm text-sub max-w-sm mx-auto leading-relaxed">
            {emptyState.body}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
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
            {isFirstRun && onOpenImportModal ? (
              <button
                type="button"
                onClick={onOpenImportModal}
                className="btn-secondary min-h-[44px]"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Import data</span>
              </button>
            ) : null}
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
