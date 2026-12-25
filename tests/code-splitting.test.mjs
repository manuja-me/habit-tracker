import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const pageSource = readFileSync(new URL('../src/app/(app)/page.tsx', import.meta.url), 'utf8');
const habitItemSource = readFileSync(
  new URL('../src/components/MinimalHabitItem.tsx', import.meta.url),
  'utf8'
);
const confettiSource = readFileSync(
  new URL('../src/lib/utils/confetti.ts', import.meta.url),
  'utf8'
);
const nextConfigSource = readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8');

const DEFERRED_PAGE_COMPONENTS = [
  'WeeklyGrid',
  'MinimalHeatmap',
  'AnalyticsView',
  'DailyPlanner',
  'ProjectsView',
  'HabitModal',
  'SettingsModal',
  'ShortcutsModal',
  'ShareStreakModal',
  'NotificationModal',
  'AbsenceCatchUpModal',
];

test('src/app/(app)/page.tsx dynamically loads deferred views and modals without static value imports', () => {
  assert.match(
    pageSource,
    /import\s+dynamic\s+from\s+['"]next\/dynamic['"]/,
    'page.tsx must import dynamic from next/dynamic'
  );

  assert.match(
    pageSource,
    /import\s+type\s+\{\s*HabitFormData\s*\}\s+from\s+['"]@\/components\/HabitModal['"]/,
    'page.tsx must import HabitFormData as a type-only import'
  );

  for (const name of DEFERRED_PAGE_COMPONENTS) {
    const staticValueImport = new RegExp(
      `^import\\s+(?!type\\b)[^;\\n]*from\\s+['"](?:@|\\.\\.(?:\\/\\.\\.)?)\\/components\\/${name}['"]`,
      'm'
    );
    assert.equal(
      staticValueImport.test(pageSource),
      false,
      `page.tsx must not statically import ${name}`
    );

    const dynamicLoader = new RegExp(
      `const\\s+${name}\\s*=\\s*dynamic\\([\\s\\S]*?import\\(['"]@\\/components\\/${name}['"]\\)`
    );
    assert.match(pageSource, dynamicLoader, `page.tsx must load ${name} via next/dynamic`);
  }
});

test('src/app/(app)/page.tsx conditionally mounts modals and gates desktop DailyPlanner at 1280px', () => {
  const modalGuards = [
    ['SettingsModal', /\{isSettingsModalOpen\s*&&\s*\(\s*<SettingsModal/],
    ['HabitModal', /\{isHabitModalOpen\s*&&\s*\(\s*<HabitModal/],
    ['ShortcutsModal', /\{isShortcutsModalOpen\s*&&\s*\(\s*<ShortcutsModal/],
    ['ShareStreakModal', /\{isShareModalOpen\s*&&\s*\(\s*<ShareStreakModal/],
    ['NotificationModal', /\{isNotificationModalOpen\s*&&\s*\(\s*<NotificationModal/],
    [
      'AbsenceCatchUpModal',
      /\{isAbsenceModalOpen\s*&&\s*absenceInfo\s*&&\s*\(\s*<AbsenceCatchUpModal/,
    ],
  ];

  for (const [name, pattern] of modalGuards) {
    assert.match(
      pageSource,
      pattern,
      `page.tsx must conditionally mount ${name} only when its open flag is true`
    );
  }

  assert.ok(
    pageSource.includes('(min-width: 1280px)'),
    'page.tsx must gate the desktop DailyPlanner sidebar behind a 1280px media query'
  );
  assert.match(
    pageSource,
    /\{isDesktopViewport\s*&&\s*\(\s*<DailyPlanner/,
    'page.tsx must only mount the sidebar DailyPlanner on desktop viewports'
  );
});

test('src/components/MinimalHabitItem.tsx dynamically loads UrgeSurferModal behind its open guard', () => {
  assert.match(
    habitItemSource,
    /import\s+dynamic\s+from\s+['"]next\/dynamic['"]/,
    'MinimalHabitItem.tsx must import dynamic from next/dynamic'
  );
  assert.equal(
    /^import\s+(?!type\b)[^;\n]*from\s+['"]\.\/UrgeSurferModal['"]/m.test(habitItemSource),
    false,
    'MinimalHabitItem.tsx must not statically import UrgeSurferModal'
  );
  assert.match(
    habitItemSource,
    /const\s+UrgeSurferModal\s*=\s*dynamic\([\s\S]*?import\(['"]\.\/UrgeSurferModal['"]\)/,
    'MinimalHabitItem.tsx must load UrgeSurferModal via next/dynamic'
  );
  assert.match(
    habitItemSource,
    /\{isUrgeSurferOpen\s*&&\s*\(\s*<UrgeSurferModal/,
    'MinimalHabitItem.tsx must keep UrgeSurferModal behind isUrgeSurferOpen'
  );
});

test('src/lib/utils/confetti.ts dynamically imports canvas-confetti and caches the instance', () => {
  assert.equal(
    /^import\s+(?!type\b)[^;\n]*from\s+['"]canvas-confetti['"]/m.test(confettiSource),
    false,
    'confetti.ts must not statically import canvas-confetti'
  );
  assert.match(
    confettiSource,
    /import\(['"]canvas-confetti['"]\)/,
    'confetti.ts must dynamically import canvas-confetti'
  );
  assert.ok(
    confettiSource.includes('celebrationInstance'),
    'confetti.ts must cache the created confetti instance'
  );
});

test('next.config.ts configures experimental.optimizePackageImports for lucide-react and date-fns', () => {
  assert.match(
    nextConfigSource,
    /optimizePackageImports\s*:\s*\[[\s\S]*?['"]lucide-react['"][\s\S]*?['"]date-fns['"][\s\S]*?\]/,
    'next.config.ts must include lucide-react and date-fns in experimental.optimizePackageImports'
  );
});
