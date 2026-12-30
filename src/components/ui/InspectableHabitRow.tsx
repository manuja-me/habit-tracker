'use client';

import React from 'react';
import { ChevronRight } from 'lucide-react';

export interface InspectableHabitRowProps {
  title: string;
  onInspect?: () => void;
  leadingIcon: React.ReactNode;
  subtitle?: React.ReactNode;
  titleBadge?: React.ReactNode;
  trailingMetrics: React.ReactNode;
  trailingClassName?: string;
  footer?: React.ReactNode;
  stackOnMobile?: boolean;
  className?: string;
}

export function InspectableHabitRow({
  title,
  onInspect,
  leadingIcon,
  subtitle,
  titleBadge,
  trailingMetrics,
  trailingClassName = 'flex items-center gap-2 shrink-0',
  footer,
  stackOnMobile = false,
  className = '',
}: InspectableHabitRowProps) {
  const isInspectable = Boolean(onInspect);

  const titleElement = isInspectable ? (
    <button
      type="button"
      onClick={onInspect}
      className="static block max-w-full text-sm font-medium text-main truncate text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) focus-visible:rounded-[4px] after:content-[''] after:absolute after:inset-0 after:z-1"
    >
      {title}
      <span className="sr-only">, inspect details</span>
    </button>
  ) : (
    <span className="block text-sm font-medium text-main truncate">{title}</span>
  );

  const containerClasses = [
    'relative',
    footer ? 'space-y-2' : '',
    isInspectable
      ? 'px-2 -mx-2 rounded-[8px] hover:bg-subtle/50 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-(--accent) has-[:focus-visible]:[&_button:focus-visible]:outline-none'
      : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const headerLayoutClasses = stackOnMobile
    ? 'flex flex-col sm:flex-row sm:items-center justify-between gap-2'
    : 'flex items-center justify-between gap-3';

  return (
    <div className={containerClasses}>
      <div className={headerLayoutClasses}>
        <div className="flex items-center gap-2.5 min-w-0">
          {leadingIcon}
          {subtitle ? (
            <div className="min-w-0 text-left">
              {titleElement}
              {subtitle}
            </div>
          ) : (
            titleElement
          )}
          {titleBadge}
        </div>

        <div className={trailingClassName}>
          {trailingMetrics}
          {isInspectable && (
            <ChevronRight className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
          )}
        </div>
      </div>

      {footer}
    </div>
  );
}
