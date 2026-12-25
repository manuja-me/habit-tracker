'use client';

import React from 'react';
import { GithubIcon } from './ui/GithubIcon';

interface AppFooterProps {
  onOpenShortcutsModal: () => void;
}

export function AppFooter({ onOpenShortcutsModal }: AppFooterProps) {
  return (
    <footer className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-8 mt-10 border-t border-subtle flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-muted">
      <div className="flex items-center gap-2">
        <span className="font-serif text-main font-medium">Zenith</span>
        <span aria-hidden="true" className="text-border-strong">
          /
        </span>
        <span className="text-xs text-muted">Daily habit ledger</span>
      </div>
      <div className="flex items-center gap-1 sm:gap-3">
        <button
          type="button"
          onClick={onOpenShortcutsModal}
          className="inline-flex items-center min-h-[44px] sm:min-h-[36px] px-2.5 rounded-[8px] text-xs font-medium text-sub hover:text-main hover:bg-subtle transition-colors"
        >
          Shortcuts
        </button>
        <a
          href="https://github.com/manuja-me/habit-tracker"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-2.5 rounded-[8px] text-xs font-medium text-sub hover:text-main hover:bg-subtle transition-colors"
        >
          <GithubIcon className="w-3.5 h-3.5" aria-hidden="true" />
          <span>GitHub</span>
        </a>
      </div>
    </footer>
  );
}
