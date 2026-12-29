'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus } from '../lib/types';
import { calculateHabitStats } from '../lib/utils/streaks';
import { calculateWeaningStatusMap } from '../lib/utils/tapering';
import { getHabitCategoryLabel, HABIT_CATEGORIES, isHabitCategory } from '../lib/utils/categories';
import {
  getHabitSection,
  moveHabitToTargetInSection,
  type HabitSection,
} from '../lib/utils/habit-reorder';
import { MinimalHabitItem } from './MinimalHabitItem';

export interface ReorderAnnouncement {
  ts: number;
  text: string;
}

interface DragSession {
  habitId: string;
  section: HabitSection;
  pointerId: number;
  captureTarget: HTMLButtonElement;
  overHabitId: string | null;
}

interface DragState {
  draggedHabitId: string;
  overHabitId: string | null;
  dropPosition: 'before' | 'after' | null;
}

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
  reorderAnnouncement?: ReorderAnnouncement | null;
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
  reorderAnnouncement = null,
  onFocusIndex,
  onToggleHabit,
  onEditHabit,
  onArchiveHabit,
  onDeleteHabit,
  onReorderHabits,
  onOpenAddModal,
}: DailyHabitsListProps) {
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [pointerAnnouncement, setPointerAnnouncement] = useState<ReorderAnnouncement | null>(null);
  const toggleButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const lastHandledFocusRequestIdRef = useRef<number>(0);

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
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (
      activeEl instanceof HTMLElement &&
      activeEl.closest('[data-habit-id]')?.getAttribute('data-habit-id') === targetHabit.id
    ) {
      return;
    }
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

  const cancelActiveDrag = useCallback((announce: boolean) => {
    const session = dragSessionRef.current;
    if (!session) return;
    try {
      if (session.captureTarget.hasPointerCapture?.(session.pointerId)) {
        session.captureTarget.releasePointerCapture(session.pointerId);
      }
    } catch {
      // Ignore release errors on detached or synthetic pointer targets
    }
    dragSessionRef.current = null;
    setDragState(null);
    if (announce) {
      setPointerAnnouncement({ ts: Date.now(), text: 'Reordering cancelled.' });
    }
  }, []);

  useEffect(() => {
    if (!dragState) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelActiveDrag(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dragState, cancelActiveDrag]);

  const handleReorderPointerDown = useCallback(
    (habitId: string, e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const habit = habitsById.get(habitId);
      if (!habit) return;

      const section = getHabitSection(habit);
      const sectionHabits = section === 'dont' ? dontHabits : doHabits;
      if (sectionHabits.length <= 1) return;

      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures in synthetic test environments
      }

      dragSessionRef.current = {
        habitId,
        section,
        pointerId: e.pointerId,
        captureTarget: e.currentTarget,
        overHabitId: null,
      };
      setDragState({
        draggedHabitId: habitId,
        overHabitId: null,
        dropPosition: null,
      });
      handleFocusRow(habitId);
    },
    [doHabits, dontHabits, habitsById, handleFocusRow]
  );

  const handleReorderPointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      const sectionList = listContainerRef.current?.querySelector<HTMLElement>(
        `[data-habit-section-list="${session.section}"]`
      );
      if (!sectionList) return;

      const listRect = sectionList.getBoundingClientRect();
      if (e.clientY < listRect.top || e.clientY > listRect.bottom) {
        if (session.overHabitId !== null) {
          session.overHabitId = null;
          setDragState((prev) =>
            prev ? { ...prev, overHabitId: null, dropPosition: null } : null
          );
        }
        return;
      }

      const rowElements = sectionList.querySelectorAll<HTMLElement>('[data-habit-id]');
      let targetHabitId: string | null = null;
      let closestDistance = Number.POSITIVE_INFINITY;

      for (const rowEl of rowElements) {
        const rect = rowEl.getBoundingClientRect();
        const rowId = rowEl.getAttribute('data-habit-id');
        if (!rowId) continue;
        if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
          targetHabitId = rowId;
          break;
        }
        const midY = (rect.top + rect.bottom) / 2;
        const distance = Math.abs(e.clientY - midY);
        if (distance < closestDistance) {
          closestDistance = distance;
          targetHabitId = rowId;
        }
      }

      if (!targetHabitId || targetHabitId === session.habitId) {
        if (session.overHabitId !== null) {
          session.overHabitId = null;
          setDragState((prev) =>
            prev ? { ...prev, overHabitId: null, dropPosition: null } : null
          );
        }
        return;
      }

      const sectionHabits = session.section === 'dont' ? dontHabits : doHabits;
      const fromSectionIndex = sectionHabits.findIndex((h) => h.id === session.habitId);
      const toSectionIndex = sectionHabits.findIndex((h) => h.id === targetHabitId);
      if (fromSectionIndex === -1 || toSectionIndex === -1) return;

      const nextDropPosition: 'before' | 'after' =
        toSectionIndex < fromSectionIndex ? 'before' : 'after';

      if (session.overHabitId !== targetHabitId) {
        session.overHabitId = targetHabitId;
        setDragState((prev) =>
          prev
            ? {
                ...prev,
                overHabitId: targetHabitId,
                dropPosition: nextDropPosition,
              }
            : null
        );
      }
    },
    [doHabits, dontHabits]
  );

  const handleReorderPointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      try {
        if (session.captureTarget.hasPointerCapture?.(session.pointerId)) {
          session.captureTarget.releasePointerCapture(session.pointerId);
        }
      } catch {
        // Ignore release errors on detached or synthetic pointer targets
      }

      const { habitId: draggedId, overHabitId: targetId, section } = session;
      dragSessionRef.current = null;
      setDragState(null);

      if (!targetId || targetId === draggedId) return;

      const sectionHabits = section === 'dont' ? dontHabits : doHabits;
      const result = moveHabitToTargetInSection(habits, sectionHabits, draggedId, targetId);
      if (!result.moved) return;

      onReorderHabits(result.habits);
      const nextGlobalIndex =
        section === 'dont' ? doHabits.length + result.toSectionIndex : result.toSectionIndex;
      onFocusIndex?.(nextGlobalIndex);

      const movedHabit = habitsById.get(draggedId);
      if (movedHabit) {
        const sectionLabel = section === 'dont' ? 'Quit' : 'Build';
        setPointerAnnouncement({
          ts: Date.now(),
          text: `Moved ${movedHabit.title} to position ${result.toSectionIndex + 1} of ${result.sectionTotal} in ${sectionLabel}.`,
        });
      }
    },
    [doHabits, dontHabits, habits, habitsById, onFocusIndex, onReorderHabits]
  );

  const handleReorderPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;
      cancelActiveDrag(true);
    },
    [cancelActiveDrag]
  );

  const activeAnnouncement =
    (pointerAnnouncement?.ts ?? 0) >= (reorderAnnouncement?.ts ?? 0)
      ? (pointerAnnouncement?.text ?? '')
      : (reorderAnnouncement?.text ?? '');

  const isFirstRun = habits.length === 0;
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

  const renderLedgerSection = (
    sectionHabits: Habit[],
    heading: string,
    headingId: string,
    section: HabitSection
  ) => (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex items-baseline justify-between gap-2 px-0.5">
        <h2 id={headingId} className="font-serif text-lg font-medium tracking-[-0.01em] text-main">
          {heading}
        </h2>
        <span className="font-mono text-xs tabular-nums text-muted">{sectionHabits.length}</span>
      </div>

      <div
        role="list"
        data-habit-section-list={section}
        className="divide-y divide-[var(--border-subtle)] border-t border-b border-main bg-card"
      >
        {sectionHabits.map((habit) => {
          const globalIdx = habitIndexMap.get(habit.id);
          const replacementHabit =
            habit.nature === 'dont' && habit.replacement_habit_id
              ? (habitsById.get(habit.replacement_habit_id) ?? null)
              : null;
          const isReplacementCompleted = replacementHabit
            ? Boolean(logs[`${replacementHabit.id}_${selectedDate}`]?.completed)
            : false;
          const isDragging = dragState?.draggedHabitId === habit.id;
          const dropPosition = dragState?.overHabitId === habit.id ? dragState.dropPosition : null;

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
              isDragging={isDragging}
              dropPosition={dropPosition}
              onRegisterToggleButton={registerToggleButton}
              onFocusRow={handleFocusRow}
              onToggle={onToggleHabit}
              onEdit={onEditHabit}
              onArchive={onArchiveHabit}
              onDelete={onDeleteHabit}
              onReorderPointerDown={handleReorderPointerDown}
              onReorderPointerMove={handleReorderPointerMove}
              onReorderPointerUp={handleReorderPointerUp}
              onReorderPointerCancel={handleReorderPointerCancel}
            />
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="xl:col-span-7 space-y-5">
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
          </div>

          <span className="font-mono text-xs tabular-nums text-muted pr-1">
            {displayedDailyHabits.length} {displayedDailyHabits.length === 1 ? 'habit' : 'habits'}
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
                    : 'border-main bg-card text-sub hover:border-strong hover:text-main'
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
        <div className="border-t border-b border-main bg-card px-6 py-12 text-center">
          <h2 className="font-serif text-xl font-medium text-main">{emptyState.title}</h2>
          <p className="mt-2 text-sm text-sub max-w-sm mx-auto leading-relaxed">
            {emptyState.body}
          </p>
          <div className="mt-5">
            <button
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
        <div ref={listContainerRef} data-habit-list-container="true" className="space-y-7">
          <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
            {activeAnnouncement}
          </div>

          {doHabits.length > 0 &&
            renderLedgerSection(doHabits, 'Build', 'habits-section-build', 'do')}

          {dontHabits.length > 0 &&
            renderLedgerSection(dontHabits, 'Quit', 'habits-section-quit', 'dont')}
        </div>
      )}
    </div>
  );
}
