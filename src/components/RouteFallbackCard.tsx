import React from 'react';
import Link from 'next/link';

interface RouteFallbackCardProps {
  eyebrow?: string;
  title: string;
  description: string;
  primaryAction?: {
    label: string;
    onClick?: () => void;
    href?: string;
  };
  secondaryAction?: {
    label: string;
    onClick?: () => void;
    href?: string;
  };
}

export function RouteFallbackCard({
  eyebrow,
  title,
  description,
  primaryAction,
  secondaryAction,
}: RouteFallbackCardProps) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-[100dvh] w-full bg-main text-main flex items-center justify-center px-4 py-12 sm:px-6"
    >
      <div
        role="alert"
        className="w-full max-w-[440px] bg-card border border-main rounded-[12px] p-6 sm:p-8"
      >
        <div className="flex items-center justify-between gap-3 pb-5 border-b border-subtle">
          <span className="font-serif text-xl font-semibold tracking-[-0.02em] leading-none text-main">
            Zenith
          </span>
          {eyebrow && <span className="font-mono text-xs tabular-nums text-muted">{eyebrow}</span>}
        </div>

        <header className="pt-6 pb-6">
          <h1 className="font-serif text-[1.75rem] leading-[1.2] tracking-[-0.02em] font-medium text-main">
            {title}
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-sub">{description}</p>
        </header>

        {(primaryAction || secondaryAction) && (
          <div className="flex flex-wrap items-center gap-3">
            {primaryAction &&
              (primaryAction.href ? (
                <Link href={primaryAction.href} className="btn-primary">
                  {primaryAction.label}
                </Link>
              ) : (
                <button type="button" onClick={primaryAction.onClick} className="btn-primary">
                  {primaryAction.label}
                </button>
              ))}

            {secondaryAction &&
              (secondaryAction.href ? (
                <Link href={secondaryAction.href} className="btn-secondary">
                  {secondaryAction.label}
                </Link>
              ) : (
                <button type="button" onClick={secondaryAction.onClick} className="btn-secondary">
                  {secondaryAction.label}
                </button>
              ))}
          </div>
        )}
      </div>
    </main>
  );
}
