'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Flame } from 'lucide-react';
import { loadHistoricalLogs, useHabitStoreSelector } from '../lib/store';
import { Habit, HabitLog, HabitStats } from '../lib/types';
import { getHabitCategoryLabel } from '../lib/utils/categories';
import {
  formatShortDate,
  getHabitCreatedDateString,
  getTodayDateString,
  getWeeklyTarget,
  isWeeklyQuotaHabit,
} from '../lib/utils/date';
import {
  buildHabitMonthCalendar,
  calculateHabitDetailAnalytics,
  type HabitCalendarDay,
  type HabitNumericTrendPoint,
} from '../lib/utils/streaks';
import { ModalShell } from './ui/ModalShell';
import { Progress } from './ui/progress';

export interface HabitDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  habit: Habit;
  logs: Record<string, HabitLog>;
  stats: HabitStats;
  referenceDate?: Date;
}

const CALENDAR_WEEKDAYS = [
  { initial: 'S', full: 'Sunday' },
  { initial: 'M', full: 'Monday' },
  { initial: 'T', full: 'Tuesday' },
  { initial: 'W', full: 'Wednesday' },
  { initial: 'T', full: 'Thursday' },
  { initial: 'F', full: 'Friday' },
  { initial: 'S', full: 'Saturday' },
] as const;
const CUSTOM_DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatFrequencySummary(habit: Habit): string {
  if (isWeeklyQuotaHabit(habit)) {
    const target = getWeeklyTarget(habit);
    return `${target}× / week`;
  }
  switch (habit.frequency) {
    case 'daily':
      return 'Daily';
    case 'weekdays':
      return 'Weekdays';
    case 'weekends':
      return 'Weekends';
    case 'custom':
      if (habit.custom_days && habit.custom_days.length > 0) {
        return habit.custom_days
          .slice()
          .sort((a, b) => a - b)
          .map((d) => CUSTOM_DAY_SHORT[d] ?? '')
          .filter(Boolean)
          .join(', ');
      }
      return 'Custom';
    case 'weekly':
      return 'Weekly';
    default:
      return 'Daily';
  }
}

function buildSparklineGeometry(points: HabitNumericTrendPoint[], targetValue: number) {
  const width = 280;
  const height = 44;
  const padY = 5;
  const usableHeight = height - padY * 2;
  const maxVal = Math.max(
    1,
    targetValue > 0 ? targetValue : 0,
    ...points.map((p) => (Number.isFinite(p.value) ? p.value : 0))
  );

  const count = points.length;
  const coords = points.map((p, idx) => {
    const x = count > 1 ? (idx / (count - 1)) * width : width / 2;
    const clamped = Math.max(0, Math.min(maxVal, p.value));
    const y = padY + usableHeight - (clamped / maxVal) * usableHeight;
    return {
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
    };
  });

  const baselineValue = targetValue > 0 ? targetValue : maxVal / 2;
  const baselineY =
    Math.round(
      (padY + usableHeight - (Math.min(maxVal, baselineValue) / maxVal) * usableHeight) * 10
    ) / 10;

  return {
    polylinePoints: coords.map((c) => `${c.x},${c.y}`).join(' '),
    lastPoint: coords[coords.length - 1] ?? { x: width, y: height - padY },
    baselineY,
  };
}

function getCalendarCellLabel(day: HabitCalendarDay, habit: Habit): string {
  const isDont = habit.nature === 'dont';
  const unit = habit.target_unit?.trim();
  const valueSuffix =
    habit.type === 'number' && day.value > 0
      ? ` (${day.value.toLocaleString()}${unit ? ` ${unit}` : ''})`
      : '';

  switch (day.status) {
    case 'completed':
      return `${day.date}: ${isDont ? 'Clean' : 'Completed'}${valueSuffix}`;
    case 'skipped':
      return `${day.date}: Skipped`;
    case 'missed':
      return `${day.date}: ${isDont ? 'Slipped' : 'Missed'}${valueSuffix}`;
    case 'not_due':
      return `${day.date}: Not scheduled`;
    case 'before_creation':
      return `${day.date}: Before habit started`;
    case 'future':
    default:
      return `${day.date}: Upcoming`;
  }
}

export function HabitDetailModal({
  isOpen,
  onClose,
  habit,
  logs,
  stats,
  referenceDate,
}: HabitDetailModalProps) {
  const isHistoryLoaded = useHabitStoreSelector((state) => state.isHistoryLoaded);
  const now = useMemo(() => referenceDate ?? new Date(), [referenceDate]);

  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() => ({
    year: now.getFullYear(),
    month: now.getMonth(),
  }));

  useEffect(() => {
    if (isOpen && !isHistoryLoaded) {
      void loadHistoricalLogs();
    }
  }, [isOpen, isHistoryLoaded]);

  const isDont = habit.nature === 'dont';
  const isWeekly = isWeeklyQuotaHabit(habit);
  const todayStr = getTodayDateString();
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);

  const detail = useMemo(() => calculateHabitDetailAnalytics(habit, logs, now), [habit, logs, now]);

  const calendar = useMemo(
    () => buildHabitMonthCalendar(habit, logs, viewMonth.year, viewMonth.month, now),
    [habit, logs, viewMonth.year, viewMonth.month, now]
  );

  const calendarWeeks = useMemo(() => {
    const slots: Array<HabitCalendarDay | null> = [
      ...Array.from({ length: calendar.leadingEmptyCells }, () => null),
      ...calendar.days,
    ];
    const remainder = slots.length % 7;
    if (remainder !== 0) {
      for (let i = 0; i < 7 - remainder; i++) {
        slots.push(null);
      }
    }
    const rows: Array<Array<HabitCalendarDay | null>> = [];
    for (let i = 0; i < slots.length; i += 7) {
      rows.push(slots.slice(i, i + 7));
    }
    return rows;
  }, [calendar.leadingEmptyCells, calendar.days]);

  const handlePrevMonth = () => {
    setViewMonth((prev) =>
      prev.month === 0
        ? { year: prev.year - 1, month: 11 }
        : { year: prev.year, month: prev.month - 1 }
    );
  };

  const handleNextMonth = () => {
    if (!calendar.canGoNext) return;
    setViewMonth((prev) =>
      prev.month === 11
        ? { year: prev.year + 1, month: 0 }
        : { year: prev.year, month: prev.month + 1 }
    );
  };

  const categoryLabel = getHabitCategoryLabel(habit.category);
  const frequencyLabel = formatFrequencySummary(habit);
  const unit = habit.target_unit?.trim() || '';
  const subtitleParts = [categoryLabel, frequencyLabel];
  if (habit.type === 'number') {
    subtitleParts.push(
      `${habit.target_value.toLocaleString()}${unit ? ` ${unit}` : ''} ${isDont ? 'limit' : 'target'}`
    );
  } else if (isDont) {
    subtitleParts.push('Quit habit');
  }

  const streakUnitSingular = isWeekly ? 'week' : isDont ? 'clean day' : 'day';
  const streakUnitPlural = isWeekly ? 'weeks' : isDont ? 'clean days' : 'days';
  const currentStreakLabel = `${stats.currentStreak} ${
    stats.currentStreak === 1 ? streakUnitSingular : streakUnitPlural
  }`;
  const longestStreakLabel = `${stats.longestStreak} ${
    stats.longestStreak === 1 ? streakUnitSingular : streakUnitPlural
  }`;

  const sparkline = useMemo(() => {
    if (!detail.numericSummary) return null;
    return buildSparklineGeometry(
      detail.numericSummary.trend30Days,
      detail.numericSummary.targetValue
    );
  }, [detail.numericSummary]);

  const numericTotalDisplay = detail.numericSummary
    ? `${detail.numericSummary.totalLogged.toLocaleString()}${unit ? ` ${unit}` : ''}`
    : null;
  const numericAvgDisplay = detail.numericSummary
    ? `${detail.numericSummary.dailyAverage.toLocaleString()}${unit ? ` ${unit}` : ''} daily avg`
    : null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title={habit.title}
      description={subtitleParts.join(' · ')}
    >
      <div className="-mx-5 -mt-4 -mb-6">
        {/* 1. Habit Strength Header */}
        <section
          aria-label="Habit strength"
          className="px-5 sm:px-6 py-5 flex items-center gap-5 sm:gap-6"
        >
          <span className="font-serif text-[40px] sm:text-[44px] font-normal tracking-[-0.02em] leading-none text-positive tabular-nums shrink-0">
            {stats.habitStrength}%
          </span>
          <div className="flex-1 min-w-0 space-y-2">
            <Progress
              value={stats.habitStrength}
              max={100}
              size="lg"
              label={`${habit.title} habit strength`}
              indicatorColor="var(--positive)"
            />
            <p className="text-xs sm:text-sm text-sub leading-snug">
              {isDont
                ? 'Habit strength · Decays gradually on slips, frozen on skips'
                : 'Habit strength · Decays gradually on missed days, frozen on skips'}
            </p>
          </div>
        </section>

        {/* 2. Three-Column Hairline Metric Strip */}
        <section
          aria-label="Habit summary metrics"
          className="border-t border-subtle grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-subtle"
        >
          {/* Current streak */}
          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <div className="text-xs font-medium text-muted">
              {isDont ? 'Clean streak' : 'Current streak'}
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              <Flame className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
              <span className="font-serif text-xl sm:text-2xl font-medium tracking-[-0.01em] text-main tabular-nums">
                {currentStreakLabel}
              </span>
            </div>
            <p className="mt-1 text-xs font-mono tabular-nums text-muted">
              Best: {longestStreakLabel}
            </p>
          </div>

          {/* 30-day rate */}
          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <div className="text-xs font-medium text-muted">
              {isDont ? '30-day clean rate' : '30-day rate'}
            </div>
            <div className="mt-1.5">
              <span className="font-mono text-lg font-medium text-main tabular-nums">
                {stats.completionRate30Days}%
              </span>
            </div>
            <p className="mt-1 text-xs font-mono tabular-nums text-muted">
              {detail.completedIn30Days} of {detail.dueIn30Days}{' '}
              {isWeekly ? 'target' : isDont ? 'clean days' : 'days'}
            </p>
          </div>

          {/* Total logged / clean */}
          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <div className="text-xs font-medium text-muted">
              {habit.type === 'number'
                ? 'Total logged'
                : isDont
                  ? 'Total clean days'
                  : 'Total completions'}
            </div>
            <div className="mt-1.5">
              <span className="font-mono text-lg font-medium text-main tabular-nums">
                {numericTotalDisplay ??
                  `${stats.totalCompletions.toLocaleString()} ${
                    isDont
                      ? stats.totalCompletions === 1
                        ? 'day'
                        : 'days'
                      : stats.totalCompletions === 1
                        ? 'time'
                        : 'times'
                  }`}
              </span>
            </div>
            <p className="mt-1 text-xs font-mono tabular-nums text-muted">
              {numericAvgDisplay ?? `Since ${formatShortDate(createdDateStr)}`}
            </p>
          </div>
        </section>

        {/* 3, 4 & 5. Two-Column Lower Section */}
        <div className="border-t border-subtle grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-subtle">
          {/* Left Column: 90-day Weekday Bar Chart + Optional 30-day Numeric Sparkline */}
          <div className="px-5 sm:px-6 py-5 sm:py-6 flex flex-col justify-between gap-6">
            <div>
              <h3 className="text-sm font-medium text-main mb-4">Weekday consistency (90 days)</h3>
              <div
                className="grid grid-cols-7 gap-2 items-end h-32 pt-2"
                role="list"
                aria-label="90-day weekday consistency"
              >
                {detail.weekdayRates90Days.map((item) => (
                  <div
                    key={item.day}
                    role="listitem"
                    aria-label={`${item.day}${item.isToday ? ' (today)' : ''}: ${item.rate}% (${item.doneCount} of ${item.dueCount})`}
                    className="flex flex-col items-center gap-1.5 h-full justify-end"
                  >
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        item.isToday ? 'text-accent font-medium' : 'text-muted'
                      }`}
                    >
                      {item.rate}%
                    </span>
                    <div className="w-3 h-16 rounded-[4px] bg-subtle overflow-hidden flex items-end">
                      <div
                        className="w-full rounded-[4px] transition-transform duration-200 ease-out origin-bottom"
                        style={{
                          height: `${item.rate > 0 ? Math.max(8, item.rate) : 0}%`,
                          backgroundColor: item.isToday ? 'var(--accent)' : 'var(--positive)',
                        }}
                      />
                    </div>
                    <span
                      className={`text-[11px] font-mono ${
                        item.isToday ? 'text-accent font-medium' : 'text-muted'
                      }`}
                    >
                      {item.day}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {detail.numericSummary && sparkline && (
              <div className="pt-4 border-t border-subtle">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <span className="text-xs font-medium text-sub">30-day volume trend</span>
                  <span className="text-xs font-mono tabular-nums text-muted">
                    {unit || 'value'} / day
                  </span>
                </div>
                <svg
                  role="img"
                  aria-label={`30-day volume trend for ${habit.title}, averaging ${detail.numericSummary.dailyAverage}${unit ? ` ${unit}` : ''} per day`}
                  className="w-full h-11 overflow-visible"
                  fill="none"
                  viewBox="0 0 280 44"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <line
                    stroke="var(--border-main)"
                    strokeDasharray="2 3"
                    strokeWidth="1"
                    x1="0"
                    x2="280"
                    y1={sparkline.baselineY}
                    y2={sparkline.baselineY}
                  />
                  <polyline
                    points={sparkline.polylinePoints}
                    stroke="var(--positive)"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.75"
                  />
                  <circle
                    cx={sparkline.lastPoint.x}
                    cy={sparkline.lastPoint.y}
                    fill="var(--positive)"
                    r="2.75"
                  />
                </svg>
              </div>
            )}
          </div>

          {/* Right Column: Navigable Monthly Calendar */}
          <div className="px-5 sm:px-6 py-5 sm:py-6">
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-sm font-medium text-main">{calendar.monthLabel}</h3>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  aria-label="Previous month"
                  className="w-8 h-8 flex items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  disabled={!calendar.canGoNext}
                  aria-label="Next month"
                  className="w-8 h-8 flex items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle disabled:opacity-35 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <table
              className="w-full table-fixed border-separate border-spacing-1.5"
              aria-label={`${habit.title} ${calendar.monthLabel} completion calendar`}
            >
              <thead>
                <tr>
                  {CALENDAR_WEEKDAYS.map((weekday) => (
                    <th
                      key={weekday.full}
                      scope="col"
                      className="pb-0.5 text-center text-[11px] font-mono font-normal text-muted"
                    >
                      <span aria-hidden="true">{weekday.initial}</span>
                      <span className="sr-only">{weekday.full}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {calendarWeeks.map((week, weekIndex) => (
                  <tr key={`${calendar.monthLabel}-week-${weekIndex}`}>
                    {week.map((day, dayIndex) => {
                      if (!day) {
                        return (
                          <td
                            key={`empty-${calendar.monthLabel}-${weekIndex}-${dayIndex}`}
                            className="p-0"
                          >
                            <div className="aspect-square" />
                          </td>
                        );
                      }

                      const cellStyle =
                        day.status === 'completed'
                          ? 'bg-positive text-(--positive-fg)'
                          : day.status === 'skipped'
                            ? 'border border-dashed border-strong bg-transparent text-sub'
                            : day.status === 'missed'
                              ? isDont
                                ? 'bg-destructive-soft text-destructive'
                                : 'bg-subtle text-sub'
                              : 'bg-subtle/45 text-muted';

                      const todayRing = day.isToday
                        ? 'ring-2 ring-(--accent) ring-offset-1 ring-offset-(--bg-card) font-medium'
                        : '';

                      const label = getCalendarCellLabel(day, habit);

                      return (
                        <td key={day.date} className="p-0">
                          <div
                            title={label}
                            className={`aspect-square rounded-[6px] flex items-center justify-center text-xs font-mono tabular-nums ${cellStyle} ${todayRing}`}
                          >
                            <span aria-hidden="true">{day.dayOfMonth}</span>
                            <span className="sr-only">{label}</span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4 pt-3 border-t border-subtle flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-positive" aria-hidden="true" />
                {isDont ? 'Clean' : 'Done'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-[3px] border border-dashed border-strong"
                  aria-hidden="true"
                />
                Skipped
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-[3px] ${
                    isDont ? 'bg-destructive-soft border border-(--destructive)/40' : 'bg-subtle'
                  }`}
                  aria-hidden="true"
                />
                {isDont ? 'Slipped' : 'Missed'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
