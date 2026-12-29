import type { Habit, HabitCategory, HabitLog } from '../types';
import { getHabitCategoryLabel, HABIT_CATEGORIES, type HabitCategoryOption } from './categories';
import { evaluateHabitDayState } from './streaks';
import {
  HABIT_TIME_OF_DAY_ORDER,
  hasNonDefaultTimeOfDay,
  normalizeHabitTimeOfDay,
} from './time-of-day';

export type HabitStatusFilter = 'all' | 'pending' | 'completed';
export type HabitCategoryFilter = 'all' | HabitCategory;

export interface DailyEmptyState {
  title: string;
  body: string;
  actionLabel: string;
  isFilteredEmpty: boolean;
  primary: boolean;
}

/**
 * Filters due habits by independent status, category, and search filters,
 * keeping Build (`do`) habits ordered before Quit (`dont`) habits and
 * grouping Build habits by time-of-day order when any visible Build habit
 * uses a non-default time of day.
 */
export function filterDailyHabits(
  dueHabits: readonly Habit[],
  statusFilter: HabitStatusFilter,
  categoryFilter: HabitCategoryFilter,
  selectedDate: string,
  logs: Record<string, HabitLog>,
  searchQuery = ''
): Habit[] {
  const trimmedQuery = searchQuery.trim().toLowerCase();

  const filtered = dueHabits.filter((habit) => {
    if (categoryFilter !== 'all' && habit.category !== categoryFilter) {
      return false;
    }
    if (trimmedQuery) {
      const titleMatch = (habit.title || '').toLowerCase().includes(trimmedQuery);
      const descriptionMatch = (habit.description || '').toLowerCase().includes(trimmedQuery);
      if (!titleMatch && !descriptionMatch) {
        return false;
      }
    }
    if (statusFilter === 'completed') {
      return evaluateHabitDayState(habit, selectedDate, logs) === 'completed';
    }
    if (statusFilter === 'pending') {
      return evaluateHabitDayState(habit, selectedDate, logs) === 'pending';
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

/**
 * Returns only categories currently used by active habits, preserving canonical order.
 */
export function getActiveHabitCategories(habits: readonly Habit[]): HabitCategoryOption[] {
  if (habits.length === 0) return [];
  const usedIds = new Set<HabitCategory>();
  for (const habit of habits) {
    usedIds.add(habit.category);
  }
  return HABIT_CATEGORIES.filter((category) => usedIds.has(category.id));
}

/**
 * Produces contextual empty-state copy for Today's ledger across first-run,
 * unscheduled day, search query, single filter, and combined status + category filters.
 */
export function getDailyEmptyState({
  totalHabitsCount,
  statusFilter,
  categoryFilter,
  searchQuery = '',
}: {
  totalHabitsCount: number;
  statusFilter: HabitStatusFilter;
  categoryFilter: HabitCategoryFilter;
  searchQuery?: string;
}): DailyEmptyState {
  if (totalHabitsCount === 0) {
    return {
      title: 'No habits yet',
      body: 'Add a daily routine to build or a habit you want to quit to start today’s ledger.',
      actionLabel: 'Add habit',
      isFilteredEmpty: false,
      primary: true,
    };
  }

  const trimmedSearch = searchQuery.trim();
  if (trimmedSearch) {
    return {
      title: `No habits match “${trimmedSearch}”`,
      body: 'Try a different search term or reset your active filters.',
      actionLabel: 'Reset filters',
      isFilteredEmpty: true,
      primary: false,
    };
  }

  const activeCategoryLabel =
    categoryFilter !== 'all' ? getHabitCategoryLabel(categoryFilter) : null;
  const activeCategoryLower = activeCategoryLabel ? activeCategoryLabel.toLowerCase() : null;

  if (statusFilter === 'pending' && activeCategoryLower) {
    return {
      title: `No pending ${activeCategoryLower} habits`,
      body: `All ${activeCategoryLower} habits scheduled for this date are complete, or none are due today.`,
      actionLabel: 'Reset filters',
      isFilteredEmpty: true,
      primary: false,
    };
  }

  if (statusFilter === 'completed' && activeCategoryLower) {
    return {
      title: `No completed ${activeCategoryLower} habits`,
      body: `No ${activeCategoryLower} habits scheduled for this date are marked complete yet.`,
      actionLabel: 'Reset filters',
      isFilteredEmpty: true,
      primary: false,
    };
  }

  if (statusFilter === 'completed') {
    return {
      title: 'No completed habits',
      body: 'Nothing scheduled for this date is marked complete yet.',
      actionLabel: 'Reset filters',
      isFilteredEmpty: true,
      primary: false,
    };
  }

  if (statusFilter === 'pending') {
    return {
      title: 'Nothing pending',
      body: 'All habits scheduled for this date are already complete.',
      actionLabel: 'Reset filters',
      isFilteredEmpty: true,
      primary: false,
    };
  }

  if (activeCategoryLower) {
    return {
      title: `No ${activeCategoryLower} habits due`,
      body: `No ${activeCategoryLower} habits are scheduled for this date.`,
      actionLabel: 'Reset filters',
      isFilteredEmpty: true,
      primary: false,
    };
  }

  return {
    title: 'Nothing scheduled for today',
    body: 'Your existing habits are scheduled for other days of the week.',
    actionLabel: 'Add habit',
    isFilteredEmpty: false,
    primary: false,
  };
}
