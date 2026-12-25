'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Award, X } from 'lucide-react';
import {
  useHabitStore,
  clearLocalUserData,
  createHabitStoreSnapshot,
  hydrateHabitStore,
  reconcileHydratedLocalData,
  setCurrentUser,
  type InitialHabitStoreData,
} from '../lib/store';
import { Habit } from '../lib/types';
import { calculateHabitStats, isDaySuccessful } from '../lib/utils/streaks';
import { getTodayDateString, isHabitDueOnDate } from '../lib/utils/date';
import { calculateGamificationProfile } from '../lib/utils/gamification';
import { signOutAction, type AppUser } from '../lib/server/auth';
import { createBrowserSupabaseClient } from '../lib/supabase/client';
import { useAppShortcuts } from '../lib/hooks/useAppShortcuts';
import { useGamificationFeedback } from '../lib/hooks/useGamificationFeedback';

import { Header } from './Header';
import { ViewTabs, ActiveTab } from './ViewTabs';
import { DailyHabitsList } from './DailyHabitsList';
import { WeeklyGrid } from './WeeklyGrid';
import { MinimalHeatmap } from './MinimalHeatmap';
import { AnalyticsView } from './AnalyticsView';
import { DailyPlanner } from './DailyPlanner';
import { ProjectsView } from './ProjectsView';
import { HabitModal, HabitFormData } from './HabitModal';
import { SettingsModal } from './SettingsModal';
import { ShortcutsModal } from './ShortcutsModal';
import { ShareStreakModal } from './ShareStreakModal';
import { NotificationModal } from './NotificationModal';
import { AbsenceCatchUpModal } from './AbsenceCatchUpModal';
import { LoadingScreen } from './LoadingScreen';
import { AppFooter } from './AppFooter';
import {
  checkInactivity,
  recordCurrentVisit,
  recordLocalVisit,
  AbsenceDetectionResult,
  LAST_VISIT_STORAGE_KEY,
  LAST_ACKNOWLEDGED_ABSENCE_KEY,
} from '../lib/utils/presence';

export interface HabitTrackerInitialData extends InitialHabitStoreData {
  initialTab: ActiveTab;
  initialDate: string;
}

const hydratedPayloads = new WeakSet<HabitTrackerInitialData>();

export function HabitTrackerClient({ initialData }: { initialData: HabitTrackerInitialData }) {
  const router = useRouter();

  // Synchronously seed the client store before first client render without touching localStorage
  if (typeof window !== 'undefined' && !hydratedPayloads.has(initialData)) {
    hydratedPayloads.add(initialData);
    hydrateHabitStore(initialData);
  }

  const initialSnapshot = useMemo(() => createHabitStoreSnapshot(initialData), [initialData]);

  const [isUnlocked, setIsUnlocked] = useState<boolean>(true);
  const [isVaultReady, setIsVaultReady] = useState<boolean>(true);

  const {
    habits,
    logs,
    currentUser,
    lastAccountActiveAt,
    isInitialSyncDone,
    toggleHabit,
    addHabit,
    updateHabit,
    deleteHabit,
    reorderHabits,
  } = useHabitStore(initialSnapshot);

  const [selectedDate, setSelectedDate] = useState<string>(initialData.initialDate);
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialData.initialTab);
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [isHabitModalOpen, setIsHabitModalOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);
  const [absenceInfo, setAbsenceInfo] = useState<AbsenceDetectionResult | null>(null);
  const [isAbsenceModalOpen, setIsAbsenceModalOpen] = useState(false);
  const [dismissedToastLevel, setDismissedToastLevel] = useState<number | null>(null);

  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [modalInitialNature, setModalInitialNature] = useState<'do' | 'dont'>('do');

  // Reconcile offline localStorage edits and client-local date after mount
  useEffect(() => {
    reconcileHydratedLocalData(initialData.user.id);
    const clientToday = getTodayDateString();
    if (clientToday !== initialData.initialDate) {
      const timer = window.setTimeout(() => {
        setSelectedDate((prev) => (prev === initialData.initialDate ? clientToday : prev));
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [initialData.user.id, initialData.initialDate]);

  // Sync activeTab into URL query parameter cleanly
  useEffect(() => {
    const url = new URL(window.location.href);
    const current = url.searchParams.get('tab');
    if (activeTab === 'today') {
      if (current === null) return;
      url.searchParams.delete('tab');
    } else {
      if (current === activeTab) return;
      url.searchParams.set('tab', activeTab);
    }
    const nextSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  }, [activeTab]);

  // Inactivity / 24-hour absence check after initial data is ready (checks account-wide activity across devices)
  useEffect(() => {
    if (isUnlocked && isInitialSyncDone) {
      const timer = setTimeout(() => {
        const simulatedHours =
          process.env.NODE_ENV !== 'production' && typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('absence')
            : null;
        if (simulatedHours) {
          const hours = parseInt(simulatedHours, 10) || 24;
          const fakePast = new Date(Date.now() - hours * 3600 * 1000).toISOString();
          localStorage.setItem(LAST_VISIT_STORAGE_KEY, fakePast);
          localStorage.removeItem(LAST_ACKNOWLEDGED_ABSENCE_KEY);
        }

        const result = checkInactivity(
          24,
          simulatedHours ? null : lastAccountActiveAt,
          currentUser?.id
        );
        if (result.wasAway && (result.missedDates.length > 0 || result.hoursAway >= 24)) {
          setAbsenceInfo(result);
          setIsAbsenceModalOpen(true);
        } else {
          recordLocalVisit(currentUser?.id);
        }
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isUnlocked, isInitialSyncDone, lastAccountActiveAt, currentUser?.id]);

  const handleTriggerAudit = () => {
    let result = checkInactivity(24, lastAccountActiveAt, currentUser?.id);
    if (!result.wasAway || result.missedDates.length === 0) {
      const yesterday = new Date(Date.now() - 26 * 3600 * 1000);
      result = {
        wasAway: true,
        hoursAway: 26,
        daysAway: 1,
        previousVisitIso: yesterday.toISOString(),
        missedDates: [yesterday.toISOString().split('T')[0]],
      };
    }
    setAbsenceInfo(result);
    setIsAbsenceModalOpen(true);
  };

  // Periodic heartbeat & unload listener to keep visit timestamp updated
  useEffect(() => {
    if (!isUnlocked) return;
    const interval = setInterval(
      () => {
        recordCurrentVisit(currentUser?.id);
      },
      10 * 60 * 1000
    );

    const handleUnload = () => {
      recordCurrentVisit(currentUser?.id);
    };
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [isUnlocked, currentUser?.id]);

  const handleSaveAbsenceLogs = (
    batch: Array<{ habitId: string; dateStr: string; completed: boolean; value: number }>
  ) => {
    batch.forEach(({ habitId, dateStr, completed, value }) => {
      toggleHabit(habitId, dateStr, completed, value);
    });
    recordCurrentVisit(currentUser?.id, true);
  };

  // Redirect if session signs out in another tab or expires
  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    if (!supabase) return;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        clearLocalUserData();
        setCurrentUser(null);
        setIsUnlocked(false);
        setIsVaultReady(false);
        router.replace('/login');
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [router]);

  const handleSessionExpired = useCallback(() => {
    clearLocalUserData();
    setCurrentUser(null);
    setIsUnlocked(false);
    setIsVaultReady(false);
    router.replace('/login');
  }, [router]);

  const handleSignOut = useCallback(async () => {
    await signOutAction();
    clearLocalUserData();
    setCurrentUser(null);
    setActiveTab('today');
    setIsUnlocked(false);
    setIsVaultReady(false);
    router.replace('/login');
    router.refresh();
  }, [router]);

  const handleProfileUpdated = useCallback((updated: AppUser) => {
    setCurrentUser({
      id: updated.id,
      username: updated.displayName,
      email: updated.email,
      avatarUrl: updated.avatarUrl,
      provider: updated.provider,
    });
  }, []);

  const dueHabits = useMemo(() => {
    return habits.filter((h) => isHabitDueOnDate(h, selectedDate));
  }, [habits, selectedDate]);

  const statsMap = useMemo(() => {
    const map: Record<string, ReturnType<typeof calculateHabitStats>> = {};
    habits.forEach((h) => {
      map[h.id] = calculateHabitStats(h, logs);
    });
    return map;
  }, [habits, logs]);

  const { completedCount, totalCount } = useMemo(() => {
    const total = dueHabits.length;
    const completed = dueHabits.filter((h) => {
      return isDaySuccessful(h, selectedDate, logs);
    }).length;
    return { completedCount: completed, totalCount: total };
  }, [dueHabits, logs, selectedDate]);

  const gamificationProfile = useMemo(() => {
    return calculateGamificationProfile(habits, logs, selectedDate, statsMap);
  }, [habits, logs, selectedDate, statsMap]);

  // Daily browser reminder notification check (once per day after configured HH:MM when habits remain incomplete)
  useEffect(() => {
    if (!isUnlocked || typeof window === 'undefined' || !('Notification' in window)) return;
    const checkReminder = () => {
      try {
        if (Notification.permission !== 'granted') return;
        if (localStorage.getItem('zenith_reminder_enabled') !== 'true') return;
        const reminderTime = localStorage.getItem('zenith_reminder_time') || '20:30';
        const todayStr = getTodayDateString();
        if (localStorage.getItem('zenith_reminder_last_date') === todayStr) return;
        const now = new Date();
        const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        if (hhmm < reminderTime) return;
        const pendingToday = habits.filter(
          (h) => isHabitDueOnDate(h, todayStr) && !isDaySuccessful(h, todayStr, logs, todayStr)
        );
        if (pendingToday.length > 0) {
          localStorage.setItem('zenith_reminder_last_date', todayStr);
          new Notification('Zenith Daily Check-In', {
            body: `${pendingToday.length} habit${pendingToday.length === 1 ? '' : 's'} still pending today.`,
            icon: '/icon.png',
          });
        }
      } catch {}
    };
    checkReminder();
    const id = setInterval(checkReminder, 60000);
    return () => clearInterval(id);
  }, [isUnlocked, habits, logs]);

  // Handle level-up toast, confetti, and unlock chimes
  const { levelUpToast } = useGamificationFeedback({
    isUnlocked,
    completedCount,
    totalCount,
    gamificationProfile,
  });

  const displayedDailyHabits = useMemo(() => {
    const filtered = dueHabits.filter((h) => {
      if (filterCategory === 'all') return true;
      if (filterCategory === 'completed') {
        return isDaySuccessful(h, selectedDate, logs);
      }
      if (filterCategory === 'pending') {
        return !isDaySuccessful(h, selectedDate, logs);
      }
      return h.category === filterCategory;
    });
    return filtered.sort((a, b) => Number(a.nature === 'dont') - Number(b.nature === 'dont'));
  }, [dueHabits, filterCategory, logs, selectedDate]);

  const doHabits = useMemo(() => {
    return displayedDailyHabits.filter((h) => h.nature !== 'dont');
  }, [displayedDailyHabits]);

  const dontHabits = useMemo(() => {
    return displayedDailyHabits.filter((h) => h.nature === 'dont');
  }, [displayedDailyHabits]);

  const safeFocusedIndex = Math.min(focusedIndex, Math.max(0, displayedDailyHabits.length - 1));

  const handleOpenAddModal = (nature: 'do' | 'dont' = 'do') => {
    setEditingHabit(null);
    setModalInitialNature(nature);
    setIsHabitModalOpen(true);
  };

  const handleEditHabit = (habit: Habit) => {
    setEditingHabit(habit);
    setIsHabitModalOpen(true);
  };

  const handleSaveHabit = (data: HabitFormData) => {
    if (editingHabit) {
      updateHabit(editingHabit.id, data);
    } else {
      addHabit(data);
    }
  };

  const hasOpenModal =
    isSettingsModalOpen ||
    isHabitModalOpen ||
    isShortcutsModalOpen ||
    isShareModalOpen ||
    isNotificationModalOpen ||
    isAbsenceModalOpen;

  // Global Keyboard Shortcuts
  useAppShortcuts({
    activeTab,
    isUnlocked: isUnlocked && isVaultReady,
    hasOpenModal,
    displayedDailyHabits,
    safeFocusedIndex,
    setFocusedIndex,
    logs,
    selectedDate,
    setSelectedDate,
    toggleHabit,
    onOpenAddModal: () => handleOpenAddModal('do'),
    onOpenSettingsModal: () => setIsSettingsModalOpen(true),
    onOpenShortcutsModal: () => setIsShortcutsModalOpen(true),
    setActiveTab,
  });

  if (!isUnlocked || !isVaultReady) {
    return <LoadingScreen message="Redirecting to sign in" statusText="Signing out" />;
  }

  const showLevelUpToast = levelUpToast !== null && dismissedToastLevel !== levelUpToast.level;

  return (
    <div className="min-h-[100dvh] flex flex-col bg-main text-main font-sans">
      {/* Top Header */}
      <Header
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
        onOpenAddModal={() => handleOpenAddModal('do')}
        onOpenSettingsModal={() => setIsSettingsModalOpen(true)}
        completedCount={completedCount}
        totalCount={totalCount}
        playerLevel={gamificationProfile.level}
        prestigeTier={gamificationProfile.tier}
        totalXp={gamificationProfile.totalXp}
        progressPercent={gamificationProfile.progressPercent}
        user={
          currentUser
            ? {
                displayName: currentUser.username,
                avatarUrl: currentUser.avatarUrl,
                email: currentUser.email,
              }
            : null
        }
      />

      {/* Navigation Tabs */}
      <ViewTabs activeTab={activeTab} onTabChange={setActiveTab} />

      {/* Main View Content */}
      <main id="main-content" tabIndex={-1} className="w-full flex-1 pb-24 md:pb-10">
        {activeTab === 'today' && (
          <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 xl:gap-8 items-start">
              {/* Left Column: Habits Section with Drag & Drop */}
              <DailyHabitsList
                habits={habits}
                displayedDailyHabits={displayedDailyHabits}
                doHabits={doHabits}
                dontHabits={dontHabits}
                filterCategory={filterCategory}
                onSelectFilterCategory={setFilterCategory}
                logs={logs}
                statsMap={statsMap}
                selectedDate={selectedDate}
                safeFocusedIndex={safeFocusedIndex}
                onToggleHabit={toggleHabit}
                onEditHabit={handleEditHabit}
                onDeleteHabit={deleteHabit}
                onReorderHabits={reorderHabits}
                onOpenAddModal={handleOpenAddModal}
              />

              {/* Right Column: Desktop Daily Planner Sidebar separated by hairline */}
              <aside
                aria-label="Daily planner"
                className="hidden xl:block xl:col-span-5 sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto border-l border-subtle pl-6 pr-1"
              >
                <DailyPlanner
                  selectedDate={selectedDate}
                  onSelectDate={setSelectedDate}
                  initialSnapshot={initialSnapshot}
                />
              </aside>
            </div>
          </div>
        )}

        {activeTab === 'planner' && (
          <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6">
            <div className="pt-2 border-t border-subtle md:border-t-0 md:pt-0">
              <DailyPlanner
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                initialSnapshot={initialSnapshot}
              />
            </div>
          </div>
        )}

        {activeTab === 'projects' && currentUser && (
          <ProjectsView
            key={currentUser.id}
            userId={currentUser.id}
            onSessionExpired={handleSessionExpired}
          />
        )}

        {activeTab === 'week' && (
          <WeeklyGrid
            habits={habits}
            logs={logs}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            onToggle={toggleHabit}
          />
        )}

        {activeTab === 'heatmap' && <MinimalHeatmap habits={habits} logs={logs} />}

        {activeTab === 'analytics' && (
          <AnalyticsView habits={habits} logs={logs} profile={gamificationProfile} />
        )}
      </main>

      {/* Minimal Footer */}
      <div className="pb-20 md:pb-0">
        <AppFooter onOpenShortcutsModal={() => setIsShortcutsModalOpen(true)} />
      </div>

      {/* Main Single Settings Modal */}
      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        onOpenShortcutsModal={() => setIsShortcutsModalOpen(true)}
        onOpenShareModal={() => setIsShareModalOpen(true)}
        onOpenNotificationModal={() => setIsNotificationModalOpen(true)}
        onTriggerAbsenceCheck={handleTriggerAudit}
        onSignOut={handleSignOut}
        onProfileUpdated={handleProfileUpdated}
      />

      {/* Habit Create / Edit Modal */}
      <HabitModal
        isOpen={isHabitModalOpen}
        onClose={() => setIsHabitModalOpen(false)}
        onSave={handleSaveHabit}
        editingHabit={editingHabit}
        initialNature={modalInitialNature}
        availableHabits={habits}
      />

      {/* Keyboard Shortcuts Modal */}
      <ShortcutsModal
        isOpen={isShortcutsModalOpen}
        onClose={() => setIsShortcutsModalOpen(false)}
      />

      {/* Share Streak & Stats Modal */}
      <ShareStreakModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        habits={habits}
        logs={logs}
        profile={gamificationProfile}
      />

      {/* Daily Reminder Notification Modal */}
      <NotificationModal
        isOpen={isNotificationModalOpen}
        onClose={() => setIsNotificationModalOpen(false)}
      />

      {/* 24-Hour Absence Audit Modal */}
      {absenceInfo && (
        <AbsenceCatchUpModal
          isOpen={isAbsenceModalOpen}
          absence={absenceInfo}
          habits={habits}
          logs={logs}
          onClose={() => setIsAbsenceModalOpen(false)}
          onSaveLogs={handleSaveAbsenceLogs}
        />
      )}

      {/* Level Up Editorial Toast */}
      {showLevelUpToast && levelUpToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 md:bottom-6 right-4 sm:right-6 z-50 max-w-xs pl-4 pr-2 py-3 bg-card border border-main border-l-4 border-l-positive rounded-[12px] shadow-dialog dialog-panel-in flex items-center gap-3"
        >
          <div className="w-9 h-9 rounded-[8px] bg-positive-soft text-positive flex items-center justify-center flex-shrink-0">
            <Award className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-positive">Level reached</div>
            <div className="text-sm font-medium text-main tabular-nums truncate">
              Level {levelUpToast.level}, {levelUpToast.tierName}
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setDismissedToastLevel(levelUpToast.level)}
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] flex-shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
