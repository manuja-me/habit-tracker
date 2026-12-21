'use client';

import * as React from 'react';

interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: number;
  max?: number;
  indicatorColor?: string;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  label?: string;
}

export const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(
  (
    {
      value = 0,
      max = 100,
      indicatorColor,
      size = 'md',
      showLabel = false,
      label = 'Progress',
      className = '',
      ...props
    },
    ref
  ) => {
    const safeMax = max > 0 ? max : 100;
    const clampedValue = Math.min(safeMax, Math.max(0, value || 0));
    const percentage = Math.round((clampedValue / safeMax) * 100);

    const heightClass = {
      sm: 'h-1.5',
      md: 'h-2',
      lg: 'h-2.5',
    }[size];

    return (
      <div className={`w-full flex items-center gap-2.5 ${className}`} ref={ref} {...props}>
        <div
          role="progressbar"
          aria-label={label}
          aria-valuenow={clampedValue}
          aria-valuemin={0}
          aria-valuemax={safeMax}
          className={`relative w-full ${heightClass} overflow-hidden rounded-full bg-subtle`}
        >
          <div
            className="h-full w-full origin-left rounded-full transition-transform duration-200 ease-out"
            style={{
              transform: `scaleX(${percentage / 100})`,
              backgroundColor: indicatorColor || 'var(--positive)',
            }}
          />
        </div>
        {showLabel && (
          <span className="text-xs font-mono font-medium tabular-nums text-sub min-w-[2.75rem] text-right">
            {percentage}%
          </span>
        )}
      </div>
    );
  }
);

Progress.displayName = 'Progress';
