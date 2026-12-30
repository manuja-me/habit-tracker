'use client';

import { useEffect } from 'react';
import { handleAppShortcutKeyDown, type HandleAppShortcutOptions } from '../utils/shortcuts';

interface UseAppShortcutsOptions extends Omit<HandleAppShortcutOptions, 'hasAriaModal'> {
  isUnlocked: boolean | null;
}

export function useAppShortcuts({
  activeTab,
  isUnlocked,
  hasOpenModal,
  enableSingleKeyShortcuts,
  displayedDailyHabits,
  safeFocusedIndex,
  onNavigateHabit,
  onReorderFocusedHabit,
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
  onUndo,
  onAnnounce,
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
        onReorderFocusedHabit,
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
        onUndo,
        onAnnounce,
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
    onReorderFocusedHabit,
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
    onUndo,
    onAnnounce,
  ]);
}
