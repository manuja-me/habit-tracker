'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Flame } from 'lucide-react';
import { useHabitStore } from '../lib/store';
import { Habit, HabitLog, HabitStats } from '../lib/types';
import { formatDisplayDate } from '../lib/utils/date';
import { getHabitIcon } from '../lib/utils/icons';
import { calculateHabitStats, generateHeatmapData } from '../lib/utils/streaks';

interface MinimalHeatmapProps {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  statsMap?: Record<string, HabitStats>;
}

interface SelectedDayDetail {
  date: string;
  count: number;
  total: number;
  completedHabits: string[];
  scopeLabel: string;
}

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

export function MinimalHeatmap({ habits, logs, statsMap }: MinimalHeatmapProps) {
  const { loadHistoricalLogs } = useHabitStore();

  useEffect(() => {
    void loadHistoricalLogs();
  }, [loadHistoricalLogs]);

  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);

  const overallHeatmapData = useMemo(() => generateHeatmapData(habits, logs, 364), [habits, logs]);

  const overallWeeks = useMemo(() => {
    const cols: (typeof overallHeatmapData)[] = [];
    for (let i = 0; i < overallHeatmapData.length; i += 7) {
      cols.push(overallHeatmapData.slice(i, i + 7));
    }
    return cols;
  }, [overallHeatmapData]);

  const latestDay = overallHeatmapData[overallHeatmapData.length - 1];

  const [selectedDay, setSelectedDay] = useState<SelectedDayDetail | null>(() =>
    latestDay
      ? {
          date: latestDay.date,
          count: latestDay.count,
          total: latestDay.total,
          completedHabits: latestDay.completedHabits,
          scopeLabel: 'All habits',
        }
      : null
  );

  const activeDays = useMemo(
    () => overallHeatmapData.filter((d) => d.count > 0 && d.total > 0).length,
    [overallHeatmapData]
  );

  const totalCheckins = useMemo(
    () => overallHeatmapData.reduce((acc, d) => acc + (d.total > 0 ? d.count : 0), 0),
    [overallHeatmapData]
  );

  const individualHeatmaps = useMemo(() => {
    return activeHabits.map((habit) => {
      const data = generateHeatmapData(habits, logs, 364, habit.id);
      const cols: (typeof data)[] = [];
      for (let i = 0; i < data.length; i += 7) {
        cols.push(data.slice(i, i + 7));
      }
      const stats = statsMap?.[habit.id] ?? calculateHabitStats(habit, logs);
      return { habit, stats, weeks: cols };
    });
  }, [activeHabits, habits, logs, statsMap]);

  const activeDetail: SelectedDayDetail | null =
    selectedDay ||
    (latestDay
      ? {
          date: latestDay.date,
          count: latestDay.count,
          total: latestDay.total,
          completedHabits: latestDay.completedHabits,
          scopeLabel: 'All habits',
        }
      : null);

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
            <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-2">
              <div
                className="flex gap-1 min-w-[680px] justify-between"
                role="group"
                aria-label="Overall daily completions over the past 52 weeks"
              >
                {overallWeeks.map((week, wIdx) => (
                  <div key={wIdx} className="flex flex-col gap-1">
                    {week.map((day) => {
                      const isSelected =
                        activeDetail?.scopeLabel === 'All habits' && activeDetail.date === day.date;
                      const ariaText =
                        day.total === 0
                          ? `${formatDisplayDate(day.date)}: No habits due`
                          : `${formatDisplayDate(day.date)}: ${day.count} of ${day.total} completed`;

                      return (
                        <button
                          key={day.date}
                          type="button"
                          onClick={() =>
                            setSelectedDay({
                              date: day.date,
                              count: day.count,
                              total: day.total,
                              completedHabits: day.completedHabits,
                              scopeLabel: 'All habits',
                            })
                          }
                          onFocus={() =>
                            setSelectedDay({
                              date: day.date,
                              count: day.count,
                              total: day.total,
                              completedHabits: day.completedHabits,
                              scopeLabel: 'All habits',
                            })
                          }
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

            <div
              aria-live="polite"
              className="pt-3 border-t border-subtle flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 text-sm"
            >
              {activeDetail ? (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-serif text-base font-medium text-main">
                      {formatDisplayDate(activeDetail.date)}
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
            {individualHeatmaps.map(({ habit, stats, weeks }) => {
              const IconComp = getHabitIcon(habit.icon);

              return (
                <div key={habit.id} className="py-5 first:pt-4 last:pb-1 space-y-3">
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
                      <span className="text-positive font-medium">
                        {stats.completionRate30Days}% (30d)
                      </span>
                      <span className="text-muted">{stats.totalCompletions} logged</span>
                    </div>
                  </div>

                  <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-1">
                    <div
                      className="flex gap-1 min-w-[680px] justify-between"
                      role="group"
                      aria-label={`${habit.title} daily completions over the past 52 weeks`}
                    >
                      {weeks.map((week, wIdx) => (
                        <div key={wIdx} className="flex flex-col gap-1">
                          {week.map((day) => {
                            const isSelected =
                              activeDetail?.scopeLabel === habit.title &&
                              activeDetail.date === day.date;
                            const ariaText =
                              day.total === 0
                                ? `${habit.title}, ${formatDisplayDate(day.date)}: Not scheduled`
                                : day.count > 0
                                  ? `${habit.title}, ${formatDisplayDate(day.date)}: Completed`
                                  : `${habit.title}, ${formatDisplayDate(day.date)}: Not completed`;

                            return (
                              <button
                                key={day.date}
                                type="button"
                                onClick={() =>
                                  setSelectedDay({
                                    date: day.date,
                                    count: day.count,
                                    total: day.total,
                                    completedHabits: day.completedHabits,
                                    scopeLabel: habit.title,
                                  })
                                }
                                onFocus={() =>
                                  setSelectedDay({
                                    date: day.date,
                                    count: day.count,
                                    total: day.total,
                                    completedHabits: day.completedHabits,
                                    scopeLabel: habit.title,
                                  })
                                }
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
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
