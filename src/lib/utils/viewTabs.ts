export type ActiveTab = 'today' | 'week' | 'planner' | 'projects' | 'heatmap' | 'analytics';

export const PRIMARY_VIEW_TAB_IDS: readonly ActiveTab[] = ['today', 'week', 'planner', 'projects'];

export const SECONDARY_VIEW_TAB_IDS: readonly ActiveTab[] = ['heatmap', 'analytics'];

export const ALL_VIEW_TAB_IDS: readonly ActiveTab[] = [
  ...PRIMARY_VIEW_TAB_IDS,
  ...SECONDARY_VIEW_TAB_IDS,
];

export function getViewTabId(tab: ActiveTab): string {
  return `view-tab-${tab}`;
}

export function getViewTabPanelId(tab: ActiveTab): string {
  return `view-tabpanel-${tab}`;
}

export function getNextViewTab(
  tabs: readonly ActiveTab[],
  currentTab: ActiveTab,
  key: string
): ActiveTab | null {
  if (tabs.length === 0) return null;
  const currentIndex = tabs.indexOf(currentTab);
  if (currentIndex === -1) return null;

  switch (key) {
    case 'ArrowRight':
      return tabs[(currentIndex + 1) % tabs.length];
    case 'ArrowLeft':
      return tabs[(currentIndex - 1 + tabs.length) % tabs.length];
    case 'Home':
      return tabs[0];
    case 'End':
      return tabs[tabs.length - 1];
    default:
      return null;
  }
}
