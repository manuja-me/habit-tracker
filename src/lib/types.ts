export type HabitCategory =
  'productivity' | 'health' | 'fitness' | 'mindfulness' | 'learning' | 'finance' | 'lifestyle';

export type HabitFrequency = 'daily' | 'weekdays' | 'weekends' | 'custom' | 'weekly';

export type HabitType = 'boolean' | 'number';

export type HabitNature = 'do' | 'dont';

export type HabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';

export interface WeaningConfig {
  enabled: boolean;
  protocol: 'exponential' | 'linear' | 'rapid' | 'custom' | 'none';
  customIntervals?: number[];
}

export interface Habit {
  id: string;
  title: string;
  description?: string;
  category: HabitCategory;
  time_of_day?: HabitTimeOfDay;
  color: string;
  icon: string;
  type: HabitType;
  nature?: HabitNature; // 'do' for build habits, 'dont' for quit/addiction habits
  weaning?: WeaningConfig; // addiction tapering / spaced interval configuration
  replacement_habit_id?: string; // CBT habit reversal: linked positive routine
  target_value: number;
  target_unit?: string;
  frequency: HabitFrequency;
  custom_days?: number[]; // [0, 1, 2, 3, 4, 5, 6] where 0=Sun, 1=Mon...
  weekly_target?: number; // 1..7 completions per Monday-to-Sunday week (for frequency === 'weekly')
  archived: boolean;
  order: number;
  created_at: string;
  updated_at?: string;
}

export type HabitLogStatus = 'completed' | 'incomplete' | 'skipped';

export interface HabitLog {
  id: string;
  habit_id: string;
  date: string; // YYYY-MM-DD format
  completed: boolean;
  value: number;
  status?: HabitLogStatus;
  note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HabitStats {
  currentStreak: number;
  longestStreak: number;
  totalCompletions: number;
  completionRate30Days: number;
  habitStrength: number;
  isCompletedToday: boolean;
  todayValue: number;
}

export interface StatsCalendarDay {
  date: string;
  dayOfWeek: number;
}

export interface StatsCalendarWindow {
  todayStr: string;
  referenceDate: Date;
  days: StatsCalendarDay[];
  weeks: string[][];
  currentWeekStartStr: string;
}

export interface HeatmapCalendarDay {
  date: string;
  dayOfWeek: number;
  displayDate: string;
}

export interface HeatmapDay {
  date: string;
  displayDate: string;
  count: number;
  total: number;
  skippedCount: number;
  level: 0 | 1 | 2 | 3 | 4;
  completedHabits: string[];
}

export interface PausePeriod {
  id: string;
  start_date: string; // YYYY-MM-DD (inclusive)
  end_date: string; // YYYY-MM-DD (inclusive, start_date <= end_date)
  label?: string; // Optional short label, e.g. "Holiday travel"
}

export type ProjectStatus = 'active' | 'planned';

export type ProjectGroupKind = 'org' | 'person';

export interface ProjectGroup {
  id: string;
  name: string;
  kind: ProjectGroupKind;
  color?: string; // Optional hex color code for the organization or person
}

export interface ProjectTask {
  id: string;
  title: string;
  done: boolean;
}

export interface Project {
  id: string;
  title: string;
  notes: string;
  status: ProjectStatus;
  group_id: string | null; // owning org / person; null = Unassigned
  tasks: ProjectTask[];
  order: number;
  created_at: string;
}

export type ActionErrorKind = 'retryable' | 'permanent' | 'auth';
