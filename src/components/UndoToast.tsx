'use client';

import React, { useEffect, useRef } from 'react';
import { RotateCcw, X } from 'lucide-react';
import {
  createUndoAutoDismissController,
  UNDO_TOAST_DURATION_MS,
  type UndoAutoDismissController,
  type UndoToastEntry,
} from '../lib/utils/undo';

interface UndoToastProps {
  entry: UndoToastEntry | null;
  onUndo: () => void;
  onDismiss: () => void;
  durationMs?: number;
}

export function UndoToast({
  entry,
  onUndo,
  onDismiss,
  durationMs = UNDO_TOAST_DURATION_MS,
}: UndoToastProps) {
  const controllerRef = useRef<UndoAutoDismissController | null>(null);
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!entry) {
      isHoveredRef.current = false;
      isFocusedRef.current = false;
      controllerRef.current?.clear();
      controllerRef.current = null;
      return;
    }

    const controller = createUndoAutoDismissController(() => onDismissRef.current(), durationMs);
    controllerRef.current = controller;
    controller.start(isHoveredRef.current || isFocusedRef.current);

    return () => {
      controller.clear();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [entry, durationMs]);

  if (!entry) return null;

  const syncPauseState = () => {
    if (isHoveredRef.current || isFocusedRef.current) {
      controllerRef.current?.pause();
    } else {
      controllerRef.current?.resume();
    }
  };

  const handleMouseEnter = () => {
    isHoveredRef.current = true;
    syncPauseState();
  };

  const handleMouseLeave = () => {
    isHoveredRef.current = false;
    syncPauseState();
  };

  const handleFocus = () => {
    isFocusedRef.current = true;
    syncPauseState();
  };

  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
      return;
    }
    isFocusedRef.current = false;
    syncPauseState();
  };

  return (
    <div
      key={entry.id}
      role="status"
      aria-live="polite"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      className="pointer-events-auto w-full max-w-sm pl-4 pr-2 py-2 bg-card border border-main border-l-4 border-l-accent rounded-[12px] shadow-dialog dialog-panel-in flex items-center gap-2"
    >
      <div className="min-w-0 flex-1 py-1">
        <p className="text-sm font-medium text-main truncate" title={entry.message}>
          {entry.message}
        </p>
      </div>
      <button
        type="button"
        onClick={onUndo}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[8px] px-3 text-sm font-medium text-accent hover:bg-accent-soft transition-colors"
      >
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Undo</span>
      </button>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={onDismiss}
        className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] text-sub hover:text-main hover:bg-subtle transition-colors"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}
