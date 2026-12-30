'use client';

import * as React from 'react';
import { format, parseISO } from 'date-fns';
import { formatFullDateDescription } from '../../lib/utils/date';

export type DaySelectorVariant = 'compact' | 'ledger';

export interface DaySelectorButtonProps extends Omit<
  React.ComponentProps<'button'>,
  'type' | 'aria-label' | 'aria-pressed' | 'onClick' | 'onSelect' | 'children'
> {
  dateStr: string;
  isSelected: boolean;
  isToday: boolean;
  variant: DaySelectorVariant;
  onSelect?: (dateStr: string) => void;
}

export function DaySelectorButton({
  dateStr,
  isSelected,
  isToday,
  variant,
  onSelect,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ref,
  ...props
}: DaySelectorButtonProps) {
  const generatedId = React.useId();
  const descriptionId = `day-selector-desc-${dateStr}-${generatedId}`;
  const describedBy = ariaDescribedBy ? `${descriptionId} ${ariaDescribedBy}` : descriptionId;

  const dateObj = parseISO(dateStr);
  const dayShort = format(dateObj, 'EEE');
  const dayNum = variant === 'ledger' ? format(dateObj, 'dd') : format(dateObj, 'd');
  const month = format(dateObj, 'MMM');
  const fullDateDescription = formatFullDateDescription(dateStr);

  const variantClasses =
    variant === 'compact'
      ? `w-full min-h-[44px] px-1.5 py-1.5 rounded-[6px] flex flex-col items-center justify-center gap-0.5 transition-colors touch-manipulation ${
          isToday
            ? 'text-accent'
            : isSelected
              ? 'bg-subtle text-main'
              : 'text-sub hover:bg-subtle/60 hover:text-main'
        }`
      : `flex sm:flex-col justify-between sm:justify-center items-center w-full sm:w-20 md:w-24 min-h-[44px] px-3 py-2 sm:py-3 shrink-0 text-left sm:text-center border-b sm:border-b-0 sm:border-r border-subtle transition-colors ${
          isToday
            ? 'bg-accent text-(--accent-fg)'
            : isSelected
              ? 'bg-subtle text-main'
              : 'text-sub hover:bg-subtle/70 hover:text-main'
        }`;

  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => onSelect?.(dateStr)}
        aria-pressed={isSelected}
        aria-describedby={describedBy}
        className={`${variantClasses} ${className}`.trim()}
        {...props}
      >
        {variant === 'compact' ? (
          <>
            <span className="text-[11px] font-medium leading-none">{dayShort}</span>{' '}
            <span className="text-xs font-mono tabular-nums font-medium leading-none">
              {dayNum}
            </span>
            {isToday && (
              <>
                {' '}
                <span className="text-[10px] font-medium leading-none text-accent mt-0.5">
                  Today
                </span>
              </>
            )}
          </>
        ) : (
          <>
            <span className="flex sm:flex-col items-baseline sm:items-center gap-2 sm:gap-0.5">
              <span className="font-serif text-xl sm:text-2xl font-medium leading-none tabular-nums">
                {dayNum}
              </span>{' '}
              <span className="font-mono text-xs leading-none">{dayShort}</span>
            </span>{' '}
            <span className="flex items-center gap-1.5 sm:mt-1">
              <span className="font-mono text-[11px] opacity-85">{month}</span>
              {isToday && (
                <>
                  {' '}
                  <span className="rounded-[4px] bg-black/15 px-1.5 py-0.5 font-mono text-[10px] font-medium">
                    Today
                  </span>
                </>
              )}
            </span>
          </>
        )}
      </button>
      <span id={descriptionId} className="sr-only">
        {`Select ${fullDateDescription}`}
      </span>
    </>
  );
}
