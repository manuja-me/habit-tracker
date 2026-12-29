'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  Plus,
  Settings,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Sun,
  Moon,
  Check,
  AlertCircle,
} from 'lucide-react';
import { useHabitStore } from '../lib/store';
import { formatDisplayDate, getTodayDateString, formatDate, parseDate } from '../lib/utils/date';
import { addDays, subDays } from 'date-fns';
import { Progress } from './ui/progress';
import {
  focusFirstAvailable,
  scheduleFocusFirstAvailable,
  shouldRestoreFocus,
} from './ui/focusManagement';
import { PrestigeTier } from '../lib/utils/gamification';
import { useTheme } from '../lib/theme';

export interface HeaderUser {
  displayName: string;
  avatarUrl?: string | null;
  email?: string;
}

interface HeaderProps {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onOpenAddModal: () => void;
  onOpenSettingsModal: () => void;
  completedCount: number;
  totalCount: number;
  playerLevel?: number;
  prestigeTier?: PrestigeTier;
  totalXp?: number;
  progressPercent?: number;
  user?: HeaderUser | null;
}

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function Header({
  selectedDate,
  onSelectDate,
  onOpenAddModal,
  onOpenSettingsModal,
  completedCount,
  totalCount,
  playerLevel,
  prestigeTier,
  totalXp,
  progressPercent,
  user,
}: HeaderProps) {
  const { isSyncing, syncError, syncWithCloud } = useHabitStore();
  const { theme, toggleTheme } = useTheme();
  const isHydrated = useIsHydrated();
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [isSyncPopoverOpen, setIsSyncPopoverOpen] = useState(false);
  const [hadSyncError, setHadSyncError] = useState(Boolean(syncError));
  const syncContainerRef = useRef<HTMLDivElement>(null);
  const syncTriggerRef = useRef<HTMLButtonElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const wasFocusInSyncContainerRef = useRef(false);
  const prevHadSyncErrorRef = useRef(Boolean(syncError));
  const syncPopoverId = useId();
  const syncHeadingId = `${syncPopoverId}-title`;

  if (Boolean(syncError) !== hadSyncError) {
    setHadSyncError(Boolean(syncError));
    if (!syncError) {
      setIsSyncPopoverOpen(false);
    }
  }

  const showSyncPopover = Boolean(syncError) && isSyncPopoverOpen;

  useEffect(() => {
    const hasError = Boolean(syncError);
    const hadError = prevHadSyncErrorRef.current;
    prevHadSyncErrorRef.current = hasError;

    if (hadError && !hasError) {
      const wasFocusedInside = wasFocusInSyncContainerRef.current;
      wasFocusInSyncContainerRef.current = false;
      if (wasFocusedInside && shouldRestoreFocus(syncContainerRef.current)) {
        return scheduleFocusFirstAvailable([syncTriggerRef, settingsButtonRef]);
      }
    }
  }, [syncError]);

  useEffect(() => {
    if (!showSyncPopover) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsSyncPopoverOpen(false);
        focusFirstAvailable([syncTriggerRef, settingsButtonRef]);
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || syncContainerRef.current?.contains(target)) return;
      setIsSyncPopoverOpen(false);
      if (!target.closest('button, a, input, select, textarea, [tabindex]')) {
        scheduleFocusFirstAvailable([syncTriggerRef, settingsButtonRef]);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [showSyncPopover]);

  const safeAvatar =
    user?.avatarUrl && user.avatarUrl.startsWith('https://') && failedAvatarUrl !== user.avatarUrl
      ? user.avatarUrl
      : null;
  const userInitial =
    (user?.displayName || user?.email || 'U').trim().charAt(0).toUpperCase() || 'U';

  const todayStr = isHydrated ? getTodayDateString() : selectedDate;
  const isToday = selectedDate === todayStr;

  const handlePrevDay = () => {
    const d = parseDate(selectedDate);
    onSelectDate(formatDate(subDays(d, 1)));
  };

  const handleNextDay = () => {
    const d = parseDate(selectedDate);
    onSelectDate(formatDate(addDays(d, 1)));
  };

  const currentThemeIsDark = isHydrated && theme === 'dark';

  return (
    <header className="w-full max-w-4xl xl:max-w-7xl mx-auto pt-4 sm:pt-6 pb-3 px-4 sm:px-6">
      {/* Top Bar: Brand & Controls */}
      <div className="flex items-center justify-between gap-2 pb-3 sm:pb-4 border-b border-subtle">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-serif text-xl font-semibold tracking-[-0.02em] leading-none text-main">
            Zenith
          </span>
          {playerLevel !== undefined && prestigeTier && (
            <span
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-subtle text-xs font-mono tabular-nums text-sub border border-subtle shrink-0"
              title={`Level ${playerLevel}, ${totalXp?.toLocaleString() || 0} XP${progressPercent !== undefined ? ` (${progressPercent}%)` : ''}`}
            >
              <span>Lv. {playerLevel}</span>
            </span>
          )}
          {user && (
            <span
              className="inline-flex items-center gap-1.5 min-w-0"
              title={user.email ? `${user.displayName} (${user.email})` : user.displayName}
            >
              {safeAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={safeAvatar}
                  width={24}
                  height={24}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setFailedAvatarUrl(safeAvatar)}
                  className="h-6 w-6 rounded-full object-cover border border-subtle shrink-0"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-subtle border border-subtle text-[11px] font-medium text-sub shrink-0"
                >
                  {userInitial}
                </span>
              )}
              <span className="hidden sm:inline max-w-[120px] truncate text-xs font-medium text-sub">
                {user.displayName}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenAddModal}
            className="btn-primary min-h-[44px] px-3 sm:px-3.5 text-sm touch-manipulation whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add habit</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={currentThemeIsDark ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-pressed={currentThemeIsDark}
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-main bg-card text-sub hover:text-main hover:bg-subtle transition-colors touch-manipulation"
          >
            {currentThemeIsDark ? (
              <Sun className="w-[18px] h-[18px]" aria-hidden="true" />
            ) : (
              <Moon className="w-[18px] h-[18px]" aria-hidden="true" />
            )}
          </button>

          <button
            ref={settingsButtonRef}
            type="button"
            onClick={onOpenSettingsModal}
            aria-label="Open settings"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] border border-main bg-card text-sub hover:text-main hover:bg-subtle transition-colors touch-manipulation"
          >
            <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Date Navigation & Completion Summary */}
      <div className="pt-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-6">
        <div className="flex items-center justify-between sm:justify-start gap-2 min-w-0">
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <button
              type="button"
              onClick={handlePrevDay}
              aria-label="Previous day"
              className="-ml-2 flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </button>

            <h1 className="font-serif text-[24px] sm:text-[32px] font-medium tracking-[-0.025em] leading-[1.15] text-main truncate">
              {formatDisplayDate(selectedDate)}
            </h1>

            <button
              type="button"
              onClick={handleNextDay}
              aria-label="Next day"
              className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
            >
              <ChevronRight className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {!isToday && (
            <button
              type="button"
              onClick={() => onSelectDate(todayStr)}
              className="btn-secondary min-h-[44px] px-3 text-xs shrink-0"
            >
              Today
            </button>
          )}
        </div>

        <div className="w-full sm:w-64 space-y-1.5 shrink-0">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-sub tabular-nums">
              {totalCount === 0
                ? 'No habits scheduled'
                : `${completedCount} of ${totalCount} completed`}
            </span>
            <div
              ref={syncContainerRef}
              onFocusCapture={() => {
                wasFocusInSyncContainerRef.current = true;
              }}
              onBlurCapture={(event) => {
                const nextFocused = event.relatedTarget as Node | null;
                if (nextFocused && !syncContainerRef.current?.contains(nextFocused)) {
                  wasFocusInSyncContainerRef.current = false;
                }
              }}
              className="relative shrink-0"
            >
              <span
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1 shrink-0 ${
                  syncError && !isSyncing ? 'text-destructive' : 'text-muted'
                }`}
              >
                {syncError ? (
                  <button
                    ref={syncTriggerRef}
                    type="button"
                    aria-busy={isSyncing}
                    aria-expanded={showSyncPopover}
                    aria-controls={syncPopoverId}
                    aria-haspopup="dialog"
                    onClick={() => setIsSyncPopoverOpen((prev) => !prev)}
                    className={`inline-flex items-center gap-1 min-h-[36px] -my-2.5 px-1.5 -mr-1.5 rounded-[6px] transition-colors touch-manipulation whitespace-nowrap ${
                      isSyncing
                        ? 'text-muted hover:bg-subtle'
                        : 'text-destructive hover:bg-destructive-soft'
                    }`}
                  >
                    {isSyncing ? (
                      <>
                        <RefreshCw className="w-3 h-3 shrink-0 animate-spin" aria-hidden="true" />
                        <span>Syncing</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>Sync issue</span>
                      </>
                    )}
                  </button>
                ) : isSyncing ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                    <span>Syncing</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3 h-3 text-positive" aria-hidden="true" />
                    <span>Synced</span>
                  </>
                )}
              </span>

              {showSyncPopover && syncError && (
                <div
                  id={syncPopoverId}
                  role="dialog"
                  aria-labelledby={syncHeadingId}
                  className="absolute right-0 top-full mt-2 z-40 w-[min(20rem,calc(100vw-2rem))] rounded-[12px] border border-main bg-card p-3.5 text-left text-main shadow-dialog dialog-panel-in"
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium text-main">
                    <AlertCircle
                      className="w-3.5 h-3.5 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                    <span id={syncHeadingId}>Sync issue</span>
                  </div>

                  <p
                    role="alert"
                    className="mt-2 rounded-[8px] border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs leading-relaxed text-destructive wrap-break-word"
                  >
                    {syncError}
                  </p>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (isSyncing) return;
                        void syncWithCloud();
                      }}
                      aria-disabled={isSyncing}
                      aria-busy={isSyncing}
                      className="btn-primary min-h-[40px] flex-1 px-3 py-2 text-xs whitespace-nowrap touch-manipulation aria-disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Retry sync</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsSyncPopoverOpen(false);
                        onOpenSettingsModal();
                      }}
                      className="btn-secondary min-h-[40px] px-3 py-2 text-xs whitespace-nowrap touch-manipulation"
                    >
                      <Settings className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Open settings</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <Progress
            value={completedCount}
            max={totalCount || 1}
            size="sm"
            indicatorColor="var(--positive)"
            showLabel={true}
            label="Daily completion progress"
          />
        </div>
      </div>
    </header>
  );
}
