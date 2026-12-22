'use client';

import React, { useState, useSyncExternalStore } from 'react';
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
import { ZenithLogo } from './ui/ZenithLogo';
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
  const { isSyncing, syncError } = useHabitStore();
  const { theme, toggleTheme } = useTheme();
  const isHydrated = useIsHydrated();
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const safeAvatar =
    user?.avatarUrl &&
    user.avatarUrl.startsWith('https://') &&
    failedAvatarUrl !== user.avatarUrl
      ? user.avatarUrl
      : null;
  const userInitial = (user?.displayName || user?.email || 'U').trim().charAt(0).toUpperCase() || 'U';

  const todayStr = getTodayDateString();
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
          <ZenithLogo className="w-6 h-6 flex-shrink-0" />
          <span className="text-base font-semibold tracking-[-0.015em] font-sans text-main">
            Zenith
          </span>
          {playerLevel !== undefined && prestigeTier && (
            <span
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-subtle text-xs font-mono tabular-nums text-sub border border-subtle flex-shrink-0"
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
                  className="h-6 w-6 rounded-full object-cover border border-subtle flex-shrink-0"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-subtle border border-subtle text-[11px] font-medium text-sub flex-shrink-0"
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

        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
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
              className="-ml-2 flex h-11 w-11 min-h-[44px] min-w-[44px] flex-shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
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
              className="flex h-11 w-11 min-h-[44px] min-w-[44px] flex-shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
            >
              <ChevronRight className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {!isToday && (
            <button
              type="button"
              onClick={() => onSelectDate(todayStr)}
              className="btn-secondary min-h-[44px] px-3 text-xs flex-shrink-0"
            >
              Today
            </button>
          )}
        </div>

        <div className="w-full sm:w-64 space-y-1.5 flex-shrink-0">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-sub tabular-nums">
              {totalCount === 0
                ? 'No habits scheduled'
                : `${completedCount} of ${totalCount} completed`}
            </span>
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1 flex-shrink-0 ${
                syncError ? 'text-destructive' : 'text-muted'
              }`}
            >
              {isSyncing ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                  <span>Syncing</span>
                </>
              ) : syncError ? (
                <>
                  <AlertCircle className="w-3 h-3" aria-hidden="true" />
                  <span>Sync issue</span>
                </>
              ) : (
                <>
                  <Check className="w-3 h-3 text-positive" aria-hidden="true" />
                  <span>Synced</span>
                </>
              )}
            </span>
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
