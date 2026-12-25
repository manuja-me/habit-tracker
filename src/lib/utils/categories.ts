import type { HabitCategory } from '../types';

export interface HabitCategoryOption {
  id: HabitCategory;
  label: string;
}

export const HABIT_CATEGORIES: readonly HabitCategoryOption[] = [
  { id: 'productivity', label: 'Productivity' },
  { id: 'health', label: 'Health' },
  { id: 'fitness', label: 'Fitness' },
  { id: 'mindfulness', label: 'Mindfulness' },
  { id: 'learning', label: 'Learning' },
  { id: 'finance', label: 'Finance' },
  { id: 'lifestyle', label: 'Lifestyle' },
];

/**
 * Neutral archival terracotta default for Habit.color to preserve
 * backward compatibility with stored habits and server hex validation.
 */
export const DEFAULT_HABIT_COLOR = '#A83B24';

const HABIT_CATEGORY_LABELS: Record<HabitCategory, string> = {
  productivity: 'Productivity',
  health: 'Health',
  fitness: 'Fitness',
  mindfulness: 'Mindfulness',
  learning: 'Learning',
  finance: 'Finance',
  lifestyle: 'Lifestyle',
};

export function isHabitCategory(value: string): value is HabitCategory {
  return Object.prototype.hasOwnProperty.call(HABIT_CATEGORY_LABELS, value);
}

export function getHabitCategoryLabel(category: string): string {
  return isHabitCategory(category) ? HABIT_CATEGORY_LABELS[category] : category;
}
