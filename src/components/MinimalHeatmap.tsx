'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Flame, LucideIcon, Share2 } from 'lucide-react';
import { loadHistoricalLogs, shallowEqual, useHabitStoreSelector } from '../lib/store';
import {
  Habit,
  HabitLog,
  HabitStats,
  HeatmapCalendarDay,
  HeatmapDay,
  PausePeriod,
} from '../lib/types';
import { getRecentHistoryWindowStartDate, hasHabitsOlderThanRecentWindow } from '../lib/utils/date';
import { getHabitIcon } from '../lib/utils/icons';
import {
  buildHeatmapCalendarWindow,
  calculateHabitStats,
  formatHabitStreak,
  generateHeatmapData,
} from '../lib/utils/streaks';
import { EmptyHabitsState } from './EmptyHabitsState';
import { HistoryLoadErrorBanner } from './HistoryLoadErrorBanner';

interface MinimalHeatmapProps {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  statsMap?: Record<string, HabitStats>;
  pausePeriods?: PausePeriod[];
  onOpenShareModal?: () => void;
  onOpenAddModal?: (nature?: 'do' | 'dont') => void;
  onOpenImportModal?: () => void;
  onInspectHabit?: (habit: Habit) => void;
}

interface SelectedDayDetail {
  date: string;
  displayDate: string;
  count: number;
  total: number;
  skippedCount: number;
  completedHabits: string[];
  scopeLabel: string;
}

const OVERALL_SCOPE_LABEL = 'All habits';
const DAYS_PER_WEEK = 7;
export const INITIAL_EAGER_HABIT_ROWS = 4;
const ROW_OBSERVER_ROOT_MARGIN = '250px 0px';
const EMPTY_HABIT_LOGS: Record<string, HabitLog> = Object.freeze({});

const HEATMAP_LEVEL_VARS = [
  'var(--heatmap-0)',
  'var(--heatmap-1)',
  'var(--heatmap-2)',
  'var(--heatmap-3)',
  'var(--heatmap-4)',
] as const;

const HEATMAP_LEVEL_CLASSES = [
  'bg-(--heatmap-0) border-subtle',
  'bg-(--heatmap-1) border-transparent',
  'bg-(--heatmap-2) border-transparent',
  'bg-(--heatmap-3) border-transparent',
  'bg-(--heatmap-4) border-transparent',
] as const;

function getCellLevelClass(level: number): string {
  const clamped = Math.min(4, Math.max(0, Math.round(level)));
  return HEATMAP_LEVEL_CLASSES[clamped];
}

function areLogSlicesEqual(
  prev: Record<string, HabitLog>,
  next: Record<string, HabitLog>
): boolean {
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) {
    return false;
  }
  for (let i = 0; i < nextKeys.length; i++) {
    const key = nextKeys[i];
    const prevLog = prev[key];
    const nextLog = next[key];
    if (prevLog === nextLog) {
      continue;
    }
    if (
      !prevLog ||
      prevLog.completed !== nextLog.completed ||
      prevLog.value !== nextLog.value ||
      prevLog.status !== nextLog.status
    ) {
      return false;
    }
  }
  return true;
}

export function partitionLogsByHabit(
  logs: Record<string, HabitLog>,
  prevSlices?: ReadonlyMap<string, Record<string, HabitLog>>
): Map<string, Record<string, HabitLog>> {
  const nextGrouped = new Map<string, Record<string, HabitLog>>();
  for (const [key, log] of Object.entries(logs)) {
    const habitId = log.habit_id;
    let bucket = nextGrouped.get(habitId);
    if (!bucket) {
      bucket = {};
      nextGrouped.set(habitId, bucket);
    }
    bucket[key] = log;
  }

  if (prevSlices && prevSlices.size > 0) {
    for (const [habitId, nextBucket] of nextGrouped) {
      const prevBucket = prevSlices.get(habitId);
      if (prevBucket && areLogSlicesEqual(prevBucket, nextBucket)) {
        nextGrouped.set(habitId, prevBucket);
      }
    }
  }

  return nextGrouped;
}

function createLogPartitioner() {
  let lastLogs: Record<string, HabitLog> | null = null;
  let lastSlices: Map<string, Record<string, HabitLog>> | undefined;

  return (logs: Record<string, HabitLog>): Map<string, Record<string, HabitLog>> => {
    if (lastLogs === logs && lastSlices) {
      return lastSlices;
    }
    const nextSlices = partitionLogsByHabit(logs, lastSlices);
    lastLogs = logs;
    lastSlices = nextSlices;
    return nextSlices;
  };
}

function getDayIndexFromEventTarget(target: EventTarget | null): number | null {
  const el = target as { closest?: (selector: string) => Element | null } | null;
  const button = el?.closest?.('button[data-day-index]');
  if (!button) {
    return null;
  }
  const rawIndex = button.getAttribute('data-day-index');
  if (rawIndex === null) {
    return null;
  }
  const parsed = Number(rawIndex);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function getNextHeatmapCellIndex(
  currentIndex: number,
  key: string,
  totalDays: number
): number | null {
  if (totalDays <= 0) {
    return null;
  }

  const maxIndex = totalDays - 1;
  const clampedCurrent = Math.min(maxIndex, Math.max(0, currentIndex));

  switch (key) {
    case 'ArrowUp':
      return Math.max(0, clampedCurrent - 1);
    case 'ArrowDown':
      return Math.min(maxIndex, clampedCurrent + 1);
    case 'ArrowLeft':
      return Math.max(0, clampedCurrent - DAYS_PER_WEEK);
    case 'ArrowRight':
      return Math.min(maxIndex, clampedCurrent + DAYS_PER_WEEK);
    case 'Home':
      return 0;
    case 'End':
      return maxIndex;
    default:
      return null;
  }
}

interface HeatmapGridProps {
  days: HeatmapDay[];
  gridLabel: string;
  scopeLabel: string;
  selectedDate: string | null;
  variant: 'overall' | 'habit';
  onSelectDay: (day: HeatmapDay, scopeLabel: string) => void;
  scrollPaddingClass?: string;
  isLoadingOlderDays?: boolean;
  recentWindowStartDate?: string;
}

const HeatmapGrid = React.memo(function HeatmapGrid({
  days,
  gridLabel,
  scopeLabel,
  selectedDate,
  variant,
  onSelectDay,
  scrollPaddingClass = 'pb-2',
  isLoadingOlderDays = false,
  recentWindowStartDate,
}: HeatmapGridProps) {
  const [activeIndex, setActiveIndex] = useState<number>(() => Math.max(0, days.length - 1));
  const gridRef = useRef<HTMLDivElement | null>(null);

  const safeActiveIndex = days.length === 0 ? -1 : Math.min(activeIndex, days.length - 1);

  const rows = useMemo(() => {
    const weekCount = Math.ceil(days.length / DAYS_PER_WEEK);
    const gridRows: { day: HeatmapDay; index: number }[][] = [];
    for (let rowIdx = 0; rowIdx < DAYS_PER_WEEK; rowIdx++) {
      const rowCells: { day: HeatmapDay; index: number }[] = [];
      for (let colIdx = 0; colIdx < weekCount; colIdx++) {
        const index = colIdx * DAYS_PER_WEEK + rowIdx;
        const day = days[index];
        if (day) {
          rowCells.push({ day, index });
        }
      }
      gridRows.push(rowCells);
    }
    return gridRows;
  }, [days]);

  const selectDay = useCallback(
    (day: HeatmapDay, index: number) => {
      setActiveIndex(index);
      onSelectDay(day, scopeLabel);
    },
    [onSelectDay, scopeLabel]
  );

  const handleGridClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const index = getDayIndexFromEventTarget(event.target);
      if (index === null) {
        return;
      }
      const day = days[index];
      if (day) {
        selectDay(day, index);
      }
    },
    [days, selectDay]
  );

  const handleGridFocus = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const index = getDayIndexFromEventTarget(event.target);
      if (index === null) {
        return;
      }
      const day = days[index];
      if (day) {
        selectDay(day, index);
      }
    },
    [days, selectDay]
  );

  const handleGridKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const index = getDayIndexFromEventTarget(event.target);
      if (index === null) {
        return;
      }
      const nextIndex = getNextHeatmapCellIndex(index, event.key, days.length);
      if (nextIndex === null) {
        return;
      }

      event.preventDefault();
      const targetDay = days[nextIndex];
      if (!targetDay) {
        return;
      }

      selectDay(targetDay, nextIndex);
      const targetButton = gridRef.current?.querySelector<HTMLButtonElement>(
        `button[data-day-index="${nextIndex}"]`
      );
      if (targetButton) {
        targetButton.focus();
        targetButton.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    },
    [days, selectDay]
  );

  return (
    <div
      className={`flex flex-row-reverse overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 ${scrollPaddingClass}`}
    >
      <div
        ref={gridRef}
        role="grid"
        aria-label={gridLabel}
        aria-busy={isLoadingOlderDays || undefined}
        onClick={handleGridClick}
        onFocus={handleGridFocus}
        onKeyDown={handleGridKeyDown}
        className="inline-flex flex-col gap-0 min-w-max"
      >
        {rows.map((row, rowIdx) => (
          <div key={rowIdx} role="row" className="flex gap-0">
            {row.map(({ day, index }) => {
              const isSelected = selectedDate === day.date;
              const isLoadingCell = Boolean(
                isLoadingOlderDays && recentWindowStartDate && day.date < recentWindowStartDate
              );
              const ariaText = isLoadingCell
                ? variant === 'overall'
                  ? `${day.displayDate}: Loading history`
                  : `${scopeLabel}, ${day.displayDate}: Loading history`
                : variant === 'overall'
                  ? day.total === 0
                    ? day.skippedCount > 0
                      ? `${day.displayDate}: ${day.skippedCount} ${day.skippedCount === 1 ? 'habit' : 'habits'} skipped`
                      : `${day.displayDate}: No habits due`
                    : `${day.displayDate}: ${day.count} of ${day.total} completed`
                  : day.total === 0
                    ? day.skippedCount > 0
                      ? `${scopeLabel}, ${day.displayDate}: Skipped`
                      : `${scopeLabel}, ${day.displayDate}: Not scheduled`
                    : day.count > 0
                      ? `${scopeLabel}, ${day.displayDate}: Completed`
                      : `${scopeLabel}, ${day.displayDate}: Not completed`;

              return (
                <div key={day.date} role="gridcell" className="flex items-center justify-center">
                  <button
                    type="button"
                    data-day-index={index}
                    tabIndex={index === safeActiveIndex ? 0 : -1}
                    aria-label={ariaText}
                    aria-pressed={isSelected}
                    className="min-w-6 min-h-6 w-6 h-6 p-0 flex items-center justify-center rounded-[4px] bg-transparent border-0 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:ring-inset"
                  >
                    <span
                      aria-hidden="true"
                      className={`block w-3.5 h-3.5 rounded-[3px] border transition-transform duration-100 ${
                        isLoadingCell
                          ? 'border-subtle bg-subtle animate-pulse'
                          : getCellLevelClass(day.level)
                      }${
                        isSelected
                          ? ' ring-2 ring-(--accent) ring-offset-1 ring-offset-(--bg-card)'
                          : ''
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
});

interface HabitHeatmapRowProps {
  habit: Habit;
  icon: LucideIcon;
  stats: HabitStats;
  habitLogs: Record<string, HabitLog>;
  calendarWindow: HeatmapCalendarDay[];
  pausePeriods?: PausePeriod[];
  selectedDate: string | null;
  isIntersecting: boolean;
  onSelectDay: (day: HeatmapDay, scopeLabel: string) => void;
  onInspectHabit?: (habit: Habit) => void;
  onRegisterRow?: (habitId: string, node: HTMLDivElement | null) => void;
  isLoadingHistory?: boolean;
  isLimitedTo60Days?: boolean;
  recentWindowStartDate?: string;
}

function areHabitHeatmapRowPropsEqual(
  prev: HabitHeatmapRowProps,
  next: HabitHeatmapRowProps
): boolean {
  return (
    prev.habit === next.habit &&
    prev.icon === next.icon &&
    prev.habitLogs === next.habitLogs &&
    prev.calendarWindow === next.calendarWindow &&
    prev.pausePeriods === next.pausePeriods &&
    prev.selectedDate === next.selectedDate &&
    prev.isIntersecting === next.isIntersecting &&
    prev.onSelectDay === next.onSelectDay &&
    prev.onInspectHabit === next.onInspectHabit &&
    prev.onRegisterRow === next.onRegisterRow &&
    prev.isLoadingHistory === next.isLoadingHistory &&
    prev.isLimitedTo60Days === next.isLimitedTo60Days &&
    prev.recentWindowStartDate === next.recentWindowStartDate &&
    prev.stats.currentStreak === next.stats.currentStreak &&
    prev.stats.habitStrength === next.stats.habitStrength &&
    prev.stats.completionRate30Days === next.stats.completionRate30Days &&
    prev.stats.totalCompletions === next.stats.totalCompletions
  );
}

const HabitHeatmapRow = React.memo(function HabitHeatmapRow({
  habit,
  icon: IconComp,
  stats,
  habitLogs,
  calendarWindow,
  pausePeriods,
  selectedDate,
  isIntersecting,
  onSelectDay,
  onInspectHabit,
  onRegisterRow,
  isLoadingHistory = false,
  isLimitedTo60Days = false,
  recentWindowStartDate,
}: HabitHeatmapRowProps) {
  const [isFocused, setIsFocused] = useState(false);
  const shouldMountGrid = isIntersecting || isFocused || selectedDate !== null;

  const days = useMemo(() => {
    if (!shouldMountGrid) {
      return null;
    }
    return generateHeatmapData([habit], habitLogs, 364, habit.id, calendarWindow, pausePeriods);
  }, [shouldMountGrid, habit, habitLogs, calendarWindow, pausePeriods]);

  const rowRefCallback = useCallback(
    (node: HTMLDivElement | null) => {
      onRegisterRow?.(habit.id, node);
    },
    [onRegisterRow, habit.id]
  );

  const handleFocusCapture = useCallback(() => {
    setIsFocused(true);
  }, []);

  const handleBlurCapture = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
      setIsFocused(false);
    }
  }, []);

  const headerContent = (
    <>
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className={`w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 ${
            habit.nature === 'dont' ? 'bg-destructive-soft text-destructive' : 'bg-subtle text-sub'
          }`}
          aria-hidden="true"
        >
          <IconComp className="w-3.5 h-3.5" />
        </span>
        <span className="text-sm font-medium text-main truncate">{habit.title}</span>
        <span className="text-xs text-muted px-2 py-0.5 rounded-[4px] bg-subtle shrink-0">
          {habit.category}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-sub shrink-0">
        <span className="inline-flex items-center gap-1 text-accent font-medium">
          <Flame className="w-3.5 h-3.5" aria-hidden="true" />
          {formatHabitStreak(habit, stats.currentStreak, 'short')} streak
        </span>
        <span className="text-positive font-medium">{stats.habitStrength}% strength</span>
        <span className="text-sub">{stats.completionRate30Days}% (30d)</span>
        {isLoadingHistory ? (
          <span
            role="status"
            aria-label={`Loading ${habit.title} total completions`}
            className="inline-block h-4 w-16 rounded-[4px] bg-subtle animate-pulse align-middle"
          />
        ) : (
          <span className="text-muted">
            {stats.totalCompletions} {habit.nature === 'dont' ? 'clean' : 'logged'}
            {isLimitedTo60Days ? ' (60d)' : ''}
          </span>
        )}
        {onInspectHabit && <ChevronRight className="w-3.5 h-3.5 text-muted" aria-hidden="true" />}
      </div>
    </>
  );

  return (
    <div
      ref={rowRefCallback}
      data-habit-row={habit.id}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className="py-5 first:pt-4 last:pb-1 space-y-3"
    >
      {onInspectHabit ? (
        <button
          type="button"
          onClick={() => onInspectHabit(habit)}
          aria-label={`Inspect ${habit.title} details`}
          className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left rounded-[8px] px-2 py-1.5 -mx-2 hover:bg-subtle/50 transition-colors"
        >
          {headerContent}
        </button>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          {headerContent}
        </div>
      )}

      {days ? (
        <HeatmapGrid
          days={days}
          gridLabel={`${habit.title} daily completions over the past 52 weeks`}
          scopeLabel={habit.title}
          selectedDate={selectedDate}
          variant="habit"
          onSelectDay={onSelectDay}
          scrollPaddingClass="pb-1"
          isLoadingOlderDays={isLoadingHistory}
          recentWindowStartDate={recentWindowStartDate}
        />
      ) : (
        <div
          aria-hidden="true"
          data-heatmap-placeholder={habit.id}
          className="h-[172px] w-full rounded-[6px] bg-subtle/40"
        />
      )}
    </div>
  );
}, areHabitHeatmapRowPropsEqual);

export function MinimalHeatmap({
  habits,
  logs,
  statsMap,
  pausePeriods,
  onOpenShareModal,
  onOpenAddModal,
  onOpenImportModal,
  onInspectHabit,
}: MinimalHeatmapProps) {
  const { isLoadingHistory, isHistoryLoaded, historyError, hasCloudUser } = useHabitStoreSelector(
    (state) => ({
      isLoadingHistory: state.isLoadingHistory,
      isHistoryLoaded: state.isHistoryLoaded,
      historyError: state.historyError,
      hasCloudUser: Boolean(state.currentUser) && state.isCloudReady,
    }),
    shallowEqual
  );

  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);
  const hasOlderHabits = useMemo(
    () => hasHabitsOlderThanRecentWindow(activeHabits),
    [activeHabits]
  );
  const recentWindowStartDate = useMemo(() => getRecentHistoryWindowStartDate(), []);
  const showHistoryLoading =
    hasOlderHabits && !isHistoryLoaded && !historyError && (isLoadingHistory || hasCloudUser);
  const isLimitedTo60Days = Boolean(historyError) && !isHistoryLoaded;

  useEffect(() => {
    if (hasOlderHabits) {
      void loadHistoricalLogs();
    }
  }, [hasOlderHabits]);

  const calendarWindow = useMemo(() => buildHeatmapCalendarWindow(364), []);
  const [partitionLogs] = useState(() => createLogPartitioner());
  const logsByHabit = useMemo(() => partitionLogs(logs), [partitionLogs, logs]);

  const resolvedStatsByHabit = useMemo(() => {
    const map = new Map<string, HabitStats>();
    for (const habit of activeHabits) {
      map.set(
        habit.id,
        pausePeriods?.length
          ? (statsMap?.[habit.id] ??
              calculateHabitStats(habit, logs, undefined, undefined, pausePeriods))
          : (statsMap?.[habit.id] ?? calculateHabitStats(habit, logs))
      );
    }
    return map;
  }, [activeHabits, logs, statsMap, pausePeriods]);

  const { overallHeatmapData, activeDays, totalCheckins } = useMemo(() => {
    const overall = generateHeatmapData(
      activeHabits,
      logs,
      364,
      undefined,
      calendarWindow,
      pausePeriods
    );

    let activeDaysCount = 0;
    let totalCheckinsCount = 0;
    for (const day of overall) {
      if (day.total > 0) {
        if (day.count > 0) activeDaysCount++;
        totalCheckinsCount += day.count;
      }
    }

    return {
      overallHeatmapData: overall,
      activeDays: activeDaysCount,
      totalCheckins: totalCheckinsCount,
    };
  }, [activeHabits, logs, calendarWindow, pausePeriods]);

  const [rowVisibility, setRowVisibility] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const observedElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const elementToHabitIdRef = useRef<Map<Element, string>>(new Map());

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        setRowVisibility((prev) => {
          let next: Map<string, boolean> | null = null;
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const habitId = elementToHabitIdRef.current.get(entry.target);
            if (!habitId) continue;
            const isIntersecting = entry.isIntersecting;
            if (prev.get(habitId) !== isIntersecting) {
              if (!next) {
                next = new Map(prev);
              }
              next.set(habitId, isIntersecting);
            }
          }
          return next ?? prev;
        });
      },
      { rootMargin: ROW_OBSERVER_ROOT_MARGIN }
    );

    observerRef.current = observer;

    for (const element of observedElementsRef.current.values()) {
      observer.observe(element);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, []);

  const registerRow = useCallback((habitId: string, node: HTMLDivElement | null) => {
    const prevNode = observedElementsRef.current.get(habitId);
    if (prevNode === node) {
      return;
    }
    if (prevNode) {
      observerRef.current?.unobserve(prevNode);
      elementToHabitIdRef.current.delete(prevNode);
      observedElementsRef.current.delete(habitId);
    }
    if (node) {
      observedElementsRef.current.set(habitId, node);
      elementToHabitIdRef.current.set(node, habitId);
      observerRef.current?.observe(node);
    }
  }, []);

  const latestDay = overallHeatmapData[overallHeatmapData.length - 1];

  const [selectedDay, setSelectedDay] = useState<SelectedDayDetail | null>(() =>
    latestDay
      ? {
          date: latestDay.date,
          displayDate: latestDay.displayDate,
          count: latestDay.count,
          total: latestDay.total,
          skippedCount: latestDay.skippedCount,
          completedHabits: latestDay.completedHabits,
          scopeLabel: OVERALL_SCOPE_LABEL,
        }
      : null
  );

  const handleSelectDay = useCallback((day: HeatmapDay, scopeLabel: string) => {
    setSelectedDay((prev) => {
      if (
        prev &&
        prev.date === day.date &&
        prev.scopeLabel === scopeLabel &&
        prev.count === day.count &&
        prev.total === day.total &&
        prev.skippedCount === day.skippedCount &&
        prev.completedHabits === day.completedHabits
      ) {
        return prev;
      }
      return {
        date: day.date,
        displayDate: day.displayDate,
        count: day.count,
        total: day.total,
        skippedCount: day.skippedCount,
        completedHabits: day.completedHabits,
        scopeLabel,
      };
    });
  }, []);

  const activeDetail: SelectedDayDetail | null =
    selectedDay ||
    (latestDay
      ? {
          date: latestDay.date,
          displayDate: latestDay.displayDate,
          count: latestDay.count,
          total: latestDay.total,
          skippedCount: latestDay.skippedCount,
          completedHabits: latestDay.completedHabits,
          scopeLabel: OVERALL_SCOPE_LABEL,
        }
      : null);

  const overallSelectedDate =
    activeDetail?.scopeLabel === OVERALL_SCOPE_LABEL ? activeDetail.date : null;

  return (
    <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
      <section
        aria-labelledby="heatmap-heading"
        className="bg-card border border-main rounded-[12px] p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-subtle">
          <div>
            <h1
              id="heatmap-heading"
              className="font-serif text-2xl sm:text-[26px] font-medium tracking-[-0.02em] leading-[1.2] text-main"
            >
              Consistency heatmap
            </h1>
            {showHistoryLoading ? (
              <div
                role="status"
                aria-label="Loading 52-week completion totals"
                className="mt-1 h-4 sm:h-5 flex items-center"
              >
                <div className="h-3.5 sm:h-4 w-64 max-w-full rounded-[6px] bg-subtle animate-pulse" />
              </div>
            ) : (
              <p className="text-xs sm:text-sm text-sub mt-1 font-mono tabular-nums">
                {totalCheckins.toLocaleString()} completions across {activeDays.toLocaleString()}{' '}
                active {activeDays === 1 ? 'day' : 'days'} (
                {isLimitedTo60Days ? 'last 60 days' : 'past 52 weeks'})
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
            <div
              role="region"
              className="flex items-center gap-1.5 text-xs text-muted"
              aria-label="Heatmap intensity legend from less to more completions"
            >
              <span>Less</span>
              {HEATMAP_LEVEL_VARS.map((cssVar, idx) => (
                <span
                  key={cssVar}
                  className="w-3 h-3 rounded-[3px] border border-subtle"
                  style={{ backgroundColor: cssVar }}
                  aria-hidden="true"
                  title={`Level ${idx}`}
                />
              ))}
              <span>More</span>
            </div>
            {onOpenShareModal ? (
              <button
                type="button"
                onClick={onOpenShareModal}
                className="btn-secondary min-h-[44px] shrink-0"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                <span>Share summary</span>
              </button>
            ) : null}
          </div>
        </div>

        {historyError && (
          <HistoryLoadErrorBanner
            message={historyError}
            isRetrying={isLoadingHistory}
            onRetry={() => void loadHistoricalLogs()}
          />
        )}

        {activeHabits.length === 0 ? (
          <EmptyHabitsState
            headingLevel="h2"
            title="No habits to plot yet"
            description="Your 52-week consistency grid fills in as you log habits. Add a habit or import existing data to begin recording daily history."
            onOpenAddModal={onOpenAddModal}
            onOpenImportModal={onOpenImportModal}
          />
        ) : (
          <>
            <HeatmapGrid
              days={overallHeatmapData}
              gridLabel="Overall daily completions over the past 52 weeks"
              scopeLabel={OVERALL_SCOPE_LABEL}
              selectedDate={overallSelectedDate}
              variant="overall"
              onSelectDay={handleSelectDay}
              isLoadingOlderDays={showHistoryLoading}
              recentWindowStartDate={recentWindowStartDate}
            />

            <div
              aria-live="polite"
              className="pt-3 border-t border-subtle flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 text-sm"
            >
              {activeDetail ? (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-serif text-base font-medium text-main">
                      {activeDetail.displayDate}
                    </span>
                    <span className="text-xs text-muted">{activeDetail.scopeLabel}</span>
                    <span
                      className={`font-mono text-xs tabular-nums font-medium ${
                        activeDetail.total === 0 && activeDetail.skippedCount > 0
                          ? 'text-sub'
                          : 'text-positive'
                      }`}
                    >
                      {activeDetail.total === 0
                        ? activeDetail.skippedCount > 0
                          ? activeDetail.scopeLabel === OVERALL_SCOPE_LABEL
                            ? `${activeDetail.skippedCount} ${activeDetail.skippedCount === 1 ? 'habit' : 'habits'} skipped`
                            : 'Skipped'
                          : 'No habits due'
                        : `${activeDetail.count} of ${activeDetail.total} completed`}
                    </span>
                  </div>
                  <div className="text-xs text-sub">
                    {activeDetail.completedHabits.length > 0
                      ? activeDetail.completedHabits.join(', ')
                      : activeDetail.total === 0
                        ? activeDetail.skippedCount > 0
                          ? 'Rest day — skipped habits protect streaks.'
                          : 'Nothing scheduled on this date.'
                        : 'No completions recorded.'}
                  </div>
                </>
              ) : (
                <p className="text-xs text-sub">
                  Select or focus any day square to inspect completions.
                </p>
              )}
            </div>
          </>
        )}
      </section>

      {activeHabits.length > 0 && (
        <section
          aria-labelledby="individual-heatmaps-heading"
          className="bg-card border border-main rounded-[12px] p-4 sm:p-6"
        >
          <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-subtle">
            <h2
              id="individual-heatmaps-heading"
              className="font-serif text-xl font-medium tracking-[-0.02em] text-main"
            >
              By habit
            </h2>
            <span className="text-xs font-mono tabular-nums text-muted">
              {activeHabits.length} {activeHabits.length === 1 ? 'habit' : 'habits'}
            </span>
          </div>

          <div className="divide-y divide-subtle">
            {activeHabits.map((habit, index) => {
              const observed = rowVisibility.get(habit.id);
              const isIntersecting = observed ?? index < INITIAL_EAGER_HABIT_ROWS;
              const stats = resolvedStatsByHabit.get(habit.id)!;
              const habitLogs = logsByHabit.get(habit.id) ?? EMPTY_HABIT_LOGS;

              return (
                <HabitHeatmapRow
                  key={habit.id}
                  habit={habit}
                  icon={getHabitIcon(habit.icon)}
                  stats={stats}
                  habitLogs={habitLogs}
                  calendarWindow={calendarWindow}
                  pausePeriods={pausePeriods}
                  selectedDate={activeDetail?.scopeLabel === habit.title ? activeDetail.date : null}
                  isIntersecting={isIntersecting}
                  onSelectDay={handleSelectDay}
                  onInspectHabit={onInspectHabit}
                  onRegisterRow={registerRow}
                  isLoadingHistory={showHistoryLoading}
                  isLimitedTo60Days={isLimitedTo60Days}
                  recentWindowStartDate={recentWindowStartDate}
                />
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
