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
        d="M8.5 22L16 10.5L23.5 22"
        fill="none"
        stroke="var(--accent-fg)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="6.5"
        y1="22"
        x2="25.5"
        y2="22"
        stroke="var(--accent-fg)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="16" cy="7.2" r="1.5" fill="var(--accent-fg)" />
    </svg>
  );
}
