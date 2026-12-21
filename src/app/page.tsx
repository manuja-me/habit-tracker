'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Award, X } from 'lucide-react';
import { useHabitStore, clearLocalUserData, loadLocalDataFromStorage, setCurrentUser } from '../lib/store';
import { Habit } from '../lib/types';
import { calculateHabitStats, isDaySuccessful } from '../lib/utils/streaks';
import { getTodayDateString, isHabitDueOnDate } from '../lib/utils/date';
import { calculateGamificationProfile } from '../lib/utils/gamification';
import { checkSessionUserAction, devLocalhostUnlockAction, lockSessionAction, type SessionUser } from '../lib/server/auth';
import { getUnlockedTabUserId, lockTab, unlockTab } from '../lib/utils/tab-session';
import { useAppShortcuts } from '../lib/hooks/useAppShortcuts';
import { useGamificationFeedback } from '../lib/hooks/useGamificationFeedback';

import { Header } from '../components/Header';
import { ViewTabs, ActiveTab } from '../components/ViewTabs';
import { DailyHabitsList } from '../components/DailyHabitsList';
import { WeeklyGrid } from '../components/WeeklyGrid';
import { MinimalHeatmap } from '../components/MinimalHeatmap';
import { AnalyticsView } from '../components/AnalyticsView';
import { DailyPlanner } from '../components/DailyPlanner';
import { ProjectsView } from '../components/ProjectsView';
import { AdminUsersView } from '../components/AdminUsersView';
import { HabitModal, HabitFormData } from '../components/HabitModal';
import { SettingsModal } from '../components/SettingsModal';
import { ShortcutsModal } from '../components/ShortcutsModal';
import { ShareStreakModal } from '../components/ShareStreakModal';
import { NotificationModal } from '../components/NotificationModal';
import { InviteFriendModal } from '../components/InviteFriendModal';
import { AbsenceCatchUpModal } from '../components/AbsenceCatchUpModal';
import { PinLockScreen } from '../components/PinLockScreen';
import { LoadingScreen } from '../components/LoadingScreen';
import { AppFooter } from '../components/AppFooter';
import { 
  checkInactivity, 
  recordCurrentVisit, 
  AbsenceDetectionResult,
  LAST_VISIT_STORAGE_KEY,
  LAST_ACKNOWLEDGED_ABSENCE_KEY
} from '../lib/utils/presence';

const VALID_TABS: readonly ActiveTab[] = [
  'today',
  'week',
  'planner',
  'projects',
  'heatmap',
  'analytics',
  'admin',
];

function isValidTab(value: string | null): value is ActiveTab {
  return value !== null && (VALID_TABS as readonly string[]).includes(value);
}

export default function HabitTrackerPage() {
  const [isUnlocked, setIsUnlocked] = useState<boolean | null>(null);
  const [isVaultReady, setIsVaultReady] = useState<boolean>(false);
  const [isReauthOpen, setIsReauthOpen] = useState<boolean>(false);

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
    syncWithCloud,
  } = useHabitStore();

  const [selectedDate, setSelectedDate] = useState<string>(getTodayDateString());
  const [activeTab, setActiveTab] = useState<ActiveTab>('today');
  const [hasInitializedTab, setHasInitializedTab] = useState(false);
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [isHabitModalOpen, setIsHabitModalOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [absenceInfo, setAbsenceInfo] = useState<AbsenceDetectionResult | null>(null);
  const [isAbsenceModalOpen, setIsAbsenceModalOpen] = useState(false);
  const [dismissedToastLevel, setDismissedToastLevel] = useState<number | null>(null);

  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [modalInitialNature, setModalInitialNature] = useState<'do' | 'dont'>('do');

  // Read initial ?tab= query parameter after mount to avoid hydration mismatch
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('tab');
    const timer = window.setTimeout(() => {
      if (isValidTab(param)) {
        setActiveTab(param);
      }
      setHasInitializedTab(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Sync activeTab into URL query parameter cleanly
  useEffect(() => {
    if (!hasInitializedTab) return;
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
  }, [activeTab, hasInitializedTab]);

  // Fall back from admin tab if current user is not owner
  const effectiveActiveTab: ActiveTab =
    activeTab === 'admin' && currentUser?.role !== 'owner' ? 'today' : activeTab;

  // Inactivity / 24-hour absence check after cloud sync completes (checks account-wide activity across devices)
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
          recordCurrentVisit(currentUser?.id, true);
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
    const interval = setInterval(() => {
      recordCurrentVisit(currentUser?.id);
    }, 10 * 60 * 1000);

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

  const handleUnlockSuccess = useCallback((sessionUser?: SessionUser) => {
    if (!sessionUser) return;
    unlockTab(sessionUser.userId);
    setCurrentUser({
      id: sessionUser.userId,
      username: sessionUser.username,
      role: sessionUser.role,
    });
    const localData = loadLocalDataFromStorage(sessionUser.userId);
    const hasCachedHabits = localData.habits.length > 0;
    setIsVaultReady(hasCachedHabits);
    setIsUnlocked(true);
    void syncWithCloud(hasCachedHabits);
  }, [syncWithCloud]);

  // A tab only restores the account it previously unlocked.
  useEffect(() => {
    if (isUnlocked !== null) return;
    let isMounted = true;

    const checkAuth = async () => {
      try {
        const tabUserId = getUnlockedTabUserId();
        if (tabUserId) {
          const { authenticated, user: sessionUser } = await checkSessionUserAction();
          if (!isMounted) return;
          if (authenticated && sessionUser?.userId === tabUserId) {
            handleUnlockSuccess(sessionUser);
            return;
          }
        }

        const isLocalhostDev =
          process.env.NODE_ENV === 'development' &&
          typeof window !== 'undefined' &&
          ['localhost', '127.0.0.1', '::1', '[::1]'].includes(window.location.hostname);
        if (isLocalhostDev) {
          const devRes = await devLocalhostUnlockAction();
          if (!isMounted) return;
          if (devRes.success && devRes.user) {
            handleUnlockSuccess(devRes.user);
            return;
          }
        }
      } catch {
        if (!isMounted) return;
      }
      lockTab();
      clearLocalUserData();
      setIsUnlocked(false);
    };

    void checkAuth();
    return () => { isMounted = false; };
  }, [isUnlocked, handleUnlockSuccess]);

  const handleVaultReady = useCallback(() => {
    setIsVaultReady(true);
  }, []);

  const handleSessionExpired = useCallback(() => {
    setIsReauthOpen(true);
  }, []);

  const handleLockApp = () => {
    lockTab();
    clearLocalUserData();
    setActiveTab('today');
    setIsUnlocked(false);
    setIsVaultReady(false);
    if (currentUser) void lockSessionAction(currentUser.id).catch(() => {});
  };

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
    isInviteModalOpen || 
    isShortcutsModalOpen || 
    isShareModalOpen || 
    isNotificationModalOpen ||
    isAbsenceModalOpen;

  // Global Keyboard Shortcuts
  useAppShortcuts({
    activeTab: effectiveActiveTab,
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
    isAdmin: currentUser?.role === 'owner',
  });

  if (isUnlocked === false) {
    return <PinLockScreen onUnlock={handleUnlockSuccess} />;
  }

  if (isUnlocked === null || !isVaultReady) {
    return (
      <LoadingScreen
        message={isUnlocked === null ? 'Checking your session' : 'Loading your habits'}
        statusText="Preparing your workspace"
        isReady={isUnlocked === true && isInitialSyncDone}
        onComplete={handleVaultReady}
      />
    );
  }

  const showLevelUpToast =
    levelUpToast !== null && dismissedToastLevel !== levelUpToast.level;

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
      />

      {/* Navigation Tabs */}
      <ViewTabs
        activeTab={effectiveActiveTab}
        onTabChange={setActiveTab}
        isAdmin={currentUser?.role === 'owner'}
      />

      {/* Main View Content */}
      <main id="main-content" tabIndex={-1} className="w-full flex-1 pb-24 md:pb-10">
        {effectiveActiveTab === 'today' && (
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
                />
              </aside>
            </div>
          </div>
        )}

        {effectiveActiveTab === 'planner' && (
          <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6">
            <div className="pt-2 border-t border-subtle md:border-t-0 md:pt-0">
              <DailyPlanner
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
              />
            </div>
          </div>
        )}

        {effectiveActiveTab === 'projects' && currentUser && (
          <ProjectsView
            key={currentUser.id}
            userId={currentUser.id}
            onSessionExpired={handleSessionExpired}
          />
        )}

        {effectiveActiveTab === 'week' && (
          <WeeklyGrid
            habits={habits}
            logs={logs}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            onToggle={toggleHabit}
          />
        )}

        {effectiveActiveTab === 'heatmap' && (
          <MinimalHeatmap habits={habits} logs={logs} />
        )}

        {effectiveActiveTab === 'analytics' && (
          <AnalyticsView habits={habits} logs={logs} profile={gamificationProfile} />
        )}

        {effectiveActiveTab === 'admin' && currentUser?.role === 'owner' && (
          <AdminUsersView onOpenInvite={() => setIsInviteModalOpen(true)} />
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
        onOpenInviteModal={() => setIsInviteModalOpen(true)}
        onOpenShortcutsModal={() => setIsShortcutsModalOpen(true)}
        onOpenShareModal={() => setIsShareModalOpen(true)}
        onOpenNotificationModal={() => setIsNotificationModalOpen(true)}
        onTriggerAbsenceCheck={handleTriggerAudit}
        onLockApp={handleLockApp}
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

      {/* Invite Friend Modal */}
      <InviteFriendModal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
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
            <div className="text-xs font-medium text-positive">
              Level reached
            </div>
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

      {/* Session Re-authentication Modal */}
      {isReauthOpen && (
        <PinLockScreen
          className="fixed inset-0 z-50 backdrop-blur-xs flex flex-col items-center justify-center p-4 sm:p-6 select-none"
          onUnlock={(sessionUser) => {
            setIsReauthOpen(false);
            handleUnlockSuccess(sessionUser);
          }}
          onCancel={() => setIsReauthOpen(false)}
        />
      )}
    </div>
  );
}
