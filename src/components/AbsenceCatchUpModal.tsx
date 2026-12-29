'use client';

import { useId, useState } from 'react';
import { Calendar, Check, ShieldAlert, ShieldCheck, SkipForward } from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus } from '../lib/types';
import {
  AbsenceDetectionResult,
  acknowledgeAbsence,
  formatLastVisitReadable,
} from '../lib/utils/presence';
import { formatShortDate, getHabitCreatedDateString, getTodayDateString } from '../lib/utils/date';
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
  const quitHeadingId = useId();
  const buildHeadingId = useId();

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
    const next: HabitLogStatus =
      current === 'incomplete' ? 'completed' : current === 'completed' ? 'skipped' : 'incomplete';
    setPendingStatuses((prev) => ({
      ...prev,
      [key]: next,
    }));
  };

  const handleCycleDont = (habit: Habit, dateStr: string) => {
    if (!isDateEligibleForHabit(habit, dateStr)) return;
    const key = `${habit.id}_${dateStr}`;
    // Quit habits default to clean ('completed'). Cycle: clean -> slipped -> skipped -> clean.
    const current = getEffectiveStatus(habit, key, pendingStatuses, logs);
    const next: HabitLogStatus =
      current === 'completed' ? 'incomplete' : current === 'incomplete' ? 'skipped' : 'completed';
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

  const handleSkipAllUnloggedBuild = () => {
    if (unloggedDoPairs.length === 0) return;
    const count = unloggedDoPairs.length;
    setPendingStatuses((prev) => {
      const next = { ...prev };
      for (const key of unloggedDoPairs) {
        next[key] = 'skipped';
      }
      return next;
    });
    setLiveAnnouncement(`Skipped ${count} unlogged build habit ${count === 1 ? 'date' : 'dates'}.`);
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
      maxWidth="lg"
      title="Catch up on recent days"
      description={`${absence.hoursAway} hours since your last check-in (${formatLastVisitReadable(
        absence.previousVisitIso
      )}). Mark missed days as completed, slipped, or skipped to protect your streaks.`}
      footer={
        <>
          <button type="button" onClick={handleDismiss} className="btn-secondary min-h-[44px]">
            Skip for now
          </button>
          <button type="button" onClick={handleConfirm} className="btn-primary min-h-[44px]">
            Save updates
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {liveAnnouncement}
        </div>
        {!hasContent ? (
          <p className="text-sm text-sub">
            No missed days need review. Continue whenever you are ready.
          </p>
        ) : null}

        {dontHabits.length > 0 && missedDates.length > 0 ? (
          <section aria-labelledby={quitHeadingId} className="space-y-2.5">
            <h3 id={quitHeadingId} className="flex items-center gap-2 text-xs font-medium text-sub">
              <ShieldCheck className="h-4 w-4 text-positive" aria-hidden="true" />
              <span>Quit habits</span>
            </h3>
            <p className="text-xs leading-relaxed text-muted">
              Click a date to cycle between Clean, Slipped, and Skipped (rest day).
            </p>
            <div className="divide-y divide-(--border-subtle) rounded-[8px] border border-subtle bg-main/60">
              {dontHabits.map((habit) => {
                const Icon = getHabitIcon(habit.icon);
                const eligibleDates = missedDates.filter((dStr) =>
                  isDateEligibleForHabit(habit, dStr)
                );
                if (eligibleDates.length === 0) return null;

                return (
                  <div
                    key={habit.id}
                    className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                      <span className="truncate text-sm font-medium text-main">{habit.title}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {eligibleDates.map((dStr) => {
                        const key = `${habit.id}_${dStr}`;
                        const status = getEffectiveStatus(habit, key, pendingStatuses, logs);
                        const isSlipped = status === 'incomplete';
                        const isSkipped = status === 'skipped';
                        const shortLabel = formatShortDate(dStr);
                        const dayNumber = shortLabel.split(' ')[1] || shortLabel;

                        const currentStateLabel = isSkipped
                          ? 'skipped'
                          : isSlipped
                            ? 'slip logged'
                            : 'clean';
                        const nextActionLabel = isSkipped
                          ? 'Mark clean'
                          : isSlipped
                            ? 'Mark skipped'
                            : 'Mark slipped';
                        const nextStateLabel = isSkipped
                          ? 'clean'
                          : isSlipped
                            ? 'skipped'
                            : 'slipped';

                        return (
                          <CycleStateButton
                            key={dStr}
                            subjectLabel={`${habit.title}, ${shortLabel}`}
                            currentStateLabel={currentStateLabel}
                            nextActionLabel={nextActionLabel}
                            nextStateLabel={nextStateLabel}
                            onCycle={() => handleCycleDont(habit, dStr)}
                            onAnnounce={setLiveAnnouncement}
                            className={`flex h-11 items-center justify-center gap-1 rounded-[8px] border px-2 font-mono text-xs font-medium transition-colors tabular-nums ${
                              isSkipped
                                ? 'border-dashed border-strong bg-subtle text-sub'
                                : isSlipped
                                  ? 'border-destructive bg-destructive text-(--destructive-fg)'
                                  : 'border-control bg-card text-sub hover:border-strong hover:text-main'
                            }`}
                          >
                            {isSkipped ? (
                              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : isSlipped ? (
                              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ShieldCheck
                                className="h-3.5 w-3.5 text-positive"
                                aria-hidden="true"
                              />
                            )}
                            <span>{dayNumber}</span>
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
            aria-labelledby={buildHeadingId}
            className="space-y-2.5 border-t border-subtle pt-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                id={buildHeadingId}
                className="flex items-center gap-2 text-xs font-medium text-sub"
              >
                <Calendar className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>Build habits</span>
              </h3>
              <button
                type="button"
                aria-disabled={unloggedDoPairs.length === 0}
                onClick={handleSkipAllUnloggedBuild}
                aria-label={`Skip all ${unloggedDoPairs.length} unlogged build habit dates`}
                className="btn-secondary min-h-[36px] px-2.5 py-1 text-xs aria-disabled:opacity-50"
              >
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Skip all unlogged</span>
              </button>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              Click a date to cycle between Not logged, Completed, and Skipped (protects streak).
            </p>
            <div className="divide-y divide-(--border-subtle) rounded-[8px] border border-subtle bg-main/60">
              {doHabits.map((habit) => {
                const Icon = getHabitIcon(habit.icon);
                const eligibleDates = missedDates.filter((dStr) =>
                  isDateEligibleForHabit(habit, dStr)
                );
                if (eligibleDates.length === 0) return null;

                return (
                  <div
                    key={habit.id}
                    className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                      <span className="truncate text-sm font-medium text-main">{habit.title}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {eligibleDates.map((dStr) => {
                        const key = `${habit.id}_${dStr}`;
                        const status = getEffectiveStatus(habit, key, pendingStatuses, logs);
                        const isDone = status === 'completed';
                        const isSkipped = status === 'skipped';
                        const shortLabel = formatShortDate(dStr);
                        const dayNumber = shortLabel.split(' ')[1] || shortLabel;

                        const currentStateLabel = isSkipped
                          ? 'skipped'
                          : isDone
                            ? 'completed'
                            : 'not logged';
                        const nextActionLabel = isSkipped
                          ? 'Mark not logged'
                          : isDone
                            ? 'Mark skipped'
                            : 'Mark completed';
                        const nextStateLabel = isSkipped
                          ? 'not logged'
                          : isDone
                            ? 'skipped'
                            : 'completed';

                        return (
                          <CycleStateButton
                            key={dStr}
                            subjectLabel={`${habit.title}, ${shortLabel}`}
                            currentStateLabel={currentStateLabel}
                            nextActionLabel={nextActionLabel}
                            nextStateLabel={nextStateLabel}
                            onCycle={() => handleCycleDo(habit, dStr)}
                            onAnnounce={setLiveAnnouncement}
                            className={`flex h-11 items-center justify-center gap-1 rounded-[8px] border px-2 font-mono text-xs font-medium transition-colors tabular-nums ${
                              isSkipped
                                ? 'border-dashed border-strong bg-subtle text-sub'
                                : isDone
                                  ? 'border-positive bg-positive text-(--positive-fg)'
                                  : 'border-control bg-card text-sub hover:border-strong hover:text-main'
                            }`}
                          >
                            {isSkipped ? (
                              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : isDone ? (
                              <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                            ) : null}
                            <span>{dayNumber}</span>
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
