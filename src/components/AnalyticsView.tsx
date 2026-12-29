'use client';

import { useEffect, useMemo, useState } from 'react';
import { format, getDay, subDays } from 'date-fns';
import { Award, Check, ChevronRight, Flame, Lock } from 'lucide-react';
import { loadHistoricalLogs, shallowEqual, useHabitStoreSelector } from '../lib/store';
import { Habit, HabitLog, HabitStats } from '../lib/types';
import {
  getTodayDateString,
  hasHabitsOlderThanRecentWindow,
  isHabitDueOnDate,
  isWeeklyQuotaHabit,
} from '../lib/utils/date';
import {
  AchievementCategory,
  calculateGamificationProfile,
  GamificationProfile,
} from '../lib/utils/gamification';
import { getHabitIcon } from '../lib/utils/icons';
import { calculateHabitStats, isDaySkipped, isDaySuccessful } from '../lib/utils/streaks';
import { HistoryLoadErrorBanner } from './HistoryLoadErrorBanner';
import { Progress } from './ui/progress';
import { EmptyHabitsState } from './EmptyHabitsState';

interface AnalyticsViewProps {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  profile?: GamificationProfile;
  statsMap?: Record<string, HabitStats>;
  onOpenAddModal?: (nature?: 'do' | 'dont') => void;
  onOpenImportModal?: () => void;
  onInspectHabit?: (habit: Habit) => void;
}

const CATEGORY_LABELS: Record<'all' | AchievementCategory, string> = {
  all: 'All',
  flame: 'Streaks',
  forge: 'Volume',
  stoic: 'Discipline',
  alchemist: 'Variety',
  phoenix: 'Recovery',
};

const CATEGORY_ORDER: Array<'all' | AchievementCategory> = [
  'all',
  'flame',
  'forge',
  'stoic',
  'alchemist',
  'phoenix',
];

function getMilestoneIcon(category: AchievementCategory) {
  switch (category) {
    case 'flame':
      return Flame;
    case 'forge':
    case 'stoic':
    case 'alchemist':
    case 'phoenix':
    default:
      return Award;
  }
}

export function AnalyticsView({
  habits,
  logs,
  profile: propProfile,
  statsMap,
  onOpenAddModal,
  onOpenImportModal,
  onInspectHabit,
}: AnalyticsViewProps) {
  const { isLoadingHistory, isHistoryLoaded, historyError, hasCloudUser } = useHabitStoreSelector(
    (state) => ({
      isLoadingHistory: state.isLoadingHistory,
      isHistoryLoaded: state.isHistoryLoaded,
      historyError: state.historyError,
      hasCloudUser: Boolean(state.currentUser) && state.isCloudReady,
    }),
    shallowEqual
  );
  const [milestoneFilter, setMilestoneFilter] = useState<'all' | AchievementCategory>('all');

  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);
  const hasOlderHabits = useMemo(
    () => hasHabitsOlderThanRecentWindow(activeHabits),
    [activeHabits]
  );
  const showHistoryLoading =
    hasOlderHabits && !isHistoryLoaded && !historyError && (isLoadingHistory || hasCloudUser);
  const isLimitedTo60Days = Boolean(historyError) && !isHistoryLoaded;

  useEffect(() => {
    if (hasOlderHabits) {
      void loadHistoricalLogs();
    }
  }, [hasOlderHabits]);

  const todayStr = getTodayDateString();
  const profile = useMemo(
    () => propProfile || calculateGamificationProfile(habits, logs, todayStr, statsMap),
    [propProfile, habits, logs, todayStr, statsMap]
  );

  const statsList = useMemo(
    () =>
      activeHabits
        .map((habit) => ({
          habit,
          stats: statsMap?.[habit.id] ?? calculateHabitStats(habit, logs),
        }))
        .sort((a, b) => b.stats.completionRate30Days - a.stats.completionRate30Days),
    [activeHabits, logs, statsMap]
  );

  const activeStreaks = useMemo(
    () =>
      statsList
        .filter((item) => item.stats.currentStreak > 0)
        .sort((a, b) => b.stats.currentStreak - a.stats.currentStreak),
    [statsList]
  );

  const avg30DayRate = profile.stats.avg30DayRate;
  const bestStreak = profile.stats.bestStreak;
  const hasDontHabits = useMemo(
    () => activeHabits.some((h) => h.nature === 'dont'),
    [activeHabits]
  );
  const { buildCheckIns, cleanCheckIns, totalCheckIns } = useMemo(() => {
    let build = 0;
    let clean = 0;
    for (const { habit, stats } of statsList) {
      if (habit.nature === 'dont') {
        clean += stats.totalCompletions;
      } else {
        build += stats.totalCompletions;
      }
    }
    return {
      buildCheckIns: build,
      cleanCheckIns: clean,
      totalCheckIns: build + clean,
    };
  }, [statsList]);

  const dayOfWeekPerformance = useMemo(() => {
    const dayCounts = [0, 0, 0, 0, 0, 0, 0];
    const dayTotals = [0, 0, 0, 0, 0, 0, 0];
    const today = new Date();
    const todayIdx = getDay(today);

    for (let i = 0; i < 90; i++) {
      const d = subDays(today, i);
      const dStr = format(d, 'yyyy-MM-dd');
      const dayIdx = getDay(d);

      activeHabits.forEach((h) => {
        if (isHabitDueOnDate(h, dStr) && !isDaySkipped(h, dStr, logs, todayStr)) {
          dayTotals[dayIdx]++;
          if (isDaySuccessful(h, dStr, logs, todayStr)) {
            dayCounts[dayIdx]++;
          }
        }
      });
    }

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return dayNames.map((name, idx) => ({
      day: name,
      rate: dayTotals[idx] > 0 ? Math.round((dayCounts[idx] / dayTotals[idx]) * 100) : 0,
      dueCount: dayTotals[idx],
      doneCount: dayCounts[idx],
      isToday: idx === todayIdx,
    }));
  }, [activeHabits, logs, todayStr]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: profile.achievements.length };
    profile.achievements.forEach((ach) => {
      counts[ach.category] = (counts[ach.category] || 0) + 1;
    });
    return counts;
  }, [profile.achievements]);

  const filteredMilestones = useMemo(() => {
    if (milestoneFilter === 'all') return profile.achievements;
    return profile.achievements.filter((a) => a.category === milestoneFilter);
  }, [profile.achievements, milestoneFilter]);

  const unlockedCount = useMemo(
    () => profile.achievements.filter((a) => a.unlocked).length,
    [profile.achievements]
  );

  if (activeHabits.length === 0) {
    return (
      <section className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6">
        <div className="bg-card border border-main rounded-[12px] py-14 px-6 text-center">
          <EmptyHabitsState
            headingLevel="h2"
            title="No habit data yet"
            description="Add a habit or import existing data to start logging. Consistency, streaks, and milestones are calculated strictly from your recorded logs."
            onOpenAddModal={onOpenAddModal}
            onOpenImportModal={onOpenImportModal}
            className="max-w-md mx-auto text-center"
          />
        </div>
      </section>
    );
  }

  return (
    <div className="w-full max-w-4xl xl:max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
      <section
        aria-labelledby="consistency-heading"
        className="bg-card border border-main rounded-[12px] p-4 sm:p-6 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-4 border-b border-subtle">
          <div>
            <h2
              id="consistency-heading"
              className="font-serif text-2xl sm:text-[26px] font-medium tracking-[-0.02em] leading-[1.2] text-main"
            >
              30-day consistency
            </h2>
            <p className="text-sm text-sub mt-1">
              {totalCheckIns === 0
                ? 'No completions logged yet. Figures update as soon as you check off a habit.'
                : `Computed from ${activeHabits.length} active ${activeHabits.length === 1 ? 'habit' : 'habits'} over your recorded history.`}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted">
            Level {profile.level} {profile.tier.name}
          </span>
        </div>

        {historyError && (
          <HistoryLoadErrorBanner
            message={historyError}
            isRetrying={isLoadingHistory}
            onRetry={() => void loadHistoricalLogs()}
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-subtle">
          <div className="py-3 sm:py-1 sm:pr-6">
            <div className="text-xs text-muted">30-day rate</div>
            <div className="mt-1.5 flex items-baseline gap-1 font-serif text-4xl font-medium tracking-[-0.02em] text-main tabular-nums">
              <span>{avg30DayRate}</span>
              <span className="text-xl text-positive">%</span>
            </div>
          </div>

          <div className="py-3 sm:py-1 sm:px-6">
            <div className="text-xs text-muted">Longest streak</div>
            {showHistoryLoading ? (
              <div
                role="status"
                aria-label="Loading longest streak"
                className="mt-1.5 flex items-center h-10"
              >
                <div className="h-8 w-24 rounded-[6px] bg-subtle animate-pulse" />
              </div>
            ) : (
              <>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="font-serif text-4xl font-medium tracking-[-0.02em] text-main tabular-nums">
                    {bestStreak}
                  </span>
                  <span className="text-sm text-sub">{bestStreak === 1 ? 'day' : 'days'}</span>
                </div>
                {isLimitedTo60Days && (
                  <div className="mt-1 text-xs text-muted">Last 60 days only</div>
                )}
              </>
            )}
          </div>

          <div className="py-3 sm:py-1 sm:pl-6">
            <div className="text-xs text-muted">Total check-ins</div>
            {showHistoryLoading ? (
              <div role="status" aria-label="Loading total check-ins" className="mt-1.5">
                <div className="flex items-center h-10">
                  <div className="h-8 w-28 rounded-[6px] bg-subtle animate-pulse" />
                </div>
                {hasDontHabits && (
                  <div className="mt-1 h-4 w-32 rounded-[4px] bg-subtle/70 animate-pulse" />
                )}
              </div>
            ) : (
              <>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="font-serif text-4xl font-medium tracking-[-0.02em] text-main tabular-nums">
                    {totalCheckIns.toLocaleString()}
                  </span>
                  <span className="text-sm text-sub">{hasDontHabits ? 'total' : 'logged'}</span>
                </div>
                {hasDontHabits && (
                  <div className="mt-1 text-xs font-mono tabular-nums text-muted">
                    {buildCheckIns.toLocaleString()} build · {cleanCheckIns.toLocaleString()} clean
                  </div>
                )}
                {isLimitedTo60Days && (
                  <div className="mt-1 text-xs text-muted">Last 60 days only</div>
                )}
              </>
            )}
          </div>
        </div>

        <div className="pt-5 border-t border-subtle space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
            <h3 className="text-sm font-medium text-main">
              Completion rate by weekday ({isLimitedTo60Days ? 'last 60 days' : '90 days'})
            </h3>
            <span className="text-xs text-muted">Terracotta marks today</span>
          </div>

          {showHistoryLoading ? (
            <div
              className="grid grid-cols-7 gap-2 sm:gap-4 pt-2"
              role="status"
              aria-label="Loading 90-day completion rate by day of week"
            >
              {dayOfWeekPerformance.map((item) => (
                <div key={item.day} className="flex flex-col items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="block h-4 w-8 rounded-[4px] bg-subtle animate-pulse"
                  />
                  <div
                    aria-hidden="true"
                    className="w-full max-w-[36px] h-28 rounded-[6px] bg-subtle animate-pulse"
                  />
                  <div className="text-center leading-tight">
                    <span
                      className={`block text-xs font-medium ${
                        item.isToday ? 'text-accent' : 'text-main'
                      }`}
                    >
                      {item.day}
                    </span>
                    {item.isToday && <span className="block text-[10px] text-accent">Today</span>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div
              className="grid grid-cols-7 gap-2 sm:gap-4 pt-2"
              role="list"
              aria-label="90-day completion rate by day of week"
            >
              {dayOfWeekPerformance.map((item) => (
                <div
                  key={item.day}
                  role="listitem"
                  aria-label={`${item.day}${item.isToday ? ' (today)' : ''}: ${item.rate}% (${item.doneCount} of ${item.dueCount})`}
                  className="flex flex-col items-center gap-2"
                >
                  <span className="text-xs font-mono tabular-nums text-sub">{item.rate}%</span>
                  <div className="relative w-full max-w-[36px] h-28 rounded-[6px] bg-subtle overflow-hidden flex items-end">
                    <div
                      className="w-full rounded-[6px] transition-transform duration-200 ease-out origin-bottom"
                      style={{
                        height: `${item.rate > 0 ? Math.max(4, item.rate) : 0}%`,
                        backgroundColor: item.isToday ? 'var(--accent)' : 'var(--positive)',
                      }}
                    />
                  </div>
                  <div className="text-center leading-tight">
                    <span
                      className={`block text-xs font-medium ${
                        item.isToday ? 'text-accent' : 'text-main'
                      }`}
                    >
                      {item.day}
                    </span>
                    {item.isToday && <span className="block text-[10px] text-accent">Today</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section
          aria-labelledby="streaks-heading"
          className="bg-card border border-main rounded-[12px] p-4 sm:p-6 flex flex-col"
        >
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-subtle">
            <h2
              id="streaks-heading"
              className="font-serif text-xl sm:text-2xl font-medium tracking-[-0.02em] text-main"
            >
              Current streaks
            </h2>
            <span className="text-xs font-mono tabular-nums text-muted">
              {activeStreaks.length} active
            </span>
          </div>

          {activeStreaks.length === 0 ? (
            <p className="py-8 text-sm text-sub">
              No active streaks right now. Check off a due habit today to start one.
            </p>
          ) : (
            <ul className="divide-y divide-subtle">
              {activeStreaks.map(({ habit, stats }) => {
                const IconComp = getHabitIcon(habit.icon);
                const isWeekly = isWeeklyQuotaHabit(habit);
                const unitSingular = isWeekly ? 'week' : 'day';
                const unitPlural = isWeekly ? 'weeks' : 'days';
                const rowContent = (
                  <>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 ${
                          habit.nature === 'dont'
                            ? 'bg-destructive-soft text-destructive'
                            : 'bg-subtle text-sub'
                        }`}
                        aria-hidden="true"
                      >
                        <IconComp className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 text-left">
                        <div className="text-sm font-medium text-main truncate">{habit.title}</div>
                        <div className="text-xs text-muted font-mono tabular-nums">
                          Best: {stats.longestStreak}{' '}
                          {stats.longestStreak === 1 ? unitSingular : unitPlural}
                        </div>
                      </div>
                    </div>

                    <div className="inline-flex items-center gap-1.5 text-sm font-mono tabular-nums font-medium text-accent shrink-0">
                      <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {stats.currentStreak}{' '}
                        {stats.currentStreak === 1 ? unitSingular : unitPlural}
                      </span>
                      {onInspectHabit && (
                        <ChevronRight className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                      )}
                    </div>
                  </>
                );

                return (
                  <li key={habit.id} className="py-1.5">
                    {onInspectHabit ? (
                      <button
                        type="button"
                        onClick={() => onInspectHabit(habit)}
                        aria-label={`Inspect ${habit.title} details`}
                        className="w-full py-2 px-2 -mx-2 rounded-[8px] flex items-center justify-between gap-3 hover:bg-subtle/50 transition-colors text-left"
                      >
                        {rowContent}
                      </button>
                    ) : (
                      <div className="py-2 flex items-center justify-between gap-3">
                        {rowContent}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-auto pt-4 border-t border-subtle space-y-2">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-sub">
                Discipline index:{' '}
                <span className="text-main font-medium">Grade {profile.discipline.grade}</span>
              </span>
              <span className="font-mono tabular-nums text-muted">
                {profile.discipline.totalScore} / 1,000 pts
              </span>
            </div>
            <Progress
              value={profile.discipline.totalScore}
              max={1000}
              size="sm"
              label="Discipline index score"
              indicatorColor="var(--accent)"
            />
          </div>
        </section>

        <section
          aria-labelledby="by-habit-heading"
          className="bg-card border border-main rounded-[12px] p-4 sm:p-6"
        >
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-subtle">
            <h2
              id="by-habit-heading"
              className="font-serif text-xl sm:text-2xl font-medium tracking-[-0.02em] text-main"
            >
              By habit
            </h2>
            <span className="text-xs font-mono tabular-nums text-muted">Strength · 30d rate</span>
          </div>

          <ul className="divide-y divide-subtle">
            {statsList.map(({ habit, stats }) => {
              const IconComp = getHabitIcon(habit.icon);
              const isHigh = stats.completionRate30Days >= 50;

              const rowBody = (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 ${
                          habit.nature === 'dont'
                            ? 'bg-destructive-soft text-destructive'
                            : 'bg-subtle text-sub'
                        }`}
                        aria-hidden="true"
                      >
                        <IconComp className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-sm font-medium text-main truncate">{habit.title}</span>
                    </div>

                    <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums shrink-0">
                      <span className="hidden sm:inline text-muted">
                        {stats.totalCompletions} {habit.nature === 'dont' ? 'clean' : 'logged'}
                      </span>
                      <span
                        className="text-positive font-medium"
                        title="Exponentially weighted habit strength"
                      >
                        {stats.habitStrength}% str
                      </span>
                      <span className={`font-medium ${isHigh ? 'text-sub' : 'text-accent'}`}>
                        {stats.completionRate30Days}%
                      </span>
                      {onInspectHabit && (
                        <ChevronRight className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                      )}
                    </div>
                  </div>

                  <Progress
                    value={stats.completionRate30Days}
                    max={100}
                    size="sm"
                    label={`${habit.title} 30-day completion rate`}
                    indicatorColor={isHigh ? 'var(--positive)' : 'var(--accent)'}
                  />
                </>
              );

              return (
                <li key={habit.id} className="py-1.5">
                  {onInspectHabit ? (
                    <button
                      type="button"
                      onClick={() => onInspectHabit(habit)}
                      aria-label={`Inspect ${habit.title} details`}
                      className="w-full py-2 px-2 -mx-2 rounded-[8px] space-y-2 hover:bg-subtle/50 transition-colors text-left"
                    >
                      {rowBody}
                    </button>
                  ) : (
                    <div className="py-2 space-y-2">{rowBody}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section
        aria-labelledby="milestones-heading"
        className="bg-card border border-main rounded-[12px] p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-3 border-b border-subtle">
          <div>
            <h2
              id="milestones-heading"
              className="font-serif text-xl sm:text-2xl font-medium tracking-[-0.02em] text-main"
            >
              Milestones
            </h2>
            <p className="text-xs text-sub mt-1 font-mono tabular-nums">
              {profile.currentLevelXp.toLocaleString()} / {profile.nextLevelXp.toLocaleString()} XP
              toward level {profile.level + 1}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted">
            {unlockedCount} of {profile.achievements.length} unlocked
          </span>
        </div>

        <Progress
          value={profile.currentLevelXp}
          max={profile.nextLevelXp}
          size="sm"
          label={`XP for level ${profile.level + 1}`}
          indicatorColor="var(--positive)"
        />

        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
          role="group"
          aria-label="Filter milestones by category"
        >
          {CATEGORY_ORDER.filter((cat) => (categoryCounts[cat] || 0) > 0).map((cat) => {
            const active = milestoneFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setMilestoneFilter(cat)}
                aria-pressed={active}
                className={`min-h-[36px] px-3 rounded-[8px] text-xs font-medium whitespace-nowrap transition-colors border touch-manipulation ${
                  active
                    ? 'bg-accent text-(--accent-fg) border-(--accent)'
                    : 'bg-input text-sub border-control hover:border-strong hover:text-main'
                }`}
              >
                {CATEGORY_LABELS[cat]}{' '}
                <span className="font-mono tabular-nums opacity-80">({categoryCounts[cat]})</span>
              </button>
            );
          })}
        </div>

        <div className="divide-y divide-subtle border-t border-subtle">
          {filteredMilestones.map((ach) => {
            const IconComp = getMilestoneIcon(ach.category);

            return (
              <div
                key={ach.id}
                className="py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
              >
                <div className="sm:col-span-6 flex items-start gap-3 min-w-0">
                  <span
                    className={`w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 ${
                      ach.unlocked ? 'bg-positive-soft text-positive' : 'bg-subtle text-muted'
                    }`}
                    aria-hidden="true"
                  >
                    {ach.unlocked ? (
                      <Check className="w-4 h-4" strokeWidth={2.25} />
                    ) : (
                      <IconComp className="w-4 h-4" strokeWidth={1.75} />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-main">{ach.title}</span>
                      <span className="text-xs text-muted">{ach.subtitle}</span>
                    </div>
                    <p className="text-xs text-sub mt-0.5 leading-snug">{ach.description}</p>
                  </div>
                </div>

                <div className="sm:col-span-4">
                  <Progress
                    value={ach.progressPercent}
                    max={100}
                    size="sm"
                    label={`${ach.title} progress`}
                    indicatorColor={ach.unlocked ? 'var(--positive)' : 'var(--accent)'}
                  />
                </div>

                <div className="sm:col-span-2 flex sm:justify-end">
                  {ach.unlocked ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-positive">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      Unlocked
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-muted">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      {ach.currentProgress} / {ach.targetProgress}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
