'use client';

import type { AbsenceDetectionResult } from '../lib/utils/presence';
import { formatAbsenceBannerSummary } from '../lib/utils/absenceCatchUp';

interface AbsenceCatchUpBannerProps {
  absence: AbsenceDetectionResult;
  onReview: () => void;
  onDismiss: () => void;
}

export function AbsenceCatchUpBanner({ absence, onReview, onDismiss }: AbsenceCatchUpBannerProps) {
  const summary = formatAbsenceBannerSummary(absence);

  return (
    <section
      aria-label="Missed days catch-up"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-main bg-card px-4 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
        <p className="text-sm text-main tabular-nums">{summary}</p>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onReview}
          className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-control bg-main/60 px-3 text-xs font-medium text-accent transition-colors hover:border-strong hover:bg-subtle"
        >
          Review missed days
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="btn-ghost min-h-[44px] min-w-[44px] px-3 text-xs text-sub hover:text-main"
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}
