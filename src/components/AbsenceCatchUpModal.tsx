'use client';

import React, { useState } from 'react';
import { Calendar, Check, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Habit, HabitLog } from '../lib/types';
import {
  AbsenceDetectionResult,
  acknowledgeAbsence,
  formatLastVisitReadable,
} from '../lib/utils/presence';
import { formatShortDate } from '../lib/utils/date';
import { getHabitIcon } from '../lib/utils/icons';
import { ModalShell } from './ui/ModalShell';

interface AbsenceCatchUpModalProps {
  isOpen: boolean;
  userId: string;
  absence: AbsenceDetectionResult;
  habits: Habit[];
  logs: Record<string, HabitLog>;
  onClose: () => void;
  onSaveLogs: (
    newLogs: Array<{ habitId: string; dateStr: string; completed: boolean; value: number }>
  ) => void;
}

export function AbsenceCatchUpModal(props: AbsenceCatchUpModalProps) {
  if (!props.isOpen || !props.absence.wasAway) return null;
  return <AbsenceCatchUpModalDialog {...props} />;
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
  // Store pending changes keyed by `${habitId}_${dateStr}` matching the log map.
  const [pendingCompletions, setPendingCompletions] = useState<Record<string, boolean>>({});

  const dontHabits = habits.filter((h) => h.nature === 'dont' && !h.archived);
  const doHabits = habits.filter((h) => h.nature !== 'dont' && !h.archived);
  const missedDates = absence.missedDates;

  const handleToggleDo = (habitId: string, dateStr: string) => {
    const key = `${habitId}_${dateStr}`;
    const currentVal = pendingCompletions[key] ?? Boolean(logs[key]?.completed);
    setPendingCompletions((prev) => ({
      ...prev,
      [key]: !currentVal,
    }));
  };

  const handleToggleDontSlip = (habitId: string, dateStr: string) => {
    const key = `${habitId}_${dateStr}`;
    // Quit habits default to clean (completed: true). Toggling marks a slip (false).
    const currentCompleted = pendingCompletions[key] ?? logs[key]?.completed ?? true;
    setPendingCompletions((prev) => ({
      ...prev,
      [key]: !currentCompleted,
    }));
  };

  const handleConfirm = () => {
    const logBatch: Array<{
      habitId: string;
      dateStr: string;
      completed: boolean;
      value: number;
    }> = [];

    Object.entries(pendingCompletions).forEach(([key, completed]) => {
      const splitIndex = key.lastIndexOf('_');
      if (splitIndex === -1) return;
      const habitId = key.slice(0, splitIndex);
      const dateStr = key.slice(splitIndex + 1);
      const habit = habits.find((h) => h.id === habitId);
      if (!habit) return;

      const isDont = habit.nature === 'dont';
      const value = isDont ? (completed ? 0 : 1) : completed ? habit.target_value : 0;
      logBatch.push({ habitId, dateStr, completed, value });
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
      )}). Update anything you want recorded.`}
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
        {!hasContent ? (
          <p className="text-sm text-sub">
            No missed days need review. Continue whenever you are ready.
          </p>
        ) : null}

        {dontHabits.length > 0 && missedDates.length > 0 ? (
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-sub">
              <ShieldCheck className="h-4 w-4 text-positive" aria-hidden="true" />
              <span>Quit habits</span>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              These stay marked clean by default. Select a date only if you want to note a slip.
            </p>
            <div className="divide-y divide-[var(--border-subtle)] rounded-[8px] border border-subtle bg-main/60">
              {dontHabits.map((habit) => {
                const Icon = getHabitIcon(habit.icon);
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
                      {missedDates.map((dStr) => {
                        const key = `${habit.id}_${dStr}`;
                        const isCompleted = pendingCompletions[key] ?? logs[key]?.completed ?? true;
                        const isSlipped = !isCompleted;
                        const shortLabel = formatShortDate(dStr);
                        const dayNumber = shortLabel.split(' ')[1] || shortLabel;

                        return (
                          <button
                            key={dStr}
                            type="button"
                            aria-pressed={isSlipped}
                            aria-label={`${habit.title}, ${shortLabel}: ${
                              isSlipped ? 'slip logged' : 'clean'
                            }. Toggle.`}
                            onClick={() => handleToggleDontSlip(habit.id, dStr)}
                            className={`flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-[8px] border px-2 font-mono text-xs font-medium transition-colors tabular-nums ${
                              isSlipped
                                ? 'border-destructive bg-destructive text-[var(--destructive-fg)]'
                                : 'border-main bg-card text-sub hover:border-strong hover:text-main'
                            }`}
                          >
                            {isSlipped ? (
                              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ShieldCheck
                                className="h-3.5 w-3.5 text-positive"
                                aria-hidden="true"
                              />
                            )}
                            <span>{dayNumber}</span>
                          </button>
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
          <section className="space-y-2.5 border-t border-subtle pt-4">
            <div className="flex items-center gap-2 text-xs font-medium text-sub">
              <Calendar className="h-4 w-4 text-accent" aria-hidden="true" />
              <span>Build habits</span>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              Mark any habit you completed while away to keep your log accurate.
            </p>
            <div className="divide-y divide-[var(--border-subtle)] rounded-[8px] border border-subtle bg-main/60">
              {doHabits.map((habit) => {
                const Icon = getHabitIcon(habit.icon);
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
                      {missedDates.map((dStr) => {
                        const key = `${habit.id}_${dStr}`;
                        const isDone = pendingCompletions[key] ?? Boolean(logs[key]?.completed);
                        const shortLabel = formatShortDate(dStr);
                        const dayNumber = shortLabel.split(' ')[1] || shortLabel;

                        return (
                          <button
                            key={dStr}
                            type="button"
                            aria-pressed={isDone}
                            aria-label={`${habit.title}, ${shortLabel}: ${
                              isDone ? 'completed' : 'not logged'
                            }. Toggle.`}
                            onClick={() => handleToggleDo(habit.id, dStr)}
                            className={`flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-[8px] border px-2 font-mono text-xs font-medium transition-colors tabular-nums ${
                              isDone
                                ? 'border-positive bg-positive text-[var(--positive-fg)]'
                                : 'border-main bg-card text-sub hover:border-strong hover:text-main'
                            }`}
                          >
                            {isDone ? (
                              <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                            ) : null}
                            <span>{dayNumber}</span>
                          </button>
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
