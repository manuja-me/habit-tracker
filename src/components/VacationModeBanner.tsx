'use client';

import React from 'react';
import { Luggage } from 'lucide-react';
import { PausePeriod } from '../lib/types';
import { formatPauseDateRange } from '../lib/utils/pause-periods';

interface VacationModeBannerProps {
  pausePeriod: PausePeriod;
  onEditDates?: () => void;
  onResumeEarly: () => void;
  compact?: boolean;
}

export function VacationModeBanner({
  pausePeriod,
  onEditDates,
  onResumeEarly,
  compact = false,
}: VacationModeBannerProps) {
  const dateRangeLabel = formatPauseDateRange(pausePeriod.start_date, pausePeriod.end_date);

  return (
    <section
      role="status"
      aria-live="polite"
      aria-label="Vacation mode active"
      className={`rounded-[12px] border border-dashed border-main bg-subtle/45 ${
        compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className="w-10 h-10 rounded-[10px] border border-main bg-card flex items-center justify-center text-sub shrink-0"
            aria-hidden="true"
          >
            <Luggage className="w-[18px] h-[18px]" />
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h2 className="text-[15px] font-sans font-medium text-main leading-snug">
                Vacation mode active
              </h2>
              <span className="font-mono text-xs tabular-nums text-sub">
                {dateRangeLabel}
                {pausePeriod.label ? ` · ${pausePeriod.label}` : ''}
              </span>
            </div>
            <p className="text-xs sm:text-[13px] text-sub leading-relaxed">
              All build and quit streaks are frozen. Daily reminders are muted.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
          {onEditDates && (
            <button
              type="button"
              onClick={onEditDates}
              className="btn-secondary min-h-[40px] px-3.5 text-xs whitespace-nowrap touch-manipulation"
            >
              Edit dates
            </button>
          )}
          <button
            type="button"
            onClick={onResumeEarly}
            className="min-h-[40px] px-4 rounded-[8px] bg-[var(--text-main)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 transition-opacity whitespace-nowrap touch-manipulation"
          >
            Resume early
          </button>
        </div>
      </div>
    </section>
  );
}
