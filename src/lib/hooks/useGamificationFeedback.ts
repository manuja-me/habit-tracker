'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { GamificationProfile } from '../utils/gamification';
import {
  CompletionBaseline,
  MILESTONE_TOAST_AUTO_DISMISS_MS,
  MILESTONE_TOAST_SHOW_DELAY_MS,
  MilestoneToast,
  MilestoneToastTimerController,
  PLAYER_LEVEL_STORAGE_KEY,
  createMilestoneToastTimerController,
  evaluateDailyCompletionTransition,
  formatMilestoneToastAnnouncement,
  readLastCelebratedDate,
  writeLastCelebratedDate,
} from '../utils/milestone-feedback';

interface UseGamificationFeedbackOptions {
  isUnlocked: boolean | null;
  isReady?: boolean;
  selectedDate: string;
  todayDate: string;
  completedCount: number;
  totalCount: number;
  gamificationProfile: GamificationProfile;
  enableMilestoneNotifications?: boolean;
  autoDismissMilestoneToast?: boolean;
  onAnnounce?: (message: string) => void;
}

export function useGamificationFeedback({
  isUnlocked,
  isReady = true,
  selectedDate,
  todayDate,
  completedCount,
  totalCount,
  gamificationProfile,
  enableMilestoneNotifications = true,
  autoDismissMilestoneToast = true,
  onAnnounce,
}: UseGamificationFeedbackOptions) {
  const [milestoneToast, setMilestoneToast] = useState<MilestoneToast | null>(null);

  const completionBaselineRef = useRef<CompletionBaseline | null>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideControllerRef = useRef<MilestoneToastTimerController | null>(null);
  const isPausedRef = useRef<boolean>(false);
  const autoDismissRef = useRef<boolean>(autoDismissMilestoneToast);
  const onAnnounceRef = useRef(onAnnounce);

  useEffect(() => {
    onAnnounceRef.current = onAnnounce;
  }, [onAnnounce]);

  useEffect(() => {
    autoDismissRef.current = autoDismissMilestoneToast;
    hideControllerRef.current?.setAutoDismiss(autoDismissMilestoneToast);
  }, [autoDismissMilestoneToast]);

  const clearToastTimers = useCallback(() => {
    if (showTimerRef.current !== null) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    hideControllerRef.current?.clear();
    hideControllerRef.current = null;
  }, []);

  const scheduleToast = useCallback(
    (toast: MilestoneToast) => {
      clearToastTimers();
      isPausedRef.current = false;
      const controller = createMilestoneToastTimerController(() => {
        setMilestoneToast(null);
      }, MILESTONE_TOAST_AUTO_DISMISS_MS);
      hideControllerRef.current = controller;

      showTimerRef.current = setTimeout(() => {
        showTimerRef.current = null;
        setMilestoneToast(toast);
        onAnnounceRef.current?.(formatMilestoneToastAnnouncement(toast));
        controller.start({
          paused: isPausedRef.current,
          autoDismiss: autoDismissRef.current,
        });
      }, MILESTONE_TOAST_SHOW_DELAY_MS);
    },
    [clearToastTimers]
  );

  const pauseMilestoneToast = useCallback(() => {
    isPausedRef.current = true;
    hideControllerRef.current?.pause();
  }, []);

  const resumeMilestoneToast = useCallback(() => {
    isPausedRef.current = false;
    hideControllerRef.current?.resume();
  }, []);

  const dismissMilestoneToast = useCallback(() => {
    isPausedRef.current = false;
    clearToastTimers();
    setMilestoneToast(null);
  }, [clearToastTimers]);

  useEffect(() => {
    return () => {
      clearToastTimers();
    };
  }, [clearToastTimers]);

  // Daily 100% completion editorial feedback (today-only, active transition, once per calendar day)
  useEffect(() => {
    const evaluation = evaluateDailyCompletionTransition({
      isUnlocked,
      isReady,
      selectedDate,
      todayDate,
      completedCount,
      totalCount,
      previousBaseline: completionBaselineRef.current,
      lastCelebratedDate: readLastCelebratedDate(),
      notificationsEnabled: enableMilestoneNotifications,
    });

    completionBaselineRef.current = evaluation.nextBaseline;

    if (evaluation.shouldRecordCelebratedDate) {
      writeLastCelebratedDate(todayDate);
    }

    if (evaluation.shouldShowToast) {
      scheduleToast({
        id: `daily-complete-${todayDate}`,
        kind: 'daily-complete',
        eyebrow: 'Day complete',
        title: `All ${totalCount} ${totalCount === 1 ? 'habit' : 'habits'} completed today`,
        completedCount,
      });
    }
  }, [
    isUnlocked,
    isReady,
    selectedDate,
    todayDate,
    completedCount,
    totalCount,
    enableMilestoneNotifications,
    scheduleToast,
  ]);

  // Player level progression feedback
  useEffect(() => {
    if (!isUnlocked || typeof window === 'undefined') return;

    const storedLevelStr = localStorage.getItem(PLAYER_LEVEL_STORAGE_KEY);
    const currentLevel = gamificationProfile.level;

    if (storedLevelStr === null) {
      localStorage.setItem(PLAYER_LEVEL_STORAGE_KEY, String(currentLevel));
      return;
    }

    const prevLevel = parseInt(storedLevelStr, 10);
    if (!Number.isNaN(prevLevel) && currentLevel > prevLevel) {
      localStorage.setItem(PLAYER_LEVEL_STORAGE_KEY, String(currentLevel));
      if (enableMilestoneNotifications) {
        scheduleToast({
          id: `level-up-${currentLevel}`,
          kind: 'level-up',
          eyebrow: 'Level reached',
          title: `Level ${currentLevel}, ${gamificationProfile.tier.name}`,
          level: currentLevel,
          tierName: gamificationProfile.tier.name,
        });
      }
    } else if (!Number.isNaN(prevLevel) && currentLevel !== prevLevel) {
      localStorage.setItem(PLAYER_LEVEL_STORAGE_KEY, String(currentLevel));
    }
  }, [
    gamificationProfile.level,
    gamificationProfile.tier.name,
    isUnlocked,
    enableMilestoneNotifications,
    scheduleToast,
  ]);

  return {
    milestoneToast: enableMilestoneNotifications ? milestoneToast : null,
    dismissMilestoneToast,
    pauseMilestoneToast,
    resumeMilestoneToast,
  };
}
