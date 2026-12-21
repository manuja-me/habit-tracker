'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Clock,
  Cloud,
  CloudOff,
  ExternalLink,
  KeyRound,
  Keyboard,
  Lock,
  Moon,
  RefreshCw,
  Share2,
  Shield,
  Sun,
  UserPlus,
  UserX,
} from 'lucide-react';
import { GithubIcon } from './ui/GithubIcon';
import { ModalShell } from './ui/ModalShell';
import { useHabitStore } from '../lib/store';
import { AccentId, Theme, useTheme } from '../lib/theme';
import { OWNER_USER_ID } from '../lib/types';
import {
  LAST_VISIT_STORAGE_KEY,
  formatLastVisitReadable,
  getLastVisitKey,
} from '../lib/utils/presence';
import { changePinAction, deactivateAccountAction } from '../lib/server/auth';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenInviteModal?: () => void;
  onOpenShortcutsModal?: () => void;
  onOpenShareModal?: () => void;
  onOpenNotificationModal?: () => void;
  onTriggerAbsenceCheck?: () => void;
  onLockApp: () => void;
}

const THEMES: { id: Theme; label: string; desc: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Paper', desc: 'Warm light surface', icon: Sun },
  { id: 'dark', label: 'Evening', desc: 'Warm dark surface', icon: Moon },
];

const ACCENTS: { id: AccentId; label: string; light: string; dark: string }[] = [
  { id: 'terracotta', label: 'Terracotta', light: '#A83B24', dark: '#E07456' },
  { id: 'forest', label: 'Forest', light: '#2A5C43', dark: '#6BB88F' },
  { id: 'ochre', label: 'Ochre', light: '#8A5A10', dark: '#D8A84E' },
  { id: 'slate', label: 'Slate', light: '#2F566B', dark: '#7AA9C2' },
  { id: 'plum', label: 'Plum', light: '#6E3B5B', dark: '#C98CB0' },
];

export function SettingsModal(props: SettingsModalProps) {
  if (!props.isOpen) return null;
  return <SettingsModalDialog {...props} />;
}

function SettingsModalDialog({
  isOpen,
  onClose,
  onOpenInviteModal,
  onOpenShortcutsModal,
  onOpenShareModal,
  onOpenNotificationModal,
  onTriggerAbsenceCheck,
  onLockApp,
}: SettingsModalProps) {
  const { isSyncing, isCloudReady, currentUser, syncWithCloud, syncError } = useHabitStore();
  const { theme, setTheme, accent, setAccent } = useTheme();
  const [justSynced, setJustSynced] = useState(false);
  const showSynced = justSynced && !syncError;
  const syncTimerRef = useRef<number | null>(null);
  const pinTimerRef = useRef<number | null>(null);

  const [lastVisitDisplay] = useState(() => {
    if (typeof window !== 'undefined') {
      const userId = currentUser?.id;
      const allowLegacyFallback = !userId || userId === OWNER_USER_ID || userId === 'owner';
      const stored =
        localStorage.getItem(getLastVisitKey(userId)) ??
        (allowLegacyFallback ? localStorage.getItem(LAST_VISIT_STORAGE_KEY) : null);
      return formatLastVisitReadable(stored);
    }
    return 'First recorded session';
  });

  const [showDeactivatePrompt, setShowDeactivatePrompt] = useState(false);
  const [deactivatePin, setDeactivatePin] = useState('');
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  const [showChangePin, setShowChangePin] = useState(false);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [isChangingPin, setIsChangingPin] = useState(false);
  const [changePinMsg, setChangePinMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      if (pinTimerRef.current) window.clearTimeout(pinTimerRef.current);
    };
  }, []);

  const handleSyncClick = async () => {
    if (isSyncing) return;
    await syncWithCloud();
    setJustSynced(true);
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => setJustSynced(false), 2000);
  };

  const handleChangePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isChangingPin) return;
    setChangePinMsg(null);
    if (currentPinInput.length !== 4 && currentPinInput.length !== 6) {
      setChangePinMsg({ type: 'err', text: 'Enter your current 4 or 6-digit PIN.' });
      return;
    }
    if (newPinInput.length !== 6) {
      setChangePinMsg({ type: 'err', text: 'New PIN must be exactly 6 digits.' });
      return;
    }
    setIsChangingPin(true);
    try {
      const res = await changePinAction(currentPinInput, newPinInput);
      if (res.success) {
        setChangePinMsg({ type: 'ok', text: '6-digit PIN updated. Your data is unchanged.' });
        setCurrentPinInput('');
        setNewPinInput('');
        if (pinTimerRef.current) window.clearTimeout(pinTimerRef.current);
        pinTimerRef.current = window.setTimeout(() => setShowChangePin(false), 1500);
      } else {
        setChangePinMsg({ type: 'err', text: res.error || 'Could not update PIN.' });
      }
    } catch {
      setChangePinMsg({ type: 'err', text: 'Unable to update PIN right now.' });
    } finally {
      setIsChangingPin(false);
    }
  };

  const handleDeactivateConfirm = async () => {
    if ((deactivatePin.length !== 6 && deactivatePin.length !== 4) || isDeactivating) return;
    setIsDeactivating(true);
    setDeactivateError(null);

    try {
      const res = await deactivateAccountAction(deactivatePin);
      if (res.success) {
        setShowDeactivatePrompt(false);
        setDeactivatePin('');
        onClose();
        onLockApp();
      } else {
        setDeactivateError(res.error || 'Could not deactivate account.');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setDeactivateError(message || 'Unable to deactivate account right now.');
    } finally {
      setIsDeactivating(false);
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title="Settings"
      description="Appearance, cloud sync, reminders, and account security."
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <a
            href="https://github.com/manuja-me/habit-tracker"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-sub underline-offset-4 transition-colors hover:text-main hover:underline"
          >
            <GithubIcon className="h-3.5 w-3.5" />
            <span>Source on GitHub</span>
            <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
          </a>
          <button type="button" onClick={onClose} className="btn-secondary min-h-[44px]">
            Done
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Appearance */}
        <section className="space-y-4">
          <h3 className="text-xs font-medium text-sub">Appearance</h3>

          <fieldset className="space-y-2">
            <legend className="sr-only">Color mode</legend>
            <div className="grid grid-cols-2 gap-2.5">
              {THEMES.map((t) => {
                const Icon = t.icon;
                const isSelected = theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setTheme(t.id)}
                    className={`flex min-h-[60px] items-center gap-3 rounded-[8px] border px-3.5 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border-accent bg-accent-soft text-main'
                        : 'border-main bg-input text-sub hover:border-strong hover:text-main'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${isSelected ? 'text-accent' : 'text-muted'}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-main">{t.label}</div>
                      <div className="text-xs text-sub">{t.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-sub">Accent color</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ACCENTS.map((acc) => {
                const isSelected = accent === acc.id;
                const swatchColor = theme === 'dark' ? acc.dark : acc.light;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setAccent(acc.id)}
                    className={`flex min-h-[44px] items-center gap-2.5 rounded-[8px] border px-3 py-2 text-left text-xs font-medium transition-colors ${
                      isSelected
                        ? 'border-accent bg-accent-soft text-main'
                        : 'border-main bg-input text-sub hover:border-strong hover:text-main'
                    }`}
                  >
                    <span
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border border-black/15"
                      style={{ backgroundColor: swatchColor }}
                      aria-hidden="true"
                    >
                      {isSelected ? (
                        <Check
                          className={`h-3 w-3 stroke-[3] ${
                            theme === 'dark' ? 'text-[#161513]' : 'text-[#FAF8F4]'
                          }`}
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                    <span className="truncate">{acc.label}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        </section>

        {/* Cloud & Sync */}
        <section className="space-y-3 border-t border-subtle pt-5">
          <h3 className="text-xs font-medium text-sub">Cloud and sync</h3>
          <div className="flex flex-col gap-3 rounded-[8px] border border-subtle bg-main/60 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              {isCloudReady ? (
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden="true" />
              ) : (
                <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              )}
              <div>
                <div className="text-sm font-medium text-main">
                  {isCloudReady ? 'Cloud connected' : 'Local storage mode'}
                </div>
                <p className="text-xs text-sub">
                  {isCloudReady
                    ? 'Habits and logs sync with your account automatically.'
                    : 'Data is saved on this device.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSyncClick}
              disabled={isSyncing}
              className="btn-secondary min-h-[44px] shrink-0"
            >
              {isSyncing ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
              ) : showSynced ? (
                <Check className="h-3.5 w-3.5 text-positive" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isSyncing ? 'Syncing...' : showSynced ? 'Synced' : 'Sync now'}</span>
            </button>
          </div>
          {syncError ? (
            <p
              role="alert"
              className="rounded-[8px] border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
            >
              Sync error: {syncError}
            </p>
          ) : null}
        </section>

        {/* Tools & Reminders */}
        {(onOpenNotificationModal || onOpenShareModal || onOpenShortcutsModal) ? (
          <section className="space-y-2 border-t border-subtle pt-5">
            <h3 className="text-xs font-medium text-sub">Tools and reminders</h3>
            <div className="divide-y divide-[var(--border-subtle)] rounded-[8px] border border-subtle bg-main/60">
              {onOpenNotificationModal ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenNotificationModal();
                  }}
                  className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-subtle"
                >
                  <Bell className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-main">Daily reminder</div>
                    <div className="text-xs text-sub">Browser alert for pending habits</div>
                  </div>
                </button>
              ) : null}

              {onOpenShareModal ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShareModal();
                  }}
                  className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-subtle"
                >
                  <Share2 className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-main">Share summary</div>
                    <div className="text-xs text-sub">Copy text or download a PNG card</div>
                  </div>
                </button>
              ) : null}

              {onOpenShortcutsModal ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShortcutsModal();
                  }}
                  className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-subtle"
                >
                  <Keyboard className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-main">Keyboard shortcuts</div>
                    <div className="text-xs text-sub">
                      Press <kbd className="rounded-[4px] border border-main bg-card px-1.5 py-0.5 font-mono text-[11px] text-main">?</kbd> anytime to open
                    </div>
                  </div>
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Presence audit */}
        <section className="space-y-2 border-t border-subtle pt-5">
          <h3 className="text-xs font-medium text-sub">Presence and catch-up</h3>
          <div className="flex flex-col gap-3 rounded-[8px] border border-subtle bg-main/60 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
              <div>
                <div className="text-sm font-medium text-main">24-hour absence check</div>
                <p className="font-mono text-xs text-sub tabular-nums">
                  Last visit: {lastVisitDisplay}
                </p>
              </div>
            </div>
            {onTriggerAbsenceCheck ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTriggerAbsenceCheck();
                }}
                className="btn-secondary min-h-[44px] shrink-0"
              >
                Check now
              </button>
            ) : null}
          </div>
        </section>

        {/* Account & Security */}
        <section className="space-y-3 border-t border-subtle pt-5">
          <h3 className="text-xs font-medium text-sub">Account and security</h3>
          <div className="space-y-3 rounded-[8px] border border-subtle bg-main/60 p-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <Shield className="mt-0.5 h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                <div>
                  <div className="text-sm font-medium text-main">
                    {currentUser?.username || 'Owner'}
                  </div>
                  <div className="text-xs text-sub">
                    Role: {currentUser?.role || 'owner'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-expanded={showChangePin}
                  onClick={() => {
                    setShowChangePin((prev) => !prev);
                    setChangePinMsg(null);
                  }}
                  className="btn-secondary min-h-[44px]"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Change PIN</span>
                </button>

                {onOpenInviteModal && (currentUser?.role === 'owner' || !currentUser) ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenInviteModal();
                    }}
                    className="btn-secondary min-h-[44px]"
                  >
                    <UserPlus className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    <span>Invite</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onLockApp();
                  }}
                  className="btn-ghost min-h-[44px] border border-main text-destructive hover:bg-destructive-soft hover:text-destructive"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Lock</span>
                </button>
              </div>
            </div>

            {showChangePin ? (
              <form
                onSubmit={handleChangePinSubmit}
                className="space-y-3 border-t border-subtle pt-3"
              >
                <p className="text-xs text-sub">
                  Switch to a new 6-digit PIN. Habits, logs, notes, and projects stay intact.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="settings-current-pin" className="mb-1.5 block text-xs font-medium text-sub">
                      Current PIN (4 or 6 digits)
                    </label>
                    <input
                      id="settings-current-pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="current-password"
                      maxLength={6}
                      value={currentPinInput}
                      onChange={(e) =>
                        setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      className="input-editorial font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="settings-new-pin" className="mb-1.5 block text-xs font-medium text-sub">
                      New 6-digit PIN
                    </label>
                    <input
                      id="settings-new-pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="new-password"
                      maxLength={6}
                      value={newPinInput}
                      onChange={(e) =>
                        setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      className="input-editorial font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowChangePin(false);
                      setChangePinMsg(null);
                    }}
                    className="btn-ghost min-h-[44px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isChangingPin}
                    className="btn-primary min-h-[44px]"
                  >
                    {isChangingPin ? 'Saving...' : 'Save PIN'}
                  </button>
                </div>
                {changePinMsg ? (
                  <p
                    role={changePinMsg.type === 'err' ? 'alert' : 'status'}
                    className={`text-xs font-medium ${
                      changePinMsg.type === 'ok' ? 'text-positive' : 'text-destructive'
                    }`}
                  >
                    {changePinMsg.text}
                  </p>
                ) : null}
              </form>
            ) : null}
          </div>
        </section>

        {/* Account deactivation (members only) */}
        {currentUser && currentUser.role !== 'owner' ? (
          <section className="space-y-3 border-t border-destructive/30 pt-5">
            <h3 className="text-xs font-medium text-destructive">Deactivate account</h3>
            <div className="space-y-3 rounded-[8px] border border-destructive/30 bg-destructive-soft p-3.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-sub">
                  Deactivating starts a <strong className="text-main">7-day grace period</strong>{' '}
                  before your account, habits, completions, and notes are permanently removed.
                  Sign back in within 7 days to cancel.
                </p>
              </div>

              {!showDeactivatePrompt ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowDeactivatePrompt(true);
                    setDeactivatePin('');
                    setDeactivateError(null);
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] border border-destructive bg-card px-4 text-xs font-medium text-destructive transition-colors hover:bg-destructive hover:text-[var(--destructive-fg)]"
                >
                  <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Deactivate my account</span>
                </button>
              ) : (
                <div className="space-y-3 border-t border-destructive/20 pt-3">
                  <div>
                    <label htmlFor="settings-deactivate-pin" className="mb-1.5 block text-xs font-medium text-main">
                      Enter your PIN to confirm deactivation
                    </label>
                    <input
                      id="settings-deactivate-pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="current-password"
                      maxLength={6}
                      value={deactivatePin}
                      onChange={(e) => {
                        setDeactivatePin(e.target.value.replace(/\D/g, '').slice(0, 6));
                        setDeactivateError(null);
                      }}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' &&
                          (deactivatePin.length === 6 || deactivatePin.length === 4) &&
                          !isDeactivating
                        ) {
                          e.preventDefault();
                          handleDeactivateConfirm();
                        }
                      }}
                      className="input-editorial max-w-[180px] font-mono tabular-nums"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        (deactivatePin.length !== 6 && deactivatePin.length !== 4) || isDeactivating
                      }
                      onClick={handleDeactivateConfirm}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] bg-destructive px-4 text-xs font-medium text-[var(--destructive-fg)] transition-opacity disabled:opacity-50"
                    >
                      {isDeactivating ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Deactivating...</span>
                        </>
                      ) : (
                        <span>Confirm deactivation</span>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isDeactivating}
                      onClick={() => {
                        setShowDeactivatePrompt(false);
                        setDeactivatePin('');
                        setDeactivateError(null);
                      }}
                      className="btn-secondary min-h-[44px]"
                    >
                      Cancel
                    </button>
                  </div>
                  {deactivateError ? (
                    <p role="alert" className="text-xs font-medium text-destructive">
                      {deactivateError}
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          </section>
        ) : null}
      </div>
    </ModalShell>
  );
}
