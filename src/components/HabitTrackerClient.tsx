'use client';

import { useState, useMemo, useEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Award, CheckCircle2, X } from 'lucide-react';
import {
  useHabitStoreSelector,
  useHabitStoreActions,
  shallowEqual,
  loadHistoricalLogs,
  broadcastSignOut,
  clearAppShellCache,
  clearLocalUserData,
  createHabitStoreSnapshot,
  hydrateHabitStore,
  reconcileHydratedLocalData,
  setCurrentUser,
  subscribeToSignOut,
  type InitialHabitStoreData,
} from '../lib/store';
import { Habit, HabitLogStatus, HabitTimeOfDay } from '../lib/types';
import {
  calculateHabitStats,
  createHabitStatsCache,
  evaluateHabitDayState,
} from '../lib/utils/streaks';
import {
  getVisibleNavigableHabits,
  groupBuildHabitsByTimeOfDay,
  hasNonDefaultTimeOfDay,
  readCollapsedSections,
  writeCollapsedSections,
  type CollapsedSectionsMap,
} from '../lib/utils/time-of-day';
import { getTodayDateString, isHabitDueOnDate } from '../lib/utils/date';
import {
  getActivePausePeriod,
  getPauseDurationDays,
  getPauseResumeDateLabel,
  isDateInPausePeriod,
} from '../lib/utils/pause-periods';
import {
  filterDailyHabits,
  type HabitCategoryFilter,
  type HabitStatusFilter,
} from '../lib/utils/habit-filters';
import { calculateGamificationProfile } from '../lib/utils/gamification';
import { signOutAction, type AppUser } from '../lib/server/auth';
import { isAuthError } from '../lib/auth/errors';
import { useAppShortcuts } from '../lib/hooks/useAppShortcuts';
import {
  readSingleKeyShortcutsEnabled,
  writeSingleKeyShortcutsEnabled,
} from '../lib/utils/shortcuts';
import { getHabitSection, moveHabitByStepInSection } from '../lib/utils/habit-reorder';
import {
  readMilestoneAutoDismissEnabled,
  readMilestoneNotificationsEnabled,
  writeMilestoneAutoDismissEnabled,
  writeMilestoneNotificationsEnabled,
} from '../lib/utils/milestone-feedback';
import { useGamificationFeedback } from '../lib/hooks/useGamificationFeedback';
import { useLiveAnnouncer } from './ui/LiveAnnouncer';
import { useHabitSessionTimer } from '../lib/hooks/useHabitSessionTimer';

import { Header } from './Header';
import { TodayHeader } from './TodayHeader';
import { ViewTabs, ActiveTab } from './ViewTabs';
import { resolveActiveTabForViewport } from '../lib/utils/viewTabs';
import { DailyHabitsList, type ReorderAnnouncement } from './DailyHabitsList';
import { AbsenceCatchUpBanner } from './AbsenceCatchUpBanner';
import type { HabitFormData } from './HabitModal';
import type { SettingsTab } from './SettingsModal';
import { LoadingScreen } from './LoadingScreen';
import { AppFooter } from './AppFooter';
import { ErrorBoundary } from './ErrorBoundary';
import { UndoToast } from './UndoToast';
import {
  formatArchiveUndoMessage,
  formatHabitToggleUndoMessage,
  getHabitLogUndoSnapshot,
  isHabitLogMutationAllowed,
  type UndoToastEntry,
} from '../lib/utils/undo';
import {
  acknowledgeAbsence,
  checkInactivity,
  getLastVisitKey,
  recordCurrentVisit,
  recordLocalVisit,
  AbsenceDetectionResult,
  LAST_ACKNOWLEDGED_ABSENCE_KEY,
} from '../lib/utils/presence';
import { shouldShowAbsenceBanner } from '../lib/utils/absenceCatchUp';

function ViewLoadingFallback({ label, compact = false }: { label: string; compact?: boolean }) {
  return (
    <div
      role="status"
      aria-label={label}
      className={compact ? 'w-full' : 'w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6'}
    >
      <div
        className={`rounded-[12px] border border-subtle bg-card p-5 space-y-4 ${
          compact ? 'min-h-[320px]' : 'min-h-[380px]'
        }`}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="h-5 w-36 rounded-[6px] bg-subtle animate-pulse" />
          <div className="h-5 w-20 rounded-[6px] bg-subtle animate-pulse" />
        </div>
        <div className="space-y-2.5 pt-2">
          <div className="h-10 w-full rounded-[8px] bg-subtle/70 animate-pulse" />
          <div className="h-10 w-full rounded-[8px] bg-subtle/60 animate-pulse" />
          <div className="h-10 w-4/5 rounded-[8px] bg-subtle/50 animate-pulse" />
        </div>
      </div>
    </div>
  );
}

const WeeklyGrid = dynamic(() => import('./WeeklyGrid').then((m) => m.WeeklyGrid), {
  ssr: false,
  loading: () => <ViewLoadingFallback label="Loading weekly view" />,
});

const MinimalHeatmap = dynamic(() => import('./MinimalHeatmap').then((m) => m.MinimalHeatmap), {
  ssr: false,
  loading: () => <ViewLoadingFallback label="Loading heatmap view" />,
});

const AnalyticsView = dynamic(() => import('./AnalyticsView').then((m) => m.AnalyticsView), {
  ssr: false,
  loading: () => <ViewLoadingFallback label="Loading analytics view" />,
});

const DailyPlanner = dynamic(() => import('./DailyPlanner').then((m) => m.DailyPlanner), {
  ssr: false,
  loading: () => <ViewLoadingFallback label="Loading daily planner" compact />,
});

const ProjectsView = dynamic(() => import('./ProjectsView').then((m) => m.ProjectsView), {
  ssr: false,
  loading: () => <ViewLoadingFallback label="Loading projects view" />,
});

const HabitModal = dynamic(() => import('./HabitModal').then((m) => m.HabitModal), {
  ssr: false,
});

const SettingsModal = dynamic(() => import('./SettingsModal').then((m) => m.SettingsModal), {
  ssr: false,
});

const ImportDataModal = dynamic(() => import('./ImportDataModal').then((m) => m.ImportDataModal), {
  ssr: false,
});

const ShortcutsModal = dynamic(() => import('./ShortcutsModal').then((m) => m.ShortcutsModal), {
  ssr: false,
});

const ShareStreakModal = dynamic(
  () => import('./ShareStreakModal').then((m) => m.ShareStreakModal),
  { ssr: false }
);

const NotificationModal = dynamic(
  () => import('./NotificationModal').then((m) => m.NotificationModal),
  { ssr: false }
);

const AbsenceCatchUpModal = dynamic(
  () => import('./AbsenceCatchUpModal').then((m) => m.AbsenceCatchUpModal),
  { ssr: false }
);

const HabitDetailModal = dynamic(
  () => import('./HabitDetailModal').then((m) => m.HabitDetailModal),
  { ssr: false }
);

const DESKTOP_SIDEBAR_QUERY = '(min-width: 1280px)';

function subscribeDesktopSidebar(callback: () => void) {
  const mql = window.matchMedia(DESKTOP_SIDEBAR_QUERY);
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getDesktopSidebarSnapshot() {
  return window.matchMedia(DESKTOP_SIDEBAR_QUERY).matches;
}

function getDesktopSidebarServerSnapshot() {
  return false;
}

export interface HabitTrackerInitialData extends InitialHabitStoreData {
  initialTab: ActiveTab;
  initialDate: string;
}

const hydratedPayloads = new WeakSet<HabitTrackerInitialData>();

export function HabitTrackerClient({ initialData }: { initialData: HabitTrackerInitialData }) {
  const router = useRouter();
  const { announcePolite } = useLiveAnnouncer();

  // Synchronously seed the client store before first client render without touching localStorage
  if (typeof window !== 'undefined' && !hydratedPayloads.has(initialData)) {
    hydratedPayloads.add(initialData);
    hydrateHabitStore(initialData);
  }

  const initialSnapshot = useMemo(() => createHabitStoreSnapshot(initialData), [initialData]);

  const [isUnlocked, setIsUnlocked] = useState<boolean>(true);
  const [isVaultReady, setIsVaultReady] = useState<boolean>(true);

  const {
    activeHabits: habits,
    archivedHabits,
    logs,
    pausePeriods,
    habitLogVersions,
    currentUser,
    lastAccountActiveAt,
    isInitialSyncDone,
    isHistoryLoaded,
    syncError,
  } = useHabitStoreSelector(
    (state) => ({
      activeHabits: state.activeHabits,
      archivedHabits: state.archivedHabits,
      logs: state.logs,
      pausePeriods: state.pausePeriods,
      habitLogVersions: state.habitLogVersions,
      currentUser: state.currentUser,
      lastAccountActiveAt: state.lastAccountActiveAt,
      isInitialSyncDone: state.isInitialSyncDone,
      isHistoryLoaded: state.isHistoryLoaded,
      syncError: state.syncError,
    }),
    shallowEqual,
    initialSnapshot
  );

  const {
    toggleHabit,
    saveHabitLogsBatch,
    saveHabitLogNote,
    addHabit,
    updateHabit,
    archiveHabit,
    restoreHabit,
    deleteHabit,
    reorderHabits,
    resumeEarly,
  } = useHabitStoreActions();

  const [selectedDate, setSelectedDate] = useState<string>(initialData.initialDate);
  const [rawActiveTab, setActiveTab] = useState<ActiveTab>(initialData.initialTab);
  const [statusFilter, setStatusFilter] = useState<HabitStatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<HabitCategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [collapsedSections, setCollapsedSections] = useState<CollapsedSectionsMap>({});
  const [isHabitModalOpen, setIsHabitModalOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [inspectedHabitId, setInspectedHabitId] = useState<string | null>(null);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('preferences');
  const [returnToSettingsTab, setReturnToSettingsTab] = useState<SettingsTab | null>(null);
  const [settingsInitialSection, setSettingsInitialSection] = useState<'vacation' | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);
  const [absenceInfo, setAbsenceInfo] = useState<AbsenceDetectionResult | null>(null);
  const [isAbsenceModalOpen, setIsAbsenceModalOpen] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [undoEntry, setUndoEntry] = useState<UndoToastEntry | null>(null);
  const undoIdRef = useRef(0);

  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [focusRequestId, setFocusRequestId] = useState<number>(0);
  const [plannerFocusRequestId, setPlannerFocusRequestId] = useState<number>(0);
  const plannerSidebarRef = useRef<HTMLElement>(null);
  const [reorderAnnouncement, setReorderAnnouncement] = useState<ReorderAnnouncement | null>(null);
  const [enableSingleKeyShortcuts, setEnableSingleKeyShortcuts] = useState<boolean>(() =>
    readSingleKeyShortcutsEnabled()
  );
  const [enableMilestoneNotifications, setEnableMilestoneNotifications] = useState<boolean>(() =>
    readMilestoneNotificationsEnabled()
  );
  const [autoDismissMilestoneToast, setAutoDismissMilestoneToast] = useState<boolean>(() =>
    readMilestoneAutoDismissEnabled()
  );
  const isMilestoneHoveredRef = useRef(false);
  const isMilestoneFocusedRef = useRef(false);
  const [modalInitialNature, setModalInitialNature] = useState<'do' | 'dont'>('do');
  const isDesktopViewport = useSyncExternalStore(
    subscribeDesktopSidebar,
    getDesktopSidebarSnapshot,
    getDesktopSidebarServerSnapshot
  );
  const activeTab = resolveActiveTabForViewport(rawActiveTab, isDesktopViewport);

  // On wide desktop, redirect ?tab=planner into Today and focus the visible DailyPlanner sidebar
  useEffect(() => {
    if (!isDesktopViewport || rawActiveTab !== 'planner') return;
    plannerSidebarRef.current?.focus();
    const timer = window.setTimeout(() => {
      setActiveTab((prev) => (prev === 'planner' ? 'today' : prev));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isDesktopViewport, rawActiveTab]);

  // Focus the desktop DailyPlanner sidebar when requested (e.g. shortcut `3` on wide screens)
  useEffect(() => {
    if (plannerFocusRequestId === 0 || !isDesktopViewport || activeTab !== 'today') return;
    plannerSidebarRef.current?.focus();
  }, [plannerFocusRequestId, isDesktopViewport, activeTab]);

  // Reconcile offline localStorage edits, collapsed section preferences, and client-local date after mount
  useEffect(() => {
    reconcileHydratedLocalData(initialData.user.id);
    const savedCollapsed = readCollapsedSections();
    const clientToday = getTodayDateString();
    const timer = window.setTimeout(() => {
      if (Object.keys(savedCollapsed).length > 0) {
        setCollapsedSections(savedCollapsed);
      }
      if (clientToday !== initialData.initialDate) {
        setSelectedDate((prev) => (prev === initialData.initialDate ? clientToday : prev));
      }
      setIsHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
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
          const ackKey = currentUser?.id
            ? `${LAST_ACKNOWLEDGED_ABSENCE_KEY}_${currentUser.id}`
            : LAST_ACKNOWLEDGED_ABSENCE_KEY;
          localStorage.setItem(getLastVisitKey(currentUser?.id), fakePast);
          localStorage.removeItem(ackKey);
        }

        const result = checkInactivity(
          24,
          simulatedHours ? null : lastAccountActiveAt,
          currentUser?.id,
          pausePeriods
        );
        if (result.wasAway && (result.missedDates.length > 0 || result.hoursAway >= 24)) {
          setReturnToSettingsTab(null);
          setAbsenceInfo(result);
        } else {
          recordLocalVisit(currentUser?.id);
        }
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isUnlocked, isInitialSyncDone, lastAccountActiveAt, currentUser?.id, pausePeriods]);

  const handleTriggerAudit = () => {
    let result = checkInactivity(24, lastAccountActiveAt, currentUser?.id, pausePeriods);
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

  const handleDismissAbsenceBanner = useCallback(() => {
    if (currentUser?.id) {
      acknowledgeAbsence(currentUser.id);
    }
    setAbsenceInfo(null);
  }, [currentUser]);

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
    batch: Array<{
      habitId: string;
      dateStr: string;
      completed: boolean;
      value: number;
      status?: HabitLogStatus;
    }>
  ) => {
    void saveHabitLogsBatch(batch);
  };

  // Schedule idle historical log hydration after boot when any active habit is older than 60 days
  useEffect(() => {
    if (!isUnlocked || !isInitialSyncDone || isHistoryLoaded || habits.length === 0) return;
    const sixtyDaysAgoMs = Date.now() - 60 * 24 * 60 * 60 * 1000;
    const hasOlderHabit = habits.some((h) => {
      const createdMs = Date.parse(h.created_at);
      return Number.isFinite(createdMs) && createdMs < sixtyDaysAgoMs;
    });
    if (!hasOlderHabit) return;

    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(
        () => {
          void loadHistoricalLogs();
        },
        { timeout: 3000 }
      );
      return () => window.cancelIdleCallback(idleId);
    }

    const timer = window.setTimeout(() => {
      void loadHistoricalLogs();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [isUnlocked, isInitialSyncDone, isHistoryLoaded, habits]);

  const {
    timerSessions,
    openTimerHabitId,
    startTimer,
    pauseTimer,
    resumeTimer,
    resetTimer,
    commitTimer,
    toggleTimerPopover,
    closeTimerPopover,
    clearAllTimers,
  } = useHabitSessionTimer({
    habits,
    logs,
    userId: currentUser?.id,
    onCommitLog: toggleHabit,
  });
  const handleSessionExpired = useCallback(() => {
    clearAllTimers();
    clearLocalUserData();
    void clearAppShellCache();
    setCurrentUser(null);
    setIsUnlocked(false);
    setIsVaultReady(false);
    router.replace('/login');
  }, [clearAllTimers, router]);

  // Redirect if another tab signs out via native cross-tab messaging
  useEffect(() => {
    if (!currentUser) return;
    return subscribeToSignOut(handleSessionExpired);
  }, [currentUser, handleSessionExpired]);

  // Redirect if a Server Action reports an expired session or account change
  useEffect(() => {
    if (!currentUser || !isAuthError(syncError)) return;
    const timer = window.setTimeout(() => {
      handleSessionExpired();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [currentUser, syncError, handleSessionExpired]);

  const handleSignOut = useCallback(async () => {
    await signOutAction();
    clearAllTimers();
    broadcastSignOut();
    clearLocalUserData();
    await clearAppShellCache();
    setCurrentUser(null);
    setActiveTab('today');
    setIsUnlocked(false);
    setIsVaultReady(false);
    router.replace('/login');
    router.refresh();
  }, [clearAllTimers, router]);

  const handleProfileUpdated = useCallback((updated: AppUser) => {
    setCurrentUser({
      id: updated.id,
      username: updated.displayName,
      email: updated.email,
      avatarUrl: updated.avatarUrl,
      provider: updated.provider,
    });
  }, []);

  const activePausePeriod = useMemo(
    () => getActivePausePeriod(selectedDate, pausePeriods),
    [selectedDate, pausePeriods]
  );

  const handleEditPauseDates = useCallback(() => {
    setReturnToSettingsTab(null);
    setSettingsTab('preferences');
    setSettingsInitialSection('vacation');
    setIsSettingsModalOpen(true);
  }, []);

  const handleResumeEarly = useCallback(() => {
    const todayStr = getTodayDateString();
    const targetDate = isDateInPausePeriod(todayStr, pausePeriods) ? todayStr : selectedDate;
    void resumeEarly(targetDate);
  }, [pausePeriods, resumeEarly, selectedDate]);

  const dueHabits = useMemo(() => {
    return habits.filter((h) => isHabitDueOnDate(h, selectedDate));
  }, [habits, selectedDate]);

  const todayStr = getTodayDateString();
  const [statsCache] = useState(() => createHabitStatsCache());
  const statsMap = useMemo(() => {
    return statsCache.getStatsMap(
      habits,
      logs,
      habitLogVersions,
      todayStr,
      undefined,
      pausePeriods
    );
  }, [statsCache, habits, logs, habitLogVersions, todayStr, pausePeriods]);

  const { completedCount, totalCount } = useMemo(() => {
    let total = 0;
    let completed = 0;
    for (const h of dueHabits) {
      const state = evaluateHabitDayState(
        h,
        selectedDate,
        logs,
        undefined,
        undefined,
        undefined,
        pausePeriods
      );
      if (state === 'completed') {
        total++;
        completed++;
      } else if (state === 'pending') {
        total++;
      }
    }
    return { completedCount: completed, totalCount: total };
  }, [dueHabits, logs, selectedDate, pausePeriods]);

  const gamificationProfile = useMemo(() => {
    return calculateGamificationProfile(habits, logs, getTodayDateString(), statsMap);
  }, [habits, logs, statsMap]);

  // Daily browser reminder notification check (once per day after configured HH:MM when habits remain incomplete)
  useEffect(() => {
    if (!isUnlocked || typeof window === 'undefined' || !('Notification' in window)) return;
    const checkReminder = () => {
      try {
        if (Notification.permission !== 'granted') return;
        if (localStorage.getItem('zenith_reminder_enabled') !== 'true') return;
        const reminderTime = localStorage.getItem('zenith_reminder_time') || '20:30';
        const todayStr = getTodayDateString();
        if (isDateInPausePeriod(todayStr, pausePeriods)) return;
        if (localStorage.getItem('zenith_reminder_last_date') === todayStr) return;
        const now = new Date();
        const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        if (hhmm < reminderTime) return;
        const pendingToday = habits.filter(
          (h) =>
            evaluateHabitDayState(
              h,
              todayStr,
              logs,
              todayStr,
              undefined,
              undefined,
              pausePeriods
            ) === 'pending'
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
  }, [isUnlocked, habits, logs, pausePeriods]);

  const todayDate = getTodayDateString();

  // Handle quiet editorial milestone notifications (daily completion and level-up)
  const { milestoneToast, dismissMilestoneToast, pauseMilestoneToast, resumeMilestoneToast } =
    useGamificationFeedback({
      isUnlocked,
      isReady: isInitialSyncDone && isHydrated,
      selectedDate,
      todayDate,
      completedCount,
      totalCount,
      gamificationProfile,
      enableMilestoneNotifications,
      autoDismissMilestoneToast,
      onAnnounce: announcePolite,
    });

  useEffect(() => {
    if (!milestoneToast) {
      isMilestoneHoveredRef.current = false;
      isMilestoneFocusedRef.current = false;
    }
  }, [milestoneToast]);

  const syncMilestonePauseState = useCallback(() => {
    if (isMilestoneHoveredRef.current || isMilestoneFocusedRef.current) {
      pauseMilestoneToast();
    } else {
      resumeMilestoneToast();
    }
  }, [pauseMilestoneToast, resumeMilestoneToast]);

  const handleMilestoneMouseEnter = useCallback(() => {
    isMilestoneHoveredRef.current = true;
    syncMilestonePauseState();
  }, [syncMilestonePauseState]);

  const handleMilestoneMouseLeave = useCallback(() => {
    isMilestoneHoveredRef.current = false;
    syncMilestonePauseState();
  }, [syncMilestonePauseState]);

  const handleMilestoneFocus = useCallback(() => {
    isMilestoneFocusedRef.current = true;
    syncMilestonePauseState();
  }, [syncMilestonePauseState]);

  const handleMilestoneBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
        return;
      }
      isMilestoneFocusedRef.current = false;
      syncMilestonePauseState();
    },
    [syncMilestonePauseState]
  );

  const displayedDailyHabits = useMemo(() => {
    return filterDailyHabits(
      dueHabits,
      statusFilter,
      categoryFilter,
      selectedDate,
      logs,
      searchQuery,
      pausePeriods
    );
  }, [dueHabits, statusFilter, categoryFilter, searchQuery, logs, selectedDate, pausePeriods]);

  const navigableDailyHabits = useMemo(() => {
    return getVisibleNavigableHabits(displayedDailyHabits, collapsedSections);
  }, [displayedDailyHabits, collapsedSections]);

  const doHabits = useMemo(() => {
    return displayedDailyHabits.filter((h) => h.nature !== 'dont');
  }, [displayedDailyHabits]);

  const dontHabits = useMemo(() => {
    return displayedDailyHabits.filter((h) => h.nature === 'dont');
  }, [displayedDailyHabits]);

  const safeFocusedIndex = Math.min(focusedIndex, Math.max(0, navigableDailyHabits.length - 1));

  const handleToggleSection = useCallback((section: HabitTimeOfDay) => {
    setCollapsedSections((prev) => {
      const next: CollapsedSectionsMap = { ...prev };
      if (next[section]) {
        delete next[section];
      } else {
        next[section] = true;
      }
      writeCollapsedSections(next);
      return next;
    });
  }, []);

  const handleResetFilters = useCallback(() => {
    setStatusFilter('all');
    setCategoryFilter('all');
    setSearchQuery('');
  }, []);

  const handleChangeHabitTimeOfDay = useCallback(
    (habitId: string, timeOfDay: HabitTimeOfDay) => {
      void updateHabit(habitId, { time_of_day: timeOfDay });
    },
    [updateHabit]
  );

  const handleOpenAddModal = useCallback((nature: 'do' | 'dont' = 'do') => {
    setEditingHabit(null);
    setModalInitialNature(nature);
    setIsHabitModalOpen(true);
  }, []);

  const handleOpenImportModal = useCallback(() => {
    setIsImportModalOpen(true);
  }, []);

  const handleEditHabit = useCallback((habit: Habit) => {
    setEditingHabit(habit);
    setIsHabitModalOpen(true);
  }, []);

  const handleInspectHabit = useCallback((habit: Habit) => {
    setInspectedHabitId(habit.id);
  }, []);

  const inspectedHabit = useMemo(
    () => (inspectedHabitId ? (habits.find((h) => h.id === inspectedHabitId) ?? null) : null),
    [habits, inspectedHabitId]
  );

  const handleSaveHabit = (data: HabitFormData) => {
    if (editingHabit) {
      updateHabit(editingHabit.id, data);
    } else {
      addHabit(data);
    }
  };

  const handleOpenSettingsModal = useCallback(() => {
    setReturnToSettingsTab(null);
    setSettingsTab('preferences');
    setSettingsInitialSection(null);
    setIsSettingsModalOpen(true);
  }, []);

  const handleCloseSettingsModal = useCallback(() => {
    setReturnToSettingsTab(null);
    setSettingsInitialSection(null);
    setIsSettingsModalOpen(false);
  }, []);

  const launchSubModalFromSettings = useCallback(
    (openSubModal: () => void) => {
      setReturnToSettingsTab(settingsTab);
      setIsSettingsModalOpen(false);
      openSubModal();
    },
    [settingsTab]
  );

  const closeSubModal = useCallback(
    (setSubModalOpen: (open: boolean) => void) => {
      setSubModalOpen(false);
      if (returnToSettingsTab) {
        setSettingsTab(returnToSettingsTab);
        setReturnToSettingsTab(null);
        setIsSettingsModalOpen(true);
      }
    },
    [returnToSettingsTab]
  );

  const handleCloseAbsenceModal = useCallback(() => {
    setAbsenceInfo(null);
    closeSubModal(setIsAbsenceModalOpen);
  }, [closeSubModal]);

  const handleOpenImportModalInline = useCallback(() => {
    setReturnToSettingsTab(null);
    setIsImportModalOpen(true);
  }, []);

  const handleOpenShareModalInline = useCallback(() => {
    setReturnToSettingsTab(null);
    setIsShareModalOpen(true);
  }, []);

  const handleOpenShortcutsModalInline = useCallback(() => {
    setReturnToSettingsTab(null);
    setIsShortcutsModalOpen(true);
  }, []);

  const handleToggleSingleKeyShortcuts = useCallback((enabled: boolean) => {
    setEnableSingleKeyShortcuts(enabled);
    writeSingleKeyShortcutsEnabled(enabled);
  }, []);

  const handleToggleMilestoneNotifications = useCallback((enabled: boolean) => {
    setEnableMilestoneNotifications(enabled);
    writeMilestoneNotificationsEnabled(enabled);
  }, []);

  const handleToggleMilestoneAutoDismiss = useCallback((enabled: boolean) => {
    setAutoDismissMilestoneToast(enabled);
    writeMilestoneAutoDismissEnabled(enabled);
  }, []);

  const handleNavigateHabit = useCallback((nextIndex: number) => {
    setFocusedIndex(nextIndex);
    setFocusRequestId((prev) => prev + 1);
  }, []);

  const handleReorderFocusedHabit = useCallback(
    (habitId: string, delta: -1 | 1) => {
      const habit = displayedDailyHabits.find((h) => h.id === habitId);
      if (!habit) return;
      const section = getHabitSection(habit);
      let sectionHabits: Habit[];
      let sectionLabel: string;

      if (section === 'dont') {
        sectionHabits = dontHabits;
        sectionLabel = 'Quit';
      } else if (hasNonDefaultTimeOfDay(doHabits)) {
        const matchedSection = groupBuildHabitsByTimeOfDay(doHabits).find((group) =>
          group.habits.some((h) => h.id === habitId)
        );
        if (!matchedSection) return;
        sectionHabits = matchedSection.habits;
        sectionLabel = matchedSection.label;
      } else {
        sectionHabits = doHabits;
        sectionLabel = 'Build';
      }

      const result = moveHabitByStepInSection(habits, sectionHabits, habitId, delta);
      if (!result.moved) return;

      reorderHabits(result.habits);
      const currentNavigableIndex = navigableDailyHabits.findIndex((h) => h.id === habitId);
      const nextGlobalIndex =
        currentNavigableIndex >= 0
          ? currentNavigableIndex + (result.toSectionIndex - result.fromSectionIndex)
          : section === 'dont'
            ? doHabits.length + result.toSectionIndex
            : result.toSectionIndex;
      setFocusedIndex(nextGlobalIndex);
      setFocusRequestId((prev) => prev + 1);
      setReorderAnnouncement({
        ts: Date.now(),
        text: `Moved ${habit.title} to position ${result.toSectionIndex + 1} of ${result.sectionTotal} in ${sectionLabel}.`,
      });
    },
    [displayedDailyHabits, doHabits, dontHabits, habits, navigableDailyHabits, reorderHabits]
  );

  const handleDismissUndo = useCallback(() => {
    setUndoEntry(null);
  }, []);

  const handleUndoAction = useCallback(() => {
    if (!undoEntry) return false;
    const { undo } = undoEntry;
    setUndoEntry(null);
    undo();
    return true;
  }, [undoEntry]);

  const handleArchiveHabitWithUndo = useCallback(
    (habitId: string) => {
      const habit = habits.find((h) => h.id === habitId);
      void archiveHabit(habitId);
      if (!habit) return;
      const message = formatArchiveUndoMessage(habit.title);
      undoIdRef.current += 1;
      setUndoEntry({
        id: undoIdRef.current,
        message,
        undo: () => {
          void restoreHabit(habitId);
        },
      });
      announcePolite(message);
    },
    [habits, archiveHabit, restoreHabit, announcePolite]
  );

  const toggleHabitWithUndo = useCallback(
    (
      habitId: string,
      dateStr: string,
      completed?: boolean,
      value?: number,
      status?: HabitLogStatus,
      shouldAnnounce = true
    ) => {
      const habit = habits.find((h) => h.id === habitId);
      const priorLog = logs[`${habitId}_${dateStr}`];
      const allowed = habit ? isHabitLogMutationAllowed(habit, dateStr, status) : false;

      void toggleHabit(habitId, dateStr, completed, value, status);

      if (!habit || !allowed) return;
      const snapshot = getHabitLogUndoSnapshot(habit, priorLog);
      const message = formatHabitToggleUndoMessage({
        habit,
        priorLog,
        completed,
        value,
        status,
      });
      undoIdRef.current += 1;
      setUndoEntry({
        id: undoIdRef.current,
        message,
        undo: () => {
          void toggleHabit(habitId, dateStr, snapshot.completed, snapshot.value, snapshot.status);
        },
      });
      if (shouldAnnounce) {
        announcePolite(message);
      }
    },
    [habits, logs, toggleHabit, announcePolite]
  );

  const handleToggleHabitWithUndo = useCallback(
    (
      habitId: string,
      dateStr: string,
      completed?: boolean,
      value?: number,
      status?: HabitLogStatus
    ) => {
      toggleHabitWithUndo(habitId, dateStr, completed, value, status, true);
    },
    [toggleHabitWithUndo]
  );

  const handleShortcutToggleHabitWithUndo = useCallback(
    (habitId: string, dateStr: string, completed?: boolean, value?: number) => {
      toggleHabitWithUndo(habitId, dateStr, completed, value, undefined, false);
    },
    [toggleHabitWithUndo]
  );

  const hasOpenModal =
    isSettingsModalOpen ||
    isImportModalOpen ||
    isHabitModalOpen ||
    Boolean(inspectedHabit) ||
    isShortcutsModalOpen ||
    isShareModalOpen ||
    isNotificationModalOpen ||
    isAbsenceModalOpen;

  const handleFocusPlannerSidebar = useCallback(() => {
    setPlannerFocusRequestId((prev) => prev + 1);
  }, []);

  // Global Keyboard Shortcuts
  useAppShortcuts({
    activeTab,
    isUnlocked: isUnlocked && isVaultReady,
    hasOpenModal,
    enableSingleKeyShortcuts,
    displayedDailyHabits: navigableDailyHabits,
    safeFocusedIndex,
    onNavigateHabit: handleNavigateHabit,
    onReorderFocusedHabit: handleReorderFocusedHabit,
    logs,
    selectedDate,
    setSelectedDate,
    toggleHabit: handleShortcutToggleHabitWithUndo,
    onOpenAddModal: () => handleOpenAddModal('do'),
    onOpenSettingsModal: handleOpenSettingsModal,
    onOpenShortcutsModal: handleOpenShortcutsModalInline,
    setActiveTab,
    isDesktopViewport,
    onFocusPlannerSidebar: handleFocusPlannerSidebar,
    onUndo: undoEntry ? handleUndoAction : undefined,
    onAnnounce: announcePolite,
  });

  if (!isUnlocked || !isVaultReady) {
    return <LoadingScreen message="Redirecting to sign in" statusText="Signing out" />;
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-main text-main font-sans">
      {/* Top Header */}
      <Header
        onOpenAddModal={() => handleOpenAddModal('do')}
        onOpenSettingsModal={handleOpenSettingsModal}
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
      <ViewTabs
        activeTab={activeTab}
        onTabChange={setActiveTab}
        hidePlannerTab={isDesktopViewport}
      />

      {/* Main View Content */}
      <main id="main-content" tabIndex={-1} className="w-full flex-1 pb-24 md:pb-10">
        <ErrorBoundary
          key={activeTab}
          title="This view couldn't load"
          description="Something unexpected happened while loading this tab. Your habits are safe — try again or return to Today."
          onReturn={activeTab !== 'today' ? () => setActiveTab('today') : undefined}
          returnLabel="Back to Today"
        >
          {activeTab === 'today' && (
            <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6">
              <TodayHeader
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                completedCount={completedCount}
                totalCount={totalCount}
                isPaused={Boolean(activePausePeriod)}
              />

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 xl:gap-8 items-start">
                {/* Left Column: Inline Absence Banner & Habits Section with Drag & Drop */}
                <div className="xl:col-span-7 space-y-5">
                  {shouldShowAbsenceBanner(absenceInfo) && absenceInfo && (
                    <AbsenceCatchUpBanner
                      absence={absenceInfo}
                      onReview={() => setIsAbsenceModalOpen(true)}
                      onDismiss={handleDismissAbsenceBanner}
                    />
                  )}
                  <DailyHabitsList
                    habits={habits}
                    displayedDailyHabits={displayedDailyHabits}
                    navigableDailyHabits={navigableDailyHabits}
                    doHabits={doHabits}
                    dontHabits={dontHabits}
                    statusFilter={statusFilter}
                    categoryFilter={categoryFilter}
                    onSelectStatusFilter={setStatusFilter}
                    onSelectCategoryFilter={setCategoryFilter}
                    searchQuery={searchQuery}
                    onSearchQueryChange={setSearchQuery}
                    onResetFilters={handleResetFilters}
                    collapsedSections={collapsedSections}
                    onToggleSection={handleToggleSection}
                    onChangeHabitTimeOfDay={handleChangeHabitTimeOfDay}
                    logs={logs}
                    statsMap={statsMap}
                    selectedDate={selectedDate}
                    safeFocusedIndex={safeFocusedIndex}
                    focusRequestId={focusRequestId}
                    reorderAnnouncement={reorderAnnouncement}
                    onFocusIndex={setFocusedIndex}
                    onToggleHabit={handleToggleHabitWithUndo}
                    onSaveHabitLogNote={saveHabitLogNote}
                    onInspectHabit={handleInspectHabit}
                    onEditHabit={handleEditHabit}
                    onArchiveHabit={handleArchiveHabitWithUndo}
                    onRestoreHabit={restoreHabit}
                    onDeleteHabit={deleteHabit}
                    onReorderHabits={reorderHabits}
                    onOpenAddModal={handleOpenAddModal}
                    activePausePeriod={activePausePeriod}
                    pausePeriods={pausePeriods}
                    onEditPauseDates={handleEditPauseDates}
                    onResumeEarly={handleResumeEarly}
                    archivedHabits={archivedHabits}
                    onOpenImportModal={handleOpenImportModalInline}
                    onQuickAddHabit={handleSaveHabit}
                    timerSessions={timerSessions}
                    openTimerHabitId={openTimerHabitId}
                    onStartTimer={startTimer}
                    onPauseTimer={pauseTimer}
                    onResumeTimer={resumeTimer}
                    onResetTimer={resetTimer}
                    onCommitTimer={commitTimer}
                    onToggleTimerPopover={toggleTimerPopover}
                    onCloseTimerPopover={closeTimerPopover}
                  />
                </div>

                {/* Right Column: Desktop Daily Planner Sidebar separated by hairline */}
                <aside
                  ref={plannerSidebarRef}
                  tabIndex={-1}
                  aria-label="Daily planner"
                  className="hidden xl:block xl:col-span-5 sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto border-l border-subtle pl-6 pr-1 space-y-5 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
                >
                  <ErrorBoundary
                    variant="compact"
                    title="Daily planner unavailable"
                    description="The planner sidebar couldn't load. Your habits are unaffected."
                  >
                    {isDesktopViewport && (
                      <DailyPlanner
                        selectedDate={selectedDate}
                        onSelectDate={setSelectedDate}
                        initialSnapshot={initialSnapshot}
                        headingLevel="h2"
                      />
                    )}
                  </ErrorBoundary>
                  {isDesktopViewport && activePausePeriod && (
                    <div className="rounded-[10px] border border-subtle bg-subtle/40 px-4 py-3.5 space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-medium text-main">Vacation return</span>
                        <span className="font-mono text-xs tabular-nums text-muted">
                          {getPauseDurationDays(
                            activePausePeriod.start_date,
                            activePausePeriod.end_date
                          )}{' '}
                          {getPauseDurationDays(
                            activePausePeriod.start_date,
                            activePausePeriod.end_date
                          ) === 1
                            ? 'day'
                            : 'days'}
                        </span>
                      </div>
                      <p className="text-xs text-sub">
                        Streaks resume automatically on{' '}
                        <span className="font-mono tabular-nums text-main">
                          {getPauseResumeDateLabel(activePausePeriod.end_date)}
                        </span>
                      </p>
                    </div>
                  )}
                </aside>
              </div>
            </div>
          )}

          {activeTab === 'planner' && (
            <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6">
              <DailyPlanner
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                initialSnapshot={initialSnapshot}
                headingLevel="h1"
              />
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
              onToggle={handleToggleHabitWithUndo}
              pausePeriods={pausePeriods}
              onEditPauseDates={handleEditPauseDates}
              onResumeEarly={handleResumeEarly}
              onOpenAddModal={handleOpenAddModal}
              onOpenImportModal={handleOpenImportModal}
            />
          )}

          {activeTab === 'heatmap' && (
            <MinimalHeatmap
              habits={habits}
              logs={logs}
              statsMap={statsMap}
              pausePeriods={pausePeriods}
              onOpenShareModal={handleOpenShareModalInline}
              onOpenAddModal={handleOpenAddModal}
              onOpenImportModal={handleOpenImportModalInline}
              onInspectHabit={handleInspectHabit}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              habits={habits}
              logs={logs}
              profile={gamificationProfile}
              statsMap={statsMap}
              pausePeriods={pausePeriods}
              onOpenShareModal={handleOpenShareModalInline}
              onOpenAddModal={handleOpenAddModal}
              onOpenImportModal={handleOpenImportModalInline}
              onInspectHabit={handleInspectHabit}
            />
          )}
        </ErrorBoundary>
      </main>

      {/* Minimal Footer */}
      <div className="pb-20 md:pb-0">
        <AppFooter onOpenShortcutsModal={handleOpenShortcutsModalInline} />
      </div>

      {/* Main Single Settings Modal */}
      <ErrorBoundary
        key={`settings-${isSettingsModalOpen}`}
        variant="modal"
        title="Settings couldn't open"
        description="Something interrupted the settings dialog. Try again or close to continue."
        returnLabel="Close"
        onReturn={handleCloseSettingsModal}
      >
        {isSettingsModalOpen && (
          <SettingsModal
            isOpen={isSettingsModalOpen}
            onClose={handleCloseSettingsModal}
            activeTab={settingsTab}
            onTabChange={setSettingsTab}
            initialSection={settingsInitialSection}
            enableSingleKeyShortcuts={enableSingleKeyShortcuts}
            onToggleSingleKeyShortcuts={handleToggleSingleKeyShortcuts}
            enableMilestoneNotifications={enableMilestoneNotifications}
            onToggleMilestoneNotifications={handleToggleMilestoneNotifications}
            autoDismissMilestoneToast={autoDismissMilestoneToast}
            onToggleMilestoneAutoDismiss={handleToggleMilestoneAutoDismiss}
            onOpenShareModal={() => launchSubModalFromSettings(() => setIsShareModalOpen(true))}
            onOpenNotificationModal={() =>
              launchSubModalFromSettings(() => setIsNotificationModalOpen(true))
            }
            onOpenImportModal={() => launchSubModalFromSettings(() => setIsImportModalOpen(true))}
            onTriggerAbsenceCheck={() => launchSubModalFromSettings(handleTriggerAudit)}
            onSignOut={handleSignOut}
            onProfileUpdated={handleProfileUpdated}
          />
        )}
      </ErrorBoundary>

      {/* Import Habit Data Modal */}
      <ErrorBoundary
        key={`import-${isImportModalOpen}`}
        variant="modal"
        title="Import dialog couldn't open"
        description="Something interrupted the import dialog. Try again or close to continue."
        returnLabel="Close"
        onReturn={() => closeSubModal(setIsImportModalOpen)}
      >
        {isImportModalOpen && (
          <ImportDataModal
            isOpen={isImportModalOpen}
            onClose={() => closeSubModal(setIsImportModalOpen)}
          />
        )}
      </ErrorBoundary>

      {/* Habit Create / Edit Modal */}
      <ErrorBoundary
        key={`habit-${isHabitModalOpen}`}
        variant="modal"
        title="Habit editor couldn't open"
        description="Something interrupted the habit dialog. Try again or close to continue."
        returnLabel="Close"
        onReturn={() => {
          setIsHabitModalOpen(false);
          setEditingHabit(null);
        }}
      >
        {isHabitModalOpen && (
          <HabitModal
            isOpen={isHabitModalOpen}
            onClose={() => {
              setIsHabitModalOpen(false);
              setEditingHabit(null);
            }}
            onSave={handleSaveHabit}
            onArchive={handleArchiveHabitWithUndo}
            editingHabit={editingHabit}
            initialNature={modalInitialNature}
            availableHabits={habits}
          />
        )}
      </ErrorBoundary>

      {/* Habit Detail Analytics Modal */}
      {inspectedHabit && (
        <HabitDetailModal
          key={inspectedHabit.id}
          isOpen={true}
          onClose={() => setInspectedHabitId(null)}
          habit={inspectedHabit}
          logs={logs}
          stats={
            statsMap[inspectedHabit.id] ??
            calculateHabitStats(inspectedHabit, logs, undefined, undefined, pausePeriods)
          }
        />
      )}

      {/* Keyboard Shortcuts Modal */}
      <ErrorBoundary
        key={`shortcuts-${isShortcutsModalOpen}`}
        variant="modal"
        title="Shortcuts dialog couldn't open"
        description="Something interrupted the shortcuts guide. Try again or close to continue."
        returnLabel="Close"
        onReturn={() => setIsShortcutsModalOpen(false)}
      >
        {isShortcutsModalOpen && (
          <ShortcutsModal
            isOpen={isShortcutsModalOpen}
            onClose={() => setIsShortcutsModalOpen(false)}
            enableSingleKeyShortcuts={enableSingleKeyShortcuts}
          />
        )}
      </ErrorBoundary>

      {/* Share Streak & Stats Modal */}
      <ErrorBoundary
        key={`share-${isShareModalOpen}`}
        variant="modal"
        title="Share dialog couldn't open"
        description="Something interrupted the share view. Try again or close to continue."
        returnLabel="Close"
        onReturn={() => closeSubModal(setIsShareModalOpen)}
      >
        {isShareModalOpen && (
          <ShareStreakModal
            isOpen={isShareModalOpen}
            onClose={() => closeSubModal(setIsShareModalOpen)}
            habits={habits}
            logs={logs}
            profile={gamificationProfile}
            statsMap={statsMap}
          />
        )}
      </ErrorBoundary>

      {/* Daily Reminder Notification Modal */}
      <ErrorBoundary
        key={`notifications-${isNotificationModalOpen}`}
        variant="modal"
        title="Reminders dialog couldn't open"
        description="Something interrupted the reminders dialog. Try again or close to continue."
        returnLabel="Close"
        onReturn={() => closeSubModal(setIsNotificationModalOpen)}
      >
        {isNotificationModalOpen && (
          <NotificationModal
            isOpen={isNotificationModalOpen}
            onClose={() => closeSubModal(setIsNotificationModalOpen)}
          />
        )}
      </ErrorBoundary>

      {/* 24-Hour Absence Audit Modal */}
      <ErrorBoundary
        key={`absence-${isAbsenceModalOpen}`}
        variant="modal"
        title="Catch-up dialog couldn't open"
        description="Something interrupted the absence catch-up dialog. Try again or close to continue."
        returnLabel="Close"
        onReturn={handleCloseAbsenceModal}
      >
        {isAbsenceModalOpen && absenceInfo && currentUser?.id && (
          <AbsenceCatchUpModal
            isOpen={isAbsenceModalOpen}
            userId={currentUser.id}
            absence={absenceInfo}
            habits={habits}
            logs={logs}
            onClose={handleCloseAbsenceModal}
            onSaveLogs={handleSaveAbsenceLogs}
          />
        )}
      </ErrorBoundary>

      {/* Stacked Editorial Toasts (Milestone + Undo) */}
      {(milestoneToast || undoEntry) && (
        <div className="fixed bottom-24 md:bottom-6 right-4 sm:right-6 z-50 flex flex-col items-end gap-3 pointer-events-none max-w-[calc(100vw-2rem)]">
          {milestoneToast && (
            <div
              role="status"
              aria-live="polite"
              onMouseEnter={handleMilestoneMouseEnter}
              onMouseLeave={handleMilestoneMouseLeave}
              onFocus={handleMilestoneFocus}
              onBlur={handleMilestoneBlur}
              className="pointer-events-auto max-w-xs pl-4 pr-2 py-3 bg-card border border-main border-l-4 border-l-positive rounded-[12px] shadow-dialog dialog-panel-in flex items-center gap-3"
            >
              <div className="w-9 h-9 rounded-[8px] bg-positive-soft text-positive flex items-center justify-center shrink-0">
                {milestoneToast.kind === 'level-up' ? (
                  <Award className="w-5 h-5" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-positive">{milestoneToast.eyebrow}</div>
                <div className="text-sm font-medium text-main tabular-nums truncate">
                  {milestoneToast.title}
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={dismissMilestoneToast}
                className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <UndoToast entry={undoEntry} onUndo={handleUndoAction} onDismiss={handleDismissUndo} />
        </div>
      )}
    </div>
  );
}
