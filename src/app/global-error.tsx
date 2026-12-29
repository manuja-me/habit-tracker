'use client';

import { useEffect } from 'react';
import { Newsreader, IBM_Plex_Sans } from 'next/font/google';
import './globals.css';

const newsreader = Newsreader({
  variable: '--font-newsreader',
  weight: ['500', '600'],
  subsets: ['latin'],
  display: 'swap',
});

const ibmPlexSans = IBM_Plex_Sans({
  variable: '--font-ibm-plex-sans',
  subsets: ['latin'],
  display: 'swap',
});

export default function GlobalError({
  error,
  retry,
  reset,
}: {
  error: unknown;
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Global route error:', error);
    try {
      const stored =
        window.localStorage.getItem('zenith_theme_v2') ||
        window.localStorage.getItem('zenith_theme_v1');
      let theme: 'light' | 'dark';
      if (stored === 'light' || stored === 'gruvbox-light') {
        theme = 'light';
      } else if (stored === 'dark' || stored === 'gruvbox-dark' || stored === 'oled') {
        theme = 'dark';
      } else {
        theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
      document.documentElement.setAttribute('data-theme', theme);
    } catch {
      // Ignore storage access errors and keep prefers-color-scheme defaults.
    }
  }, [error]);

  const handleRetry = () => {
    if (retry) {
      retry();
      return;
    }
    reset();
  };

  return (
    <html
      lang="en"
      className={`${newsreader.variable} ${ibmPlexSans.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <title>Something went wrong — Zenith</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body className="min-h-full flex flex-col bg-main text-main font-sans">
        <main className="min-h-[100dvh] w-full bg-main text-main flex items-center justify-center px-4 py-12 sm:px-6">
          <div
            role="alert"
            className="w-full max-w-[440px] bg-card border border-main rounded-[12px] p-6 sm:p-8"
          >
            <div className="flex items-center justify-between gap-3 pb-5 border-b border-subtle">
              <span className="font-serif text-xl font-semibold tracking-[-0.02em] leading-none text-main">
                Zenith
              </span>
              <span className="font-mono text-xs tabular-nums text-muted">Recovery</span>
            </div>

            <header className="pt-6 pb-6">
              <h1 className="font-serif text-[1.75rem] leading-[1.2] tracking-[-0.02em] font-medium text-main">
                Something went wrong
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-sub">
                Zenith hit an unexpected snag while rendering this page. Your habits are safe — try
                again or head back home.
              </p>
            </header>

            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={handleRetry} className="btn-primary">
                Try again
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" className="btn-secondary">
                Return home
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
