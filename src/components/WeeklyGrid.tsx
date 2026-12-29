'use client';

import React, { useMemo, useState } from 'react';
import { addDays, subDays } from 'date-fns';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Luggage,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
} from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus, PausePeriod } from '../lib/types';
import { getActivePausePeriod, isDateInPausePeriod } from '../lib/utils/pause-periods';
import { VacationModeBanner } from './VacationModeBanner';
import {
  formatDate,
  formatDayName,
  formatShortDate,
  getHabitCreatedDateString,
  getTodayDateString,
  getWeekDays,
  isHabitDueOnDate,
  isWeeklyQuotaHabit,
  parseDate,
} from '../lib/utils/date';
import {
  getToggledLog,
  isHabitChecked,
  isHabitSkipped,
  isHabitSlipped,
} from '../lib/utils/habit-input';
import { getHabitIcon } from '../lib/utils/icons';
import { getWeeklyQuotaProgress } from '../lib/utils/streaks';
import { EmptyHabitsState } from './EmptyHabitsState';

interface WeeklyGridProps {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onToggle: (
    habitId: string,
    dateStr: string,
    completed?: boolean,
    value?: number,
    status?: HabitLogStatus
  ) => void;
  pausePeriods?: PausePeriod[];
  onEditPauseDates?: () => void;
  onResumeEarly?: () => void;
  onOpenAddModal?: (nature?: 'do' | 'dont') => void;
  onOpenImportModal?: () => void;
}

export function WeeklyGrid({
  habits,
  logs,
  selectedDate,
  onSelectDate,
  onToggle,
  pausePeriods,
  onEditPauseDates,
  onResumeEarly,
  onOpenAddModal,
  onOpenImportModal,
}: WeeklyGridProps) {
  const [isSkipMode, setIsSkipMode] = useState(false);
  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const todayStr = getTodayDateString();
  const activePausePeriod = useMemo(
    () => getActivePausePeriod(selectedDate, pausePeriods),
    [selectedDate, pausePeriods]
  );
  const hasPausedDayInWeek = useMemo(
    () => weekDays.some((dStr) => isDateInPausePeriod(dStr, pausePeriods)),
    [weekDays, pausePeriods]
  );

  const handlePrevWeek = () => {
    onSelectDate(formatDate(subDays(parseDate(selectedDate), 7)));
  };

  const handleNextWeek = () => {
    onSelectDate(formatDate(addDays(parseDate(selectedDate), 7)));
  };

  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);
  const doHabits = useMemo(() => activeHabits.filter((h) => h.nature !== 'dont'), [activeHabits]);
  const dontHabits = useMemo(() => activeHabits.filter((h) => h.nature === 'dont'), [activeHabits]);

  const weekRangeLabel = `${formatShortDate(weekDays[0])} to ${formatShortDate(weekDays[6])}`;

  const renderHabitRow = (habit: Habit) => {
    const isDont = habit.nature === 'dont';
    const isWeekly = isWeeklyQuotaHabit(habit);
    const weeklyProgress = isWeekly
      ? getWeeklyQuotaProgress(habit, logs, weekDays[0], todayStr, undefined, pausePeriods)
      : null;
    const IconComponent = getHabitIcon(habit.icon);

    return (
      <tr key={habit.id} className="hover:bg-subtle/40 transition-colors">
        <th
          scope="row"
          className="py-2.5 pr-3 pl-1 sticky left-0 bg-card z-10 text-left font-normal border-r border-subtle align-middle"
        >
          <div className="flex items-center gap-2.5 max-w-[148px] sm:max-w-[220px]">
            <span
              className={`w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 ${
                isDont ? 'bg-destructive-soft text-destructive' : 'bg-subtle text-sub'
              }`}
              aria-hidden="true"
            >
              <IconComponent className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <span className="block text-sm font-sans font-medium text-main truncate">
                {habit.title}
              </span>
              {weeklyProgress && (
                <span
                  aria-label={`${weeklyProgress.completed} of ${weeklyProgress.target} completed this week`}
                  className={`block font-mono text-[11px] tabular-nums leading-tight mt-0.5 ${
                    weeklyProgress.isMet ? 'text-positive font-medium' : 'text-muted'
                  }`}
                >
                  {weeklyProgress.completed}/{weeklyProgress.target} this week
                </span>
              )}
            </div>
          </div>
        </th>

        {weekDays.map((dStr) => {
          const isToday = dStr === todayStr;
          const createdDateStr = getHabitCreatedDateString(habit, todayStr);
          const isDue = isHabitDueOnDate(habit, dStr, createdDateStr);
          const canSkipDate = dStr >= createdDateStr && dStr <= todayStr;
          const log = logs[`${habit.id}_${dStr}`];
          const dayLabel = `${formatDayName(dStr)} ${formatShortDate(dStr)}`;
          const todayCellClass = isToday ? 'bg-(--accent-soft)' : '';

          if (!isDue) {
            return (
              <td key={dStr} className={`py-2 px-1 text-center align-middle ${todayCellClass}`}>
                <span
                  className="inline-flex w-11 h-11 items-center justify-center text-muted text-xs select-none"
                  title="Not scheduled"
                >
                  <span className="w-2.5 h-[1.5px] bg-border-main" aria-hidden="true" />
                  <span className="sr-only">
                    {habit.title} not scheduled on {dayLabel}
                  </span>
                </span>
              </td>
            );
          }

          const isSkipped = isHabitSkipped(log);
          const isCompleted = isHabitChecked(habit, log);
          const isSlippedUp = isHabitSlipped(habit, log);
          const isDatePaused = isDateInPausePeriod(dStr, pausePeriods);
          const isPausedCell = Boolean(isDatePaused && !isSkipped && (isDont || !isCompleted));

          const toggleSkip = () => {
            if (!canSkipDate) return;
            if (isSkipped) {
              if (isDont) {
                onToggle(habit.id, dStr, true, 0, 'completed');
              } else {
                onToggle(habit.id, dStr, false, 0, 'incomplete');
              }
              return;
            }
            onToggle(habit.id, dStr, false, 0, 'skipped');
          };

          const handleCellClick = (e: React.MouseEvent<HTMLButtonElement>) => {
            if (isSkipMode || e.shiftKey) {
              toggleSkip();
              return;
            }
            const next = getToggledLog(habit, log);
            onToggle(
              habit.id,
              dStr,
              next.completed,
              next.value,
              next.completed ? 'completed' : 'incomplete'
            );
          };

          const handleCellContextMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
            if (!canSkipDate) return;
            e.preventDefault();
            toggleSkip();
          };

          const isDisabledInSkipMode = isSkipMode && !canSkipDate;

          if (isPausedCell) {
            return (
              <td key={dStr} className={`py-2 px-1 text-center align-middle ${todayCellClass}`}>
                <button
                  type="button"
                  disabled={isDont || isDisabledInSkipMode}
                  onClick={handleCellClick}
                  onContextMenu={handleCellContextMenu}
                  aria-pressed={false}
                  aria-label={
                    isDont
                      ? `${habit.title} on ${dayLabel}: paused for vacation`
                      : `${habit.title} on ${dayLabel}: paused for vacation. Mark complete voluntarily`
                  }
                  title={
                    isDont
                      ? 'Paused for vacation (streak protected)'
                      : 'Paused for vacation (streak protected). Click to log voluntarily'
                  }
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[8px] inline-flex items-center justify-center transition-[background-color,border-color,color,transform] duration-150 touch-manipulation border border-dashed border-strong bg-subtle/70 text-muted hover:border-accent hover:text-sub disabled:cursor-default disabled:hover:border-strong disabled:hover:text-muted"
                >
                  <Luggage className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </td>
            );
          }

          if (isSkipped) {
            return (
              <td key={dStr} className={`py-2 px-1 text-center align-middle ${todayCellClass}`}>
                <button
                  type="button"
                  disabled={isDisabledInSkipMode}
                  onClick={handleCellClick}
                  onContextMenu={handleCellContextMenu}
                  aria-pressed={isSkipMode ? true : false}
                  aria-label={
                    isSkipMode
                      ? `${habit.title} on ${dayLabel}: skipped. Clear skipped status`
                      : isDont
                        ? `${habit.title} on ${dayLabel}: skipped. Mark as clean`
                        : `${habit.title} on ${dayLabel}: skipped. Mark complete`
                  }
                  title={
                    isSkipMode
                      ? 'Skipped. Click to clear skipped status'
                      : 'Skipped (streak protected). Click to log or Shift+click to unskip'
                  }
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[8px] inline-flex items-center justify-center transition-[background-color,border-color,color,transform] duration-150 active:scale-95 touch-manipulation border border-dashed border-strong bg-subtle text-sub hover:border-accent hover:text-main disabled:opacity-45"
                >
                  <SkipForward className="w-4 h-4 stroke-[2.25]" aria-hidden="true" />
                </button>
              </td>
            );
          }

          if (isDont) {
            return (
              <td key={dStr} className={`py-2 px-1 text-center align-middle ${todayCellClass}`}>
                <button
                  type="button"
                  disabled={isDisabledInSkipMode}
                  onClick={handleCellClick}
                  onContextMenu={handleCellContextMenu}
                  aria-pressed={isSkipMode ? false : isCompleted}
                  aria-label={
                    isSkipMode
                      ? `${habit.title} on ${dayLabel}: ${isSlippedUp ? 'slipped' : 'clean'}. Mark as skipped`
                      : isSlippedUp
                        ? `${habit.title} on ${dayLabel}: slipped. Mark as clean`
                        : `${habit.title} on ${dayLabel}: clean. Mark as slipped`
                  }
                  title={
                    isDisabledInSkipMode
                      ? 'Future dates cannot be skipped'
                      : isSkipMode
                        ? 'Click to mark day as skipped'
                        : isSlippedUp
                          ? 'Slipped. Click to mark clean (Shift+click to skip)'
                          : 'Clean. Click if you slipped (Shift+click to skip)'
                  }
                  className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-[8px] inline-flex items-center justify-center transition-[background-color,border-color,color,transform] duration-150 active:scale-95 touch-manipulation border disabled:opacity-45 ${
                    isSlippedUp
                      ? 'bg-destructive text-(--destructive-fg) border-(--destructive)'
                      : 'bg-positive-soft text-positive border-(--positive)/40 hover:border-(--positive)'
                  }`}
                >
                  {isSlippedUp ? (
                    <ShieldAlert className="w-4 h-4 stroke-[2.25]" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 stroke-[2.25]" aria-hidden="true" />
                  )}
                </button>
              </td>
            );
          }

          return (
            <td key={dStr} className={`py-2 px-1 text-center align-middle ${todayCellClass}`}>
              <button
                type="button"
                disabled={isDisabledInSkipMode}
                onClick={handleCellClick}
                onContextMenu={handleCellContextMenu}
                aria-pressed={isSkipMode ? false : isCompleted}
                aria-label={
                  isSkipMode
                    ? `${habit.title} on ${dayLabel}: ${isCompleted ? 'completed' : 'incomplete'}. Mark as skipped`
                    : isCompleted
                      ? `${habit.title} on ${dayLabel}: completed. Mark incomplete`
                      : `${habit.title} on ${dayLabel}: incomplete. Mark complete`
                }
                title={
                  isDisabledInSkipMode
                    ? 'Future dates cannot be skipped'
                    : isSkipMode
                      ? 'Click to mark day as skipped'
                      : isCompleted
                        ? 'Completed. Click to mark incomplete (Shift+click to skip)'
                        : 'Incomplete. Click to complete (Shift+click to skip)'
                }
                className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-[8px] inline-flex items-center justify-center transition-[background-color,border-color,color,transform] duration-150 active:scale-95 touch-manipulation border disabled:opacity-45 ${
                  isCompleted
                    ? 'bg-positive text-(--positive-fg) border-(--positive)'
                    : 'bg-input text-transparent border-control hover:border-strong'
                }`}
              >
                <Check
                  className={`w-4 h-4 stroke-[2.75] transition-opacity duration-150 ${
                    isCompleted ? 'opacity-100' : 'opacity-0'
                  }`}
                  aria-hidden="true"
                />
              </button>
            </td>
          );
        })}
      </tr>
    );
  };

  return (
    <section
      aria-labelledby="weekly-overview-heading"
      className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6 space-y-4"
    >
      {activePausePeriod && onResumeEarly && (
        <VacationModeBanner
          pausePeriod={activePausePeriod}
          onEditDates={onEditPauseDates}
          onResumeEarly={onResumeEarly}
          compact={true}
        />
      )}

      <div className="bg-card border border-main rounded-[12px] p-4 sm:p-6 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-subtle">
          <div>
            <h1
              id="weekly-overview-heading"
              className="font-serif text-2xl sm:text-[26px] font-medium tracking-[-0.02em] leading-[1.2] text-main"
            >
              Weekly overview
            </h1>
            <p className="text-xs sm:text-sm font-mono tabular-nums text-muted mt-1">
              {weekRangeLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setIsSkipMode((prev) => !prev)}
              aria-pressed={isSkipMode}
              aria-label={
                isSkipMode
                  ? 'Exit skip mode'
                  : 'Enter skip mode to mark rest days on the weekly grid'
              }
              className={`min-h-[44px] sm:min-h-[38px] px-3 rounded-[8px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors touch-manipulation whitespace-nowrap ${
                isSkipMode
                  ? 'bg-subtle border-dashed border-accent text-main'
                  : 'bg-input border-control text-sub hover:border-strong hover:text-main'
              }`}
            >
              <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isSkipMode ? 'Skip mode: On' : 'Skip day'}</span>
            </button>

            <div
              role="group"
              aria-label="Week navigation"
              className="inline-flex items-center justify-between sm:justify-start gap-1 rounded-[8px] border border-control bg-input p-1"
            >
              <button
                type="button"
                onClick={handlePrevWeek}
                aria-label="Previous week"
                title="Previous week"
                className="w-11 h-11 min-w-[44px] min-h-[44px] sm:w-9 sm:h-9 sm:min-w-[36px] sm:min-h-[36px] rounded-[6px] inline-flex items-center justify-center text-sub hover:bg-subtle hover:text-main transition-colors touch-manipulation"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSelectDate(todayStr)}
                className="min-h-[44px] sm:min-h-[36px] px-3 rounded-[6px] text-xs font-medium text-sub hover:bg-subtle hover:text-main transition-colors touch-manipulation whitespace-nowrap"
              >
                Current week
              </button>
              <button
                type="button"
                onClick={handleNextWeek}
                aria-label="Next week"
                title="Next week"
                className="w-11 h-11 min-w-[44px] min-h-[44px] sm:w-9 sm:h-9 sm:min-w-[36px] sm:min-h-[36px] rounded-[6px] inline-flex items-center justify-center text-sub hover:bg-subtle hover:text-main transition-colors touch-manipulation"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {activeHabits.length === 0 ? (
          <EmptyHabitsState
            headingLevel="h2"
            title="No active habits yet"
            description="This grid shows Monday through Sunday check-ins once you have active habits. Add a habit or import existing data to start tracking your week."
            onOpenAddModal={onOpenAddModal}
            onOpenImportModal={onOpenImportModal}
          />
        ) : (
          <>
            <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 mt-2">
              <table className="w-full text-left border-collapse min-w-[540px]">
                <thead>
                  <tr className="border-b border-main">
                    <th
                      scope="col"
                      className="py-3 pr-3 pl-1 text-xs font-medium text-muted sticky left-0 bg-card z-10 border-r border-subtle align-bottom"
                    >
                      Habit
                    </th>
                    {weekDays.map((dStr) => {
                      const isToday = dStr === todayStr;
                      const isSelected = dStr === selectedDate;
                      const dayNum = formatShortDate(dStr).split(' ')[1];
                      const fullLabel = `${formatDayName(dStr)} ${formatShortDate(dStr)}${isToday ? ' (Today)' : ''}`;

                      return (
                        <th
                          key={dStr}
                          scope="col"
                          className={`p-1 text-center align-bottom ${
                            isToday
                              ? 'border-t-2 border-t-(--accent) bg-(--accent-soft)'
                              : 'border-t-2 border-t-transparent'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectDate(dStr)}
                            aria-pressed={isSelected}
                            aria-label={`Select ${fullLabel}`}
                            className={`w-full min-h-[44px] px-1.5 py-1.5 rounded-[6px] flex flex-col items-center justify-center gap-0.5 transition-colors touch-manipulation ${
                              isToday
                                ? 'text-accent'
                                : isSelected
                                  ? 'bg-subtle text-main'
                                  : 'text-sub hover:bg-subtle/60 hover:text-main'
                            }`}
                          >
                            <span className="text-[11px] font-medium leading-none">
                              {formatDayName(dStr)}
                            </span>
                            <span className="text-xs font-mono tabular-nums font-medium leading-none">
                              {dayNum}
                            </span>
                            {isToday && (
                              <span className="text-[10px] font-medium leading-none text-accent mt-0.5">
                                Today
                              </span>
                            )}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody className="divide-y divide-subtle">
                  {doHabits.length > 0 && dontHabits.length > 0 && (
                    <tr className="bg-card">
                      <th
                        scope="colgroup"
                        colSpan={weekDays.length + 1}
                        className="pt-4 pb-1.5 pl-1 text-left text-xs font-medium text-muted"
                      >
                        Daily habits ({doHabits.length})
                      </th>
                    </tr>
                  )}
                  {doHabits.map(renderHabitRow)}

                  {dontHabits.length > 0 && (
                    <tr className="bg-card">
                      <th
                        scope="colgroup"
                        colSpan={weekDays.length + 1}
                        className="pt-5 pb-1.5 pl-1 text-left text-xs font-medium text-destructive"
                      >
                        Habits to break ({dontHabits.length})
                      </th>
                    </tr>
                  )}
                  {dontHabits.map(renderHabitRow)}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <p>
                {isSkipMode
                  ? 'Skip mode active: click any eligible day to mark or clear a rest day.'
                  : 'Scheduled days shown from each habit\u2019s start date. Use Skip day or Shift+click to mark a rest day.'}
              </p>
              <div className="flex flex-wrap items-center gap-3" aria-label="Cell state legend">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-3.5 h-3.5 rounded-[4px] bg-positive border border-(--positive) inline-flex items-center justify-center text-(--positive-fg)"
                    aria-hidden="true"
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                  <span>Done</span>
                </span>
                {dontHabits.length > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-3.5 h-3.5 rounded-[4px] bg-destructive border border-(--destructive) inline-flex items-center justify-center text-(--destructive-fg)"
                      aria-hidden="true"
                    >
                      <ShieldAlert className="w-2.5 h-2.5" />
                    </span>
                    <span>Slipped</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-3.5 h-3.5 rounded-[4px] bg-subtle border border-dashed border-strong inline-flex items-center justify-center text-sub"
                    aria-hidden="true"
                  >
                    <SkipForward className="w-2.5 h-2.5" />
                  </span>
                  <span>Skipped</span>
                </span>
                {hasPausedDayInWeek && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-3.5 h-3.5 rounded-[4px] bg-subtle/70 border border-dashed border-strong inline-flex items-center justify-center text-muted"
                      aria-hidden="true"
                    >
                      <Luggage className="w-2.5 h-2.5" />
                    </span>
                    <span>Paused</span>
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
