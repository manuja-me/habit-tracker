import type { Habit } from '../types';

export type HabitSection = 'do' | 'dont';

export interface ReorderHabitResult {
  habits: Habit[];
  moved: boolean;
  fromSectionIndex: number;
  toSectionIndex: number;
  sectionTotal: number;
}

export function getHabitSection(habit: Pick<Habit, 'nature'>): HabitSection {
  return habit.nature === 'dont' ? 'dont' : 'do';
}

/**
 * Moves `draggedHabitId` to the visible slot of `targetHabitId` within the same
 * Build (`do`) or Quit (`dont`) section, returning a full reordered copy of
 * `allHabits` while preserving hidden or filtered habits in place.
 */
export function moveHabitToTargetInSection(
  allHabits: Habit[],
  sectionHabits: Habit[],
  draggedHabitId: string,
  targetHabitId: string
): ReorderHabitResult {
  const draggedHabit = sectionHabits.find((habit) => habit.id === draggedHabitId);
  if (!draggedHabit) {
    return {
      habits: allHabits,
      moved: false,
      fromSectionIndex: -1,
      toSectionIndex: -1,
      sectionTotal: 0,
    };
  }

  const section = getHabitSection(draggedHabit);
  const sameSection = sectionHabits.filter((habit) => getHabitSection(habit) === section);
  const fromSectionIndex = sameSection.findIndex((habit) => habit.id === draggedHabitId);

  if (draggedHabitId === targetHabitId) {
    return {
      habits: allHabits,
      moved: false,
      fromSectionIndex,
      toSectionIndex: fromSectionIndex,
      sectionTotal: sameSection.length,
    };
  }

  const targetHabit = sectionHabits.find((habit) => habit.id === targetHabitId);
  if (!targetHabit || getHabitSection(targetHabit) !== section) {
    return {
      habits: allHabits,
      moved: false,
      fromSectionIndex,
      toSectionIndex: fromSectionIndex,
      sectionTotal: sameSection.length,
    };
  }

  const toSectionIndex = sameSection.findIndex((habit) => habit.id === targetHabitId);
  const fromIndex = allHabits.findIndex((habit) => habit.id === draggedHabitId);
  const toIndex = allHabits.findIndex((habit) => habit.id === targetHabitId);

  if (
    toSectionIndex === -1 ||
    fromIndex === -1 ||
    toIndex === -1 ||
    fromIndex === toIndex ||
    getHabitSection(allHabits[fromIndex]) !== getHabitSection(allHabits[toIndex])
  ) {
    return {
      habits: allHabits,
      moved: false,
      fromSectionIndex,
      toSectionIndex: fromSectionIndex,
      sectionTotal: sameSection.length,
    };
  }

  const updated = [...allHabits];
  const [movedItem] = updated.splice(fromIndex, 1);
  updated.splice(toIndex, 0, movedItem);

  return {
    habits: updated,
    moved: true,
    fromSectionIndex,
    toSectionIndex,
    sectionTotal: sameSection.length,
  };
}

/**
 * Moves `habitId` by `delta` visible slots within its Build (`do`) or Quit (`dont`)
 * section, clamping to section boundaries and preserving hidden or filtered habits.
 */
export function moveHabitByStepInSection(
  allHabits: Habit[],
  sectionHabits: Habit[],
  habitId: string,
  delta: number
): ReorderHabitResult {
  const habit = sectionHabits.find((item) => item.id === habitId);
  if (!habit) {
    return {
      habits: allHabits,
      moved: false,
      fromSectionIndex: -1,
      toSectionIndex: -1,
      sectionTotal: 0,
    };
  }

  const section = getHabitSection(habit);
  const sameSection = sectionHabits.filter((item) => getHabitSection(item) === section);
  const fromSectionIndex = sameSection.findIndex((item) => item.id === habitId);

  if (!Number.isInteger(delta) || delta === 0 || fromSectionIndex === -1) {
    return {
      habits: allHabits,
      moved: false,
      fromSectionIndex,
      toSectionIndex: fromSectionIndex,
      sectionTotal: sameSection.length,
    };
  }

  const targetSectionIndex = Math.max(
    0,
    Math.min(sameSection.length - 1, fromSectionIndex + delta)
  );
  if (targetSectionIndex === fromSectionIndex) {
    return {
      habits: allHabits,
      moved: false,
      fromSectionIndex,
      toSectionIndex: fromSectionIndex,
      sectionTotal: sameSection.length,
    };
  }

  const targetHabit = sameSection[targetSectionIndex];
  return moveHabitToTargetInSection(allHabits, sameSection, habitId, targetHabit.id);
}
