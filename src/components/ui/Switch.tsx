'use client';

import * as React from 'react';

export interface SwitchProps extends Omit<
  React.ComponentProps<'button'>,
  'type' | 'role' | 'aria-checked' | 'aria-pressed' | 'onChange' | 'onClick'
> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  checkedLabel?: string;
  uncheckedLabel?: string;
  showStateLabel?: boolean;
}

export function Switch({
  checked,
  onCheckedChange,
  checkedLabel = 'On',
  uncheckedLabel = 'Off',
  showStateLabel = true,
  className = '',
  disabled = false,
  ref,
  ...props
}: SwitchProps) {
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-2 rounded-[8px] px-1.5 transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50 ${className}`.trim()}
      {...props}
    >
      {showStateLabel ? (
        <span aria-hidden="true" className="text-xs font-medium text-sub">
          {checked ? checkedLabel : uncheckedLabel}
        </span>
      ) : null}
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked ? 'border-accent bg-accent' : 'border-strong bg-subtle'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-[var(--bg-card)] shadow-sm transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-1'
          }`}
        />
      </span>
    </button>
  );
}
