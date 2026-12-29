import type { Habit, HabitLog } from '../types';
import type { ActiveTab } from '../../components/ViewTabs';
import { formatDisplayDate, getTodayDateString } from './date';
import { getHabitStep, getSteppedLog, getToggledLog } from './habit-input';

export const SINGLE_KEY_SHORTCUTS_STORAGE_KEY = 'zenith_single_key_shortcuts_v1';
export const HABIT_LIST_CONTAINER_SELECTOR = '[data-habit-list-container="true"]';
export const NUMERIC_STEP_ANNOUNCE_DEBOUNCE_MS = 250;

const EDITABLE_TARGET_SELECTOR =
  'input, textarea, select, [role="combobox"], [role="listbox"], [role="menu"], [role="menuitem"], [contenteditable]:not([contenteditable="false"])';
const NATIVE_SPACE_TARGET_SELECTOR = 'button, a[href], [role="button"]';
const NUMERIC_TAB_SHORTCUTS = new Map<string, ActiveTab>([
  ['1', 'today'],
  ['2', 'week'],
  ['3', 'planner'],
  ['4', 'projects'],
  ['5', 'heatmap'],
  ['6', 'analytics'],
]);

export function readSingleKeyShortcutsEnabled(storage?: Pick<Storage, 'getItem'> | null): boolean {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return true;
  try {
    const raw = resolvedStorage.getItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY);
    if (raw === 'false' || raw === '0') return false;
    if (raw === 'true' || raw === '1') return true;
    return true;
  } catch {
    return true;
  }
}

export function writeSingleKeyShortcutsEnabled(
  enabled: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const resolvedStorage =
    storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
  if (!resolvedStorage) return;
  try {
    resolvedStorage.setItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore restricted storage environments (e.g. private browsing / quota errors)
  }
}

export interface ShortcutTargetLike {
  closest: (selector: string) => unknown;
}

export interface ShortcutKeyEventLike {
  key: string;
  defaultPrevented: boolean;
  isComposing?: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  target: EventTarget | ShortcutTargetLike | null;
  preventDefault: () => void;
}

export interface HandleAppShortcutOptions {
  activeTab: ActiveTab;
  hasOpenModal: boolean;
  enableSingleKeyShortcuts: boolean;
  displayedDailyHabits: Habit[];
  safeFocusedIndex: number;
  onNavigateHabit: (nextIndex: number) => void;
  onReorderFocusedHabit?: (habitId: string, delta: -1 | 1) => void;
  logs: Record<string, HabitLog>;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  toggleHabit: (habitId: string, date: string, completed?: boolean, value?: number) => void;
  onOpenAddModal: () => void;
  onOpenSettingsModal: () => void;
  onOpenShortcutsModal: () => void;
  setActiveTab: (tab: ActiveTab) => void;
  isDesktopViewport?: boolean;
  onFocusPlannerSidebar?: () => void;
  onUndo?: () => boolean | void;
  onAnnounce?: (message: string, options?: { debounceMs?: number }) => void;
  hasAriaModal?: () => boolean;
}

function isTargetElement(target: unknown): target is ShortcutTargetLike {
  return Boolean(
    target &&
    typeof target === 'object' &&
    typeof (target as ShortcutTargetLike).closest === 'function'
  );
}

function navigateHabitByDelta(options: HandleAppShortcutOptions, delta: 1 | -1): void {
  const nextIndex = Math.max(
    0,
    Math.min(options.displayedDailyHabits.length - 1, options.safeFocusedIndex + delta)
  );
  options.onNavigateHabit(nextIndex);
}

function formatHabitToggleAnnouncement(habit: Habit, completed: boolean, value: number): string {
  if (habit.nature === 'dont') {
    return completed ? `${habit.title} marked clean.` : `${habit.title} marked slipped.`;
  }
  if (habit.type === 'number') {
    const unit = habit.target_unit ? ` ${habit.target_unit}` : '';
    return completed
      ? `${habit.title} marked completed, ${value} of ${habit.target_value}${unit}.`
      : `${habit.title} marked incomplete, ${value} of ${habit.target_value}${unit}.`;
  }
  return completed ? `${habit.title} marked completed.` : `${habit.title} marked incomplete.`;
}

function formatHabitStepAnnouncement(habit: Habit, completed: boolean, value: number): string {
  const unit = habit.target_unit ? ` ${habit.target_unit}` : '';
  return `${habit.title}: ${value} of ${habit.target_value}${unit}${completed ? ', completed' : ''}.`;
}

function toggleFocusedHabit(habit: Habit, options: HandleAppShortcutOptions): void {
  const next = getToggledLog(habit, options.logs[`${habit.id}_${options.selectedDate}`]);
  options.toggleHabit(habit.id, options.selectedDate, next.completed, next.value);
  options.onAnnounce?.(formatHabitToggleAnnouncement(habit, next.completed, next.value));
}

export function handleAppShortcutKeyDown(
  e: ShortcutKeyEventLike,
  options: HandleAppShortcutOptions
): boolean {
  if (options.hasOpenModal || e.defaultPrevented || e.isComposing) {
    return false;
  }

  const target = e.target;
  const isElement = isTargetElement(target);
  const isEditableTarget = isElement && Boolean(target.closest(EDITABLE_TARGET_SELECTOR));

  if (options.hasAriaModal?.()) {
    return false;
  }

  const key = e.key.toLowerCase();

  // Ctrl+Z / Cmd+Z (without Alt or Shift) triggers undo even when single-key shortcuts are disabled
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && key === 'z') {
    if (isEditableTarget || !options.onUndo) {
      return false;
    }
    const didUndo = options.onUndo();
    if (didUndo === false) {
      return false;
    }
    e.preventDefault();
    return true;
  }

  if (e.ctrlKey || e.metaKey) {
    return false;
  }

  if (
    isEditableTarget ||
    (isElement && e.key === ' ' && !e.altKey && target.closest(NATIVE_SPACE_TARGET_SELECTOR))
  ) {
    return false;
  }
  const habit =
    options.activeTab === 'today'
      ? options.displayedDailyHabits[options.safeFocusedIndex]
      : undefined;
  const isInsideHabitList = isElement && Boolean(target.closest(HABIT_LIST_CONTAINER_SELECTOR));

  // Alt+ArrowUp / Alt+ArrowDown reorders the focused habit within its section
  if (e.altKey) {
    if (
      habit &&
      isInsideHabitList &&
      options.onReorderFocusedHabit &&
      (key === 'arrowdown' || key === 'arrowup')
    ) {
      e.preventDefault();
      const delta: -1 | 1 = key === 'arrowdown' ? 1 : -1;
      options.onReorderFocusedHabit(habit.id, delta);
      return true;
    }
    return false;
  }

  // ArrowUp, ArrowDown, and Space are scoped to the habit list container so normal page scrolling works elsewhere
  if (habit && isInsideHabitList && (key === 'arrowdown' || key === 'arrowup')) {
    e.preventDefault();
    navigateHabitByDelta(options, key === 'arrowdown' ? 1 : -1);
    return true;
  }

  if (habit && isInsideHabitList && key === ' ') {
    e.preventDefault();
    toggleFocusedHabit(habit, options);
    return true;
  }

  // Gate all unmodified single-character shortcuts behind the user preference (WCAG 2.2 SC 2.1.4)
  if (!options.enableSingleKeyShortcuts) {
    return false;
  }

  if (habit && (key === 'j' || key === 'k')) {
    e.preventDefault();
    navigateHabitByDelta(options, key === 'j' ? 1 : -1);
    return true;
  }

  if (habit && key === 'x') {
    e.preventDefault();
    toggleFocusedHabit(habit, options);
    return true;
  }

  if (habit?.type === 'number' && ['+', '=', '-', '_'].includes(key)) {
    e.preventDefault();
    const step = getHabitStep(habit);
    const amount = key === '+' || key === '=' ? step : -step;
    const next = getSteppedLog(habit, options.logs[`${habit.id}_${options.selectedDate}`], amount);
    options.toggleHabit(habit.id, options.selectedDate, next.completed, next.value);
    options.onAnnounce?.(formatHabitStepAnnouncement(habit, next.completed, next.value), {
      debounceMs: NUMERIC_STEP_ANNOUNCE_DEBOUNCE_MS,
    });
    return true;
  }

  // New Habit: n
  if (key === 'n') {
    e.preventDefault();
    options.onOpenAddModal();
    return true;
  }

  // Settings: s or ,
  if (key === 's' || key === ',') {
    e.preventDefault();
    options.onOpenSettingsModal();
    return true;
  }

  // Jump to Today: t
  if (key === 't') {
    e.preventDefault();
    const today = getTodayDateString();
    options.setSelectedDate(today);
    options.onAnnounce?.(`Jumped to today, ${formatDisplayDate(today)}.`);
    return true;
  }

  // Switch tabs: 1..6
  const targetTab = NUMERIC_TAB_SHORTCUTS.get(e.key);
  if (targetTab) {
    e.preventDefault();
    if (targetTab === 'planner' && options.isDesktopViewport) {
      options.setActiveTab('today');
      options.onFocusPlannerSidebar?.();
    } else {
      options.setActiveTab(targetTab);
    }
    return true;
  }

  // Open Shortcuts modal: ?
  if (e.key === '?') {
    e.preventDefault();
    options.onOpenShortcutsModal();
    return true;
  }

  return false;
}
