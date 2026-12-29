import type { Habit } from '../types';

export type TimerUnitKind = 'minutes' | 'hours';

export interface TimerSession {
  habitId: string;
  dateStr: string;
  unitKind: TimerUnitKind;
  status: 'running' | 'paused';
  accumulatedMs: number;
  startedAtMs: number | null;
}

export type TimerSessionMap = Record<string, TimerSession>;

export interface TimerDisplayState {
  elapsedMs: number;
  elapsedSeconds: number;
  targetSeconds: number;
  remainingTargetSeconds: number;
  displaySeconds: number;
  isCountingUp: boolean;
  hasReachedTarget: boolean;
  progressSeconds: number;
  progressPercent: number;
  pendingDelta: number;
}

const MINUTE_UNITS = new Set(['min', 'mins', 'minute', 'minutes']);
const HOUR_UNITS = new Set(['hr', 'hrs', 'hour', 'hours']);

export const TIMER_SESSIONS_STORAGE_KEY = 'zenith_timer_sessions_v1';

export function getTimerSessionsStorageKey(userId?: string): string {
  return userId ? `zenith_timer_sessions_${userId}` : TIMER_SESSIONS_STORAGE_KEY;
}

export function getTimedUnitKind(targetUnit?: string | null): TimerUnitKind | null {
  if (typeof targetUnit !== 'string') return null;
  const normalized = targetUnit.trim().toLowerCase();
  if (!normalized) return null;
  if (MINUTE_UNITS.has(normalized)) return 'minutes';
  if (HOUR_UNITS.has(normalized)) return 'hours';
  return null;
}

export function isTimedHabit(habit: Pick<Habit, 'type' | 'target_unit'>): boolean {
  return habit.type === 'number' && getTimedUnitKind(habit.target_unit) !== null;
}

export function getUnitSeconds(unitKind: TimerUnitKind): number {
  return unitKind === 'hours' ? 3600 : 60;
}

export function getSessionElapsedMs(session: TimerSession, nowMs: number = Date.now()): number {
  const base = Number.isFinite(session.accumulatedMs) ? Math.max(0, session.accumulatedMs) : 0;
  if (session.status !== 'running' || session.startedAtMs === null) {
    return base;
  }
  const delta = Math.max(0, nowMs - session.startedAtMs);
  return base + delta;
}

function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

export function convertElapsedMsToHabitDelta(elapsedMs: number, unitKind: TimerUnitKind): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 1000) return 0;
  if (unitKind === 'hours') {
    const rawHours = elapsedMs / 3_600_000;
    return Math.max(0.01, roundToTwoDecimals(rawHours));
  }
  const rawMinutes = elapsedMs / 60_000;
  return Math.max(1, Math.round(rawMinutes));
}

export function getTimerDisplayState(
  habit: Pick<Habit, 'target_value' | 'target_unit'>,
  currentValue: number,
  elapsedMs: number
): TimerDisplayState {
  const unitKind = getTimedUnitKind(habit.target_unit) ?? 'minutes';
  const unitSeconds = getUnitSeconds(unitKind);
  const safeTarget = Math.max(0, Number.isFinite(habit.target_value) ? habit.target_value : 0);
  const safeCurrent = Math.max(0, Number.isFinite(currentValue) ? currentValue : 0);
  const safeElapsedMs = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  const elapsedSeconds = Math.floor(safeElapsedMs / 1000);

  const targetSeconds = Math.max(1, Math.round(safeTarget * unitSeconds));
  const currentSeconds = Math.round(safeCurrent * unitSeconds);
  const remainingTargetSeconds = Math.max(0, targetSeconds - currentSeconds);

  const isCountingUp = remainingTargetSeconds === 0;
  const hasReachedTarget = !isCountingUp && elapsedSeconds >= remainingTargetSeconds;

  const displaySeconds = isCountingUp
    ? elapsedSeconds
    : Math.max(0, remainingTargetSeconds - elapsedSeconds);

  const progressSeconds = Math.min(targetSeconds, currentSeconds + elapsedSeconds);
  const progressPercent = Math.min(100, Math.round((progressSeconds / targetSeconds) * 100));
  const pendingDelta = convertElapsedMsToHabitDelta(safeElapsedMs, unitKind);

  return {
    elapsedMs: safeElapsedMs,
    elapsedSeconds,
    targetSeconds,
    remainingTargetSeconds,
    displaySeconds,
    isCountingUp,
    hasReachedTarget,
    progressSeconds,
    progressPercent,
    pendingDelta,
  };
}

export function formatTimerClock(totalSeconds: number, showPlusPrefix = false): string {
  const safeSeconds = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  const prefix = showPlusPrefix ? '+' : '';

  if (hours > 0) {
    return `${prefix}${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${prefix}${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatTimerDeltaLabel(delta: number, unitKind: TimerUnitKind): string {
  const shortUnit = unitKind === 'hours' ? 'hr' : 'min';
  return `+${delta} ${shortUnit}`;
}

export function getTimerCommitLog(
  habit: Pick<Habit, 'nature' | 'target_value' | 'target_unit'>,
  currentValue: number,
  elapsedMs: number,
  ensureReachTarget = false
): { delta: number; nextValue: number; completed: boolean } {
  const unitKind = getTimedUnitKind(habit.target_unit) ?? 'minutes';
  const safeCurrent = Math.max(0, Number.isFinite(currentValue) ? currentValue : 0);
  const safeTarget = Math.max(0, Number.isFinite(habit.target_value) ? habit.target_value : 0);
  let delta = convertElapsedMsToHabitDelta(elapsedMs, unitKind);

  if (ensureReachTarget && safeCurrent < safeTarget) {
    const remainingToTarget = roundToTwoDecimals(safeTarget - safeCurrent);
    if (delta < remainingToTarget) {
      delta = remainingToTarget;
    }
  }

  const nextValue = roundToTwoDecimals(safeCurrent + delta);
  const completed = habit.nature === 'dont' ? nextValue <= safeTarget : nextValue >= safeTarget;

  return { delta, nextValue, completed };
}

export function startOrResumeTimerSession(
  sessions: TimerSessionMap,
  habit: Pick<Habit, 'id' | 'type' | 'target_unit'>,
  dateStr: string,
  nowMs: number = Date.now()
): TimerSessionMap {
  const unitKind = getTimedUnitKind(habit.target_unit);
  if (habit.type !== 'number' || !unitKind) return sessions;

  const next: TimerSessionMap = {};

  // Auto-pause any other running habit timer to enforce a single active timer
  for (const [id, session] of Object.entries(sessions)) {
    if (id === habit.id) continue;
    if (session.status === 'running') {
      next[id] = {
        ...session,
        status: 'paused',
        accumulatedMs: getSessionElapsedMs(session, nowMs),
        startedAtMs: null,
      };
    } else {
      next[id] = session;
    }
  }

  const existing = sessions[habit.id];
  if (existing && existing.dateStr === dateStr) {
    if (existing.status === 'running') {
      next[habit.id] = { ...existing, unitKind };
      return next;
    }
    next[habit.id] = {
      ...existing,
      unitKind,
      status: 'running',
      startedAtMs: nowMs,
    };
    return next;
  }

  next[habit.id] = {
    habitId: habit.id,
    dateStr,
    unitKind,
    status: 'running',
    accumulatedMs: 0,
    startedAtMs: nowMs,
  };
  return next;
}

export function pauseTimerSession(
  sessions: TimerSessionMap,
  habitId: string,
  nowMs: number = Date.now()
): TimerSessionMap {
  const existing = sessions[habitId];
  if (!existing || existing.status !== 'running') return sessions;

  return {
    ...sessions,
    [habitId]: {
      ...existing,
      status: 'paused',
      accumulatedMs: getSessionElapsedMs(existing, nowMs),
      startedAtMs: null,
    },
  };
}

export function resetTimerSession(sessions: TimerSessionMap, habitId: string): TimerSessionMap {
  if (!(habitId in sessions)) return sessions;
  const next = { ...sessions };
  delete next[habitId];
  return next;
}

export function pruneStaleTimerSessions(
  sessions: TimerSessionMap,
  todayStr: string,
  timedHabitIds: Set<string>
): TimerSessionMap {
  let changed = false;
  const next: TimerSessionMap = {};
  let hasRunning = false;

  for (const [id, session] of Object.entries(sessions)) {
    if (
      !session ||
      session.habitId !== id ||
      session.dateStr !== todayStr ||
      !timedHabitIds.has(id)
    ) {
      changed = true;
      continue;
    }
    // Enforce invariant: at most one running timer across all sessions
    if (session.status === 'running') {
      if (hasRunning) {
        changed = true;
        next[id] = {
          ...session,
          status: 'paused',
          startedAtMs: null,
        };
      } else {
        hasRunning = true;
        next[id] = session;
      }
    } else {
      next[id] = session;
    }
  }

  return changed ? next : sessions;
}

function isValidTimerSession(raw: unknown): raw is TimerSession {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.habitId === 'string' &&
    obj.habitId.length > 0 &&
    typeof obj.dateStr === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(obj.dateStr) &&
    (obj.unitKind === 'minutes' || obj.unitKind === 'hours') &&
    (obj.status === 'running' || obj.status === 'paused') &&
    typeof obj.accumulatedMs === 'number' &&
    Number.isFinite(obj.accumulatedMs) &&
    obj.accumulatedMs >= 0 &&
    (obj.startedAtMs === null ||
      (typeof obj.startedAtMs === 'number' && Number.isFinite(obj.startedAtMs)))
  );
}

export function loadTimerSessions(userId?: string): TimerSessionMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getTimerSessionsStorageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: TimerSessionMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidTimerSession(value) && value.habitId === key) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function persistTimerSessions(sessions: TimerSessionMap, userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getTimerSessionsStorageKey(userId);
    if (Object.keys(sessions).length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(sessions));
    }
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export function clearTimerSessions(userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(getTimerSessionsStorageKey(userId));
  } catch {
    // Ignore storage errors
  }
}
