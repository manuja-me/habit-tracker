import { redirect } from 'next/navigation';
import { loadInitialHabitData } from '@/lib/server/habit-data';
import { HabitTrackerClient } from '@/components/HabitTrackerClient';
import type { ActiveTab } from '@/components/ViewTabs';

const VALID_TABS: readonly ActiveTab[] = [
  'today',
  'week',
  'planner',
  'projects',
  'heatmap',
  'analytics',
];

function parseValidTab(raw: string | string[] | undefined): ActiveTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value === 'string' && (VALID_TABS as readonly string[]).includes(value)) {
    return value as ActiveTab;
  }
  return 'today';
}

export default async function HabitTrackerPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [resolvedParams, data] = await Promise.all([searchParams, loadInitialHabitData()]);

  if (!data.user) {
    redirect('/login');
  }

  const initialTab = parseValidTab(resolvedParams.tab);

  return (
    <HabitTrackerClient
      initialData={{
        user: data.user,
        habits: data.habits,
        logs: data.logs,
        dayNotes: data.dayNotes,
        pausePeriods: data.pausePeriods,
        lastActiveAt: data.lastActiveAt,
        isConfigured: data.isConfigured,
        syncedAt: data.syncedAt,
        windowStartDate: data.windowStartDate,
        loadError: data.loadError,
        initialTab,
        initialDate: data.initialDate,
      }}
    />
  );
}
