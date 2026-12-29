'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Search, X } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus, HabitTimeOfDay } from '../lib/types';
import { isWeeklyQuotaHabit } from '../lib/utils/date';
import { calculateHabitStats, getWeeklyQuotaProgress, isDaySuccessful } from '../lib/utils/streaks';
import { calculateWeaningStatusMap } from '../lib/utils/tapering';
import { getHabitCategoryLabel, HABIT_CATEGORIES, isHabitCategory } from '../lib/utils/categories';
import {
  getHabitSection,
  moveHabitToTargetInSection,
  reorderHabitInSection,
  type HabitSection,
  type ReorderDirection,
} from '../lib/utils/habit-reorder';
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
  reorderAnnouncement = null,
  onFocusIndex,
  onToggleHabit,
  onEditHabit,
  onArchiveHabit,
  onDeleteHabit,
  onReorderHabits,
  onOpenAddModal,
}: DailyHabitsListProps) {
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressNextMenuOpenRef = useRef(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [localAnnouncement, setLocalAnnouncement] = useState<ReorderAnnouncement | null>(null);
  const toggleButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const listContainerRef = useRef<HTMLDivElement>(null);
  const emptyStateActionRef = useRef<HTMLButtonElement>(null);
  const displayedHabitsRef = useRef<Habit[]>(displayedDailyHabits);
  const lastHandledFocusRequestIdRef = useRef<number>(0);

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
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (
      activeEl instanceof HTMLElement &&
      activeEl.closest('[data-habit-id]')?.getAttribute('data-habit-id') === targetHabit.id
    ) {
      return;
    }
    toggleButtonRefs.current.get(targetHabit.id)?.focus();
  }, [focusRequestId, effectiveNavigableHabits, safeFocusedIndex]);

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

      const movedHabit = habitsById.get(draggedId);
      const targetHabit = habitsById.get(targetId);
      if (
        movedHabit &&
        targetHabit &&
        section === 'do' &&
        normalizeHabitTimeOfDay(movedHabit.time_of_day) !==
          normalizeHabitTimeOfDay(targetHabit.time_of_day)
      ) {
        onChangeHabitTimeOfDay?.(movedHabit.id, normalizeHabitTimeOfDay(targetHabit.time_of_day));
      }

      const nextGlobalIndex =
        section === 'dont' ? doHabits.length + result.toSectionIndex : result.toSectionIndex;
      onFocusIndex?.(nextGlobalIndex);

      if (movedHabit) {
        const sectionLabel = section === 'dont' ? 'Quit' : 'Build';
        setLocalAnnouncement({
          ts: Date.now(),
          text: `Moved ${movedHabit.title} to position ${result.toSectionIndex + 1} of ${result.sectionTotal} in ${sectionLabel}.`,
        });
      }
    },
    [
      doHabits,
      dontHabits,
      habits,
      habitsById,
      onChangeHabitTimeOfDay,
      onFocusIndex,
      onReorderHabits,
    ]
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
      setLocalAnnouncement({
        ts: Date.now(),
        text: `Moved ${movedHabit.title} to position ${nextPosition} of ${sectionHabits.length} in ${sectionLabel}.`,
      });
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

  const renderHabitRows = (sectionHabits: Habit[], section?: HabitSection) => (
    <div
      role="list"
      data-habit-section-list={section}
      className="divide-y divide-(--border-subtle) rounded-[12px] border border-main bg-card overflow-hidden"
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
    headingId: string,
    section: HabitSection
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

        {renderHabitRows(sectionHabits, section)}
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
        {activeAnnouncement}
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
            (useTimeOfDaySections ? (
              <div data-habit-section-list="do" className="space-y-6">
                {buildSections.map((section) =>
                  renderCollapsibleTimeOfDaySection(section.id, section.habits, section.label)
                )}
              </div>
            ) : (
              renderStaticLedgerSection(doHabits, 'Build', 'habits-section-build', 'do')
            ))}

          {dontHabits.length > 0 &&
            renderStaticLedgerSection(dontHabits, 'Quit', 'habits-section-quit', 'dont')}
        </div>
      )}
    </div>
  );
}
