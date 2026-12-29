'use client';

import { useEffect } from 'react';
import type { Habit, HabitLog } from '../types';
import type { ActiveTab } from '../../components/ViewTabs';
import { handleAppShortcutKeyDown } from '../utils/shortcuts';

interface UseAppShortcutsOptions {
  activeTab: ActiveTab;
  isUnlocked: boolean | null;
  hasOpenModal: boolean;
  enableSingleKeyShortcuts: boolean;
  displayedDailyHabits: Habit[];
  safeFocusedIndex: number;
  onNavigateHabit: (nextIndex: number) => void;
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
}

export function useAppShortcuts({
  activeTab,
  isUnlocked,
  hasOpenModal,
  enableSingleKeyShortcuts,
  displayedDailyHabits,
  safeFocusedIndex,
  onNavigateHabit,
  logs,
  selectedDate,
  setSelectedDate,
  toggleHabit,
  onOpenAddModal,
  onOpenSettingsModal,
  onOpenShortcutsModal,
  setActiveTab,
  isDesktopViewport = false,
  onFocusPlannerSidebar,
}: UseAppShortcutsOptions) {
  useEffect(() => {
    if (!isUnlocked) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      handleAppShortcutKeyDown(e, {
        activeTab,
        hasOpenModal,
        enableSingleKeyShortcuts,
        displayedDailyHabits,
        safeFocusedIndex,
        onNavigateHabit,
        logs,
        selectedDate,
        setSelectedDate,
        toggleHabit,
        onOpenAddModal,
        onOpenSettingsModal,
        onOpenShortcutsModal,
        setActiveTab,
        isDesktopViewport,
        onFocusPlannerSidebar,
        hasAriaModal: () => Boolean(document.querySelector('[aria-modal="true"]')),
      });
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTab,
    isUnlocked,
    hasOpenModal,
    enableSingleKeyShortcuts,
    displayedDailyHabits,
    safeFocusedIndex,
    onNavigateHabit,
    logs,
    selectedDate,
    setSelectedDate,
    toggleHabit,
    onOpenAddModal,
    onOpenSettingsModal,
    onOpenShortcutsModal,
    setActiveTab,
    isDesktopViewport,
    onFocusPlannerSidebar,
  ]);
}
