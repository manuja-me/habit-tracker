'use client';

import { useSyncExternalStore } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, subDays } from 'date-fns';
import { formatDate, formatDisplayDate, getTodayDateString, parseDate } from '../lib/utils/date';
import { Progress } from './ui/progress';

interface TodayHeaderProps {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  completedCount: number;
  totalCount: number;
}

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function TodayHeader({
  selectedDate,
  onSelectDate,
  completedCount,
  totalCount,
}: TodayHeaderProps) {
  const isHydrated = useIsHydrated();
  const todayStr = isHydrated ? getTodayDateString() : selectedDate;
  const isToday = selectedDate === todayStr;

  const handlePrevDay = () => {
    const d = parseDate(selectedDate);
    onSelectDate(formatDate(subDays(d, 1)));
  };

  const handleNextDay = () => {
    const d = parseDate(selectedDate);
    onSelectDate(formatDate(addDays(d, 1)));
  };

  return (
    <div className="pb-5 mb-6 border-b border-subtle flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-6">
      <div className="flex items-center justify-between sm:justify-start gap-2.5 min-w-0">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handlePrevDay}
            aria-label="Previous day"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] border border-main bg-card text-sub hover:text-main hover:bg-subtle transition-colors touch-manipulation"
          >
            <ChevronLeft className="w-5 h-5" aria-hidden="true" />
          </button>

          <h1 className="font-serif text-[26px] sm:text-[34px] font-medium tracking-[-0.02em] leading-[1.15] text-main truncate">
            {formatDisplayDate(selectedDate)}
          </h1>

          <button
            type="button"
            onClick={handleNextDay}
            aria-label="Next day"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] border border-main bg-card text-sub hover:text-main hover:bg-subtle transition-colors touch-manipulation"
          >
            <ChevronRight className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {!isToday && (
          <button
            type="button"
            onClick={() => onSelectDate(todayStr)}
            className="btn-secondary min-h-[44px] px-3 text-xs shrink-0 touch-manipulation"
          >
            Today
          </button>
        )}
      </div>

      <div className="w-full sm:w-64 space-y-1.5 shrink-0">
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="font-mono text-sub tabular-nums">
            {totalCount === 0
              ? 'No habits scheduled'
              : `${completedCount} of ${totalCount} completed`}
          </span>
        </div>

        <Progress
          value={completedCount}
          max={totalCount || 1}
          size="sm"
          indicatorColor="var(--positive)"
          showLabel={true}
          label="Daily completion progress"
        />
      </div>
    </div>
  );
}
