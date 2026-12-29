'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus } from '../lib/types';
import { isWeeklyQuotaHabit } from '../lib/utils/date';
import { calculateHabitStats, getWeeklyQuotaProgress } from '../lib/utils/streaks';
import { calculateWeaningStatusMap } from '../lib/utils/tapering';
import {
  DEFAULT_HABIT_COLOR,
  getHabitCategoryLabel,
  HABIT_CATEGORIES,
  isHabitCategory,
} from '../lib/utils/categories';
import {
  getHabitSection,
  moveHabitToTargetInSection,
  reorderHabitInSection,
  type HabitSection,
  type ReorderDirection,
} from '../lib/utils/habit-reorder';
import { MinimalHabitItem } from './MinimalHabitItem';
import type { HabitFormData } from './HabitModal';
import type { FocusTarget } from './ui/focusManagement';
import { useLiveAnnouncer } from './ui/LiveAnnouncer';

export const STARTER_HABITS: readonly HabitFormData[] = [
  {
    nature: 'do',
    title: 'Morning walk',
    description: '',
    category: 'fitness',
    color: DEFAULT_HABIT_COLOR,
    icon: 'Sun',
    type: 'boolean',
    target_value: 1,
    frequency: 'daily',
  },
  {
    nature: 'do',
    title: 'Read 20 pages',
    description: '',
    category: 'learning',
    color: DEFAULT_HABIT_COLOR,
    icon: 'BookOpen',
    type: 'boolean',
    target_value: 1,
    frequency: 'daily',
  },
  {
    nature: 'do',
    title: 'Drink water',
    description: '',
    category: 'health',
    color: DEFAULT_HABIT_COLOR,
    icon: 'Droplets',
    type: 'boolean',
    target_value: 1,
    frequency: 'daily',
  },
  {
    nature: 'do',
    title: '10 min meditation',
    description: '',
    category: 'mindfulness',
    color: DEFAULT_HABIT_COLOR,
    icon: 'Sparkles',
    type: 'boolean',
    target_value: 1,
    frequency: 'daily',
  },
];

export interface ReorderAnnouncement {
  ts: number;
  text: string;
}

interface DragSession {
  habitId: string;
  section: HabitSection;
  pointerId: number;
  captureTarget: HTMLButtonElement;
  startX: number;
  startY: number;
  hasDragged: boolean;
  overHabitId: string | null;
}

const DRAG_ACTIVATION_THRESHOLD_PX = 4;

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
  onInspectHabit?: (habit: Habit) => void;
  onEditHabit: (habit: Habit) => void;
  onArchiveHabit: (habitId: string) => void;
  onDeleteHabit: (habitId: string) => void;
  onReorderHabits: (habits: Habit[]) => void;
  onOpenAddModal: (nature?: 'do' | 'dont') => void;
  onOpenImportModal?: () => void;
  onQuickAddHabit?: (data: HabitFormData) => void;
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
  habitStrength: 0,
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
  onInspectHabit,
  onEditHabit,
  onArchiveHabit,
  onDeleteHabit,
  onReorderHabits,
  onOpenAddModal,
  onOpenImportModal,
  onQuickAddHabit,
}: DailyHabitsListProps) {
  const { announcePolite } = useLiveAnnouncer();
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressNextMenuOpenRef = useRef(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [localAnnouncement, setLocalAnnouncement] = useState<ReorderAnnouncement | null>(null);
  const toggleButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const listContainerRef = useRef<HTMLDivElement>(null);
  const emptyStateActionRef = useRef<HTMLButtonElement>(null);
  const displayedHabitsRef = useRef<Habit[]>(displayedDailyHabits);
  const lastHandledFocusRequestIdRef = useRef<number>(0);
  const prevFilterCategoryRef = useRef<string>(filterCategory);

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

  const weeklyProgressMap = useMemo(() => {
    const map: Record<string, ReturnType<typeof getWeeklyQuotaProgress>> = {};
    for (const habit of displayedDailyHabits) {
      if (isWeeklyQuotaHabit(habit)) {
        map[habit.id] = getWeeklyQuotaProgress(habit, logs, selectedDate);
      }
    }
    return map;
  }, [displayedDailyHabits, logs, selectedDate]);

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
      setLocalAnnouncement({ ts: Date.now(), text: 'Reordering cancelled.' });
    }
  }, []);

  const handleBeforeOpenReorderMenu = useCallback(() => !suppressNextMenuOpenRef.current, []);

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
        startX: e.clientX,
        startY: e.clientY,
        hasDragged: false,
        overHabitId: null,
      };
    },
    [doHabits, dontHabits, habitsById]
  );

  const handleReorderPointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      if (!session.hasDragged) {
        const distance = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
        if (distance < DRAG_ACTIVATION_THRESHOLD_PX) return;
        session.hasDragged = true;
        setDragState({
          draggedHabitId: session.habitId,
          overHabitId: null,
          dropPosition: null,
        });
        handleFocusRow(session.habitId);
      }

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
    [doHabits, dontHabits, handleFocusRow]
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

      const { habitId: draggedId, overHabitId: targetId, section, hasDragged } = session;
      dragSessionRef.current = null;
      setDragState(null);

      if (hasDragged) {
        suppressNextMenuOpenRef.current = true;
        window.setTimeout(() => {
          suppressNextMenuOpenRef.current = false;
        }, 0);
      }

      if (!hasDragged || !targetId || targetId === draggedId) return;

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
        setLocalAnnouncement({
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
      cancelActiveDrag(session.hasDragged);
    },
    [cancelActiveDrag]
  );

  const activeAnnouncement =
    (localAnnouncement?.ts ?? 0) >= (reorderAnnouncement?.ts ?? 0)
      ? (localAnnouncement?.text ?? '')
      : (reorderAnnouncement?.text ?? '');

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
      setLocalAnnouncement({
        ts: Date.now(),
        text: `Moved ${movedHabit.title} to position ${nextPosition} of ${sectionHabits.length} in ${sectionLabel}.`,
      });
    },
    [habits, doHabits, dontHabits, onReorderHabits]
  );

  const isFirstRun = habits.length === 0;
  const isCategoryFilter = isHabitCategory(filterCategory);
  const activeCategoryLabel = isCategoryFilter ? getHabitCategoryLabel(filterCategory) : null;
  const isFilteredEmpty = !isFirstRun && filterCategory !== 'all';

  const emptyState = isFirstRun
    ? {
        title: 'No habits yet',
        body: 'Pick a starter routine below, add a custom habit, or import existing data to start today’s ledger.',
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

  useEffect(() => {
    if (prevFilterCategoryRef.current === filterCategory) return;
    prevFilterCategoryRef.current = filterCategory;

    const filterLabel =
      filterCategory === 'all'
        ? 'all habits'
        : filterCategory === 'pending'
          ? 'pending habits'
          : filterCategory === 'completed'
            ? 'completed habits'
            : activeCategoryLabel
              ? `${activeCategoryLabel.toLowerCase()} habits`
              : filterCategory;

    const count = displayedDailyHabits.length;
    if (count === 0) {
      announcePolite(`Showing 0 habits for ${filterLabel}. ${emptyState.title}.`);
    } else {
      announcePolite(`Showing ${count} ${count === 1 ? 'habit' : 'habits'} for ${filterLabel}.`);
    }
  }, [
    filterCategory,
    activeCategoryLabel,
    displayedDailyHabits.length,
    emptyState.title,
    announcePolite,
  ]);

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
        className="divide-y divide-(--border-subtle) border-t border-b border-main bg-card"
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
          const isDragging = dragState?.draggedHabitId === habit.id;
          const dropPosition = dragState?.overHabitId === habit.id ? dragState.dropPosition : null;
          const weeklyProgress = weeklyProgressMap[habit.id];

          return (
            <MinimalHabitItem
              key={habit.id}
              habit={habit}
              log={logs[`${habit.id}_${selectedDate}`]}
              stats={statsMap[habit.id] || EMPTY_STATS}
              weaningStatus={weaningStatusMap[habit.id]}
              weeklyQuotaCompleted={weeklyProgress?.completed}
              weeklyQuotaTarget={weeklyProgress?.target}
              replacementHabit={replacementHabit}
              isReplacementCompleted={isReplacementCompleted}
              dateStr={selectedDate}
              isFocused={globalIdx === safeFocusedIndex}
              isDraggable={true}
              isDragging={isDragging}
              dropPosition={dropPosition}
              canMoveUp={sectionIndex > 0}
              canMoveDown={sectionIndex < sectionHabits.length - 1}
              sectionIndex={sectionIndex}
              onRegisterToggleButton={registerToggleButton}
              onFocusRow={handleFocusRow}
              onMoveHabit={handleMoveHabit}
              onBeforeOpenReorderMenu={handleBeforeOpenReorderMenu}
              onToggle={onToggleHabit}
              onInspect={onInspectHabit}
              onEdit={onEditHabit}
              onArchive={onArchiveHabit}
              onDelete={onDeleteHabit}
              getDeleteFocusFallback={getDeleteFocusFallback}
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
    <div
      ref={listContainerRef}
      tabIndex={-1}
      className="xl:col-span-7 space-y-5 focus:outline-none"
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {activeAnnouncement}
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
                    ? 'border-accent bg-accent text-(--accent-fg)'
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
        <div className="border-t border-b border-main bg-card px-6 py-12 text-center">
          <h2 className="font-serif text-xl font-medium text-main">{emptyState.title}</h2>
          <p className="mt-2 text-sm text-sub max-w-md mx-auto leading-relaxed">
            {emptyState.body}
          </p>
          {isFirstRun ? (
            <div
              role="group"
              aria-label="Starter habits"
              className="mt-5 flex flex-wrap items-center justify-center gap-2 max-w-lg mx-auto"
            >
              {STARTER_HABITS.map((starter) => (
                <button
                  key={starter.title}
                  type="button"
                  onClick={() => {
                    if (filterCategory !== 'all') onSelectFilterCategory('all');
                    onQuickAddHabit?.(starter);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-[8px] border border-control bg-input text-sm font-medium text-main hover:border-strong hover:bg-subtle transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  <span>{starter.title}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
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
            {isFirstRun ? (
              <button
                type="button"
                onClick={() => onOpenImportModal?.()}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-[8px] text-sm font-medium text-sub hover:text-main hover:bg-subtle underline underline-offset-4 decoration-(--border-main) hover:decoration-(--border-strong) transition-colors"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Import data</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div data-habit-list-container="true" className="space-y-7">
          {doHabits.length > 0 &&
            renderLedgerSection(doHabits, 'Build', 'habits-section-build', 'do')}

          {dontHabits.length > 0 &&
            renderLedgerSection(dontHabits, 'Quit', 'habits-section-quit', 'dont')}
        </div>
      )}
    </div>
  );
}
