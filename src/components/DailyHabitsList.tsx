'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus, HabitTimeOfDay, PausePeriod } from '../lib/types';
import { isWeeklyQuotaHabit } from '../lib/utils/date';
import { calculateHabitStats, getWeeklyQuotaProgress, isDaySuccessful } from '../lib/utils/streaks';
import { calculateWeaningStatusMap } from '../lib/utils/tapering';
import { DEFAULT_HABIT_COLOR, getHabitCategoryLabel } from '../lib/utils/categories';
import {
  getActiveHabitCategories,
  getDailyEmptyState,
  type HabitCategoryFilter,
  type HabitStatusFilter,
} from '../lib/utils/habit-filters';
import type { TimerSessionMap } from '../lib/utils/session-timer';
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
} from '../lib/utils/time-of-day';
import { MinimalHabitItem } from './MinimalHabitItem';
import { VacationModeBanner } from './VacationModeBanner';
import type { HabitFormData } from './HabitModal';
import type { FocusTarget } from './ui/focusManagement';
import { InlineConfirm } from './ui/InlineConfirm';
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
  navigableDailyHabits?: Habit[];
  doHabits: Habit[];
  dontHabits: Habit[];
  statusFilter?: HabitStatusFilter;
  categoryFilter?: HabitCategoryFilter;
  onSelectStatusFilter?: (status: HabitStatusFilter) => void;
  onSelectCategoryFilter?: (category: HabitCategoryFilter) => void;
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
  onSaveHabitLogNote?: (habitId: string, date: string, note: string | null) => void;
  onInspectHabit?: (habit: Habit) => void;
  onEditHabit: (habit: Habit) => void;
  onArchiveHabit: (habitId: string) => void;
  onDeleteHabit: (habitId: string) => void;
  onReorderHabits: (habits: Habit[]) => void;
  onOpenAddModal: (nature?: 'do' | 'dont') => void;
  activePausePeriod?: PausePeriod | null;
  pausePeriods?: PausePeriod[];
  onEditPauseDates?: () => void;
  onResumeEarly?: () => void;
  archivedHabits?: Habit[];
  showArchived?: boolean;
  onRestoreHabit?: (habitId: string) => void;
  onOpenImportModal?: () => void;
  onQuickAddHabit?: (data: HabitFormData) => void;
  timerSessions?: TimerSessionMap;
  openTimerHabitId?: string | null;
  onStartTimer?: (habit: Habit) => void;
  onPauseTimer?: (habitId: string) => void;
  onResumeTimer?: (habit: Habit) => void;
  onResetTimer?: (habitId: string) => void;
  onCommitTimer?: (habitId: string) => void;
  onToggleTimerPopover?: (habitId: string) => void;
  onCloseTimerPopover?: (habitId?: string) => void;
}

const STATUS_FILTER_OPTIONS: readonly { id: HabitStatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'completed', label: 'Completed' },
];

const EMPTY_COLLAPSED_SECTIONS: CollapsedSectionsMap = {};
const CATEGORY_POPOVER_ID = 'daily-category-filter-popover';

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
  navigableDailyHabits,
  doHabits,
  dontHabits,
  statusFilter = 'all',
  categoryFilter = 'all',
  onSelectStatusFilter,
  onSelectCategoryFilter,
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
  onSaveHabitLogNote,
  onInspectHabit,
  onEditHabit,
  onArchiveHabit,
  onDeleteHabit,
  onReorderHabits,
  onOpenAddModal,
  activePausePeriod = null,
  pausePeriods,
  onEditPauseDates,
  onResumeEarly,
  archivedHabits = [],
  showArchived,
  onRestoreHabit,
  onOpenImportModal,
  onQuickAddHabit,
  timerSessions,
  openTimerHabitId = null,
  onStartTimer,
  onPauseTimer,
  onResumeTimer,
  onResetTimer,
  onCommitTimer,
  onToggleTimerPopover,
  onCloseTimerPopover,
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
  const prevFilterKeyRef = useRef<string>(`${statusFilter}:${categoryFilter}`);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const archivedHeadingRef = useRef<HTMLHeadingElement>(null);
  const archivedRestoreButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const archivedDeleteTriggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [isShowingArchived, setIsShowingArchived] = useState(false);
  const [isCategoryMenuOpen, setIsCategoryMenuOpen] = useState(false);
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

  const effectiveNavigableHabits = navigableDailyHabits ?? displayedDailyHabits;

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
        map[habit.id] = getWeeklyQuotaProgress(
          habit,
          logs,
          selectedDate,
          undefined,
          undefined,
          pausePeriods
        );
      }
    }
    return map;
  }, [displayedDailyHabits, logs, selectedDate, pausePeriods]);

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
    onSelectStatusFilter?.('all');
    onSelectCategoryFilter?.('all');
    onSearchQueryChange?.('');
  }, [onResetFilters, onSelectStatusFilter, onSelectCategoryFilter, onSearchQueryChange]);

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

  const trimmedSearch = searchQuery.trim();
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

  const isArchivedFilter = (showArchived ?? isShowingArchived) && archivedHabits.length > 0;
  const isFirstRun = habits.length === 0 && !isArchivedFilter;
  const activeCategoryLabel =
    categoryFilter !== 'all' ? getHabitCategoryLabel(categoryFilter) : null;

  const emptyStateData = trimmedSearch
    ? {
        title: `No habits match “${trimmedSearch}”`,
        body: 'Try a different search term or reset your active filters.',
        actionLabel: 'Reset filters',
        isFilteredEmpty: true,
        primary: false,
      }
    : getDailyEmptyState({
        totalHabitsCount: habits.length,
        statusFilter,
        categoryFilter,
      });

  const handleEmptyStateAction = () => {
    if (emptyStateData.isFilteredEmpty) {
      handleReset();
      return;
    }
    onOpenAddModal('do');
  };

  useEffect(() => {
    const nextFilterKey = `${statusFilter}:${categoryFilter}`;
    if (prevFilterKeyRef.current === nextFilterKey) return;
    prevFilterKeyRef.current = nextFilterKey;

    const categoryLower = activeCategoryLabel ? activeCategoryLabel.toLowerCase() : null;
    const filterLabel =
      statusFilter === 'all'
        ? categoryLower
          ? `${categoryLower} habits`
          : 'all habits'
        : categoryLower
          ? `${statusFilter} ${categoryLower} habits`
          : `${statusFilter} habits`;

    const count = displayedDailyHabits.length;
    if (count === 0) {
      announcePolite(`Showing 0 habits for ${filterLabel}. ${emptyStateData.title}.`);
    } else {
      announcePolite(`Showing ${count} ${count === 1 ? 'habit' : 'habits'} for ${filterLabel}.`);
    }
  }, [
    statusFilter,
    categoryFilter,
    activeCategoryLabel,
    displayedDailyHabits.length,
    emptyStateData.title,
    announcePolite,
  ]);

  const renderHabitRows = (sectionHabits: Habit[], section?: HabitSection) => (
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
            isPaused={Boolean(activePausePeriod)}
            pausePeriods={pausePeriods}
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
            onSaveNote={onSaveHabitLogNote}
            onInspect={onInspectHabit}
            onEdit={onEditHabit}
            onArchive={onArchiveHabit}
            onDelete={onDeleteHabit}
            getDeleteFocusFallback={getDeleteFocusFallback}
            onReorderPointerDown={handleReorderPointerDown}
            onReorderPointerMove={handleReorderPointerMove}
            onReorderPointerUp={handleReorderPointerUp}
            onReorderPointerCancel={handleReorderPointerCancel}
            timerSession={timerSessions?.[habit.id] ?? null}
            isTimerPopoverOpen={openTimerHabitId === habit.id}
            onStartTimer={onStartTimer}
            onPauseTimer={onPauseTimer}
            onResumeTimer={onResumeTimer}
            onResetTimer={onResetTimer}
            onCommitTimer={onCommitTimer}
            onToggleTimerPopover={onToggleTimerPopover}
            onCloseTimerPopover={onCloseTimerPopover}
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
    <div ref={listContainerRef} tabIndex={-1} className="space-y-5 focus:outline-none">
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {activeAnnouncement}
      </div>
      {activePausePeriod && onResumeEarly && (
        <VacationModeBanner
          pausePeriod={activePausePeriod}
          onEditDates={onEditPauseDates}
          onResumeEarly={onResumeEarly}
        />
      )}

      {/* Composable Filter Bar & Inline Search (hidden when zero habits exist) */}
      {!isFirstRun && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-subtle pb-1">
            <div
              role="group"
              aria-label="Filter habits by status"
              className="flex items-center gap-0.5 sm:gap-1 min-w-0"
            >
              {STATUS_FILTER_OPTIONS.map((option) => {
                const active = !isArchivedFilter && statusFilter === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setIsShowingArchived(false);
                      onSelectStatusFilter?.(option.id);
                    }}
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
              {archivedHabits.length > 0 ? (
                <button
                  type="button"
                  aria-pressed={isArchivedFilter}
                  onClick={() => setIsShowingArchived(true)}
                  className={`relative inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-2 sm:px-3 text-[13px] sm:text-sm font-sans font-medium whitespace-nowrap transition-colors touch-manipulation -mb-[5px] border-b-2 ${
                    isArchivedFilter
                      ? 'text-accent border-accent'
                      : 'text-sub hover:text-main border-transparent'
                  }`}
                >
                  <span>Archived</span>
                  <span className="font-mono text-xs tabular-nums text-muted">
                    {archivedHabits.length}
                  </span>
                </button>
              ) : null}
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
                {displayedDailyHabits.length}{' '}
                {displayedDailyHabits.length === 1 ? 'habit' : 'habits'}
              </span>
            </div>
          </div>

          {!isArchivedFilter && (
            <div className="relative">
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
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-[8px] border border-main bg-input pl-8 pr-11 sm:pr-9 text-sm font-sans text-main placeholder:text-muted transition-colors focus:border-accent focus:outline-none"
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
          )}
        </div>
      )}

      {/* Archived View, Empty States, or Editorial Ledger */}
      {isArchivedFilter && archivedHabits.length > 0 ? (
        <section aria-labelledby="habits-section-archived" className="space-y-2">
          <div className="flex items-baseline justify-between gap-2 px-0.5">
            <h2
              ref={archivedHeadingRef}
              id="habits-section-archived"
              tabIndex={-1}
              className="font-serif text-lg font-medium tracking-[-0.01em] text-main focus:outline-none"
            >
              Archived
            </h2>
            <span className="font-mono text-xs tabular-nums text-muted">
              {archivedHabits.length}
            </span>
          </div>

          <div
            role="list"
            className="divide-y divide-(--border-subtle) border-t border-b border-main bg-card"
          >
            {archivedHabits.map((habit, index) => {
              const isConfirming = confirmDeleteId === habit.id;
              const natureLabel = habit.nature === 'dont' ? 'Quit' : 'Build';
              const nextHabitId = archivedHabits[index + 1]?.id;
              const prevHabitId = archivedHabits[index - 1]?.id;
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
                    <InlineConfirm
                      prompt="Delete?"
                      confirmLabel="Delete"
                      cancelLabel="Cancel"
                      confirmAriaLabel={`Confirm delete ${habit.title}`}
                      cancelAriaLabel={`Cancel deleting ${habit.title}`}
                      onConfirm={() => {
                        onDeleteHabit(habit.id);
                        setConfirmDeleteId(null);
                      }}
                      onCancel={() => setConfirmDeleteId(null)}
                      returnFocusTo={() => archivedDeleteTriggerRefs.current.get(habit.id)}
                      afterConfirmFocus={[
                        () =>
                          nextHabitId
                            ? (archivedRestoreButtonRefs.current.get(nextHabitId) ??
                              archivedDeleteTriggerRefs.current.get(nextHabitId) ??
                              null)
                            : null,
                        () =>
                          prevHabitId
                            ? (archivedRestoreButtonRefs.current.get(prevHabitId) ??
                              archivedDeleteTriggerRefs.current.get(prevHabitId) ??
                              null)
                            : null,
                        archivedHeadingRef,
                        emptyStateActionRef,
                      ]}
                    />
                  ) : (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onRestoreHabit ? (
                        <button
                          ref={(el) => {
                            if (el) {
                              archivedRestoreButtonRefs.current.set(habit.id, el);
                            } else {
                              archivedRestoreButtonRefs.current.delete(habit.id);
                            }
                          }}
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
                        ref={(el) => {
                          if (el) {
                            archivedDeleteTriggerRefs.current.set(habit.id, el);
                          } else {
                            archivedDeleteTriggerRefs.current.delete(habit.id);
                          }
                        }}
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
          <h2 className="font-serif text-xl font-medium text-main">{emptyStateData.title}</h2>
          <p className="mt-2 text-sm text-sub max-w-md mx-auto leading-relaxed">
            {emptyStateData.body}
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
                    if (
                      statusFilter !== 'all' ||
                      categoryFilter !== 'all' ||
                      trimmedSearch.length > 0
                    ) {
                      handleReset();
                    }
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
              onClick={handleEmptyStateAction}
              className={
                emptyStateData.primary ? 'btn-primary min-h-[44px]' : 'btn-secondary min-h-[44px]'
              }
            >
              {!emptyStateData.isFilteredEmpty && <Plus className="w-4 h-4" aria-hidden="true" />}
              <span>{emptyStateData.actionLabel}</span>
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
