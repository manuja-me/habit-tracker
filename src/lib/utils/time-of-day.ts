import type { Habit, HabitCategory, HabitLog, HabitTimeOfDay } from '../types';
import { isDaySkipped, isDaySuccessful } from './streaks';

export interface HabitTimeOfDayOption {
  id: HabitTimeOfDay;
  label: string;
}

export const DEFAULT_HABIT_TIME_OF_DAY: HabitTimeOfDay = 'anytime';

export const HABIT_TIME_OF_DAY_OPTIONS: readonly HabitTimeOfDayOption[] = [
  { id: 'morning', label: 'Morning' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'evening', label: 'Evening' },
  { id: 'anytime', label: 'Anytime' },
];

export const HABIT_TIME_OF_DAY_ORDER: Record<HabitTimeOfDay, number> = {
  morning: 0,
  afternoon: 1,
  evening: 2,
  anytime: 3,
};

const HABIT_TIME_OF_DAY_LABELS: Record<HabitTimeOfDay, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  anytime: 'Anytime',
};

export type HabitFilterStatus = 'all' | 'pending' | 'completed';
export type HabitCategoryFilter = 'all' | HabitCategory;

export const COLLAPSED_SECTIONS_STORAGE_KEY = 'zenith_collapsed_sections_v1';

export type CollapsedSectionsMap = Partial<Record<HabitTimeOfDay, boolean>>;

export function isHabitTimeOfDay(value: unknown): value is HabitTimeOfDay {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(HABIT_TIME_OF_DAY_LABELS, value)
  );
}

export function normalizeHabitTimeOfDay(value: unknown): HabitTimeOfDay {
  return isHabitTimeOfDay(value) ? value : DEFAULT_HABIT_TIME_OF_DAY;
}

export function getHabitTimeOfDayLabel(value: unknown): string {
  return HABIT_TIME_OF_DAY_LABELS[normalizeHabitTimeOfDay(value)];
}

export function hasNonDefaultTimeOfDay(habits: readonly Habit[]): boolean {
  return habits.some(
    (h) =>
      h.nature !== 'dont' && normalizeHabitTimeOfDay(h.time_of_day) !== DEFAULT_HABIT_TIME_OF_DAY
  );
}

export interface HabitTimeOfDaySection {
  id: HabitTimeOfDay;
  label: string;
  habits: Habit[];
}

export function groupBuildHabitsByTimeOfDay(
  buildHabits: readonly Habit[]
): HabitTimeOfDaySection[] {
  const buckets: Record<HabitTimeOfDay, Habit[]> = {
    morning: [],
    afternoon: [],
    evening: [],
    anytime: [],
  };

  for (const habit of buildHabits) {
    buckets[normalizeHabitTimeOfDay(habit.time_of_day)].push(habit);
  }

  return HABIT_TIME_OF_DAY_OPTIONS.map((option) => ({
    id: option.id,
    label: option.label,
    habits: buckets[option.id],
  })).filter((section) => section.habits.length > 0);
}

export function filterDailyHabits(params: {
  dueHabits: readonly Habit[];
  filterStatus: HabitFilterStatus;
  filterCategory: HabitCategoryFilter;
  searchQuery: string;
  selectedDate: string;
  logs: Record<string, HabitLog>;
}): Habit[] {
  const { dueHabits, filterStatus, filterCategory, searchQuery, selectedDate, logs } = params;
  const trimmedQuery = searchQuery.trim().toLowerCase();

  const filtered = dueHabits.filter((habit) => {
    if (filterStatus === 'completed' && !isDaySuccessful(habit, selectedDate, logs)) {
      return false;
    }
    if (
      filterStatus === 'pending' &&
      (isDaySuccessful(habit, selectedDate, logs) || isDaySkipped(habit, selectedDate, logs))
    ) {
      return false;
    }
    if (filterCategory !== 'all' && habit.category !== filterCategory) {
      return false;
    }
    if (trimmedQuery) {
      const titleMatch = (habit.title || '').toLowerCase().includes(trimmedQuery);
      const descriptionMatch = (habit.description || '').toLowerCase().includes(trimmedQuery);
      if (!titleMatch && !descriptionMatch) {
        return false;
      }
    }
    return true;
  });

  const shouldGroupByTimeOfDay = hasNonDefaultTimeOfDay(filtered);

  return filtered.sort((a, b) => {
    const natureCmp = Number(a.nature === 'dont') - Number(b.nature === 'dont');
    if (natureCmp !== 0) return natureCmp;
    if (shouldGroupByTimeOfDay && a.nature !== 'dont' && b.nature !== 'dont') {
      return (
        HABIT_TIME_OF_DAY_ORDER[normalizeHabitTimeOfDay(a.time_of_day)] -
        HABIT_TIME_OF_DAY_ORDER[normalizeHabitTimeOfDay(b.time_of_day)]
      );
    }
    return 0;
  });
}

export function getVisibleNavigableHabits(
  displayedDailyHabits: readonly Habit[],
  collapsedSections: CollapsedSectionsMap
): Habit[] {
  if (!hasNonDefaultTimeOfDay(displayedDailyHabits)) {
    return [...displayedDailyHabits];
  }
  return displayedDailyHabits.filter((habit) => {
    if (habit.nature === 'dont') return true;
    const section = normalizeHabitTimeOfDay(habit.time_of_day);
    return !collapsedSections[section];
  });
}

export function readCollapsedSections(
  storage?: Pick<Storage, 'getItem'> | null
): CollapsedSectionsMap {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return {};
  try {
    const raw = resolvedStorage.getItem(COLLAPSED_SECTIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: CollapsedSectionsMap = {};
    for (const option of HABIT_TIME_OF_DAY_OPTIONS) {
      if ((parsed as Record<string, unknown>)[option.id] === true) {
        result[option.id] = true;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeCollapsedSections(
  collapsed: CollapsedSectionsMap,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return;
  try {
    const normalized: CollapsedSectionsMap = {};
    for (const option of HABIT_TIME_OF_DAY_OPTIONS) {
      if (collapsed[option.id]) {
        normalized[option.id] = true;
      }
    }
    resolvedStorage.setItem(COLLAPSED_SECTIONS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore restricted storage environments (e.g. private browsing / quota errors)
  }
}
