'use client';

import React from 'react';
import { Plus, Upload } from 'lucide-react';

export interface EmptyHabitsStateProps {
  title: string;
  description: string;
  onOpenAddModal?: (nature?: 'do' | 'dont') => void;
  onOpenImportModal?: () => void;
  headingLevel?: 'h1' | 'h2' | 'h3';
  className?: string;
}

export function EmptyHabitsState({
  title,
  description,
  onOpenAddModal,
  onOpenImportModal,
  headingLevel = 'h3',
  className = 'py-12 px-4 text-center max-w-md mx-auto',
}: EmptyHabitsStateProps) {
  const Heading = headingLevel;
  const headingClassName =
    headingLevel === 'h1' || headingLevel === 'h2'
      ? 'font-serif text-2xl font-medium tracking-[-0.02em] text-main'
      : 'font-serif text-xl font-medium text-main';

  return (
    <div className={className}>
      <Heading className={headingClassName}>{title}</Heading>
      <p className="text-sm text-sub mt-2 max-w-md mx-auto leading-relaxed">{description}</p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => onOpenAddModal?.('do')}
          className="btn-primary min-h-[44px]"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add habit</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenImportModal?.()}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-[8px] text-sm font-medium text-sub hover:text-main hover:bg-subtle underline underline-offset-4 decoration-(--border-main) hover:decoration-(--border-strong) transition-colors"
        >
          <Upload className="w-4 h-4" aria-hidden="true" />
          <span>Import data</span>
        </button>
      </div>
    </div>
  );
}
