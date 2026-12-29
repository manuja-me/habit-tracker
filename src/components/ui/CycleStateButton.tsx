'use client';

import * as React from 'react';

export interface CycleStateButtonProps extends Omit<
  React.ComponentProps<'button'>,
  'type' | 'aria-pressed' | 'aria-label' | 'onClick'
> {
  subjectLabel: string;
  currentStateLabel: string;
  nextActionLabel: string;
  nextStateLabel?: string;
  announcementMessage?: string;
  onCycle: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onAnnounce?: (message: string) => void;
}

export function buildCycleStateAriaLabel(
  subjectLabel: string,
  currentStateLabel: string,
  nextActionLabel: string
): string {
  return `${subjectLabel}: ${currentStateLabel}. ${nextActionLabel}.`;
}

export function CycleStateButton({
  subjectLabel,
  currentStateLabel,
  nextActionLabel,
  nextStateLabel,
  announcementMessage,
  onCycle,
  onAnnounce,
  className = '',
  children,
  ref,
  ...props
}: CycleStateButtonProps) {
  const accessibleLabel = buildCycleStateAriaLabel(
    subjectLabel,
    currentStateLabel,
    nextActionLabel
  );

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    onCycle(event);
    if (onAnnounce) {
      const message =
        announcementMessage ??
        (nextStateLabel
          ? `${subjectLabel} marked as ${nextStateLabel}.`
          : `${subjectLabel}: ${nextActionLabel}.`);
      onAnnounce(message);
    }
  };

  return (
    <button
      ref={ref}
      type="button"
      aria-label={accessibleLabel}
      onClick={handleClick}
      className={`min-h-[44px] min-w-[44px] ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
}
