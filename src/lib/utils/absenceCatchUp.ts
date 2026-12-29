import type { HabitLogStatus } from '../types';
import { formatDayName, formatShortDate } from './date';
import type { AbsenceDetectionResult } from './presence';

export function shouldShowAbsenceBanner(absence: AbsenceDetectionResult | null): boolean {
  if (!absence || !absence.wasAway) return false;
  return absence.missedDates.length > 0 || absence.hoursAway >= 24;
}

export function formatAbsenceBannerSummary(absence: AbsenceDetectionResult): string {
  const missedCount = absence.missedDates.length;
  let lastVisitShort: string | null = null;
  if (absence.previousVisitIso) {
    try {
      lastVisitShort = formatShortDate(absence.previousVisitIso);
    } catch {
      lastVisitShort = null;
    }
  }

  if (missedCount > 0) {
    const dayLabel = missedCount === 1 ? '1 missed day' : `${missedCount} missed days`;
    return lastVisitShort ? `${dayLabel} since ${lastVisitShort}` : `${dayLabel} to review`;
  }

  const hoursLabel =
    absence.hoursAway === 1 ? '1 hour away' : `${absence.hoursAway} hours since last visit`;
  return lastVisitShort ? `${hoursLabel} (${lastVisitShort})` : hoursLabel;
}

export function formatCatchUpDateLabel(dateStr: string): string {
  return `${formatDayName(dateStr)} · ${formatShortDate(dateStr)}`;
}

export function getNextQuitStatus(current: HabitLogStatus): HabitLogStatus {
  return current === 'completed'
    ? 'incomplete'
    : current === 'incomplete'
      ? 'skipped'
      : 'completed';
}

export function getNextBuildStatus(current: HabitLogStatus): HabitLogStatus {
  return current === 'incomplete'
    ? 'completed'
    : current === 'completed'
      ? 'skipped'
      : 'incomplete';
}

export function getQuitStatusLabel(status: HabitLogStatus): 'Clean' | 'Slipped' | 'Rest day' {
  if (status === 'skipped') return 'Rest day';
  if (status === 'incomplete') return 'Slipped';
  return 'Clean';
}

export function getBuildStatusLabel(status: HabitLogStatus): 'Unlogged' | 'Done' | 'Rest day' {
  if (status === 'skipped') return 'Rest day';
  if (status === 'completed') return 'Done';
  return 'Unlogged';
}

export function getQuitDayAriaLabel(
  habitTitle: string,
  dateStr: string,
  status: HabitLogStatus
): string {
  const dateLabel = formatCatchUpDateLabel(dateStr);
  if (status === 'skipped') {
    return `${habitTitle}, ${dateLabel}: Rest day. Mark clean.`;
  }
  if (status === 'incomplete') {
    return `${habitTitle}, ${dateLabel}: Slipped. Mark rest day.`;
  }
  return `${habitTitle}, ${dateLabel}: Clean. Mark slipped.`;
}

export function getBuildDayAriaLabel(
  habitTitle: string,
  dateStr: string,
  status: HabitLogStatus
): string {
  const dateLabel = formatCatchUpDateLabel(dateStr);
  if (status === 'skipped') {
    return `${habitTitle}, ${dateLabel}: Rest day. Mark unlogged.`;
  }
  if (status === 'completed') {
    return `${habitTitle}, ${dateLabel}: Done. Mark rest day.`;
  }
  return `${habitTitle}, ${dateLabel}: Unlogged. Mark done.`;
}
