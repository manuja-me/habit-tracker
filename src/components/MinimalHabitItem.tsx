'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BarChart2,
  Check,
  Flame,
  Edit3,
  Trash2,
  Minus,
  MoreHorizontal,
  Plus,
  GripVertical,
  ShieldCheck,
  ShieldAlert,
  SkipForward,
  StickyNote,
  Wind,
  X,
} from 'lucide-react';
import { Habit, HabitLog, HabitLogStatus, HabitStats, PausePeriod } from '../lib/types';
import {
  formatShortDate,
  getHabitCreatedDateString,
  getTodayDateString,
  isWeeklyQuotaHabit,
} from '../lib/utils/date';
import { AVAILABLE_ICONS } from '../lib/utils/icons';
import { formatHabitStreak, getWeeklyQuotaProgress } from '../lib/utils/streaks';
import {
  MAX_HABIT_LOG_NOTE_LENGTH,
  getHabitStep,
  getSteppedLog,
  getToggledLog,
  isHabitChecked,
  isHabitSkipped,
  isHabitSlipped,
} from '../lib/utils/habit-input';
import { calculateWeaningStatus, type WeaningStatus } from '../lib/utils/tapering';
import { getTimerDisplayState, isTimedHabit, type TimerSession } from '../lib/utils/session-timer';
import type { ReorderDirection } from '../lib/utils/habit-reorder';
import {
  HabitFocusTimerPopover,
  HabitSessionTimerPill,
  useLiveTimerElapsedMs,
} from './HabitSessionTimer';
import { ActionMenu, type ActionMenuItem } from './ui/ActionMenu';
import { Progress } from './ui/progress';
import { InlineConfirm } from './ui/InlineConfirm';
import type { FocusTarget } from './ui/focusManagement';

const UrgeSurferModal = dynamic(
  () => import('./UrgeSurferModal').then((mod) => mod.UrgeSurferModal),
  { ssr: false }
);

function HabitIconDisplay({ iconName, className }: { iconName: string; className?: string }) {
  const Icon = AVAILABLE_ICONS[iconName] || Flame;
  return <Icon className={className} aria-hidden="true" />;
}

const EMPTY_LOGS: Record<string, HabitLog> = {};
const EMPTY_HABITS: Habit[] = [];

export interface MinimalHabitItemProps {
  habit: Habit;
  log?: HabitLog;
  stats: HabitStats;
  weaningStatus?: WeaningStatus;
  weeklyQuotaCompleted?: number;
  weeklyQuotaTarget?: number;
  replacementHabit?: Habit | null;
  isReplacementCompleted?: boolean;
  allLogs?: Record<string, HabitLog>;
  allHabits?: Habit[];
  dateStr: string;
  isPaused?: boolean;
  pausePeriods?: PausePeriod[];
  isFocused?: boolean;
  isDraggable?: boolean;
  isDragging?: boolean;
  dropPosition?: 'before' | 'after' | null;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  sectionIndex?: number;
  onRegisterToggleButton?: (habitId: string, el: HTMLButtonElement | null) => void;
  onFocusRow?: (habitId: string) => void;
  onMoveHabit?: (habitId: string, direction: ReorderDirection) => void;
  onBeforeOpenReorderMenu?: () => boolean;
  onToggle: (
    habitId: string,
    dateStr: string,
    completed?: boolean,
    value?: number,
    status?: HabitLogStatus
  ) => void;
  onSaveNote?: (habitId: string, dateStr: string, note: string | null) => void;
  onInspect?: (habit: Habit) => void;
  onEdit: (habit: Habit) => void;
  onArchive?: (habitId: string) => void;
  onDelete: (habitId: string) => void;
  getDeleteFocusFallback?: (habitId: string) => FocusTarget[];
  onReorderPointerDown?: (habitId: string, e: React.PointerEvent<HTMLButtonElement>) => void;
  onReorderPointerMove?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onReorderPointerUp?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onReorderPointerCancel?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  timerSession?: TimerSession | null;
  isTimerPopoverOpen?: boolean;
  onStartTimer?: (habit: Habit) => void;
  onPauseTimer?: (habitId: string) => void;
  onResumeTimer?: (habit: Habit) => void;
  onResetTimer?: (habitId: string) => void;
  onCommitTimer?: (habitId: string) => void;
  onToggleTimerPopover?: (habitId: string) => void;
  onCloseTimerPopover?: (habitId?: string) => void;
}

export const MinimalHabitItem = React.memo(function MinimalHabitItem({
  habit,
  log,
  stats,
  weaningStatus: weaningStatusProp,
  weeklyQuotaCompleted,
  weeklyQuotaTarget,
  replacementHabit: replacementHabitProp,
  isReplacementCompleted: isReplacementCompletedProp,
  allLogs = EMPTY_LOGS,
  allHabits = EMPTY_HABITS,
  dateStr,
  isPaused = false,
  pausePeriods,
  isFocused,
  isDraggable = true,
  isDragging = false,
  dropPosition = null,
  canMoveUp = false,
  canMoveDown = false,
  sectionIndex,
  onRegisterToggleButton,
  onFocusRow,
  onMoveHabit,
  onBeforeOpenReorderMenu,
  onToggle,
  onSaveNote,
  onInspect,
  onEdit,
  onArchive,
  onDelete,
  getDeleteFocusFallback,
  onReorderPointerDown,
  onReorderPointerMove,
  onReorderPointerUp,
  onReorderPointerCancel,
  timerSession = null,
  isTimerPopoverOpen = false,
  onStartTimer,
  onPauseTimer,
  onResumeTimer,
  onResetTimer,
  onCommitTimer,
  onToggleTimerPopover,
  onCloseTimerPopover,
}: MinimalHabitItemProps) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isUrgeSurferOpen, setIsUrgeSurferOpen] = useState(false);
  const [numericDraft, setNumericDraft] = useState<string | null>(null);
  const [openNoteDate, setOpenNoteDate] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [dismissedSlipPromptKey, setDismissedSlipPromptKey] = useState<string | null>(null);

  const noteButtonRef = useRef<HTMLButtonElement | null>(null);
  const notePopoverRef = useRef<HTMLDivElement | null>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `habit-actions-menu-${habit.id}`;

  const closeMenu = useCallback((returnFocus = false) => {
    setIsMenuOpen(false);
    setIsConfirmingDelete(false);
    if (returnFocus) {
      moreButtonRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || menuContainerRef.current?.contains(target)) return;
      closeMenu(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isConfirmingDelete) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isMenuOpen, isConfirmingDelete, closeMenu]);

  useEffect(() => {
    if (!isMenuOpen || isConfirmingDelete) return;
    const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)'
    );
    firstEnabled?.focus();
  }, [isMenuOpen, isConfirmingDelete]);

  const handleMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Tab') {
        closeMenu(false);
        return;
      }

      if (isConfirmingDelete) return;

      const items = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
          []
      );
      if (items.length === 0) return;

      const currentIndex = items.findIndex((item) => item === document.activeElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        items[(currentIndex + 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        items[(currentIndex - 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        event.stopPropagation();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        event.stopPropagation();
        items[items.length - 1]?.focus();
      }
    },
    [closeMenu, isConfirmingDelete]
  );

  const isNoteOpen = openNoteDate === dateStr;
  const savedNote = typeof log?.note === 'string' && log.note.trim().length > 0 ? log.note : '';
  const hasNote = savedNote.length > 0;
  const slipPromptKey = `${habit.id}_${dateStr}`;
  const formattedShortDate = formatShortDate(dateStr);
  const notePopoverId = `habit-note-popover-${habit.id}-${dateStr}`;
  const noteTextareaId = `habit-note-input-${habit.id}-${dateStr}`;

  const closeNotePopover = useCallback((restoreFocus = false) => {
    setOpenNoteDate(null);
    if (restoreFocus) {
      const target = returnFocusRef.current ?? noteButtonRef.current;
      target?.focus();
    }
  }, []);

  const openNotePopover = useCallback(
    (triggerEl?: HTMLElement | null) => {
      returnFocusRef.current = triggerEl ?? noteButtonRef.current;
      setNoteDraft(savedNote);
      setOpenNoteDate(dateStr);
    },
    [dateStr, savedNote]
  );

  const handleSaveNote = useCallback(() => {
    onSaveNote?.(habit.id, dateStr, noteDraft);
    closeNotePopover(true);
  }, [closeNotePopover, dateStr, habit.id, noteDraft, onSaveNote]);

  const handleClearNote = useCallback(() => {
    setNoteDraft('');
    onSaveNote?.(habit.id, dateStr, null);
    closeNotePopover(true);
  }, [closeNotePopover, dateStr, habit.id, onSaveNote]);

  useEffect(() => {
    if (!isNoteOpen) return;
    const textarea = noteTextareaRef.current;
    if (textarea) {
      textarea.focus();
      const end = textarea.value.length;
      textarea.setSelectionRange(end, end);
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (notePopoverRef.current?.contains(target)) return;
      if (noteButtonRef.current?.contains(target)) return;
      setOpenNoteDate(null);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [isNoteOpen]);

  const setToggleButtonRef = useCallback(
    (el: HTMLButtonElement | null) => {
      onRegisterToggleButton?.(habit.id, el);
    },
    [habit.id, onRegisterToggleButton]
  );

  const handleFocusCapture = useCallback(() => {
    onFocusRow?.(habit.id);
  }, [habit.id, onFocusRow]);

  const handleReorderPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      onReorderPointerDown?.(habit.id, e);
    },
    [habit.id, onReorderPointerDown]
  );

  const reorderMenuItems = useMemo<ActionMenuItem[]>(
    () => [
      {
        id: 'move-up',
        label: 'Move up',
        icon: <ArrowUp className="w-4 h-4 shrink-0 text-sub" aria-hidden="true" />,
        disabled: !canMoveUp,
        keepOpen: true,
        onSelect: () => onMoveHabit?.(habit.id, 'up'),
      },
      {
        id: 'move-down',
        label: 'Move down',
        icon: <ArrowDown className="w-4 h-4 shrink-0 text-sub" aria-hidden="true" />,
        disabled: !canMoveDown,
        keepOpen: true,
        onSelect: () => onMoveHabit?.(habit.id, 'down'),
      },
    ],
    [canMoveUp, canMoveDown, habit.id, onMoveHabit]
  );

  const isDont = habit.nature === 'dont';
  const isWeekly = isWeeklyQuotaHabit(habit);
  const weeklyProgress = isWeekly
    ? weeklyQuotaCompleted !== undefined && weeklyQuotaTarget !== undefined
      ? {
          completed: weeklyQuotaCompleted,
          target: weeklyQuotaTarget,
          isMet: weeklyQuotaCompleted >= weeklyQuotaTarget,
        }
      : getWeeklyQuotaProgress(habit, allLogs, dateStr, undefined, undefined, pausePeriods)
    : null;
  const todayStr = getTodayDateString();
  const createdDateStr = getHabitCreatedDateString(habit, todayStr);
  const canSkipDate = dateStr >= createdDateStr && dateStr <= todayStr;
  const isTimerEligible = dateStr === todayStr && isTimedHabit(habit);
  const timerElapsedMs = useLiveTimerElapsedMs(isTimerEligible ? timerSession : null);
  const isSkipped = isHabitSkipped(log);
  const isCompleted = isHabitChecked(habit, log);
  const isSlippedUp = isHabitSlipped(habit, log);
  const isPausedRow = Boolean(isPaused && !isSkipped && (isDont || !isCompleted));

  const replacementHabit =
    replacementHabitProp !== undefined
      ? replacementHabitProp
      : isDont && habit.replacement_habit_id
        ? (allHabits.find((h) => h.id === habit.replacement_habit_id) ?? null)
        : null;

  const isReplacementCompleted =
    isReplacementCompletedProp !== undefined
      ? isReplacementCompletedProp
      : replacementHabit
        ? Boolean(allLogs[`${replacementHabit.id}_${dateStr}`]?.completed)
        : false;

  const weaningStatus =
    weaningStatusProp ?? (isDont ? calculateWeaningStatus(habit, allLogs) : undefined);
  const currentValue = log?.value ?? (isDont ? 0 : isCompleted ? habit.target_value : 0);

  const handleToggleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setNumericDraft(null);
    const { completed, value } = getToggledLog(habit, log);
    if (isDont && !completed) {
      setDismissedSlipPromptKey(null);
    }
    onToggle(habit.id, dateStr, completed, value, completed ? 'completed' : 'incomplete');
  };

  const handleSkipClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canSkipDate) return;
    setNumericDraft(null);
    if (isSkipped) {
      if (isDont) {
        onToggle(habit.id, dateStr, true, 0, 'completed');
      } else {
        onToggle(habit.id, dateStr, false, 0, 'incomplete');
      }
      return;
    }
    onToggle(habit.id, dateStr, false, 0, 'skipped');
  };

  const handleIncrement = (e: React.MouseEvent, amount: number) => {
    e.stopPropagation();
    setNumericDraft(null);
    const { completed, value } = getSteppedLog(habit, log, amount);
    if (isDont && !completed) {
      setDismissedSlipPromptKey(null);
    }
    onToggle(habit.id, dateStr, completed, value);
  };

  const parseNonNegativeFinite = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };

  const applyNumericValue = (parsed: number) => {
    if (parsed === currentValue) return;
    const completed = isDont ? parsed <= habit.target_value : parsed >= habit.target_value;
    if (isDont && !completed) {
      setDismissedSlipPromptKey(null);
    }
    onToggle(habit.id, dateStr, completed, parsed);
  };

  const handleNumericChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setNumericDraft(raw);
    const parsed = parseNonNegativeFinite(raw);
    if (parsed !== null) {
      applyNumericValue(parsed);
    }
  };

  const commitNumericValue = (raw: string) => {
    const parsed = parseNonNegativeFinite(raw);
    setNumericDraft(null);
    if (parsed !== null) {
      applyNumericValue(parsed);
    }
  };

  const numericInputId = `habit-count-${habit.id}-${dateStr}`;
  const numericInputValue = numericDraft ?? String(currentValue);
  const timerPopoverId = `habit-timer-popover-${habit.id}`;
  const timerDisplay = isTimerEligible
    ? getTimerDisplayState(habit, currentValue, timerElapsedMs)
    : null;

  const handleTimerPillClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!timerSession) {
      onStartTimer?.(habit);
    } else {
      onToggleTimerPopover?.(habit.id);
    }
  };

  const stepAmount = getHabitStep(habit);
  const progressPercent =
    habit.type === 'number'
      ? Math.min(100, Math.round((currentValue / Math.max(1, habit.target_value || 1)) * 100))
      : isCompleted
        ? 100
        : 0;

  const daysRemaining = weaningStatus
    ? Math.max(0, weaningStatus.targetDaysClean - weaningStatus.daysClean)
    : 0;
  const showSlipNotePrompt =
    Boolean(onSaveNote) &&
    isDont &&
    isSlippedUp &&
    !hasNote &&
    dismissedSlipPromptKey !== slipPromptKey;

  return (
    <div
      ref={rowRef}
      role="listitem"
      data-habit-id={habit.id}
      data-habit-section={isDont ? 'dont' : 'do'}
      data-dragging={isDragging ? 'true' : undefined}
      onFocusCapture={onFocusRow ? handleFocusCapture : undefined}
      className={`group relative px-2.5 sm:px-3.5 py-2.5 sm:py-3 transition-colors ${
        isMenuOpen ? 'z-20' : ''
      } ${
        isDragging
          ? 'opacity-60 bg-subtle/70'
          : isFocused
            ? 'bg-subtle/55 shadow-[inset_3px_0_0_var(--accent)]'
            : isPausedRow
              ? 'opacity-75 bg-subtle/20 hover:bg-subtle/40'
              : isSkipped
                ? 'bg-subtle/35 hover:bg-subtle/50'
                : isSlippedUp
                  ? 'bg-destructive-soft/55 hover:bg-destructive-soft/75'
                  : 'hover:bg-subtle/35'
      }`}
    >
      {dropPosition === 'before' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-accent"
        />
      )}
      {dropPosition === 'after' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-accent"
        />
      )}

      {/* Main Ledger Row */}
      <div className="flex items-start sm:items-center justify-between gap-2">
        {/* Left: Drag Handle, 44x44 Toggle, Title & Metadata */}
        <div className="flex items-start sm:items-center gap-1 sm:gap-2 min-w-0 flex-1">
          {isDraggable && (
            <ActionMenu
              items={reorderMenuItems}
              triggerLabel={`Reorder ${habit.title}`}
              triggerTitle="Drag or press to reorder (or press Alt+↑ / Alt+↓)"
              menuLabel={`Reorder ${habit.title}`}
              disabled={!onMoveHabit || (!canMoveUp && !canMoveDown)}
              anchorKey={sectionIndex}
              onBeforeOpen={onBeforeOpenReorderMenu}
              onTriggerPointerDown={onReorderPointerDown ? handleReorderPointerDown : undefined}
              onTriggerPointerMove={onReorderPointerMove}
              onTriggerPointerUp={onReorderPointerUp}
              onTriggerPointerCancel={onReorderPointerCancel}
              triggerClassName="flex items-center justify-center w-7 h-11 min-w-[28px] min-h-[44px] rounded-[6px] text-muted hover:text-main hover:bg-subtle/60 cursor-grab active:cursor-grabbing shrink-0 transition-colors touch-none select-none disabled:opacity-35 disabled:cursor-default"
              triggerContent={<GripVertical className="w-4 h-4" aria-hidden="true" />}
            />
          )}

          {/* Composite Completion / Status + Title Toggle Control */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
              <button
                ref={setToggleButtonRef}
                type="button"
                disabled={isPausedRow && isDont}
                onClick={handleToggleClick}
                aria-pressed={
                  !isDont && !isSkipped ? (isPausedRow ? false : isCompleted) : undefined
                }
                aria-label={
                  isPausedRow
                    ? isDont
                      ? `${habit.title}: paused for vacation`
                      : `${habit.title}: paused for vacation. Mark complete voluntarily`
                    : isSkipped
                      ? isDont
                        ? `${habit.title}: skipped. Mark as clean`
                        : `${habit.title}: skipped. Mark complete`
                      : isDont
                        ? isSlippedUp
                          ? `${habit.title}: slipped today. Mark as clean`
                          : `${habit.title}: clean today. Mark as slipped`
                        : isCompleted
                          ? `${habit.title}: completed`
                          : `${habit.title}: not completed`
                }
                title={
                  isPausedRow
                    ? isDont
                      ? 'Paused for vacation — resume early to log'
                      : 'Paused for vacation — click to log voluntarily'
                    : undefined
                }
                className="inline-flex items-center gap-2 sm:gap-2.5 min-h-[44px] min-w-[44px] max-w-full rounded-[8px] px-1.5 py-1.5 -ml-1.5 text-left hover:bg-subtle/60 transition-colors touch-manipulation disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span
                  aria-hidden="true"
                  className={`shrink-0 w-6 h-6 rounded-[6px] flex items-center justify-center border transition-colors ${
                    isPausedRow
                      ? 'bg-input border-dashed border-strong text-muted'
                      : isSkipped
                        ? 'bg-subtle border-dashed border-strong text-sub'
                        : isDont
                          ? isSlippedUp
                            ? 'bg-destructive border-(--destructive) text-(--destructive-fg)'
                            : 'bg-positive border-(--positive) text-(--positive-fg)'
                          : isCompleted
                            ? 'bg-positive border-(--positive) text-(--positive-fg)'
                            : 'bg-input border-strong hover:border-accent'
                  }`}
                >
                  {isPausedRow ? null : isSkipped ? (
                    <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : isDont ? (
                    isSlippedUp ? (
                      <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    )
                  ) : isCompleted ? (
                    <Check className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
                  ) : null}
                </span>

                {/* Subtle Category Icon */}
                <span
                  className="hidden sm:inline-flex shrink-0 w-7 h-7 rounded-[6px] items-center justify-center bg-subtle/70 text-sub"
                  aria-hidden="true"
                >
                  <HabitIconDisplay iconName={habit.icon} className="w-3.5 h-3.5" />
                </span>

                <span
                  className={`min-w-0 text-left text-[15px] font-sans font-medium leading-snug wrap-break-word transition-colors ${
                    isPausedRow
                      ? 'text-sub'
                      : isSkipped
                        ? 'text-sub'
                        : isDont
                          ? isSlippedUp
                            ? 'text-destructive line-through decoration-(--destructive)/60'
                            : 'text-main'
                          : isCompleted
                            ? 'text-sub line-through decoration-(--border-strong)'
                            : 'text-main'
                  }`}
                >
                  {habit.title}
                </span>
              </button>

              {isPausedRow && (
                <span className="inline-flex items-center rounded-[4px] border border-dashed border-strong bg-subtle px-1.5 py-0.5 text-xs font-medium text-sub">
                  Paused
                </span>
              )}

              {isSkipped && (
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-dashed border-strong bg-subtle px-1.5 py-0.5 text-xs font-medium text-sub">
                  <SkipForward className="w-3 h-3" aria-hidden="true" />
                  <span>Skipped</span>
                </span>
              )}

              {isDont && !isSkipped && !isPausedRow && (
                <span
                  className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-xs font-medium ${
                    isSlippedUp
                      ? 'bg-destructive-soft text-destructive'
                      : 'bg-positive-soft text-positive'
                  }`}
                >
                  {isSlippedUp ? 'Slipped' : 'Clean'}
                </span>
              )}

              {isDont && (
                <span
                  className="font-mono text-xs tabular-nums text-muted"
                  title="Rolling 30-day clean rate"
                >
                  {stats.completionRate30Days}% 30d clean
                </span>
              )}

              {weeklyProgress && (
                <span
                  aria-label={`${weeklyProgress.completed} of ${weeklyProgress.target} completed this week`}
                  className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 font-mono text-xs tabular-nums font-medium ${
                    weeklyProgress.isMet ? 'bg-positive-soft text-positive' : 'bg-subtle text-sub'
                  }`}
                >
                  {weeklyProgress.completed}/{weeklyProgress.target} this week
                </span>
              )}

              {stats.currentStreak > 0 && (
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-sub">
                  <Flame className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  <span>{formatHabitStreak(habit, stats.currentStreak, 'short')} streak</span>
                </span>
              )}
            </div>

            {habit.description && (
              <p className="mt-0.5 pl-[32px] sm:pl-[68px] text-xs text-sub leading-relaxed line-clamp-2">
                {habit.description}
              </p>
            )}
          </div>
        </div>

        {/* Right: Inline Check-in Note Trigger + Overflow Action Menu */}
        <div className="flex items-center gap-1 shrink-0">
          {onSaveNote && (
            <div className="relative">
              <button
                ref={noteButtonRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isNoteOpen) {
                    closeNotePopover(false);
                  } else {
                    setIsMenuOpen(false);
                    openNotePopover(e.currentTarget);
                  }
                }}
                aria-expanded={isNoteOpen}
                aria-haspopup="dialog"
                aria-controls={isNoteOpen ? notePopoverId : undefined}
                aria-label={
                  hasNote
                    ? `Edit check-in note for ${habit.title}`
                    : `Add check-in note for ${habit.title}`
                }
                title={hasNote ? `Check-in note: ${savedNote.slice(0, 120)}` : 'Add check-in note'}
                className={`w-10 h-10 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[8px] border transition-colors touch-manipulation ${
                  hasNote || isNoteOpen
                    ? 'text-accent bg-accent-soft border-accent-soft hover:border-accent'
                    : 'border-transparent text-muted hover:text-main hover:bg-subtle'
                } ${isNoteOpen ? 'ring-1 ring-(--accent-border)' : ''}`}
              >
                <StickyNote className="w-4 h-4" aria-hidden="true" />
              </button>

              {isNoteOpen && (
                <div
                  ref={notePopoverRef}
                  id={notePopoverId}
                  role="dialog"
                  aria-label={`Check-in note for ${habit.title} on ${formattedShortDate}`}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-2 z-30 w-[min(22rem,calc(100vw-2rem))] sm:w-96 rounded-[12px] border border-main bg-card p-4 shadow-dialog dialog-panel-in"
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="text-sm font-medium text-main">
                      Check-in note &middot; {formattedShortDate}
                    </span>
                    <button
                      type="button"
                      onClick={() => closeNotePopover(true)}
                      aria-label="Close check-in note"
                      className="w-8 h-8 flex items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  <label htmlFor={noteTextareaId} className="sr-only">
                    Check-in note for {habit.title} on {formattedShortDate}
                  </label>
                  <textarea
                    ref={noteTextareaRef}
                    id={noteTextareaId}
                    rows={3}
                    maxLength={MAX_HABIT_LOG_NOTE_LENGTH}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        closeNotePopover(true);
                      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveNote();
                      }
                    }}
                    placeholder={
                      isDont
                        ? 'What triggered this urge or slip-up?'
                        : 'Add a quick reflection for this check-in...'
                    }
                    className="w-full rounded-[8px] border border-main bg-input px-3 py-2 text-sm text-main placeholder:text-muted focus:border-accent focus:outline-none resize-none leading-relaxed"
                  />

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-xs tabular-nums text-muted">
                      {noteDraft.length} / {MAX_HABIT_LOG_NOTE_LENGTH}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!hasNote && !noteDraft.trim()}
                        onClick={handleClearNote}
                        className="min-h-[34px] px-3 py-1.5 rounded-[8px] text-xs font-medium text-sub hover:text-main hover:bg-subtle disabled:opacity-40 transition-colors"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveNote}
                        className="min-h-[34px] px-3.5 py-1.5 rounded-[8px] bg-accent text-(--accent-fg) text-xs font-medium hover:bg-(--accent-hover) transition-colors"
                      >
                        Save note
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div ref={menuContainerRef} className="relative shrink-0">
            <button
              ref={moreButtonRef}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isMenuOpen) {
                  closeMenu(false);
                } else {
                  if (isNoteOpen) {
                    closeNotePopover(false);
                  }
                  setIsConfirmingDelete(false);
                  setIsMenuOpen(true);
                }
              }}
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              aria-controls={isMenuOpen ? menuId : undefined}
              aria-label={`More options for ${habit.title}`}
              title={`More options for ${habit.title}`}
              className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[8px] transition-colors touch-manipulation ${
                isMenuOpen ? 'bg-subtle text-main' : 'text-muted hover:text-main hover:bg-subtle'
              }`}
            >
              <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
            </button>

            {isMenuOpen && (
              <div
                ref={menuRef}
                id={menuId}
                role="menu"
                aria-label={`Actions for ${habit.title}`}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={handleMenuKeyDown}
                className="absolute right-0 top-12 z-30 w-56 rounded-[12px] border border-main bg-card py-1 shadow-dialog dialog-panel-in"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={!canSkipDate}
                  onClick={(e) => {
                    handleSkipClick(e);
                    closeMenu(true);
                  }}
                  title={
                    !canSkipDate
                      ? 'Only due dates on or before today can be skipped'
                      : isSkipped
                        ? 'Clear skipped status'
                        : 'Skip day (preserves streak)'
                  }
                  className="flex w-full min-h-[44px] items-center gap-2.5 px-3.5 text-left text-sm text-main hover:bg-subtle transition-colors disabled:opacity-40 touch-manipulation"
                >
                  <SkipForward className="w-4 h-4 shrink-0 text-sub" aria-hidden="true" />
                  <span>{isSkipped ? 'Clear skip' : 'Skip today'}</span>
                </button>
                {onInspect && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu(false);
                      onInspect(habit);
                    }}
                    aria-label={`Inspect ${habit.title} stats`}
                    className="flex w-full min-h-[44px] items-center gap-2.5 px-3.5 text-left text-sm text-main hover:bg-subtle transition-colors touch-manipulation"
                  >
                    <BarChart2 className="w-4 h-4 shrink-0 text-sub" aria-hidden="true" />
                    <span>Inspect stats</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu(false);
                    onEdit(habit);
                  }}
                  className="flex w-full min-h-[44px] items-center gap-2.5 px-3.5 text-left text-sm text-main hover:bg-subtle transition-colors touch-manipulation"
                >
                  <Edit3 className="w-4 h-4 shrink-0 text-sub" aria-hidden="true" />
                  <span>Edit habit</span>
                </button>

                {onArchive && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu(false);
                      onArchive(habit.id);
                    }}
                    className="flex w-full min-h-[44px] items-center gap-2.5 px-3.5 text-left text-sm text-main hover:bg-subtle transition-colors touch-manipulation"
                  >
                    <Archive className="w-4 h-4 shrink-0 text-sub" aria-hidden="true" />
                    <span>Archive habit</span>
                  </button>
                )}
                <div role="separator" className="my-1 border-t border-subtle" />

                {isConfirmingDelete ? (
                  <InlineConfirm
                    prompt="Delete this habit?"
                    confirmLabel="Delete"
                    cancelLabel="Cancel"
                    confirmAriaLabel={`Confirm delete ${habit.title}`}
                    cancelAriaLabel={`Cancel deleting ${habit.title}`}
                    onConfirm={() => {
                      closeMenu(false);
                      onDelete(habit.id);
                    }}
                    onCancel={() => setIsConfirmingDelete(false)}
                    returnFocusTo={deleteTriggerRef}
                    afterConfirmFocus={
                      getDeleteFocusFallback
                        ? getDeleteFocusFallback(habit.id)
                        : [
                            () => {
                              const row = rowRef.current;
                              const nextRow = row?.nextElementSibling as HTMLElement | null;
                              return nextRow?.querySelector<HTMLElement>('button') ?? null;
                            },
                            () => {
                              const row = rowRef.current;
                              const prevRow = row?.previousElementSibling as HTMLElement | null;
                              return prevRow?.querySelector<HTMLElement>('button') ?? null;
                            },
                            () =>
                              rowRef.current?.closest<HTMLElement>('[data-habit-list-container]') ??
                              rowRef.current?.closest<HTMLElement>('[role="list"]') ??
                              null,
                          ]
                    }
                    className="mx-2 my-1.5 flex-wrap px-2.5 py-2"
                  />
                ) : (
                  <button
                    ref={deleteTriggerRef}
                    type="button"
                    role="menuitem"
                    onClick={() => setIsConfirmingDelete(true)}
                    className="flex w-full min-h-[44px] items-center gap-2.5 px-3.5 text-left text-sm text-destructive hover:bg-destructive-soft transition-colors touch-manipulation"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Delete habit</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Numeric Target & Stepper */}
      {habit.type === 'number' && (
        <div className="mt-2.5 pl-[50px] sm:pl-[108px] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-1.5 font-mono text-xs tabular-nums">
              <span className="font-semibold text-main">{currentValue.toLocaleString()}</span>
              <span className="text-sub">
                / {habit.target_value.toLocaleString()} {habit.target_unit}
                {isDont ? ' limit' : ''}
              </span>
              <span className="text-muted">({progressPercent}%)</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentValue <= 0}
                  onClick={(e) => handleIncrement(e, -stepAmount)}
                  aria-label={`Decrease ${habit.title} by ${stepAmount}`}
                  className="h-10 w-10 sm:h-9 sm:w-9 flex items-center justify-center rounded-[8px] border border-control bg-input text-sub hover:border-strong hover:text-main hover:bg-subtle disabled:opacity-45 transition-colors touch-manipulation"
                >
                  <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                </button>

                <label htmlFor={numericInputId} className="sr-only">
                  {habit.title} value ({habit.target_unit || 'count'})
                </label>
                <input
                  id={numericInputId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step="any"
                  value={numericInputValue}
                  onClick={(e) => e.stopPropagation()}
                  onChange={handleNumericChange}
                  onBlur={(e) => commitNumericValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      setNumericDraft(null);
                      e.currentTarget.blur();
                    }
                  }}
                  className="input-editorial w-[4.5rem] h-10 sm:h-9 min-h-0 px-2 py-1 text-center font-mono text-sm tabular-nums"
                />

                <button
                  type="button"
                  onClick={(e) => handleIncrement(e, stepAmount)}
                  aria-label={`Increase ${habit.title} by ${stepAmount}`}
                  className="h-10 sm:h-9 px-2.5 rounded-[8px] border border-accent-soft bg-accent-soft text-accent font-mono text-xs font-medium tabular-nums inline-flex items-center gap-1 hover:border-accent transition-colors touch-manipulation"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{stepAmount}</span>
                </button>
              </div>

              {isTimerEligible && timerDisplay && onStartTimer && (
                <HabitSessionTimerPill
                  habit={habit}
                  session={timerSession}
                  display={timerDisplay}
                  isPopoverOpen={isTimerPopoverOpen}
                  popoverId={timerPopoverId}
                  onClick={handleTimerPillClick}
                />
              )}
            </div>
          </div>

          <Progress
            value={currentValue}
            max={habit.target_value}
            size="sm"
            label={`${habit.title} progress`}
            indicatorColor={
              isDont
                ? isSlippedUp
                  ? 'var(--destructive)'
                  : 'var(--positive)'
                : isCompleted
                  ? 'var(--positive)'
                  : 'var(--accent)'
            }
          />

          {isTimerEligible && timerDisplay && isTimerPopoverOpen && (
            <HabitFocusTimerPopover
              habit={habit}
              session={timerSession}
              display={timerDisplay}
              isCompleted={isCompleted}
              popoverId={timerPopoverId}
              onStartOrResume={() => {
                if (timerSession) {
                  onResumeTimer?.(habit);
                } else {
                  onStartTimer?.(habit);
                }
              }}
              onPause={() => onPauseTimer?.(habit.id)}
              onReset={() => onResetTimer?.(habit.id)}
              onFinishAndLog={() => onCommitTimer?.(habit.id)}
              onClose={() => onCloseTimerPopover?.(habit.id)}
            />
          )}
        </div>
      )}

      {/* Quit Habit Controls: Tapering Status, Urge Surfer, Replacement Link */}
      {isDont && (
        <div className="mt-2.5 pl-[50px] sm:pl-[108px] space-y-2.5">
          {weaningStatus?.enabled && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono tabular-nums text-sub">
                  Stage {weaningStatus.currentLevel} of {weaningStatus.totalLevels}:{' '}
                  <span className="text-main font-medium">
                    {weaningStatus.daysClean}/{weaningStatus.targetDaysClean}d clean
                  </span>
                </span>
                <span
                  className={`font-mono tabular-nums ${
                    weaningStatus.isGoalReached ? 'text-positive font-medium' : 'text-muted'
                  }`}
                >
                  {weaningStatus.isGoalReached ? 'Stage complete' : `${daysRemaining}d remaining`}
                </span>
              </div>

              <Progress
                value={weaningStatus.daysClean}
                max={weaningStatus.targetDaysClean}
                size="sm"
                label={`${habit.title} tapering progress`}
                indicatorColor={weaningStatus.isGoalReached ? 'var(--positive)' : 'var(--accent)'}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsUrgeSurferOpen(true);
              }}
              className="btn-secondary min-h-[40px] sm:min-h-[34px] px-3 py-1.5 text-xs"
            >
              <Wind className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              <span>Pause &amp; surf urge</span>
            </button>

            {showSlipNotePrompt && (
              <div className="inline-flex items-center rounded-[8px] border border-subtle bg-card/80">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openNotePopover(e.currentTarget);
                  }}
                  className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1.5 rounded-l-[8px] text-xs font-medium text-sub hover:text-main hover:bg-subtle/70 transition-colors"
                >
                  <StickyNote className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  <span>Add slip-up note</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDismissedSlipPromptKey(slipPromptKey);
                  }}
                  aria-label="Dismiss slip-up note prompt"
                  title="Dismiss"
                  className="min-h-[40px] sm:min-h-[34px] w-8 inline-flex items-center justify-center rounded-r-[8px] border-l border-subtle text-muted hover:text-main hover:bg-subtle/70 transition-colors"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {replacementHabit && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-sub">
                <span>
                  Replace with:{' '}
                  <span className="font-medium text-main">{replacementHabit.title}</span>
                </span>
                {isReplacementCompleted ? (
                  <span className="inline-flex items-center gap-1 rounded-[4px] bg-positive-soft px-2 py-0.5 font-medium text-positive">
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>Done</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggle(
                        replacementHabit.id,
                        dateStr,
                        true,
                        replacementHabit.target_value || 1
                      );
                    }}
                    className="min-h-[40px] sm:min-h-[34px] px-2.5 rounded-[8px] border border-control bg-positive-soft text-positive text-xs font-medium hover:border-strong hover:opacity-90 transition-colors"
                  >
                    Log replacement
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ACT Urge Surfer Modal */}
      {isUrgeSurferOpen && (
        <UrgeSurferModal
          isOpen={isUrgeSurferOpen}
          onClose={() => setIsUrgeSurferOpen(false)}
          habit={habit}
          replacementHabit={replacementHabit}
          isReplacementCompleted={isReplacementCompleted}
          onCompleteReplacement={(repId) => {
            const repl =
              replacementHabit && replacementHabit.id === repId
                ? replacementHabit
                : allHabits.find((h) => h.id === repId);
            onToggle(repId, dateStr, true, repl?.target_value ?? 1);
          }}
        />
      )}
    </div>
  );
});
