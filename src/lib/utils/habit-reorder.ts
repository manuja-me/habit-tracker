import type { Habit } from '../types';

export type MoveDirection = 'up' | 'down';

export interface ReorderHabitResult {
  habits: Habit[];
  moved: boolean;
  newSectionIndex: number;
  sectionTotal: number;
}

/**
 * Moves a habit by one visible slot within `sectionHabits` and returns an updated
 * copy of `allHabits` preserving the relative order of habits outside the swap.
 */
export function reorderHabitInSection(
  allHabits: Habit[],
  sectionHabits: Habit[],
  habitId: string,
  direction: MoveDirection
): ReorderHabitResult {
  const sectionIndex = sectionHabits.findIndex((habit) => habit.id === habitId);
  if (sectionIndex === -1) {
    return {
      habits: allHabits,
      moved: false,
      newSectionIndex: -1,
      sectionTotal: sectionHabits.length,
    };
  }

  const targetSectionIndex = direction === 'up' ? sectionIndex - 1 : sectionIndex + 1;
  if (targetSectionIndex < 0 || targetSectionIndex >= sectionHabits.length) {
    return {
      habits: allHabits,
      moved: false,
      newSectionIndex: sectionIndex,
      sectionTotal: sectionHabits.length,
    };
  }

  const targetHabit = sectionHabits[targetSectionIndex];
  const fromIndex = allHabits.findIndex((habit) => habit.id === habitId);
  const toIndex = allHabits.findIndex((habit) => habit.id === targetHabit.id);

  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
    return {
      habits: allHabits,
      moved: false,
      newSectionIndex: sectionIndex,
      sectionTotal: sectionHabits.length,
    };
  }

  const updated = [...allHabits];
  const [movedItem] = updated.splice(fromIndex, 1);
  updated.splice(toIndex, 0, movedItem);

  return {
    habits: updated,
    moved: true,
    newSectionIndex: targetSectionIndex,
    sectionTotal: sectionHabits.length,
  };
}
