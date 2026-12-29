import type { Habit } from '../types';

export type ReorderDirection = 'up' | 'down';

/**
 * Swaps a habit by one visible slot within its rendered section (`Build` or `Quit`)
 * while preserving the exact positions and relative order of any habits hidden by
 * active status/category filters or belonging to the other section.
 *
 * Returns `null` when the move is a boundary no-op or the habit cannot be found.
 */
export function reorderHabitInSection(
  allHabits: readonly Habit[],
  sectionHabits: readonly Habit[],
  habitId: string,
  direction: ReorderDirection
): Habit[] | null {
  if (sectionHabits.length < 2) {
    return null;
  }

  const currentSectionIndex = sectionHabits.findIndex((habit) => habit.id === habitId);
  if (currentSectionIndex === -1) {
    return null;
  }

  const targetSectionIndex = direction === 'up' ? currentSectionIndex - 1 : currentSectionIndex + 1;
  if (targetSectionIndex < 0 || targetSectionIndex >= sectionHabits.length) {
    return null;
  }

  const targetHabit = sectionHabits[targetSectionIndex];
  const fromIndex = allHabits.findIndex((habit) => habit.id === habitId);
  const toIndex = allHabits.findIndex((habit) => habit.id === targetHabit.id);

  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
    return null;
  }

  const nextHabits = [...allHabits];
  const movedHabit = nextHabits[fromIndex];
  nextHabits[fromIndex] = nextHabits[toIndex];
  nextHabits[toIndex] = movedHabit;

  return nextHabits;
}
