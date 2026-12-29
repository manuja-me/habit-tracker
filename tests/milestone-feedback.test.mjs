import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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
  MILESTONE_NOTIFICATIONS_STORAGE_KEY,
  LAST_CELEBRATED_DATE_STORAGE_KEY,
  readMilestoneNotificationsEnabled,
  writeMilestoneNotificationsEnabled,
  readLastCelebratedDate,
  writeLastCelebratedDate,
  evaluateDailyCompletionTransition,
} = await import('../src/lib/utils/milestone-feedback.ts');

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('Milestone notifications preference defaults to true, persists under zenith_ key, and survives restricted storage', () => {
  const storage = makeMemoryStorage();

  assert.ok(MILESTONE_NOTIFICATIONS_STORAGE_KEY.startsWith('zenith_'));
  assert.equal(readMilestoneNotificationsEnabled(storage), true);

  writeMilestoneNotificationsEnabled(false, storage);
  assert.equal(storage.getItem(MILESTONE_NOTIFICATIONS_STORAGE_KEY), 'false');
  assert.equal(readMilestoneNotificationsEnabled(storage), false);

  writeMilestoneNotificationsEnabled(true, storage);
  assert.equal(storage.getItem(MILESTONE_NOTIFICATIONS_STORAGE_KEY), 'true');
  assert.equal(readMilestoneNotificationsEnabled(storage), true);

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(readMilestoneNotificationsEnabled(throwingStorage), true);
  assert.doesNotThrow(() => writeMilestoneNotificationsEnabled(false, throwingStorage));
});

test('Last celebrated date reads and writes safely under zenith_ key', () => {
  const storage = makeMemoryStorage();

  assert.ok(LAST_CELEBRATED_DATE_STORAGE_KEY.startsWith('zenith_'));
  assert.equal(readLastCelebratedDate(storage), null);

  writeLastCelebratedDate('2026-12-29', storage);
  assert.equal(readLastCelebratedDate(storage), '2026-12-29');

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(readLastCelebratedDate(throwingStorage), null);
  assert.doesNotThrow(() => writeLastCelebratedDate('2026-12-29', throwingStorage));
});

test('Reloading an already-completed day or switching to a completed past date never triggers completion feedback', () => {
  const today = '2026-12-29';
  const yesterday = '2026-12-28';

  // 1. Initial hydration on an already-completed today
  const onReload = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: today,
    todayDate: today,
    completedCount: 3,
    totalCount: 3,
    previousBaseline: null,
    lastCelebratedDate: null,
    notificationsEnabled: true,
  });
  assert.equal(onReload.shouldShowToast, false);
  assert.equal(onReload.shouldRecordCelebratedDate, false);
  assert.deepEqual(onReload.nextBaseline, { date: today, isAllDone: true });

  // 2. Switching selectedDate from an incomplete today to a completed past date
  const onSwitchToPast = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: yesterday,
    todayDate: today,
    completedCount: 3,
    totalCount: 3,
    previousBaseline: { date: today, isAllDone: false },
    lastCelebratedDate: null,
    notificationsEnabled: true,
  });
  assert.equal(onSwitchToPast.shouldShowToast, false);
  assert.equal(onSwitchToPast.shouldRecordCelebratedDate, false);
  assert.deepEqual(onSwitchToPast.nextBaseline, { date: yesterday, isAllDone: true });

  // 3. Completing the final habit on a past date never fires today-only feedback
  const onCompletePast = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: yesterday,
    todayDate: today,
    completedCount: 3,
    totalCount: 3,
    previousBaseline: { date: yesterday, isAllDone: false },
    lastCelebratedDate: null,
    notificationsEnabled: true,
  });
  assert.equal(onCompletePast.shouldShowToast, false);
  assert.equal(onCompletePast.shouldRecordCelebratedDate, false);
});

test('Completing the final habit on today triggers once and deduplicates on reload or re-toggle', () => {
  const today = '2026-12-29';

  // Baseline incomplete on today
  const baseline = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: today,
    todayDate: today,
    completedCount: 2,
    totalCount: 3,
    previousBaseline: null,
    lastCelebratedDate: null,
    notificationsEnabled: true,
  });
  assert.equal(baseline.shouldShowToast, false);

  // User completes final due habit on today
  const completed = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: today,
    todayDate: today,
    completedCount: 3,
    totalCount: 3,
    previousBaseline: baseline.nextBaseline,
    lastCelebratedDate: null,
    notificationsEnabled: true,
  });
  assert.equal(completed.shouldShowToast, true);
  assert.equal(completed.shouldRecordCelebratedDate, true);

  // Unchecking then re-completing on the same day does not repeat the toast
  const unchecked = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: today,
    todayDate: today,
    completedCount: 2,
    totalCount: 3,
    previousBaseline: completed.nextBaseline,
    lastCelebratedDate: today,
    notificationsEnabled: true,
  });
  assert.equal(unchecked.shouldShowToast, false);

  const recompleted = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: today,
    todayDate: today,
    completedCount: 3,
    totalCount: 3,
    previousBaseline: unchecked.nextBaseline,
    lastCelebratedDate: today,
    notificationsEnabled: true,
  });
  assert.equal(recompleted.shouldShowToast, false);
  assert.equal(recompleted.shouldRecordCelebratedDate, false);
});

test('Muting milestone notifications suppresses daily completion toast', () => {
  const today = '2026-12-29';

  const result = evaluateDailyCompletionTransition({
    isUnlocked: true,
    isReady: true,
    selectedDate: today,
    todayDate: today,
    completedCount: 2,
    totalCount: 2,
    previousBaseline: { date: today, isAllDone: false },
    lastCelebratedDate: null,
    notificationsEnabled: false,
  });
  assert.equal(result.shouldShowToast, false);
  assert.equal(result.shouldRecordCelebratedDate, true);
});

test('UI wiring: UrgeSurferModal has zero confetti, SettingsModal has accessible Milestone notifications switch, and HabitTrackerClient renders editorial toast', () => {
  const urgeSurferSource = readFileSync(
    new URL('../src/components/UrgeSurferModal.tsx', import.meta.url),
    'utf8'
  );
  const settingsSource = readFileSync(
    new URL('../src/components/SettingsModal.tsx', import.meta.url),
    'utf8'
  );
  const clientSource = readFileSync(
    new URL('../src/components/HabitTrackerClient.tsx', import.meta.url),
    'utf8'
  );
  const feedbackHookSource = readFileSync(
    new URL('../src/lib/hooks/useGamificationFeedback.ts', import.meta.url),
    'utf8'
  );

  // Confetti completely removed
  assert.equal(existsSync(new URL('../src/lib/utils/confetti.ts', import.meta.url)), false);
  assert.equal(urgeSurferSource.includes('triggerDailyCelebration'), false);
  assert.equal(urgeSurferSource.includes('confetti'), false);
  assert.ok(urgeSurferSource.includes('Urge passed'));
  assert.ok(urgeSurferSource.includes('Completed'));

  assert.equal(feedbackHookSource.includes('triggerDailyCelebration'), false);
  assert.equal(feedbackHookSource.includes('confetti'), false);

  // SettingsModal accessible switch
  assert.ok(settingsSource.includes('Milestone notifications'));
  assert.ok(settingsSource.includes('settings-milestone-notifications-label'));
  assert.ok(settingsSource.includes('checked={enableMilestoneNotifications}'));
  assert.ok(settingsSource.includes('onCheckedChange={onToggleMilestoneNotifications}'));

  // Editorial toast surface in HabitTrackerClient
  assert.ok(clientSource.includes('role="status"'));
  assert.ok(clientSource.includes('aria-live="polite"'));
  assert.ok(clientSource.includes('aria-label="Dismiss notification"'));
  assert.ok(clientSource.includes('min-h-[44px] min-w-[44px]'));
  assert.ok(clientSource.includes('border-l-positive'));
});
