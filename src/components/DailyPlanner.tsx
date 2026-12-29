'use client';

import React, { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { format, parseISO, addDays, subDays } from 'date-fns';
import { ChevronLeft, ChevronRight, Pencil, RefreshCw } from 'lucide-react';
import {
  useHabitStoreSelector,
  useHabitStoreActions,
  shallowEqual,
  syncWithCloud,
  type HabitStoreState,
} from '../lib/store';
import { getTodayDateString, isPlannerNoteExpired } from '../lib/utils/date';
import { hasLinks, parseTextWithLinks } from '../lib/utils/linkify';

interface DayNoteRowProps {
  dateStr: string;
  initialValue: string;
  isToday: boolean;
  isSelected?: boolean;
  userId?: string;
  onSave: (dateStr: string, content: string) => void;
  onSelect?: (dateStr: string) => void;
  onPendingChange?: (dateStr: string, pending: boolean) => void;
}

function DayNoteRow({
  dateStr,
  initialValue,
  isToday,
  isSelected,
  userId,
  onSave,
  onSelect,
  onPendingChange,
}: DayNoteRowProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const value = draft ?? initialValue;
  const isExpired = isPlannerNoteExpired(dateStr);
  const showLinkView = !isEditing && value.trim().length > 0 && hasLinks(value);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dateObj = parseISO(dateStr);
  const dayNum = format(dateObj, 'dd');
  const dayName = format(dateObj, 'EEEE');
  const dayShort = format(dateObj, 'EEE');
  const month = format(dateObj, 'MMM');
  const fullLabel = format(dateObj, 'EEEE, MMMM d, yyyy');
  const noteId = `planner-note-${dateStr}`;
  const pendingRef = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(
    null
  );
  const onPendingChangeRef = useRef(onPendingChange);
  const currentUserIdRef = useRef(userId);

  useEffect(() => {
    onPendingChangeRef.current = onPendingChange;
  }, [onPendingChange]);

  useEffect(() => {
    currentUserIdRef.current = userId;
  }, [userId]);

  const adjustHeight = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  useEffect(() => {
    const savePending = () => {
      const pending = pendingRef.current;
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingRef.current = null;
      pending.save();
      onPendingChangeRef.current?.(dateStr, false);
    };
    const handlePageHide = () => {
      savePending();
      setDraft(null);
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      savePending();
    };
  }, [dateStr]);

  useEffect(() => {
    if (!showLinkView) {
      adjustHeight();
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(adjustHeight);
    }
  }, [value, showLinkView]);

  useEffect(() => {
    if (!isEditing) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
    adjustHeight();
  }, [isEditing]);

  useEffect(() => {
    const handleResize = () => adjustHeight();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const flushDraft = () => {
    const pending = pendingRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRef.current = null;
    pending.save();
    onPendingChangeRef.current?.(dateStr, false);
    setDraft(null);
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    setDraft(nextVal);
    onPendingChangeRef.current?.(dateStr, true);

    e.target.style.height = 'auto';
    e.target.style.height = `${e.target.scrollHeight}px`;

    if (pendingRef.current) clearTimeout(pendingRef.current.timer);
    const activeUserId = userId;
    pendingRef.current = {
      timer: setTimeout(flushDraft, 750),
      save: () => {
        if (activeUserId && currentUserIdRef.current === activeUserId) {
          onSave(dateStr, nextVal);
        }
      },
    };
  };

  return (
    <div
      className={`group relative flex flex-col sm:flex-row items-stretch transition-colors ${
        isToday
          ? 'bg-accent-soft/40 shadow-[inset_3px_0_0_var(--accent)]'
          : isSelected
            ? 'bg-subtle/45 shadow-[inset_3px_0_0_var(--border-strong)]'
            : 'bg-card hover:bg-subtle/25'
      }`}
    >
      {/* Left Day Selector Button */}
      <button
        type="button"
        onClick={() => onSelect?.(dateStr)}
        aria-pressed={Boolean(isSelected)}
        aria-label={`Select ${fullLabel}${isToday ? ' (today)' : ''}`}
        className={`flex sm:flex-col justify-between sm:justify-center items-center w-full sm:w-20 md:w-24 min-h-[44px] px-3 py-2 sm:py-3 shrink-0 text-left sm:text-center border-b sm:border-b-0 sm:border-r border-subtle transition-colors ${
          isToday
            ? 'bg-accent text-[var(--accent-fg)]'
            : isSelected
              ? 'bg-subtle text-main'
              : 'text-sub hover:bg-subtle/70 hover:text-main'
        }`}
      >
        <div className="flex sm:flex-col items-baseline sm:items-center gap-2 sm:gap-0.5">
          <span className="font-serif text-xl sm:text-2xl font-medium leading-none tabular-nums">
            {dayNum}
          </span>
          <span className="font-mono text-xs leading-none">{dayShort}</span>
        </div>

        <div className="flex items-center gap-1.5 sm:mt-1">
          <span className="font-mono text-[11px] opacity-85">{month}</span>
          {isToday && (
            <span className="rounded-[4px] bg-black/15 px-1.5 py-0.5 font-mono text-[10px] font-medium">
              Today
            </span>
          )}
        </div>
      </button>

      {/* Note Textarea / Linkified View with Paired Label */}
      <div className="flex-1 p-3 flex flex-col justify-center min-h-[76px]">
        {showLinkView ? (
          <div className="flex items-start gap-1.5 w-full">
            <div
              className={`flex-1 min-w-0 min-h-[44px] rounded-[6px] px-1.5 py-1 text-sm font-sans text-main leading-relaxed whitespace-pre-wrap wrap-break-word border border-transparent ${
                isExpired ? 'text-muted opacity-75' : ''
              }`}
            >
              {parseTextWithLinks(value).map((seg, idx) =>
                seg.type === 'link' ? (
                  <a
                    key={idx}
                    href={seg.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent underline decoration-[var(--accent)]/50 underline-offset-2 hover:text-accent-hover hover:decoration-[var(--accent-hover)] break-all transition-colors rounded-[2px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  >
                    {seg.value}
                  </a>
                ) : (
                  <React.Fragment key={idx}>{seg.value}</React.Fragment>
                )
              )}
            </div>
            {!isExpired && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                aria-label={`Edit notes for ${fullLabel}`}
                title="Edit note"
                className="flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-[6px] text-sub hover:text-main hover:bg-subtle transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <>
            <label htmlFor={noteId} className="sr-only">
              Notes for {fullLabel}
            </label>
            <textarea
              id={noteId}
              ref={textareaRef}
              rows={2}
              value={value}
              disabled={isExpired}
              onChange={handleChange}
              onBlur={() => {
                flushDraft();
                setIsEditing(false);
              }}
              placeholder={
                isExpired
                  ? 'Outside the 3-month note retention window.'
                  : `Notes and priorities for ${dayName}...`
              }
              style={{ fieldSizing: 'content', overflow: 'hidden' } as React.CSSProperties}
              className="w-full min-h-[44px] rounded-[6px] bg-transparent px-1.5 py-1 text-sm font-sans text-main placeholder-muted-custom resize-none leading-relaxed overflow-hidden border border-transparent hover:border-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] focus-visible:bg-input/60 wrap-break-word disabled:text-muted disabled:opacity-75"
            />
          </>
        )}
      </div>
    </div>
  );
}

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

interface DailyPlannerProps {
  selectedDate?: string;
  onSelectDate?: (dateStr: string) => void;
  className?: string;
  initialSnapshot?: HabitStoreState;
  headingLevel?: 'h1' | 'h2';
}

export const DailyPlanner = React.memo(function DailyPlanner({
  selectedDate,
  onSelectDate,
  className = '',
  initialSnapshot,
  headingLevel = 'h2',
}: DailyPlannerProps) {
  const { dayNotes, currentUser, isSyncing, syncError, isCloudReady } = useHabitStoreSelector(
    (state) => ({
      dayNotes: state.dayNotes,
      currentUser: state.currentUser,
      isSyncing: state.isSyncing,
      syncError: state.syncError,
      isCloudReady: state.isCloudReady,
    }),
    shallowEqual,
    initialSnapshot
  );
  const { saveDayNote } = useHabitStoreActions();
  const isHydrated = useIsHydrated();
  const todayStr = isHydrated ? getTodayDateString() : selectedDate || getTodayDateString();
  const [prevSelectedDate, setPrevSelectedDate] = useState(selectedDate);
  const [anchorDate, setAnchorDate] = useState<string>(selectedDate || todayStr);
  const [pendingDates, setPendingDates] = useState<Record<string, boolean>>({});
  const [isOnline, setIsOnline] = useState<boolean>(true);

  useEffect(() => {
    const syncOnlineStatus = () => setIsOnline(navigator.onLine);
    const timer = window.setTimeout(syncOnlineStatus, 0);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (selectedDate !== prevSelectedDate) {
    setPrevSelectedDate(selectedDate);
    if (selectedDate) {
      const lastVisibleDate = format(addDays(parseISO(anchorDate), 6), 'yyyy-MM-dd');
      if (selectedDate < anchorDate || selectedDate > lastVisibleDate) {
        setAnchorDate(selectedDate);
      }
    }
  }

  const currentRef = parseISO(anchorDate);
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    days.push(format(addDays(currentRef, i), 'yyyy-MM-dd'));
  }

  const handlePendingChange = (dateStr: string, pending: boolean) => {
    setPendingDates((prev) => {
      if (Boolean(prev[dateStr]) === pending) return prev;
      const next = { ...prev };
      if (pending) {
        next[dateStr] = true;
      } else {
        delete next[dateStr];
      }
      return next;
    });
  };

  const handlePrev7 = () => {
    setAnchorDate(format(subDays(parseISO(anchorDate), 7), 'yyyy-MM-dd'));
  };

  const handleNext7 = () => {
    setAnchorDate(format(addDays(parseISO(anchorDate), 7), 'yyyy-MM-dd'));
  };

  const handleResetToday = () => {
    setAnchorDate(todayStr);
    onSelectDate?.(todayStr);
  };

  const hasPending = Object.keys(pendingDates).length > 0;
  const HeadingTag = headingLevel;

  return (
    <section aria-labelledby="daily-planner-heading" className={`space-y-3 ${className}`}>
      {/* Header & 7-Day Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 border-b border-subtle">
        <div>
          <HeadingTag
            id="daily-planner-heading"
            className={
              headingLevel === 'h1'
                ? 'font-serif text-2xl sm:text-[28px] font-medium tracking-[-0.02em] leading-[1.2] text-main'
                : 'font-serif text-xl font-medium tracking-[-0.01em] text-main'
            }
          >
            Daily planner
          </HeadingTag>
          <p className="font-mono text-xs tabular-nums text-muted mt-0.5">
            {format(parseISO(days[0]), 'MMM d')} to {format(parseISO(days[6]), 'MMM d, yyyy')}
          </p>
        </div>

        <div
          role="group"
          aria-label="Planner date range"
          className="inline-flex items-center rounded-[8px] border border-control bg-card p-0.5"
        >
          <button
            type="button"
            onClick={handlePrev7}
            aria-label="Previous 7 days"
            className="w-10 h-10 sm:w-9 sm:h-9 flex items-center justify-center rounded-[6px] text-sub hover:bg-subtle hover:text-main transition-colors"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleResetToday}
            className="h-10 sm:h-9 px-3 rounded-[6px] text-xs font-medium text-sub hover:bg-subtle hover:text-main transition-colors"
          >
            Today
          </button>
          <button
            type="button"
            onClick={handleNext7}
            aria-label="Next 7 days"
            className="w-10 h-10 sm:w-9 sm:h-9 flex items-center justify-center rounded-[6px] text-sub hover:bg-subtle hover:text-main transition-colors"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Hairline-divided Days Ledger */}
      <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-main bg-card">
        {days.map((dStr) => (
          <DayNoteRow
            key={dStr}
            dateStr={dStr}
            initialValue={dayNotes[dStr] || ''}
            isToday={dStr === todayStr}
            isSelected={dStr === selectedDate}
            userId={currentUser?.id}
            onSave={saveDayNote}
            onSelect={onSelectDate}
            onPendingChange={handlePendingChange}
          />
        ))}
      </div>

      {/* Honest Persistence Status */}
      <div
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs"
      >
        {!isOnline ? (
          <span className="text-sub">
            Offline. Notes are kept on this device and will sync when you reconnect.
          </span>
        ) : syncError ? (
          <div className="flex flex-wrap items-center gap-2 text-destructive">
            <span>{syncError}</span>
            <button
              type="button"
              onClick={() => syncWithCloud()}
              disabled={isSyncing}
              className="btn-secondary min-h-[36px] px-2.5 py-1 text-xs text-main"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Retry sync</span>
            </button>
          </div>
        ) : hasPending || isSyncing ? (
          <span className="text-sub">Saving notes...</span>
        ) : (
          <span className="text-muted">
            {isCloudReady ? 'Saved and synced' : 'Saved on this device'}
          </span>
        )}
      </div>
    </section>
  );
});
