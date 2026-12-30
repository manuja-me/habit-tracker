'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Archive,
  Bell,
  Check,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Loader2,
  LogOut,
  Luggage,
  RotateCcw,
  Share2,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { addDays } from 'date-fns';
import { GithubIcon } from './ui/GithubIcon';
import { FormField } from './ui/FormField';
import { ModalShell } from './ui/ModalShell';
import { InlineConfirm } from './ui/InlineConfirm';
import { Switch } from './ui/Switch';
import { useHabitStore } from '../lib/store';
import { AccentId, useTheme } from '../lib/theme';
import { formatLastVisitReadable, getLastVisitKey } from '../lib/utils/presence';
import { validateDisplayName, validatePassword } from '../lib/auth/validation';
import { changePasswordAction, updateProfileAction, type AppUser } from '../lib/server/auth';
import { exportFullHistoryAction } from '../lib/server/actions';
import { buildCsvExport, buildJsonBackup, getExportFilename } from '../lib/utils/export-import';
import { formatDate, getTodayDateString, parseDate } from '../lib/utils/date';
import {
  formatPauseDateRange,
  getActivePausePeriod,
  getPauseDurationDays,
  MAX_PAUSE_LABEL_LENGTH,
  MAX_PAUSE_PERIODS,
  sortPausePeriods,
  validatePausePeriodInput,
  validatePausePeriodsList,
} from '../lib/utils/pause-periods';
import type { PausePeriod } from '../lib/types';

export type SettingsTab = 'preferences' | 'data' | 'account';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  enableSingleKeyShortcuts?: boolean;
  onToggleSingleKeyShortcuts?: (enabled: boolean) => void;
  enableMilestoneNotifications?: boolean;
  onToggleMilestoneNotifications?: (enabled: boolean) => void;
  autoDismissMilestoneToast?: boolean;
  onToggleMilestoneAutoDismiss?: (enabled: boolean) => void;
  onOpenShareModal?: () => void;
  onOpenNotificationModal?: () => void;
  onOpenImportModal?: () => void;
  onTriggerAbsenceCheck?: () => void;
  onSignOut: () => void | Promise<void>;
  onProfileUpdated?: (user: AppUser) => void;
  initialSection?: 'vacation' | null;
}

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'preferences', label: 'Preferences' },
  { id: 'data', label: 'Data & Archive' },
  { id: 'account', label: 'Account' },
];

const ACCENTS: { id: AccentId; label: string; light: string; dark: string }[] = [
  { id: 'terracotta', label: 'Terracotta', light: '#9C341E', dark: '#ED886A' },
  { id: 'forest', label: 'Forest', light: '#2A5C43', dark: '#6BB88F' },
  { id: 'ochre', label: 'Ochre', light: '#7D500C', dark: '#D8A84E' },
  { id: 'slate', label: 'Slate', light: '#2F566B', dark: '#7AA9C2' },
  { id: 'plum', label: 'Plum', light: '#6E3B5B', dark: '#D194B8' },
];

export function SettingsModal(props: SettingsModalProps) {
  if (!props.isOpen) return null;
  return <SettingsModalDialog {...props} />;
}

function triggerFileDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SettingsModalDialog({
  isOpen,
  onClose,
  activeTab: controlledTab,
  onTabChange,
  enableSingleKeyShortcuts = true,
  onToggleSingleKeyShortcuts,
  enableMilestoneNotifications = true,
  onToggleMilestoneNotifications,
  autoDismissMilestoneToast = true,
  onToggleMilestoneAutoDismiss,
  onOpenShareModal,
  onOpenNotificationModal,
  onOpenImportModal,
  onTriggerAbsenceCheck,
  onSignOut,
  onProfileUpdated,
  initialSection = null,
}: SettingsModalProps) {
  const {
    allHabits,
    logs,
    dayNotes,
    pausePeriods,
    archivedHabits,
    restoreHabit,
    deleteHabit,
    savePausePeriods,
    resumeEarly,
    isCloudReady,
    currentUser,
  } = useHabitStore();
  const { theme, accent, setAccent } = useTheme();
  const accentGroupName = useId();
  const accentDescriptionId = useId();
  const [uncontrolledTab, setUncontrolledTab] = useState<SettingsTab>('preferences');
  const currentTab = controlledTab ?? uncontrolledTab;
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const archivedHeadingRef = useRef<HTMLHeadingElement>(null);
  const archivedDeleteTriggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const archivedRestoreButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const vacationSectionRef = useRef<HTMLElement>(null);

  const todayStr = getTodayDateString();
  const defaultEndDate = formatDate(addDays(parseDate(todayStr), 6));
  const [pauseStartDate, setPauseStartDate] = useState(todayStr);
  const [pauseEndDate, setPauseEndDate] = useState(defaultEndDate);
  const [pauseLabel, setPauseLabel] = useState('');
  const [editingPauseId, setEditingPauseId] = useState<string | null>(null);
  const [isSavingPause, setIsSavingPause] = useState(false);
  const [pauseMsg, setPauseMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activeTodayPause = getActivePausePeriod(todayStr, pausePeriods);
  const sortedPausePeriods = sortPausePeriods(pausePeriods);

  useEffect(() => {
    if (initialSection === 'vacation' && currentTab === 'preferences') {
      vacationSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialSection, currentTab]);

  const resetPauseForm = () => {
    setEditingPauseId(null);
    setPauseStartDate(todayStr);
    setPauseEndDate(defaultEndDate);
    setPauseLabel('');
  };

  const handleSavePauseSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSavingPause) return;
    setPauseMsg(null);

    const validated = validatePausePeriodInput({
      id:
        editingPauseId ??
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `pause-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      start_date: pauseStartDate,
      end_date: pauseEndDate,
      label: pauseLabel,
    });

    if (!validated.valid) {
      setPauseMsg({ type: 'err', text: validated.error || 'Enter a valid pause date range.' });
      return;
    }

    const nextPeriods: PausePeriod[] = editingPauseId
      ? pausePeriods.map((p) => (p.id === editingPauseId ? validated.period : p))
      : [...pausePeriods, validated.period];

    const listCheck = validatePausePeriodsList(nextPeriods);
    if (!listCheck.valid) {
      setPauseMsg({ type: 'err', text: listCheck.error || 'Could not save pause period.' });
      return;
    }

    setIsSavingPause(true);
    try {
      savePausePeriods(listCheck.periods);
      setPauseMsg({
        type: 'ok',
        text: editingPauseId ? 'Pause period updated.' : 'Vacation pause saved.',
      });
      resetPauseForm();
    } finally {
      setIsSavingPause(false);
    }
  };

  const handleEditPausePeriod = (period: PausePeriod) => {
    setEditingPauseId(period.id);
    setPauseStartDate(period.start_date);
    setPauseEndDate(period.end_date);
    setPauseLabel(period.label ?? '');
    setPauseMsg(null);
  };

  const handleDeletePausePeriod = (periodId: string) => {
    if (isSavingPause) return;
    setIsSavingPause(true);
    setPauseMsg(null);
    try {
      const next = pausePeriods.filter((p) => p.id !== periodId);
      savePausePeriods(next);
      if (editingPauseId === periodId) {
        resetPauseForm();
      }
      setPauseMsg({ type: 'ok', text: 'Pause period removed.' });
    } finally {
      setIsSavingPause(false);
    }
  };

  const handleResumeEarlyClick = () => {
    if (isSavingPause) return;
    setIsSavingPause(true);
    setPauseMsg(null);
    try {
      resumeEarly(todayStr);
      setPauseMsg({ type: 'ok', text: 'Vacation mode ended. Habits resumed for today.' });
    } finally {
      setIsSavingPause(false);
    }
  };

  const selectTab = (tab: SettingsTab) => {
    setUncontrolledTab(tab);
    onTabChange?.(tab);
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % SETTINGS_TABS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = SETTINGS_TABS.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex].id;
    selectTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'json' | 'csv' | null>(null);
  const [backupMsg, setBackupMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [lastVisitDisplay] = useState(() => {
    if (typeof window !== 'undefined' && currentUser?.id) {
      const stored = localStorage.getItem(getLastVisitKey(currentUser.id));
      return formatLastVisitReadable(stored);
    }
    return 'First recorded session';
  });

  const [reminderTimeDisplay] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      if (localStorage.getItem('zenith_reminder_enabled') === 'true') {
        return localStorage.getItem('zenith_reminder_time') || '20:30';
      }
    } catch {}
    return null;
  });

  const [displayNameInput, setDisplayNameInput] = useState(currentUser?.username || '');
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const displayNameInputRef = useRef<HTMLInputElement>(null);

  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<{
    currentPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
  }>({});
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const currentPasswordInputRef = useRef<HTMLInputElement>(null);
  const newPasswordInputRef = useRef<HTMLInputElement>(null);
  const confirmPasswordInputRef = useRef<HTMLInputElement>(null);

  const [isSigningOut, setIsSigningOut] = useState(false);

  const isEmailProvider = currentUser?.provider === 'email';
  const providerLabel = currentUser?.provider === 'google' ? 'Google' : 'Email';

  const handleProfileSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSavingProfile) return;
    setProfileMsg(null);
    const check = validateDisplayName(displayNameInput);
    if (!check.valid) {
      setDisplayNameError(check.error || 'Enter a valid display name.');
      displayNameInputRef.current?.focus();
      return;
    }
    setDisplayNameError(null);
    setIsSavingProfile(true);
    try {
      const res = await updateProfileAction(displayNameInput);
      if (res.success && res.user) {
        setDisplayNameInput(res.user.displayName);
        onProfileUpdated?.(res.user);
        setProfileMsg({ type: 'ok', text: 'Display name updated.' });
      } else {
        setProfileMsg({ type: 'err', text: res.error || 'Could not update display name.' });
      }
    } catch {
      setProfileMsg({ type: 'err', text: 'Unable to update display name right now.' });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSavingPassword) return;
    setPasswordMsg(null);

    const nextErrors: {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    } = {};

    if (!currentPasswordInput) {
      nextErrors.currentPassword = 'Current password is required.';
    }
    const check = validatePassword(newPasswordInput);
    if (!check.valid) {
      nextErrors.newPassword = check.error || 'Enter a valid password.';
    }
    if (!confirmPasswordInput) {
      nextErrors.confirmPassword = 'Please confirm your new password.';
    } else if (newPasswordInput !== confirmPasswordInput) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    if (nextErrors.currentPassword || nextErrors.newPassword || nextErrors.confirmPassword) {
      setPasswordErrors(nextErrors);
      if (nextErrors.currentPassword) {
        currentPasswordInputRef.current?.focus();
      } else if (nextErrors.newPassword) {
        newPasswordInputRef.current?.focus();
      } else {
        confirmPasswordInputRef.current?.focus();
      }
      return;
    }

    setPasswordErrors({});
    setIsSavingPassword(true);
    try {
      const res = await changePasswordAction(currentPasswordInput, newPasswordInput);
      if (res.success) {
        setCurrentPasswordInput('');
        setNewPasswordInput('');
        setConfirmPasswordInput('');
        setPasswordMsg({
          type: 'ok',
          text: 'Password updated. Other sessions have been signed out.',
        });
      } else {
        setPasswordMsg({ type: 'err', text: res.error || 'Could not update password.' });
      }
    } catch {
      setPasswordMsg({ type: 'err', text: 'Unable to update password right now.' });
    } finally {
      setIsSavingPassword(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    if (exportingFormat) return;
    setExportingFormat(format);
    setBackupMsg(null);
    try {
      let exportHabits = allHabits;
      let exportLogs = Object.values(logs);
      let exportNotes = dayNotes;
      let exportPausePeriods = pausePeriods;
      let usedLocalFallback = !isCloudReady;

      if (isCloudReady && currentUser?.id) {
        const res = await exportFullHistoryAction(currentUser.id);
        if (res.success && res.habits && res.logs) {
          exportHabits = res.habits;
          exportLogs = res.logs;
          exportNotes = res.dayNotes || {};
          exportPausePeriods = res.pausePeriods ?? pausePeriods;
        } else if (!res.isConfigured) {
          usedLocalFallback = true;
        } else {
          setBackupMsg({
            type: 'err',
            text: res.error || 'Could not export full history from cloud.',
          });
          return;
        }
      }

      const filename = getExportFilename(format);
      if (format === 'json') {
        const backup = buildJsonBackup({
          habits: exportHabits,
          logs: exportLogs,
          dayNotes: exportNotes,
          pausePeriods: exportPausePeriods,
        });
        triggerFileDownload(
          JSON.stringify(backup, null, 2),
          filename,
          'application/json;charset=utf-8'
        );
      } else {
        const csv = buildCsvExport(exportHabits, exportLogs);
        triggerFileDownload(csv, filename, 'text/csv;charset=utf-8');
      }

      const sourceNote = usedLocalFallback ? ' from local storage' : '';
      setBackupMsg({
        type: 'ok',
        text: `Exported ${exportHabits.length} habit${exportHabits.length === 1 ? '' : 's'} and ${exportLogs.length.toLocaleString()} log${exportLogs.length === 1 ? '' : 's'}${sourceNote} to ${filename}.`,
      });
    } catch {
      setBackupMsg({ type: 'err', text: 'Unable to build export file right now.' });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleSignOutClick = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      onClose();
      await onSignOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title="Settings"
      description="Preferences, data, and account"
      bodyClassName="p-0 flex flex-col sm:flex-row min-h-[380px] overflow-hidden"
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
      {/* Left Rail (desktop) / Horizontal Tab Bar (mobile) */}
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex shrink-0 overflow-x-auto border-b border-subtle bg-main/40 sm:w-[190px] sm:flex-col sm:overflow-x-visible sm:border-b-0 sm:border-r sm:py-3"
      >
        {SETTINGS_TABS.map((tab, index) => {
          const isSelected = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`settings-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`settings-tabpanel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => selectTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={`min-h-[44px] shrink-0 whitespace-nowrap px-4 py-2.5 text-left text-sm font-medium transition-colors sm:w-full ${
                isSelected
                  ? 'border-b-2 border-accent bg-accent-soft text-accent sm:border-b-0 sm:border-l-2'
                  : 'border-b-2 border-transparent text-sub hover:bg-subtle/60 hover:text-main sm:border-b-0 sm:border-l-2'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Right Content Pane */}
      <div
        id={`settings-tabpanel-${currentTab}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${currentTab}`}
        className="flex-1 overflow-y-auto p-5 sm:p-6"
      >
        {currentTab === 'preferences' && (
          <div className="divide-y divide-(--border-subtle)">
            {/* Accent color */}
            <fieldset aria-describedby={accentDescriptionId} className="m-0 border-0 p-0 pb-5">
              <legend className="text-sm font-medium text-main">Accent color</legend>
              <p id={accentDescriptionId} className="mt-1 text-xs text-sub">
                Used for active states, checkmarks, and subtle highlights
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-1">
                {ACCENTS.map((acc) => {
                  const isSelected = accent === acc.id;
                  const swatchColor = theme === 'dark' ? acc.dark : acc.light;
                  return (
                    <label
                      key={acc.id}
                      title={acc.label}
                      className="relative flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-[8px] transition-colors hover:bg-subtle/60"
                    >
                      <input
                        type="radio"
                        name={accentGroupName}
                        value={acc.id}
                        checked={isSelected}
                        onChange={() => setAccent(acc.id)}
                        className="peer sr-only"
                      />
                      <span className="sr-only">{acc.label}</span>
                      <span
                        className={`flex h-7 w-7 items-center justify-center rounded-[6px] border border-black/15 transition-transform peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--accent) ${
                          isSelected
                            ? 'ring-2 ring-(--accent) ring-offset-2 ring-offset-(--bg-card)'
                            : ''
                        }`}
                        style={{ backgroundColor: swatchColor }}
                        aria-hidden="true"
                      >
                        {isSelected ? (
                          <Check
                            className={`h-3.5 w-3.5 stroke-[3] ${
                              theme === 'dark' ? 'text-[#161513]' : 'text-[#FAF8F4]'
                            }`}
                            aria-hidden="true"
                          />
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Vacation Mode */}
            <section ref={vacationSectionRef} className="space-y-3 py-5">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-medium text-main">Vacation mode</h3>
                {sortedPausePeriods.length > 0 ? (
                  <span className="font-mono text-xs tabular-nums text-muted">
                    {sortedPausePeriods.length}/{MAX_PAUSE_PERIODS}
                  </span>
                ) : null}
              </div>

              <div className="space-y-4 rounded-[8px] border border-subtle bg-main/60 p-3.5">
                <div className="flex items-start gap-2.5">
                  <Luggage className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-main">
                      Pause all habits for travel or rest
                    </div>
                    <p className="text-xs text-sub leading-relaxed">
                      Freeze build, quit, and weekly streaks across a date range and mute daily
                      reminders without breaking your history.
                    </p>
                  </div>
                </div>

                {activeTodayPause ? (
                  <div className="flex flex-col gap-2.5 rounded-[8px] border border-dashed border-main bg-subtle/50 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-main">Active pause today</div>
                      <div className="font-mono text-xs tabular-nums text-sub">
                        {formatPauseDateRange(
                          activeTodayPause.start_date,
                          activeTodayPause.end_date
                        )}
                        {activeTodayPause.label ? ` · ${activeTodayPause.label}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isSavingPause}
                      onClick={handleResumeEarlyClick}
                      className="min-h-[40px] shrink-0 rounded-[8px] bg-(--text-main) px-3.5 text-xs font-medium text-(--bg-main) transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      Resume early
                    </button>
                  </div>
                ) : null}

                <form onSubmit={handleSavePauseSubmit} className="space-y-3" noValidate>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="vacation-start-date"
                        className="mb-1 block text-xs font-medium text-sub"
                      >
                        Start date
                      </label>
                      <input
                        id="vacation-start-date"
                        type="date"
                        value={pauseStartDate}
                        onChange={(e) => {
                          setPauseStartDate(e.target.value);
                          if (pauseMsg) setPauseMsg(null);
                        }}
                        className="input-editorial font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="vacation-end-date"
                        className="mb-1 block text-xs font-medium text-sub"
                      >
                        End date
                      </label>
                      <input
                        id="vacation-end-date"
                        type="date"
                        min={pauseStartDate || undefined}
                        value={pauseEndDate}
                        onChange={(e) => {
                          setPauseEndDate(e.target.value);
                          if (pauseMsg) setPauseMsg(null);
                        }}
                        className="input-editorial font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="vacation-label"
                      className="mb-1 block text-xs font-medium text-sub"
                    >
                      Label (optional)
                    </label>
                    <input
                      id="vacation-label"
                      type="text"
                      maxLength={MAX_PAUSE_LABEL_LENGTH}
                      placeholder="Holiday travel, recovery week..."
                      value={pauseLabel}
                      onChange={(e) => {
                        setPauseLabel(e.target.value);
                        if (pauseMsg) setPauseMsg(null);
                      }}
                      className="input-editorial text-sm"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={
                        isSavingPause ||
                        (!editingPauseId && sortedPausePeriods.length >= MAX_PAUSE_PERIODS)
                      }
                      className="btn-primary min-h-[40px] px-4 text-xs"
                    >
                      {isSavingPause ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : null}
                      <span>{editingPauseId ? 'Save changes' : 'Schedule pause'}</span>
                    </button>
                    {editingPauseId ? (
                      <button
                        type="button"
                        onClick={resetPauseForm}
                        className="btn-secondary min-h-[40px] px-3 text-xs"
                      >
                        Cancel
                      </button>
                    ) : null}
                  </div>

                  {pauseMsg ? (
                    <p
                      role={pauseMsg.type === 'err' ? 'alert' : 'status'}
                      aria-live={pauseMsg.type === 'err' ? undefined : 'polite'}
                      className={`text-xs font-medium ${
                        pauseMsg.type === 'ok' ? 'text-positive' : 'text-destructive'
                      }`}
                    >
                      {pauseMsg.text}
                    </p>
                  ) : null}
                </form>

                {sortedPausePeriods.length > 0 ? (
                  <div
                    role="list"
                    aria-label="Scheduled pause periods"
                    className="divide-y divide-(--border-subtle) rounded-[8px] border border-subtle bg-card"
                  >
                    {sortedPausePeriods.map((period) => {
                      const status =
                        period.start_date <= todayStr && period.end_date >= todayStr
                          ? 'Active'
                          : period.start_date > todayStr
                            ? 'Upcoming'
                            : 'Past';
                      const durationDays = getPauseDurationDays(period.start_date, period.end_date);
                      return (
                        <div
                          key={period.id}
                          role="listitem"
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-medium tabular-nums text-main">
                                {formatPauseDateRange(period.start_date, period.end_date)}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium ${
                                  status === 'Active'
                                    ? 'bg-accent-soft text-accent'
                                    : status === 'Upcoming'
                                      ? 'bg-subtle text-sub'
                                      : 'bg-subtle/60 text-muted'
                                }`}
                              >
                                {status}
                              </span>
                            </div>
                            <div className="text-xs text-sub">
                              {period.label ? `${period.label} · ` : ''}
                              {durationDays} {durationDays === 1 ? 'day' : 'days'}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditPausePeriod(period)}
                              aria-label={`Edit pause period ${formatPauseDateRange(period.start_date, period.end_date)}`}
                              className="flex h-9 w-9 items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-subtle hover:text-main"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={isSavingPause}
                              onClick={() => void handleDeletePausePeriod(period.id)}
                              aria-label={`Remove pause period ${formatPauseDateRange(period.start_date, period.end_date)}`}
                              className="flex h-9 w-9 items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-destructive-soft hover:text-destructive disabled:opacity-45"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </section>

            {/* Daily reminder */}
            {onOpenNotificationModal ? (
              <div className="py-4">
                <button
                  type="button"
                  onClick={onOpenNotificationModal}
                  className="group -mx-2 flex min-h-[52px] w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-[8px] px-2 py-2 text-left transition-colors hover:bg-subtle/60"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Bell className="mt-0.5 h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-main transition-colors group-hover:text-accent">
                        Daily reminder
                      </div>
                      <div className="mt-0.5 text-xs text-sub">
                        {reminderTimeDisplay
                          ? `Browser alert for pending habits · ${reminderTimeDisplay}`
                          : 'Browser alert for pending habits'}
                      </div>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted transition-colors group-hover:text-main"
                    aria-hidden="true"
                  />
                </button>
              </div>
            ) : null}

            {/* Milestone notifications */}
            {onToggleMilestoneNotifications ? (
              <div className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0 flex-1">
                  <div
                    id="settings-milestone-notifications-label"
                    className="text-sm font-medium text-main"
                  >
                    Milestone notifications
                  </div>
                  <div
                    id="settings-milestone-notifications-desc"
                    className="mt-0.5 text-xs text-sub"
                  >
                    {enableMilestoneNotifications
                      ? "Show quiet notices when you finish today's habits or reach a new level."
                      : 'Daily completion and level-up notices are turned off.'}
                  </div>
                </div>
                <Switch
                  checked={enableMilestoneNotifications}
                  onCheckedChange={onToggleMilestoneNotifications}
                  aria-labelledby="settings-milestone-notifications-label"
                  aria-describedby="settings-milestone-notifications-desc"
                />
              </div>
            ) : null}

            {/* Auto-dismiss milestone notices */}
            {onToggleMilestoneAutoDismiss ? (
              <div className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0 flex-1">
                  <div
                    id="settings-milestone-auto-dismiss-label"
                    className="text-sm font-medium text-main"
                  >
                    Auto-dismiss milestone notices
                  </div>
                  <div
                    id="settings-milestone-auto-dismiss-desc"
                    className="mt-0.5 text-xs text-sub"
                  >
                    {autoDismissMilestoneToast
                      ? 'Dismiss milestone notices automatically unless hovered or focused.'
                      : 'Keep milestone notices visible until you dismiss them manually.'}
                  </div>
                </div>
                <Switch
                  checked={autoDismissMilestoneToast}
                  onCheckedChange={onToggleMilestoneAutoDismiss}
                  aria-labelledby="settings-milestone-auto-dismiss-label"
                  aria-describedby="settings-milestone-auto-dismiss-desc"
                />
              </div>
            ) : null}

            {/* Single-key shortcuts */}
            {onToggleSingleKeyShortcuts ? (
              <div className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0 flex-1">
                  <div
                    id="settings-single-key-shortcuts-label"
                    className="text-sm font-medium text-main"
                  >
                    Enable single-key shortcuts
                  </div>
                  <div id="settings-single-key-shortcuts-desc" className="mt-0.5 text-xs text-sub">
                    {enableSingleKeyShortcuts
                      ? 'Navigate and check off habits without modifier keys.'
                      : 'Single-key shortcuts are turned off. Esc still closes dialogs.'}
                  </div>
                </div>
                <Switch
                  checked={enableSingleKeyShortcuts}
                  onCheckedChange={onToggleSingleKeyShortcuts}
                  aria-labelledby="settings-single-key-shortcuts-label"
                  aria-describedby="settings-single-key-shortcuts-desc"
                />
              </div>
            ) : null}

            {/* 24-hour absence check */}
            <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5 min-w-0">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-main">24-hour absence check</div>
                  <p className="mt-0.5 font-mono text-xs text-sub tabular-nums">
                    Last visit: {lastVisitDisplay}
                  </p>
                </div>
              </div>
              {onTriggerAbsenceCheck ? (
                <button
                  type="button"
                  onClick={onTriggerAbsenceCheck}
                  className="btn-secondary min-h-[44px] shrink-0"
                >
                  Check now
                </button>
              ) : null}
            </div>
          </div>
        )}

        {currentTab === 'data' && (
          <div className="space-y-6">
            {/* Data and backup */}
            <section className="space-y-3">
              <div className="flex items-start gap-2.5">
                <Download className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-medium text-main">Export and import history</h3>
                  <p className="mt-0.5 text-xs text-sub">
                    Download your complete active and archived habit history or import from Zenith
                    JSON, Streaks, or Loop Habit Tracker CSV.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExport('json')}
                  className="btn-secondary min-h-[44px] flex-1 sm:flex-initial"
                >
                  {exportingFormat === 'json' ? (
                    <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                  ) : (
                    <FileJson className="h-4 w-4 text-accent" aria-hidden="true" />
                  )}
                  <span>{exportingFormat === 'json' ? 'Exporting...' : 'Export JSON'}</span>
                </button>

                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExport('csv')}
                  className="btn-secondary min-h-[44px] flex-1 sm:flex-initial"
                >
                  {exportingFormat === 'csv' ? (
                    <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4 text-accent" aria-hidden="true" />
                  )}
                  <span>{exportingFormat === 'csv' ? 'Exporting...' : 'Export CSV'}</span>
                </button>

                {onOpenImportModal ? (
                  <button
                    type="button"
                    disabled={exportingFormat !== null}
                    onClick={onOpenImportModal}
                    className="btn-secondary min-h-[44px] flex-1 sm:flex-initial"
                  >
                    <Upload className="h-4 w-4 text-sub" aria-hidden="true" />
                    <span>Import data</span>
                  </button>
                ) : null}
              </div>

              {backupMsg ? (
                <p
                  role={backupMsg.type === 'err' ? 'alert' : 'status'}
                  aria-live={backupMsg.type === 'err' ? undefined : 'polite'}
                  className={`text-xs font-medium ${
                    backupMsg.type === 'ok' ? 'text-positive' : 'text-destructive'
                  }`}
                >
                  {backupMsg.text}
                </p>
              ) : null}
            </section>

            {/* Share summary */}
            {onOpenShareModal ? (
              <section className="border-t border-subtle pt-4">
                <button
                  type="button"
                  onClick={onOpenShareModal}
                  className="group -mx-2 flex min-h-[52px] w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-[8px] px-2 py-2 text-left transition-colors hover:bg-subtle/60"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Share2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-main transition-colors group-hover:text-accent">
                        Share summary
                      </div>
                      <div className="mt-0.5 text-xs text-sub">
                        Copy text or download a PNG card
                      </div>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted transition-colors group-hover:text-main"
                    aria-hidden="true"
                  />
                </button>
              </section>
            ) : null}

            {/* Archived habits */}
            <section className="space-y-2.5 border-t border-subtle pt-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3
                  ref={archivedHeadingRef}
                  tabIndex={-1}
                  className="text-sm font-medium text-main focus:outline-none"
                >
                  Archived habits
                </h3>
                {archivedHabits.length > 0 ? (
                  <span className="font-mono text-xs tabular-nums text-muted">
                    {archivedHabits.length}
                  </span>
                ) : null}
              </div>

              {archivedHabits.length === 0 ? (
                <div className="flex items-start gap-2.5 rounded-[8px] border border-subtle bg-main/60 p-3.5">
                  <Archive className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-medium text-main">No archived habits</div>
                    <p className="mt-0.5 text-xs text-sub">
                      Archived habits stay hidden from active views while keeping their completion
                      history.
                    </p>
                  </div>
                </div>
              ) : (
                <div
                  role="list"
                  className="divide-y divide-(--border-subtle) rounded-[8px] border border-subtle bg-main/60"
                >
                  {archivedHabits.map((habit, index) => {
                    const isConfirming = confirmDeleteId === habit.id;
                    const natureLabel = habit.nature === 'dont' ? 'Quit' : 'Build';
                    const nextHabitId = archivedHabits[index + 1]?.id;
                    const prevHabitId = archivedHabits[index - 1]?.id;
                    return (
                      <div
                        key={habit.id}
                        role="listitem"
                        className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-main">
                            {habit.title}
                          </div>
                          <div className="text-xs capitalize text-sub">
                            {natureLabel} · {habit.category}
                          </div>
                        </div>

                        {isConfirming ? (
                          <InlineConfirm
                            prompt="Delete?"
                            confirmLabel="Delete"
                            cancelLabel="Cancel"
                            confirmAriaLabel={`Confirm delete ${habit.title}`}
                            cancelAriaLabel={`Cancel deleting ${habit.title}`}
                            onConfirm={() => {
                              void deleteHabit(habit.id);
                              setConfirmDeleteId(null);
                            }}
                            onCancel={() => setConfirmDeleteId(null)}
                            returnFocusTo={() => archivedDeleteTriggerRefs.current.get(habit.id)}
                            afterConfirmFocus={[
                              () =>
                                nextHabitId
                                  ? (archivedRestoreButtonRefs.current.get(nextHabitId) ?? null)
                                  : null,
                              () =>
                                prevHabitId
                                  ? (archivedRestoreButtonRefs.current.get(prevHabitId) ?? null)
                                  : null,
                              archivedHeadingRef,
                            ]}
                          />
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              ref={(el) => {
                                if (el) {
                                  archivedRestoreButtonRefs.current.set(habit.id, el);
                                } else {
                                  archivedRestoreButtonRefs.current.delete(habit.id);
                                }
                              }}
                              type="button"
                              onClick={() => void restoreHabit(habit.id)}
                              aria-label={`Restore ${habit.title}`}
                              className="btn-secondary min-h-[44px] px-2.5 py-1.5 text-xs"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Restore</span>
                            </button>
                            <button
                              ref={(el) => {
                                if (el) {
                                  archivedDeleteTriggerRefs.current.set(habit.id, el);
                                } else {
                                  archivedDeleteTriggerRefs.current.delete(habit.id);
                                }
                              }}
                              type="button"
                              onClick={() => setConfirmDeleteId(habit.id)}
                              aria-label={`Delete ${habit.title}`}
                              title={`Delete ${habit.title}`}
                              className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-destructive-soft hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {currentTab === 'account' && (
          <div className="space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5 min-w-0">
                <User className="mt-0.5 h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-main">
                      {currentUser?.email || currentUser?.username || 'Signed in'}
                    </span>
                    <span className="inline-flex items-center rounded-[4px] border border-subtle bg-main/60 px-1.5 py-0.5 text-[11px] font-medium text-sub">
                      {providerLabel}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-sub">
                    Signed in as {currentUser?.username || 'User'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={isSigningOut}
                onClick={handleSignOutClick}
                className="btn-ghost min-h-[44px] shrink-0 border border-control text-destructive hover:border-strong hover:bg-destructive-soft hover:text-destructive disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isSigningOut ? 'Signing out...' : 'Sign out'}</span>
              </button>
            </div>

            <form
              onSubmit={handleProfileSubmit}
              className="space-y-2 border-t border-subtle pt-4"
              noValidate
            >
              <FormField
                id="settings-display-name"
                label="Display name"
                labelClassName="block text-xs font-medium text-sub"
                error={displayNameError}
              >
                {(controlProps) => (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      ref={displayNameInputRef}
                      {...controlProps}
                      type="text"
                      autoComplete="name"
                      maxLength={80}
                      value={displayNameInput}
                      onChange={(e) => {
                        setDisplayNameInput(e.target.value);
                        if (displayNameError) setDisplayNameError(null);
                        if (profileMsg) setProfileMsg(null);
                      }}
                      className="input-editorial min-w-0 flex-1"
                    />
                    <button
                      type="submit"
                      disabled={isSavingProfile}
                      className="btn-secondary min-h-[44px] shrink-0"
                    >
                      {isSavingProfile ? 'Saving...' : 'Save name'}
                    </button>
                  </div>
                )}
              </FormField>
              {profileMsg ? (
                <p
                  role={profileMsg.type === 'err' ? 'alert' : 'status'}
                  aria-live={profileMsg.type === 'err' ? undefined : 'polite'}
                  className={`text-xs font-medium ${
                    profileMsg.type === 'ok' ? 'text-positive' : 'text-destructive'
                  }`}
                >
                  {profileMsg.text}
                </p>
              ) : null}
            </form>

            {isEmailProvider ? (
              <form
                onSubmit={handlePasswordSubmit}
                className="space-y-3 border-t border-subtle pt-4"
                noValidate
              >
                <div className="text-xs font-medium text-sub">Change password</div>
                <FormField
                  id="settings-current-password"
                  label="Current password"
                  labelClassName="block text-xs font-medium text-sub"
                  type="password"
                  autoComplete="current-password"
                  required
                  maxLength={128}
                  value={currentPasswordInput}
                  onChange={(e) => {
                    setCurrentPasswordInput(e.target.value);
                    if (passwordErrors.currentPassword) {
                      setPasswordErrors((prev) => ({ ...prev, currentPassword: undefined }));
                    }
                    if (passwordMsg) setPasswordMsg(null);
                  }}
                  error={passwordErrors.currentPassword}
                  inputRef={currentPasswordInputRef}
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField
                    id="settings-new-password"
                    label="New password"
                    labelClassName="block text-xs font-medium text-sub"
                    hint="At least 8 characters."
                    hintPlacement="below"
                    type="password"
                    autoComplete="new-password"
                    maxLength={128}
                    value={newPasswordInput}
                    onChange={(e) => {
                      setNewPasswordInput(e.target.value);
                      if (passwordErrors.newPassword) {
                        setPasswordErrors((prev) => ({ ...prev, newPassword: undefined }));
                      }
                      if (passwordMsg) setPasswordMsg(null);
                    }}
                    error={passwordErrors.newPassword}
                    inputRef={newPasswordInputRef}
                  />
                  <FormField
                    id="settings-confirm-password"
                    label="Confirm password"
                    labelClassName="block text-xs font-medium text-sub"
                    type="password"
                    autoComplete="new-password"
                    maxLength={128}
                    value={confirmPasswordInput}
                    onChange={(e) => {
                      setConfirmPasswordInput(e.target.value);
                      if (passwordErrors.confirmPassword) {
                        setPasswordErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                      }
                      if (passwordMsg) setPasswordMsg(null);
                    }}
                    error={passwordErrors.confirmPassword}
                    inputRef={confirmPasswordInputRef}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {passwordMsg ? (
                    <p
                      role={passwordMsg.type === 'err' ? 'alert' : 'status'}
                      aria-live={passwordMsg.type === 'err' ? undefined : 'polite'}
                      className={`text-xs font-medium ${
                        passwordMsg.type === 'ok' ? 'text-positive' : 'text-destructive'
                      }`}
                    >
                      {passwordMsg.text}
                    </p>
                  ) : (
                    <span aria-hidden="true" />
                  )}
                  <button
                    type="submit"
                    disabled={isSavingPassword}
                    className="btn-secondary min-h-[44px] shrink-0"
                  >
                    {isSavingPassword ? 'Updating...' : 'Update password'}
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
