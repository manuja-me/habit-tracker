import { subDays, parseISO, differenceInCalendarDays } from 'date-fns';
import type { Habit, HabitLog, HabitStats } from '../types';
import {
  getTodayDateString,
  getHabitCreatedDateString,
  isWeeklyQuotaHabit,
  getWeeklyTarget,
} from './date';
import { calculateHabitStats, normalizeStreakToDays } from './streaks';

/* ==========================================================================
   1. PRESTIGE TIERS & LEVEL FORMULA
   ========================================================================== */

export type PrestigeTierId =
  'novice' | 'consistent' | 'vanguard' | 'ironclad' | 'master' | 'titan' | 'pantheon';

export interface PrestigeTier {
  id: PrestigeTierId;
  name: string;
  minLevel: number;
  maxLevel: number;
  color: string;
  badge: string;
  title: string;
}

export const PRESTIGE_TIERS: PrestigeTier[] = [
  {
    id: 'novice',
    name: 'Novice',
    minLevel: 1,
    maxLevel: 4,
    color: '#94A3B8',
    badge: '⚪',
    title: 'The Initiate',
  },
  {
    id: 'consistent',
    name: 'Consistent',
    minLevel: 5,
    maxLevel: 9,
    color: '#38BDF8',
    badge: '🔷',
    title: 'The Resolute',
  },
  {
    id: 'vanguard',
    name: 'Vanguard',
    minLevel: 10,
    maxLevel: 19,
    color: '#22C55E',
    badge: '🛡️',
    title: 'The Frontline',
  },
  {
    id: 'ironclad',
    name: 'Ironclad',
    minLevel: 20,
    maxLevel: 34,
    color: '#EAB308',
    badge: '⚡',
    title: 'The Unyielding',
  },
  {
    id: 'master',
    name: 'Master',
    minLevel: 35,
    maxLevel: 49,
    color: '#F97316',
    badge: '⚔️',
    title: 'The Sovereign',
  },
  {
    id: 'titan',
    name: 'Titan',
    minLevel: 50,
    maxLevel: 74,
    color: '#FF3B30',
    badge: '🔥',
    title: 'The Colossus',
  },
  {
    id: 'pantheon',
    name: 'Pantheon',
    minLevel: 75,
    maxLevel: Infinity,
    color: '#A855F7',
    badge: '👑',
    title: 'The Immortal',
  },
];

/**
 * Calibrated cumulative XP formula:
 * XP_Required(L) = floor(65 * (L - 1)^1.75 + 85 * (L - 1))
 */
export function getXpRequiredForLevel(level: number): number {
  if (level <= 1) return 0;
  return Math.floor(65 * Math.pow(level - 1, 1.75) + 85 * (level - 1));
}

export function getTierForLevel(level: number): PrestigeTier {
  for (const tier of PRESTIGE_TIERS) {
    if (level >= tier.minLevel && level <= tier.maxLevel) {
      return tier;
    }
  }
  return PRESTIGE_TIERS[PRESTIGE_TIERS.length - 1];
}

export function calculateLevelFromXp(totalXp: number): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPercent: number;
  tier: PrestigeTier;
} {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 1;

  // Search forward for current level
  while (getXpRequiredForLevel(level + 1) <= safeXp) {
    level++;
    if (level >= 999) break; // safety bound
  }

  const baseForCurrent = getXpRequiredForLevel(level);
  const baseForNext = getXpRequiredForLevel(level + 1);
  const currentLevelXp = safeXp - baseForCurrent;
  const nextLevelXp = Math.max(1, baseForNext - baseForCurrent);
  const progressPercent = Math.min(
    100,
    Math.max(0, Math.floor((currentLevelXp / nextLevelXp) * 100))
  );
  const tier = getTierForLevel(level);

  return {
    level,
    currentLevelXp,
    nextLevelXp,
    progressPercent,
    tier,
  };
}

/* ==========================================================================
   2. 24-ACHIEVEMENT CODEX
   ========================================================================== */

export type AchievementCategory = 'flame' | 'forge' | 'stoic' | 'alchemist' | 'phoenix';

export interface Achievement {
  id: string;
  category: AchievementCategory;
  title: string;
  subtitle: string;
  description: string;
  iconName: string;
  color: string;
  unlocked: boolean;
  currentProgress: number;
  targetProgress: number;
  progressPercent: number;
}

interface AchievementDefinition {
  id: string;
  category: AchievementCategory;
  title: string;
  subtitle: string;
  description: string;
  iconName: string;
  color: string;
  target: number;
  evaluator: (ctx: AchievementContext) => number;
}

interface AchievementContext {
  bestStreak: number;
  totalCompletions: number;
  bestCleanStreak: number;
  distinctCategories: number;
  comebackCount: number;
}

const ACHIEVEMENT_DEFINITIONS: AchievementDefinition[] = [
  // 1. FLAME (11 Streak Milestones)
  {
    id: 'flame-3',
    category: 'flame',
    title: 'SPARK',
    subtitle: '3 Days Consecutive',
    description: 'Maintain an unbroken habit streak for 3 days.',
    iconName: 'Zap',
    color: '#38BDF8',
    target: 3,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-7',
    category: 'flame',
    title: 'IGNITION',
    subtitle: '1 Week Unbroken',
    description: 'Maintain an unbroken habit streak for 7 days.',
    iconName: 'Flame',
    color: '#F59E0B',
    target: 7,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-14',
    category: 'flame',
    title: 'MOMENTUM',
    subtitle: '2 Weeks Strong',
    description: 'Maintain an unbroken habit streak for 14 days.',
    iconName: 'TrendingUp',
    color: '#FF3B30',
    target: 14,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-21',
    category: 'flame',
    title: 'HABIT LOOP',
    subtitle: '21 Days Formed',
    description: 'Neurological habit formation window unlocked.',
    iconName: 'Activity',
    color: '#06B6D4',
    target: 21,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-30',
    category: 'flame',
    title: 'IRON WILL',
    subtitle: '1 Month Discipline',
    description: 'A full month of relentless consistency.',
    iconName: 'ShieldCheck',
    color: '#6366F1',
    target: 30,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-60',
    category: 'flame',
    title: 'DIAMOND',
    subtitle: '60 Days Automatic',
    description: 'Habits become an effortless subconscious routine.',
    iconName: 'Sparkles',
    color: '#8B5CF6',
    target: 60,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-100',
    category: 'flame',
    title: 'CENTURY',
    subtitle: '100 Days Triple Digits',
    description: 'Cross into the elite triple-digit streak realm.',
    iconName: 'Trophy',
    color: '#EC4899',
    target: 100,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-180',
    category: 'flame',
    title: 'HALF YEAR',
    subtitle: '6 Months Mastery',
    description: 'Half a year of unbroken daily discipline.',
    iconName: 'Star',
    color: '#F43F5E',
    target: 180,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-365',
    category: 'flame',
    title: 'LEGEND',
    subtitle: '1 Full Year Elite',
    description: '365 consecutive days. True mastery achieved.',
    iconName: 'Crown',
    color: '#EAB308',
    target: 365,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-500',
    category: 'flame',
    title: 'TITAN',
    subtitle: '500 Days Unstoppable',
    description: '500 days of absolute commitment and resilience.',
    iconName: 'Medal',
    color: '#F97316',
    target: 500,
    evaluator: (ctx) => ctx.bestStreak,
  },
  {
    id: 'flame-1000',
    category: 'flame',
    title: 'IMMORTAL',
    subtitle: '1,000 Days Pantheon',
    description: '1,000 days. Immortalized in habit tracking history.',
    iconName: 'Flame',
    color: '#FF3B30',
    target: 1000,
    evaluator: (ctx) => ctx.bestStreak,
  },

  // 2. FORGE (6 Volume Completions)
  {
    id: 'forge-50',
    category: 'forge',
    title: 'APPRENTICE',
    subtitle: '50 Check-Ins',
    description: 'Log 50 total habit completions across history.',
    iconName: 'CheckCircle2',
    color: '#38BDF8',
    target: 50,
    evaluator: (ctx) => ctx.totalCompletions,
  },
  {
    id: 'forge-100',
    category: 'forge',
    title: 'CENTURION',
    subtitle: '100 Check-Ins',
    description: 'Reach 100 total habit check-ins.',
    iconName: 'Award',
    color: '#22C55E',
    target: 100,
    evaluator: (ctx) => ctx.totalCompletions,
  },
  {
    id: 'forge-250',
    category: 'forge',
    title: 'BLACKSMITH',
    subtitle: '250 Check-Ins',
    description: 'Forge 250 habit completions into lasting discipline.',
    iconName: 'Shield',
    color: '#EAB308',
    target: 250,
    evaluator: (ctx) => ctx.totalCompletions,
  },
  {
    id: 'forge-500',
    category: 'forge',
    title: 'ARTISAN',
    subtitle: '500 Check-Ins',
    description: 'Accumulate 500 total check-in actions.',
    iconName: 'Zap',
    color: '#F97316',
    target: 500,
    evaluator: (ctx) => ctx.totalCompletions,
  },
  {
    id: 'forge-1000',
    category: 'forge',
    title: 'IRONMASTER',
    subtitle: '1,000 Check-Ins',
    description: 'Surpass 1,000 logged habit completions.',
    iconName: 'Trophy',
    color: '#FF3B30',
    target: 1000,
    evaluator: (ctx) => ctx.totalCompletions,
  },
  {
    id: 'forge-2500',
    category: 'forge',
    title: 'GRANDMASTER',
    subtitle: '2,500 Check-Ins',
    description: 'Surpass 2,500 lifetime habit completions.',
    iconName: 'Crown',
    color: '#A855F7',
    target: 2500,
    evaluator: (ctx) => ctx.totalCompletions,
  },

  // 3. STOIC (3 Clean / Quit Habit Milestones)
  {
    id: 'stoic-7',
    category: 'stoic',
    title: 'CLEAR MIND',
    subtitle: '7 Days Clean',
    description: 'Maintain 7 consecutive clean days on any quit habit.',
    iconName: 'ShieldCheck',
    color: '#38BDF8',
    target: 7,
    evaluator: (ctx) => ctx.bestCleanStreak,
  },
  {
    id: 'stoic-30',
    category: 'stoic',
    title: 'FORTITUDE',
    subtitle: '30 Days Clean',
    description: 'Maintain 30 consecutive clean days on any quit habit.',
    iconName: 'Shield',
    color: '#22C55E',
    target: 30,
    evaluator: (ctx) => ctx.bestCleanStreak,
  },
  {
    id: 'stoic-90',
    category: 'stoic',
    title: 'INDOMITABLE',
    subtitle: '90 Days Clean',
    description: 'Surpass 90 unbroken days free from an addiction/quit habit.',
    iconName: 'Crown',
    color: '#A855F7',
    target: 90,
    evaluator: (ctx) => ctx.bestCleanStreak,
  },

  // 4. ALCHEMIST (2 Diversity Milestones)
  {
    id: 'alchemist-3',
    category: 'alchemist',
    title: 'POLYMATH',
    subtitle: '3 Life Categories',
    description: 'Maintain active routines across 3 or more distinct categories.',
    iconName: 'Sparkles',
    color: '#06B6D4',
    target: 3,
    evaluator: (ctx) => ctx.distinctCategories,
  },
  {
    id: 'alchemist-5',
    category: 'alchemist',
    title: 'RENAISSANCE',
    subtitle: '5 Life Categories',
    description: 'Cultivate balance across 5 or more distinct life categories.',
    iconName: 'Star',
    color: '#A855F7',
    target: 5,
    evaluator: (ctx) => ctx.distinctCategories,
  },

  // 5. PHOENIX (2 Resilience & Comeback Milestones)
  {
    id: 'phoenix-1',
    category: 'phoenix',
    title: 'RISE AGAIN',
    subtitle: '1 Resilience Recovery',
    description: 'Bounce back and complete habits the day immediately following a missed day.',
    iconName: 'Flame',
    color: '#F97316',
    target: 1,
    evaluator: (ctx) => ctx.comebackCount,
  },
  {
    id: 'phoenix-5',
    category: 'phoenix',
    title: 'UNDYING',
    subtitle: '5 Resilience Recoveries',
    description: 'Prove relentless persistence with 5 successful post-miss recoveries.',
    iconName: 'Flame',
    color: '#FF3B30',
    target: 5,
    evaluator: (ctx) => ctx.comebackCount,
  },
];

export function calculateAchievements(context: AchievementContext): Achievement[] {
  return ACHIEVEMENT_DEFINITIONS.map((def) => {
    const rawProgress = def.evaluator(context);
    const currentProgress = Math.max(0, Math.floor(rawProgress));
    const unlocked = currentProgress >= def.target;
    const progressPercent = Math.min(100, Math.round((currentProgress / def.target) * 100));

    return {
      id: def.id,
      category: def.category,
      title: def.title,
      subtitle: def.subtitle,
      description: def.description,
      iconName: def.iconName,
      color: def.color,
      unlocked,
      currentProgress,
      targetProgress: def.target,
      progressPercent,
    };
  });
}

/* ==========================================================================
   3. DISCIPLINE RATING (0 - 1000, Grades D to SSS)
   ========================================================================== */

export type DisciplineGrade = 'SSS' | 'SS' | 'S' | 'A' | 'B' | 'C' | 'D';

export interface DisciplineRating {
  totalScore: number;
  grade: DisciplineGrade;
  consistency: number; // 0 - 400
  momentum: number; // 0 - 300
  resilience: number; // 0 - 150
  balance: number; // 0 - 150
}

export function calculateDisciplineRating({
  avg30DayRate,
  activeStreak,
  comebackCount,
  missedCount,
  distinctCategories,
  totalHabits,
}: {
  avg30DayRate: number;
  activeStreak: number;
  comebackCount: number;
  missedCount: number;
  distinctCategories: number;
  totalHabits: number;
}): DisciplineRating {
  if (totalHabits === 0) {
    return {
      totalScore: 0,
      grade: 'D',
      consistency: 0,
      momentum: 0,
      resilience: 0,
      balance: 0,
    };
  }

  // 1. Consistency: 0 - 400 pts based on 30-day adherence
  const consistency = Math.min(400, Math.max(0, Math.round((avg30DayRate / 100) * 400)));

  // 2. Momentum: 0 - 300 pts based on active streak relative to 30 days
  const momentum = Math.min(300, Math.max(0, Math.round((activeStreak / 30) * 300)));

  // 3. Resilience: 0 - 150 pts
  let resilience = 0;
  if (missedCount === 0 && avg30DayRate > 0) {
    resilience = 150; // Pristine record
  } else if (missedCount > 0) {
    const recoveryRatio = Math.min(1.0, comebackCount / Math.max(1, missedCount));
    resilience = Math.min(150, Math.max(30, Math.round(recoveryRatio * 150)));
  }

  // 4. Balance: 0 - 150 pts based on category diversity
  let balance = 0;
  if (distinctCategories >= 4) balance = 150;
  else if (distinctCategories === 3) balance = 135;
  else if (distinctCategories === 2) balance = 115;
  else if (distinctCategories === 1) balance = 90;

  const totalScore = Math.min(1000, Math.max(0, consistency + momentum + resilience + balance));

  let grade: DisciplineGrade = 'D';

  if (totalScore >= 950) {
    grade = 'SSS';
  } else if (totalScore >= 900) {
    grade = 'SS';
  } else if (totalScore >= 800) {
    grade = 'S';
  } else if (totalScore >= 700) {
    grade = 'A';
  } else if (totalScore >= 550) {
    grade = 'B';
  } else if (totalScore >= 400) {
    grade = 'C';
  } else {
    grade = 'D';
  }

  return {
    totalScore,
    grade,
    consistency,
    momentum,
    resilience,
    balance,
  };
}

/* ==========================================================================
   4. COMPLETE GAMIFICATION PROFILE & CHRONOLOGICAL FORWARD SWEEP
   ========================================================================== */

export interface GamificationProfile {
  totalXp: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPercent: number;
  tier: PrestigeTier;
  discipline: DisciplineRating;
  achievements: Achievement[];
  stats: {
    totalCompletions: number;
    bestStreak: number;
    activeStreak: number;
    avg30DayRate: number;
  };
}

interface ActiveHabitSweepMeta {
  createdStr: string;
  weekdayMask: number;
  isDont: boolean;
  isNumber: boolean;
  isWeeklyQuota: boolean;
  weeklyTarget: number;
  targetValue: number;
  baseXp: number;
}

const ALL_WEEKDAYS_MASK = 0b1111111;
const WEEKDAYS_MASK = (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 5);
const WEEKENDS_MASK = (1 << 0) | (1 << 6);

const TWO_DIGIT: readonly string[] = Array.from({ length: 100 }, (_, n) =>
  n < 10 ? `0${n}` : `${n}`
);

function formatCalendarDate(year: number, month: number, day: number): string {
  const yearStr = year >= 1000 ? `${year}` : String(year).padStart(4, '0');
  return `${yearStr}-${TWO_DIGIT[month]}-${TWO_DIGIT[day]}`;
}

function getDaysInMonth(year: number, month: number): number {
  switch (month) {
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
    default:
      return 31;
  }
}

function stepCalendarDateBack(
  year: number,
  month: number,
  day: number,
  daysBack: number
): { year: number; month: number; day: number } {
  let y = year;
  let m = month;
  let d = day - daysBack;
  while (d < 1) {
    m--;
    if (m < 1) {
      m = 12;
      y--;
    }
    d += getDaysInMonth(y, m);
  }
  return { year: y, month: m, day: d };
}

function fillWeekDates(
  mondayYear: number,
  mondayMonth: number,
  mondayDay: number,
  out: string[]
): void {
  let y = mondayYear;
  let m = mondayMonth;
  let d = mondayDay;
  let dim = getDaysInMonth(y, m);
  for (let i = 0; i < 7; i++) {
    out[i] = formatCalendarDate(y, m, d);
    d++;
    if (d > dim) {
      d = 1;
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
      dim = getDaysInMonth(y, m);
    }
  }
}

function buildWeekdayMask(habit: Habit): number {
  switch (habit.frequency) {
    case 'daily':
    case 'weekly':
      return ALL_WEEKDAYS_MASK;
    case 'weekdays':
      return WEEKDAYS_MASK;
    case 'weekends':
      return WEEKENDS_MASK;
    case 'custom': {
      const customDays = habit.custom_days;
      if (!customDays || customDays.length === 0) return ALL_WEEKDAYS_MASK;
      let mask = 0;
      for (let i = 0; i < customDays.length; i++) {
        const d = customDays[i];
        if (Number.isInteger(d) && d >= 0 && d <= 6) {
          mask |= 1 << d;
        }
      }
      return mask;
    }
    default:
      return ALL_WEEKDAYS_MASK;
  }
}

export function calculateGamificationProfile(
  habits: Habit[],
  logs: Record<string, HabitLog>,
  referenceDateStr: string = getTodayDateString(),
  precomputedStats?: Record<string, HabitStats>
): GamificationProfile {
  const todayStr = getTodayDateString();
  const sweepEndStr = referenceDateStr > todayStr ? referenceDateStr : todayStr;
  const sweepEndDate = parseISO(sweepEndStr);
  const isSweepEndValid = !isNaN(sweepEndDate.getTime());

  // 1. Calculate habit stats, baseline metrics, and precomputed sweep metadata in one pass
  let bestStreak = 0;
  let activeStreak = 0;
  let bestCleanStreak = 0;
  let activeRateSum = 0;
  let activeHabitCount = 0;
  let earliestDateStr = todayStr;

  const categoriesSet = new Set<string>();
  const activeHabitMeta: ActiveHabitSweepMeta[] = [];
  const activeHabitIndexById = new Map<string, number>();
  const weeklyQuotaHabitIndices: number[] = [];

  for (let i = 0; i < habits.length; i++) {
    const h = habits[i];
    const stats = precomputedStats?.[h.id] || calculateHabitStats(h, logs);

    const normalizedLongest = normalizeStreakToDays(h, stats.longestStreak);
    if (normalizedLongest > bestStreak) bestStreak = normalizedLongest;
    if (h.nature === 'dont' && normalizedLongest > bestCleanStreak) {
      bestCleanStreak = normalizedLongest;
    }

    const createdStr = getHabitCreatedDateString(h, todayStr);
    if (createdStr < earliestDateStr) earliestDateStr = createdStr;

    if (!h.archived) {
      const normalizedCurrent = normalizeStreakToDays(h, stats.currentStreak);
      if (normalizedCurrent > activeStreak) activeStreak = normalizedCurrent;
      activeRateSum += stats.completionRate30Days;
      categoriesSet.add(h.category);

      const isDont = h.nature === 'dont';
      const isNumber = h.type === 'number';
      const isWeeklyQuota = isWeeklyQuotaHabit(h);
      if (isWeeklyQuota) {
        weeklyQuotaHabitIndices.push(activeHabitCount);
      }
      activeHabitIndexById.set(h.id, activeHabitCount);
      activeHabitMeta.push({
        createdStr,
        weekdayMask: buildWeekdayMask(h),
        isDont,
        isNumber,
        isWeeklyQuota,
        weeklyTarget: isWeeklyQuota ? getWeeklyTarget(h) : 0,
        targetValue: h.target_value ?? 0,
        baseXp: isDont ? 20 : isNumber ? 25 : 15,
      });
      activeHabitCount++;
    }
  }

  const avg30DayRate = activeHabitCount > 0 ? Math.round(activeRateSum / activeHabitCount) : 0;
  const distinctCategories = categoriesSet.size;

  // 2. Single-pass log scan: count totalCompletions, find earliestDateStr, and bucket logs within the 730-day window (+6 days for Monday week alignment)
  let minSweepStartStr = '';
  if (isSweepEndValid) {
    const minSweepStartDate = subDays(sweepEndDate, 736);
    minSweepStartStr = formatCalendarDate(
      minSweepStartDate.getFullYear(),
      minSweepStartDate.getMonth() + 1,
      minSweepStartDate.getDate()
    );
  }

  let totalCompletions = 0;
  const logsByDate = new Map<string, Array<HabitLog | undefined>>();
  const shouldIndexLogs = isSweepEndValid && activeHabitCount > 0;
  let lastBucketDate = '';
  let lastBucket: Array<HabitLog | undefined> | undefined;

  for (const key in logs) {
    if (!Object.prototype.hasOwnProperty.call(logs, key)) continue;
    const l = logs[key];
    if (!l) continue;

    if (l.completed) totalCompletions++;

    const d = l.date;
    if (d) {
      if (d < earliestDateStr) earliestDateStr = d;

      if (shouldIndexLogs && d >= minSweepStartStr && d <= sweepEndStr) {
        const habitIdx = activeHabitIndexById.get(l.habit_id);
        if (habitIdx !== undefined) {
          if (d !== lastBucketDate) {
            lastBucketDate = d;
            lastBucket = logsByDate.get(d);
            if (!lastBucket) {
              lastBucket = new Array<HabitLog | undefined>(activeHabitCount);
              logsByDate.set(d, lastBucket);
            }
          }
          lastBucket![habitIdx] = l;
        }
      }
    }
  }

  // 3. Chronological Forward Sweep for Banked Monotonic XP & Comeback detection
  // Sweep through today so user account level, XP, and lifetime stats remain stable and monotonic
  // Calculate day difference capped at 730 days (2 years) for performance
  let daysToSweep = 0;
  try {
    daysToSweep = Math.min(
      730,
      Math.max(0, differenceInCalendarDays(sweepEndDate, parseISO(earliestDateStr)))
    );
  } catch {
    daysToSweep = 30;
  }

  let accumulatedXp = 0;
  let runningDailyStreak = 0;
  let comebackCount = 0;
  let missedCount = 0;
  let wasPreviousDayMissed = false;

  if (activeHabitCount > 0 && isSweepEndValid && daysToSweep >= 0) {
    const sweepStartDate = subDays(sweepEndDate, daysToSweep);
    let year = sweepStartDate.getFullYear();
    let month = sweepStartDate.getMonth() + 1;
    let day = sweepStartDate.getDate();
    let dayOfWeek = sweepStartDate.getDay();
    let daysInCurrentMonth = getDaysInMonth(year, month);
    const weekDates: string[] = ['', '', '', '', '', '', ''];
    const weeklyCompleted = new Int32Array(activeHabitCount);

    for (let step = 0; step <= daysToSweep; step++) {
      const dStr = formatCalendarDate(year, month, day);
      const dayBit = 1 << dayOfWeek;
      const isToday = dStr === todayStr;
      const isFutureDay = dStr > todayStr;
      const dayLogs = logsByDate.get(dStr);

      if (weeklyQuotaHabitIndices.length > 0) {
        if (step === 0 || dayOfWeek === 1) {
          const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
          const mon =
            daysFromMonday === 0
              ? { year, month, day }
              : stepCalendarDateBack(year, month, day, daysFromMonday);
          fillWeekDates(mon.year, mon.month, mon.day, weekDates);
          const effectiveToday = isFutureDay ? dStr : todayStr;
          for (let wi = 0; wi < weeklyQuotaHabitIndices.length; wi++) {
            const hIdx = weeklyQuotaHabitIndices[wi];
            const createdStr = activeHabitMeta[hIdx].createdStr;
            let count = 0;
            for (let wd = 0; wd < 7; wd++) {
              const wStr = weekDates[wd];
              if (wStr < createdStr || wStr > effectiveToday) continue;
              const wLogs = logsByDate.get(wStr);
              const wLog = wLogs !== undefined ? wLogs[hIdx] : undefined;
              if (wLog && wLog.status !== 'skipped' && wLog.completed) {
                count++;
              }
            }
            weeklyCompleted[hIdx] = count;
          }
        } else if (isFutureDay && dayLogs !== undefined) {
          for (let wi = 0; wi < weeklyQuotaHabitIndices.length; wi++) {
            const hIdx = weeklyQuotaHabitIndices[wi];
            if (dStr >= activeHabitMeta[hIdx].createdStr) {
              const wLog = dayLogs[hIdx];
              if (wLog && wLog.status !== 'skipped' && wLog.completed) {
                weeklyCompleted[hIdx]++;
              }
            }
          }
        }
      }

      // Active combo multiplier for this day based on active streak: starts at 1.0x, +0.1x per 7 days, max 2.0x
      const dayMultiplier = Math.min(2.0, 1.0 + Math.floor(runningDailyStreak / 7) * 0.1);

      let dueCount = 0;
      let dayCompletedCount = 0;
      let dayXp = 0;

      for (let hIdx = 0; hIdx < activeHabitCount; hIdx++) {
        const meta = activeHabitMeta[hIdx];
        // 1. not_due
        if ((meta.weekdayMask & dayBit) === 0 || dStr < meta.createdStr) {
          continue;
        }

        const log = dayLogs !== undefined ? dayLogs[hIdx] : undefined;

        // 2. skipped (neutral rest day — excluded from dueCount)
        if (!isFutureDay && log?.status === 'skipped') {
          continue;
        }

        // 3. completed
        let isSuccess = false;
        if (!isFutureDay) {
          if (meta.isDont) {
            if (meta.isNumber) {
              const val = log?.value ?? 0;
              isSuccess = val <= meta.targetValue && (log === undefined || log.completed !== false);
            } else {
              isSuccess = log === undefined ? true : Boolean(log.completed);
            }
          } else {
            isSuccess = Boolean(log?.completed);
          }
        }

        if (isSuccess) {
          dueCount++;
          dayCompletedCount++;
          dayXp += meta.baseXp * dayMultiplier;
          continue;
        }

        // 4. quota_satisfied (met weekly off-day — excluded from dueCount)
        if (meta.isWeeklyQuota && weeklyCompleted[hIdx] >= meta.weeklyTarget) {
          continue;
        }

        // 5. pending
        dueCount++;
        if (meta.isNumber && !meta.isDont) {
          // Proportional incremental steps for DO number habits
          if (log && log.value > 0 && meta.targetValue > 0) {
            const ratio = Math.min(0.99, Math.max(0, log.value / meta.targetValue));
            dayXp += Math.round(25 * ratio * dayMultiplier);
          }
        }
      }

      if (dueCount > 0) {
        if (dayCompletedCount === dueCount) {
          dayXp += 50 * dayMultiplier; // Perfect Day bonus
        }

        accumulatedXp += Math.round(dayXp);

        // Track daily streak & resilience
        if (dayCompletedCount > 0) {
          if (wasPreviousDayMissed) {
            comebackCount++;
            wasPreviousDayMissed = false;
          }
          runningDailyStreak++;
        } else if (!isToday) {
          // Past day with 0 completions is a missed day
          missedCount++;
          wasPreviousDayMissed = true;
          runningDailyStreak = 0;
        }
      }

      // Advance calendar date by 1 day
      day++;
      if (day > daysInCurrentMonth) {
        day = 1;
        month++;
        if (month > 12) {
          month = 1;
          year++;
        }
        daysInCurrentMonth = getDaysInMonth(year, month);
      }
      dayOfWeek = dayOfWeek === 6 ? 0 : dayOfWeek + 1;
    }
  }

  const effectiveActiveStreak = Math.max(activeStreak, runningDailyStreak);

  // 4. Calculate Level & Prestige Tier
  const levelInfo = calculateLevelFromXp(accumulatedXp);

  // 5. Calculate Discipline Rating
  const discipline = calculateDisciplineRating({
    avg30DayRate,
    activeStreak: effectiveActiveStreak,
    comebackCount,
    missedCount,
    distinctCategories,
    totalHabits: activeHabitCount,
  });

  // 6. Calculate 24-Achievement Codex
  const achievements = calculateAchievements({
    bestStreak,
    totalCompletions,
    bestCleanStreak,
    distinctCategories,
    comebackCount,
  });

  return {
    totalXp: accumulatedXp,
    level: levelInfo.level,
    currentLevelXp: levelInfo.currentLevelXp,
    nextLevelXp: levelInfo.nextLevelXp,
    progressPercent: levelInfo.progressPercent,
    tier: levelInfo.tier,
    discipline,
    achievements,
    stats: {
      totalCompletions,
      bestStreak,
      activeStreak: effectiveActiveStreak,
      avg30DayRate,
    },
  };
}
