'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Flame, LucideIcon } from 'lucide-react';
import { useHabitStore } from '../lib/store';
import { Habit, HabitLog, HabitStats, HeatmapDay } from '../lib/types';
import { getRecentHistoryWindowStartDate, hasHabitsOlderThanRecentWindow } from '../lib/utils/date';
import { getHabitIcon } from '../lib/utils/icons';
import {
  buildHeatmapCalendarWindow,
  calculateHabitStats,
  generateHeatmapData,
} from '../lib/utils/streaks';
import { HistoryLoadErrorBanner } from './HistoryLoadErrorBanner';

interface MinimalHeatmapProps {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  statsMap?: Record<string, HabitStats>;
}

interface SelectedDayDetail {
  date: string;
  displayDate: string;
  count: number;
  total: number;
  completedHabits: string[];
  scopeLabel: string;
}

const OVERALL_SCOPE_LABEL = 'All habits';
const DAYS_PER_WEEK = 7;

const HEATMAP_LEVEL_VARS = [
  'var(--heatmap-0)',
  'var(--heatmap-1)',
  'var(--heatmap-2)',
  'var(--heatmap-3)',
  'var(--heatmap-4)',
] as const;

function getCellBackground(level: number): string {
  const clamped = Math.min(4, Math.max(0, Math.round(level)));
  return HEATMAP_LEVEL_VARS[clamped];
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
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollLeft = container.scrollWidth;
    }
  }, []);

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

  const selectDay = (day: HeatmapDay, index: number) => {
    setActiveIndex(index);
    onSelectDay(day, scopeLabel);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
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
    const targetButton = cellRefs.current[nextIndex];
    if (targetButton) {
      targetButton.focus();
      targetButton.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      className={`overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 ${scrollPaddingClass}`}
    >
      <div
        role="grid"
        aria-label={gridLabel}
        aria-busy={isLoadingOlderDays || undefined}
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
                    ? `${day.displayDate}: No habits due`
                    : `${day.displayDate}: ${day.count} of ${day.total} completed`
                  : day.total === 0
                    ? `${scopeLabel}, ${day.displayDate}: Not scheduled`
                    : day.count > 0
                      ? `${scopeLabel}, ${day.displayDate}: Completed`
                      : `${scopeLabel}, ${day.displayDate}: Not completed`;

              return (
                <div key={day.date} role="gridcell" className="flex items-center justify-center">
                  <button
                    ref={(el) => {
                      cellRefs.current[index] = el;
                    }}
                    type="button"
                    tabIndex={index === safeActiveIndex ? 0 : -1}
                    onClick={() => selectDay(day, index)}
                    onFocus={() => selectDay(day, index)}
                    onKeyDown={(event) => handleKeyDown(event, index)}
                    aria-label={ariaText}
                    aria-pressed={isSelected}
                    className="min-w-6 min-h-6 w-6 h-6 p-0 flex items-center justify-center rounded-[4px] bg-transparent border-0 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-inset"
                  >
                    <span
                      aria-hidden="true"
                      className={`block w-3.5 h-3.5 rounded-[3px] border transition-transform duration-100 ${
                        isLoadingCell
                          ? 'border-subtle bg-subtle animate-pulse'
                          : day.level === 0
                            ? 'border-subtle'
                            : 'border-transparent'
                      } ${
                        isSelected
                          ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-card)]'
                          : ''
                      }`}
                      style={
                        isLoadingCell
                          ? undefined
                          : { backgroundColor: getCellBackground(day.level) }
                      }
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
  days: HeatmapDay[];
  selectedDate: string | null;
  onSelectDay: (day: HeatmapDay, scopeLabel: string) => void;
  isLoadingHistory?: boolean;
  isLimitedTo60Days?: boolean;
  recentWindowStartDate?: string;
}

const HabitHeatmapRow = React.memo(function HabitHeatmapRow({
  habit,
  icon: IconComp,
  stats,
  days,
  selectedDate,
  onSelectDay,
  isLoadingHistory = false,
  isLimitedTo60Days = false,
  recentWindowStartDate,
}: HabitHeatmapRowProps) {
  return (
    <div className="py-5 first:pt-4 last:pb-1 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 ${
              habit.nature === 'dont'
                ? 'bg-destructive-soft text-destructive'
                : 'bg-subtle text-sub'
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
            {stats.currentStreak}d streak
          </span>
          <span className="text-positive font-medium">{stats.completionRate30Days}% (30d)</span>
          {isLoadingHistory ? (
            <span
              role="status"
              aria-label={`Loading ${habit.title} total completions`}
              className="inline-block h-4 w-16 rounded-[4px] bg-subtle animate-pulse align-middle"
            />
          ) : (
            <span className="text-muted">
              {stats.totalCompletions} logged{isLimitedTo60Days ? ' (60d)' : ''}
            </span>
          )}
        </div>
      </div>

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
    </div>
  );
});

export function MinimalHeatmap({ habits, logs, statsMap }: MinimalHeatmapProps) {
  const {
    isLoadingHistory,
    isHistoryLoaded,
    historyError,
    currentUser,
    isCloudReady,
    loadHistoricalLogs,
  } = useHabitStore();

  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);
  const hasOlderHabits = useMemo(
    () => hasHabitsOlderThanRecentWindow(activeHabits),
    [activeHabits]
  );
  const recentWindowStartDate = useMemo(() => getRecentHistoryWindowStartDate(), []);
  const showHistoryLoading =
    hasOlderHabits &&
    !isHistoryLoaded &&
    !historyError &&
    (isLoadingHistory || (Boolean(currentUser) && isCloudReady));
  const isLimitedTo60Days = Boolean(historyError) && !isHistoryLoaded;

  useEffect(() => {
    if (hasOlderHabits) {
      void loadHistoricalLogs();
    }
  }, [hasOlderHabits, loadHistoricalLogs]);

  const { overallHeatmapData, activeDays, totalCheckins, individualHeatmaps } = useMemo(() => {
    const calendarWindow = buildHeatmapCalendarWindow(364);
    const overall = generateHeatmapData(habits, logs, 364, undefined, calendarWindow);

    let activeDaysCount = 0;
    let totalCheckinsCount = 0;
    for (const day of overall) {
      if (day.total > 0) {
        if (day.count > 0) activeDaysCount++;
        totalCheckinsCount += day.count;
      }
    }

    const individual = activeHabits.map((habit) => {
      const days = generateHeatmapData(habits, logs, 364, habit.id, calendarWindow);
      const stats = statsMap?.[habit.id] ?? calculateHabitStats(habit, logs);
      return { habit, icon: getHabitIcon(habit.icon), stats, days };
    });

    return {
      overallHeatmapData: overall,
      activeDays: activeDaysCount,
      totalCheckins: totalCheckinsCount,
      individualHeatmaps: individual,
    };
  }, [activeHabits, habits, logs, statsMap]);

  const latestDay = overallHeatmapData[overallHeatmapData.length - 1];

  const [selectedDay, setSelectedDay] = useState<SelectedDayDetail | null>(() =>
    latestDay
      ? {
          date: latestDay.date,
          displayDate: latestDay.displayDate,
          count: latestDay.count,
          total: latestDay.total,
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
        prev.completedHabits === day.completedHabits
      ) {
        return prev;
      }
      return {
        date: day.date,
        displayDate: day.displayDate,
        count: day.count,
        total: day.total,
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
            <h2
              id="heatmap-heading"
              className="font-serif text-2xl sm:text-[26px] font-medium tracking-[-0.02em] leading-[1.2] text-main"
            >
              Consistency heatmap
            </h2>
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

          <div
            role="region"
            className="flex items-center gap-1.5 text-xs text-muted self-start sm:self-auto"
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
        </div>

        {historyError && (
          <HistoryLoadErrorBanner
            message={historyError}
            isRetrying={isLoadingHistory}
            onRetry={() => void loadHistoricalLogs()}
          />
        )}

        {activeHabits.length === 0 ? (
          <div className="py-12 px-4 text-center max-w-md mx-auto">
            <h3 className="font-serif text-xl font-medium text-main">No habits to plot yet</h3>
            <p className="text-sm text-sub mt-2 leading-relaxed">
              Your 52-week consistency grid fills in as you log habits. Add a habit from the Today
              view to begin recording daily history.
            </p>
          </div>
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
                    <span className="font-mono text-xs tabular-nums text-positive font-medium">
                      {activeDetail.total === 0
                        ? 'No habits due'
                        : `${activeDetail.count} of ${activeDetail.total} completed`}
                    </span>
                  </div>
                  <div className="text-xs text-sub">
                    {activeDetail.completedHabits.length > 0
                      ? activeDetail.completedHabits.join(', ')
                      : activeDetail.total === 0
                        ? 'Nothing scheduled on this date.'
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
            {individualHeatmaps.map(({ habit, icon, stats, days }) => (
              <HabitHeatmapRow
                key={habit.id}
                habit={habit}
                icon={icon}
                stats={stats}
                days={days}
                selectedDate={activeDetail?.scopeLabel === habit.title ? activeDetail.date : null}
                onSelectDay={handleSelectDay}
                isLoadingHistory={showHistoryLoading}
                isLimitedTo60Days={isLimitedTo60Days}
                recentWindowStartDate={recentWindowStartDate}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
