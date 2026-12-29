'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { GamificationProfile } from '../utils/gamification';
import {
  CompletionBaseline,
  MilestoneToast,
  PLAYER_LEVEL_STORAGE_KEY,
  evaluateDailyCompletionTransition,
  readLastCelebratedDate,
  writeLastCelebratedDate,
} from '../utils/milestone-feedback';

const TOAST_SHOW_DELAY_MS = 50;
const TOAST_AUTO_DISMISS_MS = 4550;

interface UseGamificationFeedbackOptions {
  isUnlocked: boolean | null;
  isReady?: boolean;
  selectedDate: string;
  todayDate: string;
  completedCount: number;
  totalCount: number;
  gamificationProfile: GamificationProfile;
  enableMilestoneNotifications?: boolean;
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
}: UseGamificationFeedbackOptions) {
  const [milestoneToast, setMilestoneToast] = useState<MilestoneToast | null>(null);

  const completionBaselineRef = useRef<CompletionBaseline | null>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearToastTimers = useCallback(() => {
    if (showTimerRef.current !== null) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleToast = useCallback(
    (toast: MilestoneToast) => {
      clearToastTimers();
      showTimerRef.current = setTimeout(() => {
        setMilestoneToast(toast);
      }, TOAST_SHOW_DELAY_MS);
      hideTimerRef.current = setTimeout(() => {
        setMilestoneToast(null);
      }, TOAST_AUTO_DISMISS_MS);
    },
    [clearToastTimers]
  );

  const dismissMilestoneToast = useCallback(() => {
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
  };
}
