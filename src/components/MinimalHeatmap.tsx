'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Flame, LucideIcon } from 'lucide-react';
import { useHabitStore } from '../lib/store';
import { Habit, HabitLog, HabitStats, HeatmapDay } from '../lib/types';
import { getHabitIcon } from '../lib/utils/icons';
import {
  buildHeatmapCalendarWindow,
  calculateHabitStats,
  generateHeatmapData,
} from '../lib/utils/streaks';

interface MinimalHeatmapProps {
  habits: Habit[];
  logs: Record<string, HabitLog>;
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

function chunkIntoWeeks(days: HeatmapDay[]): HeatmapDay[][] {
  const cols: HeatmapDay[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    cols.push(days.slice(i, i + 7));
  }
  return cols;
}

interface HeatmapGridProps {
  weeks: HeatmapDay[][];
  scopeLabel: string;
  groupAriaLabel: string;
  selectedDate: string | null;
  variant: 'overall' | 'habit';
  onSelectDay: (day: HeatmapDay, scopeLabel: string) => void;
  wrapperClassName: string;
}

const HeatmapGrid = React.memo(function HeatmapGrid({
  weeks,
  scopeLabel,
  groupAriaLabel,
  selectedDate,
  variant,
  onSelectDay,
  wrapperClassName,
}: HeatmapGridProps) {
  return (
    <div className={wrapperClassName}>
      <div
        className="flex gap-1 min-w-[680px] justify-between"
        role="group"
        aria-label={groupAriaLabel}
      >
        {weeks.map((week, wIdx) => (
          <div key={wIdx} className="flex flex-col gap-1">
            {week.map((day) => {
              const isSelected = selectedDate === day.date;
              const ariaText =
                variant === 'overall'
                  ? day.total === 0
                    ? `${day.displayDate}: No habits due`
                    : `${day.displayDate}: ${day.count} of ${day.total} completed`
                  : day.total === 0
                    ? `${scopeLabel}, ${day.displayDate}: Not scheduled`
                    : day.count > 0
                      ? `${scopeLabel}, ${day.displayDate}: Completed`
                      : `${scopeLabel}, ${day.displayDate}: Not completed`;

              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => onSelectDay(day, scopeLabel)}
                  onFocus={() => onSelectDay(day, scopeLabel)}
                  aria-label={ariaText}
                  aria-pressed={isSelected}
                  className={`w-3 h-3 rounded-[3px] border transition-transform duration-100 touch-manipulation ${
                    day.level === 0 ? 'border-subtle' : 'border-transparent'
                  } ${
                    isSelected
                      ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-card)]'
                      : ''
                  }`}
                  style={{ backgroundColor: getCellBackground(day.level) }}
                />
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
  weeks: HeatmapDay[][];
  selectedDate: string | null;
  onSelectDay: (day: HeatmapDay, scopeLabel: string) => void;
}

const HabitHeatmapRow = React.memo(function HabitHeatmapRow({
  habit,
  icon: IconComp,
  stats,
  weeks,
  selectedDate,
  onSelectDay,
}: HabitHeatmapRowProps) {
  return (
    <div className="py-5 first:pt-4 last:pb-1 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-[6px] flex items-center justify-center flex-shrink-0 ${
              habit.nature === 'dont'
                ? 'bg-destructive-soft text-destructive'
                : 'bg-subtle text-sub'
            }`}
            aria-hidden="true"
          >
            <IconComp className="w-3.5 h-3.5" />
          </span>
          <span className="text-sm font-medium text-main truncate">{habit.title}</span>
          <span className="text-xs text-muted px-2 py-0.5 rounded-[4px] bg-subtle flex-shrink-0">
            {habit.category}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-sub flex-shrink-0">
          <span className="inline-flex items-center gap-1 text-accent font-medium">
            <Flame className="w-3.5 h-3.5" aria-hidden="true" />
            {stats.currentStreak}d streak
          </span>
          <span className="text-positive font-medium">{stats.completionRate30Days}% (30d)</span>
          <span className="text-muted">{stats.totalCompletions} logged</span>
        </div>
      </div>

      <HeatmapGrid
        weeks={weeks}
        scopeLabel={habit.title}
        groupAriaLabel={`${habit.title} daily completions over the past 52 weeks`}
        selectedDate={selectedDate}
        variant="habit"
        onSelectDay={onSelectDay}
        wrapperClassName="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-1"
      />
    </div>
  );
});

export function MinimalHeatmap({ habits, logs }: MinimalHeatmapProps) {
  const { loadHistoricalLogs } = useHabitStore();

  useEffect(() => {
    void loadHistoricalLogs();
  }, [loadHistoricalLogs]);

  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);

  const { overallHeatmapData, overallWeeks, activeDays, totalCheckins, individualHeatmaps } =
    useMemo(() => {
      const calendarWindow = buildHeatmapCalendarWindow(364);
      const overall = generateHeatmapData(habits, logs, 364, undefined, calendarWindow);
      const weeks = chunkIntoWeeks(overall);

      let activeDaysCount = 0;
      let totalCheckinsCount = 0;
      for (const day of overall) {
        if (day.total > 0) {
          if (day.count > 0) activeDaysCount++;
          totalCheckinsCount += day.count;
        }
      }

      const individual = activeHabits.map((habit) => {
        const data = generateHeatmapData(habits, logs, 364, habit.id, calendarWindow);
        const stats = calculateHabitStats(habit, logs);
        return { habit, icon: getHabitIcon(habit.icon), stats, weeks: chunkIntoWeeks(data) };
      });

      return {
        overallHeatmapData: overall,
        overallWeeks: weeks,
        activeDays: activeDaysCount,
        totalCheckins: totalCheckinsCount,
        individualHeatmaps: individual,
      };
    }, [activeHabits, habits, logs]);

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
            <p className="text-xs sm:text-sm text-sub mt-1 font-mono tabular-nums">
              {totalCheckins.toLocaleString()} completions across {activeDays.toLocaleString()}{' '}
              active {activeDays === 1 ? 'day' : 'days'} (past 52 weeks)
            </p>
          </div>

          <div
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
              weeks={overallWeeks}
              scopeLabel={OVERALL_SCOPE_LABEL}
              groupAriaLabel="Overall daily completions over the past 52 weeks"
              selectedDate={overallSelectedDate}
              variant="overall"
              onSelectDay={handleSelectDay}
              wrapperClassName="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-2"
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
            <h3
              id="individual-heatmaps-heading"
              className="font-serif text-xl font-medium tracking-[-0.02em] text-main"
            >
              By habit
            </h3>
            <span className="text-xs font-mono tabular-nums text-muted">
              {activeHabits.length} {activeHabits.length === 1 ? 'habit' : 'habits'}
            </span>
          </div>

          <div className="divide-y divide-subtle">
            {individualHeatmaps.map(({ habit, icon, stats, weeks }) => (
              <HabitHeatmapRow
                key={habit.id}
                habit={habit}
                icon={icon}
                stats={stats}
                weeks={weeks}
                selectedDate={activeDetail?.scopeLabel === habit.title ? activeDetail.date : null}
                onSelectDay={handleSelectDay}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
