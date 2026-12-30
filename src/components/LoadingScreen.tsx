'use client';

interface LoadingScreenProps {
  message?: string;
  statusText?: string;
}

export function LoadingScreen({ message = 'Loading your habits', statusText }: LoadingScreenProps) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-[100dvh] bg-main text-main flex flex-col items-center justify-center p-6"
    >
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center text-center gap-5 w-full max-w-xs"
      >
        <span className="font-serif text-2xl font-semibold tracking-[-0.02em] leading-none text-main">
          Zenith
        </span>

        <div className="w-full space-y-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-main truncate">{message}</span>
          </div>

          <div
            role="progressbar"
            aria-label={message}
            aria-valuemin={0}
            aria-valuemax={100}
            className="relative w-full h-1.5 overflow-hidden rounded-full bg-subtle"
          >
            <div
              className="h-full w-1/3 rounded-full animate-loading-bar"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          </div>

          <p className="text-xs text-muted text-left">{statusText || 'Preparing your workspace'}</p>
        </div>
      </div>
    </main>
  );
}
