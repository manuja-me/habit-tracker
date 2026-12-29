import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.') || specifier.endsWith('.ts')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});

const {
  formatAbsenceBannerSummary,
  formatCatchUpDateLabel,
  getBuildDayAriaLabel,
  getBuildStatusLabel,
  getNextBuildStatus,
  getNextQuitStatus,
  getQuitDayAriaLabel,
  getQuitStatusLabel,
  shouldShowAbsenceBanner,
} = await import('../src/lib/utils/absenceCatchUp.ts');

const rootDir = process.cwd();

test('shouldShowAbsenceBanner returns true only when wasAway and missedDates exist or hoursAway >= 24', () => {
  assert.equal(shouldShowAbsenceBanner(null), false);
  assert.equal(
    shouldShowAbsenceBanner({
      wasAway: false,
      hoursAway: 48,
      daysAway: 2,
      previousVisitIso: '2026-12-22T21:15:00.000Z',
      missedDates: ['2026-12-23', '2026-12-24'],
    }),
    false
  );
  assert.equal(
    shouldShowAbsenceBanner({
      wasAway: true,
      hoursAway: 12,
      daysAway: 0,
      previousVisitIso: '2026-12-25T10:00:00.000Z',
      missedDates: [],
    }),
    false
  );
  assert.equal(
    shouldShowAbsenceBanner({
      wasAway: true,
      hoursAway: 24,
      daysAway: 0,
      previousVisitIso: '2026-12-24T10:00:00.000Z',
      missedDates: [],
    }),
    true
  );
  assert.equal(
    shouldShowAbsenceBanner({
      wasAway: true,
      hoursAway: 48,
      daysAway: 2,
      previousVisitIso: '2026-12-22T12:00:00.000Z',
      missedDates: ['2026-12-23', '2026-12-24'],
    }),
    true
  );
});

test('formatAbsenceBannerSummary formats singular/plural missed days and last visit date', () => {
  assert.equal(
    formatAbsenceBannerSummary({
      wasAway: true,
      hoursAway: 72,
      daysAway: 3,
      previousVisitIso: '2026-12-22T12:00:00',
      missedDates: ['2026-12-23', '2026-12-24', '2026-12-25'],
    }),
    '3 missed days since Dec 22'
  );

  assert.equal(
    formatAbsenceBannerSummary({
      wasAway: true,
      hoursAway: 26,
      daysAway: 1,
      previousVisitIso: '2026-12-25T12:00:00',
      missedDates: ['2026-12-25'],
    }),
    '1 missed day since Dec 25'
  );

  assert.equal(
    formatAbsenceBannerSummary({
      wasAway: true,
      hoursAway: 26,
      daysAway: 1,
      previousVisitIso: null,
      missedDates: ['2026-12-25'],
    }),
    '1 missed day to review'
  );

  assert.equal(
    formatAbsenceBannerSummary({
      wasAway: true,
      hoursAway: 24,
      daysAway: 0,
      previousVisitIso: '2026-12-25T12:00:00',
      missedDates: [],
    }),
    '24 hours since last visit (Dec 25)'
  );
});

test('formatCatchUpDateLabel formats weekday and short date using formatDayName and formatShortDate', () => {
  assert.equal(formatCatchUpDateLabel('2024-12-23'), 'Mon · Dec 23');
  assert.equal(formatCatchUpDateLabel('2024-12-24'), 'Tue · Dec 24');
  assert.equal(formatCatchUpDateLabel('2024-12-25'), 'Wed · Dec 25');
});

test('quit and build state cycling updates visible labels and ARIA labels with Rest day terminology', () => {
  // Quit cycle: Clean (completed) -> Slipped (incomplete) -> Rest day (skipped) -> Clean (completed)
  let quitStatus = 'completed';
  assert.equal(getQuitStatusLabel(quitStatus), 'Clean');
  assert.equal(
    getQuitDayAriaLabel('No late caffeine', '2024-12-24', quitStatus),
    'No late caffeine, Tue · Dec 24: Clean. Mark slipped.'
  );

  quitStatus = getNextQuitStatus(quitStatus);
  assert.equal(quitStatus, 'incomplete');
  assert.equal(getQuitStatusLabel(quitStatus), 'Slipped');
  assert.equal(
    getQuitDayAriaLabel('No late caffeine', '2024-12-24', quitStatus),
    'No late caffeine, Tue · Dec 24: Slipped. Mark rest day.'
  );

  quitStatus = getNextQuitStatus(quitStatus);
  assert.equal(quitStatus, 'skipped');
  assert.equal(getQuitStatusLabel(quitStatus), 'Rest day');
  assert.equal(
    getQuitDayAriaLabel('No late caffeine', '2024-12-24', quitStatus),
    'No late caffeine, Tue · Dec 24: Rest day. Mark clean.'
  );

  quitStatus = getNextQuitStatus(quitStatus);
  assert.equal(quitStatus, 'completed');

  // Build cycle: Unlogged (incomplete) -> Done (completed) -> Rest day (skipped) -> Unlogged (incomplete)
  let buildStatus = 'incomplete';
  assert.equal(getBuildStatusLabel(buildStatus), 'Unlogged');
  assert.equal(
    getBuildDayAriaLabel('Morning run', '2024-12-24', buildStatus),
    'Morning run, Tue · Dec 24: Unlogged. Mark done.'
  );

  buildStatus = getNextBuildStatus(buildStatus);
  assert.equal(buildStatus, 'completed');
  assert.equal(getBuildStatusLabel(buildStatus), 'Done');
  assert.equal(
    getBuildDayAriaLabel('Morning run', '2024-12-24', buildStatus),
    'Morning run, Tue · Dec 24: Done. Mark rest day.'
  );

  buildStatus = getNextBuildStatus(buildStatus);
  assert.equal(buildStatus, 'skipped');
  assert.equal(getBuildStatusLabel(buildStatus), 'Rest day');
  assert.equal(
    getBuildDayAriaLabel('Morning run', '2024-12-24', buildStatus),
    'Morning run, Tue · Dec 24: Rest day. Mark unlogged.'
  );

  buildStatus = getNextBuildStatus(buildStatus);
  assert.equal(buildStatus, 'incomplete');
});

test('HabitTrackerClient shows non-blocking inline banner on absence instead of auto-opening modal', () => {
  const clientSource = readFileSync(
    path.join(rootDir, 'src/components/HabitTrackerClient.tsx'),
    'utf8'
  );

  // Inactivity check stores absenceInfo without auto-opening AbsenceCatchUpModal
  const inactivityMatch = clientSource.match(
    /if \(result\.wasAway && \(result\.missedDates\.length > 0 \|\| result\.hoursAway >= 24\)\) \{[\s\S]*?\}/
  );
  assert.ok(inactivityMatch, 'Expected inactivity check block in HabitTrackerClient.tsx');
  assert.match(inactivityMatch[0], /setAbsenceInfo\(result\)/);
  assert.doesNotMatch(
    inactivityMatch[0],
    /setIsAbsenceModalOpen\(true\)/,
    'Inactivity check must not auto-open AbsenceCatchUpModal'
  );

  // Renders inline banner on Today tab and wires dismiss via acknowledgeAbsence
  assert.match(clientSource, /<AbsenceCatchUpBanner/);
  assert.match(clientSource, /onReview=\{\(\) => setIsAbsenceModalOpen\(true\)\}/);
  assert.match(clientSource, /onDismiss=\{handleDismissAbsenceBanner\}/);
  assert.match(
    clientSource,
    /const handleDismissAbsenceBanner = useCallback\(\(\) => \{[\s\S]*?acknowledgeAbsence\(currentUser\.id\)[\s\S]*?setAbsenceInfo\(null\)/
  );
});

test('AbsenceCatchUpBanner follows flat archival styling and 44px touch targets', () => {
  const bannerSource = readFileSync(
    path.join(rootDir, 'src/components/AbsenceCatchUpBanner.tsx'),
    'utf8'
  );

  assert.match(bannerSource, /Review missed days/);
  assert.match(bannerSource, /Dismiss/);
  assert.doesNotMatch(
    bannerSource,
    /shadow-dialog/,
    'Inline banner must use flat hairline border and reserve shadow-dialog for ModalShell'
  );
  const touchTargetMatches = bannerSource.match(/min-h-\[44px\]/g) ?? [];
  assert.ok(
    touchTargetMatches.length >= 2,
    'Both banner actions must meet the 44px minimum touch target height'
  );
});

test('AbsenceCatchUpModal uses unambiguous copy, weekday/date labels, and state legends', () => {
  const modalSource = readFileSync(
    path.join(rootDir, 'src/components/AbsenceCatchUpModal.tsx'),
    'utf8'
  );

  assert.match(modalSource, /Close without saving/);
  assert.match(modalSource, /Save updates/);
  assert.match(modalSource, /Mark all as rest days/);
  assert.doesNotMatch(modalSource, /Skip for now/);
  assert.doesNotMatch(modalSource, /Skip all unlogged/);
  assert.doesNotMatch(modalSource, /shortLabel\.split\(' '\)\[1\]/);

  // Inline legends for Quit and Build sections
  assert.match(modalSource, /aria-label="Quit habit states"/);
  assert.match(modalSource, /aria-label="Build habit states"/);
  assert.match(modalSource, /formatCatchUpDateLabel/);

  // Persistence contract still writes status: 'skipped'
  assert.match(modalSource, /status:\s*'skipped'/);
});
