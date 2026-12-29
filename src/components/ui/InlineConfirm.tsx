'use client';

import { useEffect, useRef } from 'react';
import { scheduleFocusFirstAvailable, type FocusTarget } from './focusManagement';

export interface InlineConfirmProps {
  prompt?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmAriaLabel?: string;
  cancelAriaLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  returnFocusTo?: FocusTarget;
  afterConfirmFocus?: FocusTarget | readonly FocusTarget[];
  className?: string;
}

export function InlineConfirm({
  prompt = 'Delete?',
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  confirmAriaLabel,
  cancelAriaLabel,
  onConfirm,
  onCancel,
  returnFocusTo,
  afterConfirmFocus,
  className = '',
}: InlineConfirmProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  const returnFocusToRef = useRef(returnFocusTo);

  useEffect(() => {
    onCancelRef.current = onCancel;
    returnFocusToRef.current = returnFocusTo;
  });

  // Focus the safe Cancel action on mount so double-Enter never accidentally confirms deletion.
  useEffect(() => {
    return scheduleFocusFirstAvailable([cancelButtonRef]);
  }, []);

  // Attach native keydown on the container so Escape stops before document-level modalStack listeners.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        const target = returnFocusToRef.current;
        onCancelRef.current();
        if (target) {
          scheduleFocusFirstAvailable([target]);
        }
      }
    };

    container.addEventListener('keydown', handleKeyDown);
    return () => {
      container.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleCancel = () => {
    const target = returnFocusTo;
    onCancel();
    if (target) {
      scheduleFocusFirstAvailable([target]);
    }
  };

  const handleConfirm = () => {
    const fallbackList: readonly FocusTarget[] = afterConfirmFocus
      ? Array.isArray(afterConfirmFocus)
        ? afterConfirmFocus
        : [afterConfirmFocus]
      : returnFocusTo
        ? [returnFocusTo]
        : [];
    onConfirm();
    if (fallbackList.length > 0) {
      scheduleFocusFirstAvailable(fallbackList);
    }
  };

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={prompt}
      className={`flex items-center gap-1.5 rounded-[8px] border border-[var(--destructive)]/40 bg-destructive-soft px-2 py-1 ${className}`.trim()}
    >
      <span className="text-xs font-medium text-destructive">{prompt}</span>
      <button
        type="button"
        onClick={handleConfirm}
        aria-label={confirmAriaLabel}
        className="min-h-[32px] rounded-[6px] bg-destructive px-2 text-xs font-medium text-[var(--destructive-fg)] transition-opacity hover:opacity-90"
      >
        {confirmLabel}
      </button>
      <button
        ref={cancelButtonRef}
        type="button"
        onClick={handleCancel}
        aria-label={cancelAriaLabel}
        className="min-h-[32px] rounded-[6px] px-2 text-xs font-medium text-sub transition-colors hover:bg-subtle hover:text-main"
      >
        {cancelLabel}
      </button>
    </div>
  );
}
