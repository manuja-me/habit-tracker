'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Plus, Settings, RefreshCw, Sun, Moon, Check, AlertCircle } from 'lucide-react';
import { useHabitStoreSelector, shallowEqual, syncWithCloud } from '../lib/store';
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
  onOpenAddModal: () => void;
  onOpenSettingsModal: () => void;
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
  onOpenAddModal,
  onOpenSettingsModal,
  playerLevel,
  prestigeTier,
  totalXp,
  progressPercent,
  user,
}: HeaderProps) {
  const { isSyncing, syncError } = useHabitStoreSelector(
    (state) => ({
      isSyncing: state.isSyncing,
      syncError: state.syncError,
    }),
    shallowEqual
  );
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

  const currentThemeIsDark = isHydrated && theme === 'dark';

  return (
    <header className="w-full max-w-4xl xl:max-w-7xl mx-auto pt-3 sm:pt-4 px-4 sm:px-6 mb-4 md:mb-0">
      {/* Slim Global Utility Bar */}
      <div className="relative flex items-center justify-between gap-2 pb-3 border-b border-subtle">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <span className="font-serif text-xl sm:text-[22px] font-semibold tracking-[-0.02em] leading-none text-main shrink-0">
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
            <>
              <span
                aria-hidden="true"
                className="hidden sm:block h-4 w-px bg-[var(--border-subtle)] shrink-0"
              />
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
            </>
          )}

          {/* Global Cloud Sync Status */}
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
            className="sm:relative shrink-0"
          >
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1 text-xs font-mono shrink-0 ${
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
                  className={`inline-flex items-center gap-1 min-h-[44px] -my-2 px-2 rounded-[8px] transition-colors touch-manipulation whitespace-nowrap ${
                    isSyncing
                      ? 'text-muted hover:bg-subtle'
                      : 'text-destructive hover:bg-destructive-soft'
                  }`}
                >
                  {isSyncing ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
                      <span className="hidden xs:inline sm:inline">Syncing</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Sync issue</span>
                    </>
                  )}
                </button>
              ) : isSyncing ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span className="hidden xs:inline sm:inline">Syncing</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5 text-positive shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Synced</span>
                </>
              )}
            </span>

            {showSyncPopover && syncError && (
              <div
                id={syncPopoverId}
                role="dialog"
                aria-labelledby={syncHeadingId}
                className="absolute left-0 right-0 sm:right-auto sm:left-0 top-full mt-2 z-40 sm:w-80 rounded-[12px] border border-main bg-card p-3.5 text-left text-main shadow-dialog dialog-panel-in"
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
                    className="btn-primary min-h-[44px] flex-1 px-3 py-2 text-xs whitespace-nowrap touch-manipulation aria-disabled:opacity-50"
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
                    className="btn-secondary min-h-[44px] px-3 py-2 text-xs whitespace-nowrap touch-manipulation"
                  >
                    <Settings className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Open settings</span>
                  </button>
                </div>
              </div>
            )}
          </div>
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
            className="btn-icon"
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
            className="btn-icon"
          >
            <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
