'use client';

import { useState } from 'react';
import { CheckCircle2, ShieldAlert, ShieldCheck, SkipForward } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus } from '../lib/types';
import {
  AbsenceDetectionResult,
  acknowledgeAbsence,
  formatLastVisitReadable,
} from '../lib/utils/presence';
import { getHabitCreatedDateString, getTodayDateString } from '../lib/utils/date';
import {
  formatCatchUpDateLabel,
  getBuildStatusLabel,
  getNextBuildStatus,
  getNextQuitStatus,
  getQuitStatusLabel,
} from '../lib/utils/absenceCatchUp';
import { getHabitIcon } from '../lib/utils/icons';
import { ModalShell } from './ui/ModalShell';
import { CycleStateButton } from './ui/CycleStateButton';

interface AbsenceCatchUpModalProps {
  isOpen: boolean;
  userId: string;
  absence: AbsenceDetectionResult;
  habits: Habit[];
  logs: Record<string, HabitLog>;
  onClose: () => void;
  onSaveLogs: (
    newLogs: Array<{
      habitId: string;
      dateStr: string;
      completed: boolean;
      value: number;
      status?: HabitLogStatus;
    }>
  ) => void;
}

export function AbsenceCatchUpModal(props: AbsenceCatchUpModalProps) {
  if (!props.isOpen || !props.absence.wasAway) return null;
  return <AbsenceCatchUpModalDialog {...props} />;
}

function getEffectiveStatus(
  habit: Habit,
  key: string,
  pendingStatuses: Record<string, HabitLogStatus>,
  logs: Record<string, HabitLog>
): HabitLogStatus {
  if (pendingStatuses[key]) return pendingStatuses[key];
  const existing = logs[key];
  if (existing?.status === 'skipped') return 'skipped';
  if (habit.nature === 'dont') {
    return existing?.completed === false ? 'incomplete' : 'completed';
  }
  return existing?.completed ? 'completed' : 'incomplete';
}

function AbsenceCatchUpModalDialog({
  isOpen,
  userId,
  absence,
  habits,
  logs,
  onClose,
  onSaveLogs,
}: AbsenceCatchUpModalProps) {
  // Store pending status changes keyed by `${habitId}_${dateStr}` matching the log map.
  const [pendingStatuses, setPendingStatuses] = useState<Record<string, HabitLogStatus>>({});
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const todayStr = getTodayDateString();
  const dontHabits = habits.filter((h) => h.nature === 'dont' && !h.archived);
  const doHabits = habits.filter((h) => h.nature !== 'dont' && !h.archived);
  const missedDates = absence.missedDates.filter((dStr) => dStr <= todayStr);

  const isDateEligibleForHabit = (habit: Habit, dateStr: string) => {
    const createdDateStr = getHabitCreatedDateString(habit, todayStr);
    return dateStr >= createdDateStr && dateStr <= todayStr;
  };

  const handleCycleDo = (habit: Habit, dateStr: string) => {
    if (!isDateEligibleForHabit(habit, dateStr)) return;
    const key = `${habit.id}_${dateStr}`;
    const current = getEffectiveStatus(habit, key, pendingStatuses, logs);
    const next = getNextBuildStatus(current);
    setPendingStatuses((prev) => ({
      ...prev,
      [key]: next,
    }));
  };

  const handleCycleDont = (habit: Habit, dateStr: string) => {
    if (!isDateEligibleForHabit(habit, dateStr)) return;
    const key = `${habit.id}_${dateStr}`;
    // Quit habits default to clean ('completed'). Cycle: clean -> slipped -> rest day -> clean.
    const current = getEffectiveStatus(habit, key, pendingStatuses, logs);
    const next = getNextQuitStatus(current);
    setPendingStatuses((prev) => ({
      ...prev,
      [key]: next,
    }));
  };

  const unloggedDoPairs = doHabits.flatMap((habit) =>
    missedDates
      .filter((dStr) => isDateEligibleForHabit(habit, dStr))
      .filter((dStr) => {
        const key = `${habit.id}_${dStr}`;
        return getEffectiveStatus(habit, key, pendingStatuses, logs) === 'incomplete';
      })
      .map((dStr) => `${habit.id}_${dStr}`)
  );

  const handleMarkAllAsRestDays = () => {
    if (unloggedDoPairs.length === 0) return;
    const count = unloggedDoPairs.length;
    setPendingStatuses((prev) => {
      const next = { ...prev };
      for (const key of unloggedDoPairs) {
        next[key] = 'skipped';
      }
      return next;
    });
    setLiveAnnouncement(
      `Marked ${count} unlogged build habit ${count === 1 ? 'date' : 'dates'} as rest ${count === 1 ? 'day' : 'days'}.`
    );
  };

  const handleConfirm = () => {
    const logBatch: Array<{
      habitId: string;
      dateStr: string;
      completed: boolean;
      value: number;
      status?: HabitLogStatus;
    }> = [];

    Object.entries(pendingStatuses).forEach(([key, status]) => {
      const splitIndex = key.lastIndexOf('_');
      if (splitIndex === -1) return;
      const habitId = key.slice(0, splitIndex);
      const dateStr = key.slice(splitIndex + 1);
      const habit = habits.find((h) => h.id === habitId);
      if (!habit || !isDateEligibleForHabit(habit, dateStr)) return;

      if (status === 'skipped') {
        logBatch.push({ habitId, dateStr, completed: false, value: 0, status: 'skipped' });
        return;
      }

      const completed = status === 'completed';
      const isDont = habit.nature === 'dont';
      const value = isDont ? (completed ? 0 : 1) : completed ? habit.target_value : 0;
      logBatch.push({ habitId, dateStr, completed, value, status });
    });

    if (logBatch.length > 0) {
      onSaveLogs(logBatch);
    }

    acknowledgeAbsence(userId);
    onClose();
  };

  const handleDismiss = () => {
    acknowledgeAbsence(userId);
    onClose();
  };

  const hasContent = (dontHabits.length > 0 || doHabits.length > 0) && missedDates.length > 0;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleDismiss}
      maxWidth="2xl"
      title="Catch up on recent days"
      description={`${absence.hoursAway} hours since your last check-in (${formatLastVisitReadable(
        absence.previousVisitIso
      )}). Review missed days or mark rest days to protect your streaks.`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={handleDismiss} className="btn-secondary min-h-[44px]">
            Close without saving
          </button>
          <button type="button" onClick={handleConfirm} className="btn-primary min-h-[44px]">
            Save updates
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {liveAnnouncement}
        </div>
        {!hasContent ? (
          <p className="text-sm text-sub">
            No missed days need review. Continue whenever you are ready.
          </p>
        ) : null}

        {dontHabits.length > 0 && missedDates.length > 0 ? (
          <section className="space-y-3" aria-labelledby="catchup-quit-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                id="catchup-quit-heading"
                className="font-serif text-lg font-medium tracking-[-0.01em] text-main"
              >
                Quit habits
              </h3>
            </div>

            <div
              aria-label="Quit habit states"
              className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[11px] text-sub"
            >
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-positive" aria-hidden="true" />
                <span>Clean</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                <span>Slipped</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <SkipForward className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
                <span>Rest day</span>
              </span>
            </div>

            <div className="space-y-2.5">
              {dontHabits.map((habit) => {
                const Icon = getHabitIcon(habit.icon);
                const eligibleDates = missedDates.filter((dStr) =>
                  isDateEligibleForHabit(habit, dStr)
                );
                if (eligibleDates.length === 0) return null;

                return (
                  <div
                    key={habit.id}
                    className="flex flex-col gap-3 rounded-[8px] border border-subtle bg-main/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-2 sm:w-36 sm:shrink-0">
                      <Icon className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                      <span className="truncate text-sm font-medium text-main">{habit.title}</span>
                    </div>

                    <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3">
                      {eligibleDates.map((dStr) => {
                        const key = `${habit.id}_${dStr}`;
                        const status = getEffectiveStatus(habit, key, pendingStatuses, logs);
                        const isSlipped = status === 'incomplete';
                        const isSkipped = status === 'skipped';
                        const dateLabel = formatCatchUpDateLabel(dStr);
                        const statusLabel = getQuitStatusLabel(status);

                        const nextActionLabel = isSkipped
                          ? 'Mark clean'
                          : isSlipped
                            ? 'Mark rest day'
                            : 'Mark slipped';
                        const nextStateLabel = isSkipped
                          ? 'clean'
                          : isSlipped
                            ? 'rest day'
                            : 'slipped';

                        return (
                          <CycleStateButton
                            key={dStr}
                            subjectLabel={`${habit.title}, ${dateLabel}`}
                            currentStateLabel={statusLabel}
                            nextActionLabel={nextActionLabel}
                            nextStateLabel={nextStateLabel}
                            onCycle={() => handleCycleDont(habit, dStr)}
                            onAnnounce={setLiveAnnouncement}
                            className={`flex min-h-[44px] flex-col items-start justify-center rounded-[8px] border px-3 py-2 text-left transition-colors ${
                              isSkipped
                                ? 'border-dashed border-strong bg-subtle/60 hover:border-strong'
                                : isSlipped
                                  ? 'border-destructive bg-destructive-soft hover:border-destructive'
                                  : 'border-control bg-card hover:border-strong'
                            }`}
                          >
                            <span className="font-mono text-[11px] leading-tight text-muted tabular-nums">
                              {dateLabel}
                            </span>
                            <span
                              className={`mt-1 inline-flex items-center gap-1.5 font-mono text-xs font-medium ${
                                isSkipped
                                  ? 'text-sub'
                                  : isSlipped
                                    ? 'text-destructive'
                                    : 'text-positive'
                              }`}
                            >
                              {isSkipped ? (
                                <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : isSlipped ? (
                                <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span>{statusLabel}</span>
                            </span>
                          </CycleStateButton>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {doHabits.length > 0 && missedDates.length > 0 ? (
          <section
            className={`space-y-3 ${dontHabits.length > 0 ? 'border-t border-subtle pt-5' : ''}`}
            aria-labelledby="catchup-build-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                id="catchup-build-heading"
                className="font-serif text-lg font-medium tracking-[-0.01em] text-main"
              >
                Build habits
              </h3>
              <button
                type="button"
                aria-disabled={unloggedDoPairs.length === 0}
                onClick={handleMarkAllAsRestDays}
                aria-label={`Mark all ${unloggedDoPairs.length} unlogged build habit dates as rest days`}
                className="btn-secondary min-h-[44px] px-3 py-1.5 text-xs aria-disabled:opacity-50"
              >
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mark all as rest days</span>
              </button>
            </div>

            <div
              aria-label="Build habit states"
              className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[11px] text-sub"
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-3.5 w-3.5 rounded-full border border-strong"
                  aria-hidden="true"
                />
                <span>Unlogged</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-positive" aria-hidden="true" />
                <span>Done</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <SkipForward className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
                <span>Rest day</span>
              </span>
            </div>

            <div className="space-y-2.5">
              {doHabits.map((habit) => {
                const Icon = getHabitIcon(habit.icon);
                const eligibleDates = missedDates.filter((dStr) =>
                  isDateEligibleForHabit(habit, dStr)
                );
                if (eligibleDates.length === 0) return null;

                return (
                  <div
                    key={habit.id}
                    className="flex flex-col gap-3 rounded-[8px] border border-subtle bg-main/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-2 sm:w-36 sm:shrink-0">
                      <Icon className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                      <span className="truncate text-sm font-medium text-main">{habit.title}</span>
                    </div>

                    <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3">
                      {eligibleDates.map((dStr) => {
                        const key = `${habit.id}_${dStr}`;
                        const status = getEffectiveStatus(habit, key, pendingStatuses, logs);
                        const isDone = status === 'completed';
                        const isSkipped = status === 'skipped';
                        const dateLabel = formatCatchUpDateLabel(dStr);
                        const statusLabel = getBuildStatusLabel(status);

                        const nextActionLabel = isSkipped
                          ? 'Mark unlogged'
                          : isDone
                            ? 'Mark rest day'
                            : 'Mark done';
                        const nextStateLabel = isSkipped
                          ? 'unlogged'
                          : isDone
                            ? 'rest day'
                            : 'done';

                        return (
                          <CycleStateButton
                            key={dStr}
                            subjectLabel={`${habit.title}, ${dateLabel}`}
                            currentStateLabel={statusLabel}
                            nextActionLabel={nextActionLabel}
                            nextStateLabel={nextStateLabel}
                            onCycle={() => handleCycleDo(habit, dStr)}
                            onAnnounce={setLiveAnnouncement}
                            className={`flex min-h-[44px] flex-col items-start justify-center rounded-[8px] border px-3 py-2 text-left transition-colors ${
                              isSkipped
                                ? 'border-dashed border-strong bg-subtle/60 hover:border-strong'
                                : isDone
                                  ? 'border-positive bg-positive-soft hover:border-positive'
                                  : 'border-control bg-card hover:border-strong'
                            }`}
                          >
                            <span className="font-mono text-[11px] leading-tight text-muted tabular-nums">
                              {dateLabel}
                            </span>
                            <span
                              className={`mt-1 inline-flex items-center gap-1.5 font-mono text-xs font-medium ${
                                isSkipped ? 'text-sub' : isDone ? 'text-positive' : 'text-sub'
                              }`}
                            >
                              {isSkipped ? (
                                <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : isDone ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <span
                                  className="inline-block h-3.5 w-3.5 shrink-0 rounded-full border border-strong"
                                  aria-hidden="true"
                                />
                              )}
                              <span>{statusLabel}</span>
                            </span>
                          </CycleStateButton>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </ModalShell>
  );
}
