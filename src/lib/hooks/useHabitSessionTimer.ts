'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Habit, HabitLog, HabitLogStatus } from '../types';
import { getTodayDateString } from '../utils/date';
import { isHabitChecked } from '../utils/habit-input';
import {
  clearTimerSessions,
  getSessionElapsedMs,
  getTimerCommitLog,
  getTimerDisplayState,
  isTimedHabit,
  loadTimerSessions,
  pauseTimerSession,
  persistTimerSessions,
  pruneStaleTimerSessions,
  resetTimerSession,
  startOrResumeTimerSession,
  type TimerSessionMap,
} from '../utils/session-timer';

interface UseHabitSessionTimerOptions {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  userId?: string;
  onCommitLog: (
    habitId: string,
    dateStr: string,
    completed?: boolean,
    value?: number,
    status?: HabitLogStatus
  ) => void;
}

export function useHabitSessionTimer({
  habits,
  logs,
  userId,
  onCommitLog,
}: UseHabitSessionTimerOptions) {
  const [sessions, setSessions] = useState<TimerSessionMap>({});
  const [openPopoverHabitId, setOpenPopoverHabitId] = useState<string | null>(null);
  const [hasHydrated, setHasHydrated] = useState(false);

  const habitsRef = useRef(habits);
  const logsRef = useRef(logs);
  const sessionsRef = useRef(sessions);
  const onCommitLogRef = useRef(onCommitLog);

  useEffect(() => {
    habitsRef.current = habits;
  }, [habits]);

  useEffect(() => {
    logsRef.current = logs;
  }, [logs]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    onCommitLogRef.current = onCommitLog;
  }, [onCommitLog]);

  const timedHabitIds = useMemo(() => {
    const ids = new Set<string>();
    for (const habit of habits) {
      if (!habit.archived && isTimedHabit(habit)) {
        ids.add(habit.id);
      }
    }
    return ids;
  }, [habits]);

  // Hydrate persisted timer sessions from localStorage on client mount
  useEffect(() => {
    const todayStr = getTodayDateString();
    const loaded = loadTimerSessions(userId);
    const pruned = pruneStaleTimerSessions(loaded, todayStr, timedHabitIds);
    const frame = window.setTimeout(() => {
      setSessions(pruned);
      setHasHydrated(true);
    }, 0);
    return () => window.clearTimeout(frame);
    // Only re-hydrate when userId changes; pruning on habit list changes is handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Prune sessions if a habit is deleted, archived, or changed away from a time unit
  useEffect(() => {
    if (!hasHydrated) return;
    const todayStr = getTodayDateString();
    const current = sessionsRef.current;
    const pruned = pruneStaleTimerSessions(current, todayStr, timedHabitIds);
    if (pruned !== current) {
      const frame = window.setTimeout(() => {
        setSessions(pruned);
        persistTimerSessions(pruned, userId);
        setOpenPopoverHabitId((prev) => (prev && timedHabitIds.has(prev) ? prev : null));
      }, 0);
      return () => window.clearTimeout(frame);
    }
  }, [hasHydrated, timedHabitIds, userId]);

  const updateSessions = useCallback(
    (updater: (prev: TimerSessionMap) => TimerSessionMap) => {
      setSessions((prev) => {
        const next = updater(prev);
        if (next !== prev) {
          persistTimerSessions(next, userId);
        }
        return next;
      });
    },
    [userId]
  );

  const commitSessionInternal = useCallback(
    (habitId: string, ensureReachTarget = false) => {
      const session = sessionsRef.current[habitId];
      if (!session) return;

      const todayStr = getTodayDateString();
      // Never auto-log against a past or future calendar date
      if (session.dateStr !== todayStr) {
        updateSessions((prev) => resetTimerSession(prev, habitId));
        setOpenPopoverHabitId((prev) => (prev === habitId ? null : prev));
        return;
      }

      const habit = habitsRef.current.find((h) => h.id === habitId);
      if (!habit || !isTimedHabit(habit)) {
        updateSessions((prev) => resetTimerSession(prev, habitId));
        setOpenPopoverHabitId((prev) => (prev === habitId ? null : prev));
        return;
      }

      const elapsedMs = getSessionElapsedMs(session, Date.now());
      if (elapsedMs < 1000 && !ensureReachTarget) {
        return;
      }

      const log = logsRef.current[`${habit.id}_${todayStr}`];
      const isDont = habit.nature === 'dont';
      const isCompleted = isHabitChecked(habit, log);
      const currentValue = log?.value ?? (isDont ? 0 : isCompleted ? habit.target_value : 0);

      const { nextValue, completed } = getTimerCommitLog(
        habit,
        currentValue,
        elapsedMs,
        ensureReachTarget
      );

      onCommitLogRef.current(
        habit.id,
        todayStr,
        completed,
        nextValue,
        completed ? 'completed' : 'incomplete'
      );

      updateSessions((prev) => resetTimerSession(prev, habitId));
      setOpenPopoverHabitId((prev) => (prev === habitId ? null : prev));
    },
    [updateSessions]
  );

  // Watch the single running session so countdown auto-commits when reaching zero,
  // even across background tab switches or while viewing another tab in Zenith.
  const runningSession = useMemo(() => {
    for (const session of Object.values(sessions)) {
      if (session.status === 'running') return session;
    }
    return null;
  }, [sessions]);

  useEffect(() => {
    if (!runningSession) return;

    const checkAndAutoCommit = () => {
      const habit = habitsRef.current.find((h) => h.id === runningSession.habitId);
      if (!habit) return null;

      const todayStr = getTodayDateString();
      if (runningSession.dateStr !== todayStr) {
        updateSessions((prev) => resetTimerSession(prev, runningSession.habitId));
        return null;
      }

      const log = logsRef.current[`${habit.id}_${todayStr}`];
      const isDont = habit.nature === 'dont';
      const isCompleted = isHabitChecked(habit, log);
      const currentValue = log?.value ?? (isDont ? 0 : isCompleted ? habit.target_value : 0);

      const elapsedMs = getSessionElapsedMs(runningSession, Date.now());
      const display = getTimerDisplayState(habit, currentValue, elapsedMs);

      if (display.isCountingUp) {
        return null;
      }

      if (display.hasReachedTarget) {
        commitSessionInternal(runningSession.habitId, true);
        return null;
      }

      const remainingMs = Math.max(250, display.remainingTargetSeconds * 1000 - elapsedMs + 50);
      return remainingMs;
    };

    const remainingMs = checkAndAutoCommit();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    if (remainingMs !== null) {
      timeoutId = setTimeout(() => {
        checkAndAutoCommit();
      }, remainingMs);
    }

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkAndAutoCommit();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [runningSession, commitSessionInternal, updateSessions]);

  const startTimer = useCallback(
    (habit: Habit) => {
      const todayStr = getTodayDateString();
      updateSessions((prev) => startOrResumeTimerSession(prev, habit, todayStr, Date.now()));
      setOpenPopoverHabitId(habit.id);
    },
    [updateSessions]
  );

  const pauseTimer = useCallback(
    (habitId: string) => {
      updateSessions((prev) => pauseTimerSession(prev, habitId, Date.now()));
    },
    [updateSessions]
  );

  const resumeTimer = useCallback(
    (habit: Habit) => {
      const todayStr = getTodayDateString();
      updateSessions((prev) => startOrResumeTimerSession(prev, habit, todayStr, Date.now()));
    },
    [updateSessions]
  );

  const resetTimer = useCallback(
    (habitId: string) => {
      updateSessions((prev) => resetTimerSession(prev, habitId));
    },
    [updateSessions]
  );

  const commitTimer = useCallback(
    (habitId: string) => {
      commitSessionInternal(habitId, false);
    },
    [commitSessionInternal]
  );

  const togglePopover = useCallback((habitId: string) => {
    setOpenPopoverHabitId((prev) => (prev === habitId ? null : habitId));
  }, []);

  const closePopover = useCallback((habitId?: string) => {
    setOpenPopoverHabitId((prev) => (!habitId || prev === habitId ? null : prev));
  }, []);

  const clearAllTimers = useCallback(() => {
    setSessions({});
    setOpenPopoverHabitId(null);
    clearTimerSessions(userId);
  }, [userId]);

  return {
    timerSessions: sessions,
    openTimerHabitId: openPopoverHabitId,
    startTimer,
    pauseTimer,
    resumeTimer,
    resetTimer,
    commitTimer,
    toggleTimerPopover: togglePopover,
    closeTimerPopover: closePopover,
    clearAllTimers,
  };
}
