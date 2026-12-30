import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.tsx')) {
        try {
          return nextResolve(`${specifier}.ts`, context);
        } catch {
          return nextResolve(`${specifier}.tsx`, context);
        }
      }
      throw err;
    }
  },
});

const {
  ALL_VIEW_TAB_IDS,
  DESKTOP_SIDEBAR_QUERY,
  DESKTOP_VIEW_TAB_IDS,
  getNextViewTab,
  getVisibleViewTabIds,
  resolveActiveTabForViewport,
} = await import('../src/lib/utils/viewTabs.ts');

const { handleAppShortcutKeyDown } = await import('../src/lib/utils/shortcuts.ts');

test('desktop view tab helpers omit planner on >= 1280px and skip it during arrow-key navigation', () => {
  assert.equal(DESKTOP_SIDEBAR_QUERY, '(min-width: 1280px)');
  assert.deepEqual(DESKTOP_VIEW_TAB_IDS, ['today', 'week', 'projects', 'heatmap', 'analytics']);
  assert.deepEqual(getVisibleViewTabIds(true), DESKTOP_VIEW_TAB_IDS);
  assert.deepEqual(getVisibleViewTabIds(false), ALL_VIEW_TAB_IDS);

  // Arrow navigation skips hidden planner tab on wide desktop
  assert.equal(getNextViewTab(getVisibleViewTabIds(true), 'week', 'ArrowRight'), 'projects');
  assert.equal(getNextViewTab(getVisibleViewTabIds(true), 'projects', 'ArrowLeft'), 'week');
  assert.equal(getNextViewTab(getVisibleViewTabIds(true), 'analytics', 'ArrowRight'), 'today');
  assert.equal(getNextViewTab(getVisibleViewTabIds(true), 'today', 'ArrowLeft'), 'analytics');

  // Below 1280px, planner stays in the tab cycle
  assert.equal(getNextViewTab(getVisibleViewTabIds(false), 'week', 'ArrowRight'), 'planner');
  assert.equal(getNextViewTab(getVisibleViewTabIds(false), 'projects', 'ArrowLeft'), 'planner');
});

test('resolveActiveTabForViewport maps planner to today on wide desktop and preserves all tabs below 1280px', () => {
  assert.equal(resolveActiveTabForViewport('planner', true), 'today');
  assert.equal(resolveActiveTabForViewport('planner', false), 'planner');

  for (const tab of DESKTOP_VIEW_TAB_IDS) {
    assert.equal(resolveActiveTabForViewport(tab, true), tab);
    assert.equal(resolveActiveTabForViewport(tab, false), tab);
  }
});

test('keyboard shortcut 3 routes to today and focuses DailyPlanner sidebar on wide desktop', () => {
  const desktopTabs = [];
  let desktopPlannerFocused = 0;

  const desktopEvent = {
    key: '3',
    defaultPrevented: false,
    isComposing: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: { closest: () => null },
    preventDefault() {
      this.defaultPrevented = true;
    },
  };

  const handledDesktop = handleAppShortcutKeyDown(desktopEvent, {
    activeTab: 'projects',
    hasOpenModal: false,
    enableSingleKeyShortcuts: true,
    displayedDailyHabits: [],
    safeFocusedIndex: 0,
    onNavigateHabit: () => {},
    logs: {},
    selectedDate: '2026-12-26',
    setSelectedDate: () => {},
    toggleHabit: () => {},
    onOpenAddModal: () => {},
    onOpenSettingsModal: () => {},
    onOpenShortcutsModal: () => {},
    setActiveTab: (tab) => desktopTabs.push(tab),
    isDesktopViewport: true,
    onFocusPlannerSidebar: () => {
      desktopPlannerFocused += 1;
    },
    hasAriaModal: () => false,
  });

  assert.equal(handledDesktop, true);
  assert.equal(desktopEvent.defaultPrevented, true);
  assert.deepEqual(desktopTabs, ['today']);
  assert.equal(desktopPlannerFocused, 1);

  const mobileTabs = [];
  let mobilePlannerFocused = 0;

  const mobileEvent = {
    ...desktopEvent,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };

  const handledMobile = handleAppShortcutKeyDown(mobileEvent, {
    activeTab: 'projects',
    hasOpenModal: false,
    enableSingleKeyShortcuts: true,
    displayedDailyHabits: [],
    safeFocusedIndex: 0,
    onNavigateHabit: () => {},
    logs: {},
    selectedDate: '2026-12-26',
    setSelectedDate: () => {},
    toggleHabit: () => {},
    onOpenAddModal: () => {},
    onOpenSettingsModal: () => {},
    onOpenShortcutsModal: () => {},
    setActiveTab: (tab) => mobileTabs.push(tab),
    isDesktopViewport: false,
    onFocusPlannerSidebar: () => {
      mobilePlannerFocused += 1;
    },
    hasAriaModal: () => false,
  });

  assert.equal(handledMobile, true);
  assert.deepEqual(mobileTabs, ['planner']);
  assert.equal(mobilePlannerFocused, 0);
});

test('Header stays a slim global utility bar while TodayHeader owns daily controls and every view exposes an h1', () => {
  const root = process.cwd();
  const headerSrc = readFileSync(resolve(root, 'src/components/Header.tsx'), 'utf8');
  const todayHeaderSrc = readFileSync(resolve(root, 'src/components/TodayHeader.tsx'), 'utf8');
  const clientSrc = readFileSync(resolve(root, 'src/components/HabitTrackerClient.tsx'), 'utf8');
  const viewTabsSrc = readFileSync(resolve(root, 'src/components/ViewTabs.tsx'), 'utf8');
  const weeklySrc = readFileSync(resolve(root, 'src/components/WeeklyGrid.tsx'), 'utf8');
  const plannerSrc = readFileSync(resolve(root, 'src/components/DailyPlanner.tsx'), 'utf8');
  const projectsSrc = readFileSync(resolve(root, 'src/components/ProjectsView.tsx'), 'utf8');
  const heatmapSrc = readFileSync(resolve(root, 'src/components/MinimalHeatmap.tsx'), 'utf8');
  const analyticsSrc = readFileSync(resolve(root, 'src/components/AnalyticsView.tsx'), 'utf8');

  // Slim global Header: retains brand, sync status & recovery popover, and global utility actions; no daily controls or h1
  assert.match(headerSrc, /Zenith/);
  assert.match(headerSrc, /Sync issue/);
  assert.match(headerSrc, /Retry sync/);
  assert.match(headerSrc, /Open settings/);
  assert.match(headerSrc, /Add habit/);
  assert.doesNotMatch(headerSrc, /Previous day/);
  assert.doesNotMatch(headerSrc, /Next day/);
  assert.doesNotMatch(headerSrc, /Daily completion progress/);
  assert.doesNotMatch(headerSrc, /<h1[\s>]/);

  // TodayHeader: owns day switcher, formatted date h1, Today reset button, and daily progress bar
  assert.match(todayHeaderSrc, /aria-label="Previous day"/);
  assert.match(todayHeaderSrc, /aria-label="Next day"/);
  assert.match(todayHeaderSrc, /<h1[\s>]/);
  assert.match(todayHeaderSrc, /label="Daily completion progress"/);
  assert.match(todayHeaderSrc, />\s*Today\s*<\/button>/);

  // HabitTrackerClient: mounts TodayHeader only in Today, hides Planner tab on desktop, sets headingLevel on DailyPlanner
  assert.match(clientSrc, /hidePlannerTab=\{isDesktopViewport\}/);
  assert.match(clientSrc, /<TodayHeader/);
  assert.match(clientSrc, /headingLevel="h2"/);
  assert.match(clientSrc, /headingLevel="h1"/);
  assert.match(viewTabsSrc, /getVisibleViewTabIds\(hidePlannerTab\)/);

  // Every active view exposes a top-level h1 and WeeklyGrid / DailyPlanner retain their native range toolbars
  assert.match(weeklySrc, /<h1[\s\S]*?id="weekly-overview-heading"/);
  assert.match(weeklySrc, /aria-label="Week navigation"/);
  assert.match(plannerSrc, /headingLevel\?: 'h1' \| 'h2'/);
  assert.match(plannerSrc, /aria-label="Planner date range"/);
  assert.match(projectsSrc, /<h1[\s\S]*?>\s*Projects\s*<\/h1>/);
  assert.match(heatmapSrc, /<h1[\s\S]*?id="heatmap-heading"/);
  assert.match(analyticsSrc, /<h1[\s\S]*?id="consistency-heading"/);
  assert.match(
    analyticsSrc,
    /<EmptyHabitsState[\s\S]*?headingLevel="h1"[\s\S]*?title="No habit data yet"/
  );
});

test('Header keeps sync button and status accessible names on mobile and gives Discard all a >= 28px target', () => {
  const root = process.cwd();
  const headerSrc = readFileSync(resolve(root, 'src/components/Header.tsx'), 'utf8');

  // Avoid undefined Tailwind v4 `xs:inline` utility (no --breakpoint-xs token)
  assert.doesNotMatch(headerSrc, /\bxs:inline\b/);

  // Both syncing spans (interactive sync alert button + non-interactive status) keep text in the a11y tree below sm
  const srOnlySyncingSpans = headerSrc.match(
    /<span className="sr-only sm:not-sr-only">\s*Syncing\{pendingWriteCount > 0 \? ` \(\$\{pendingWriteCount\}\)` : ''\}\s*<\/span>/g
  );
  assert.equal(srOnlySyncingSpans?.length, 2);

  // Discard all button meets WCAG 2.2 SC 2.5.8 target size (>= 28x24 CSS px)
  const discardAllButtonMatch = headerSrc.match(
    /<button\b[^>]*onClick=\{discardAllQuarantinedWrites\}[^>]*className="([^"]+)"[^>]*>\s*Discard all\s*<\/button>/
  );
  assert.ok(discardAllButtonMatch, 'Expected Discard all button in Header.tsx');
  const discardAllClasses = new Set(discardAllButtonMatch[1].split(/\s+/));
  assert.ok(discardAllClasses.has('min-h-[28px]'), 'Discard all must set min-h-[28px]');
  assert.ok(discardAllClasses.has('min-w-[24px]'), 'Discard all must set min-w-[24px]');
  assert.ok(discardAllClasses.has('inline-flex'), 'Discard all must use inline-flex');
});
