import React from 'react';

interface ZenithLogoProps {
  className?: string;
  size?: number;
}

export function ZenithLogo({ className = 'w-6 h-6', size }: ZenithLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="32" height="32" rx="7" fill="var(--accent)" />
      <path
        d="M9 20.5a7 7 0 0 1 14 0"
        fill="none"
        stroke="var(--accent-fg)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="16" cy="11" r="1.5" fill="var(--accent-fg)" />
      <line
        x1="7"
        y1="20.5"
        x2="25"
        y2="20.5"
        stroke="var(--accent-fg)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
