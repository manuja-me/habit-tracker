import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { HABIT_CATEGORIES, DEFAULT_HABIT_COLOR, isHabitCategory, getHabitCategoryLabel } =
  await import('../src/lib/utils/categories.ts');

const rootDir = process.cwd();

test('categories utility exposes all 7 habit categories and validates labels', () => {
  assert.equal(HABIT_CATEGORIES.length, 7);
  assert.deepEqual(
    HABIT_CATEGORIES.map((c) => c.id),
    ['productivity', 'health', 'fitness', 'mindfulness', 'learning', 'finance', 'lifestyle']
  );

  for (const cat of HABIT_CATEGORIES) {
    assert.equal(isHabitCategory(cat.id), true);
    assert.equal(getHabitCategoryLabel(cat.id), cat.label);
  }

  assert.equal(isHabitCategory('all'), false);
  assert.equal(isHabitCategory('pending'), false);
  assert.equal(isHabitCategory('completed'), false);
  assert.equal(isHabitCategory('unknown'), false);
  assert.equal(getHabitCategoryLabel('unknown'), 'unknown');
});

test('DEFAULT_HABIT_COLOR is a valid archival hex color for server validation', () => {
  assert.match(DEFAULT_HABIT_COLOR, /^#[0-9a-fA-F]{3,8}$/);
});

test('AVAILABLE_ICONS defines all 30 symbols including ShieldOff', () => {
  const iconsSource = fs.readFileSync(path.join(rootDir, 'src/lib/utils/icons.ts'), 'utf8');
  const match = iconsSource.match(/export const AVAILABLE_ICONS[^=]*=\s*\{([\s\S]*?)\};/);
  assert.ok(match, 'AVAILABLE_ICONS definition should exist');
  const keys = match[1]
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  assert.equal(keys.length, 30);
  assert.ok(keys.includes('Flame'));
  assert.ok(keys.includes('ShieldOff'));
});

test('HabitModal removes Marker color picker and exposes all 30 icons without slicing', () => {
  const modalSource = fs.readFileSync(path.join(rootDir, 'src/components/HabitModal.tsx'), 'utf8');

  assert.doesNotMatch(modalSource, /Marker color/);
  assert.doesNotMatch(modalSource, /COLOR_PALETTES/);
  assert.doesNotMatch(modalSource, /\.slice\(0,\s*7\)/);
  assert.match(modalSource, /Object\.keys\(AVAILABLE_ICONS\)\.map/);
  assert.match(modalSource, /editingHabit\?\.color\?\.trim\(\)\s*\|\|\s*DEFAULT_HABIT_COLOR/);
});

test('DailyHabitsList wires composable category popover, inline search, and empty state filter reset', () => {
  const listSource = fs.readFileSync(
    path.join(rootDir, 'src/components/DailyHabitsList.tsx'),
    'utf8'
  );

  assert.match(listSource, /Filter habits by status/);
  assert.match(listSource, /Filter habits by category/);
  assert.match(listSource, /getActiveHabitCategories/);
  assert.match(listSource, /activeCategoryLabel/);
  assert.match(listSource, /getDailyEmptyState/);
  assert.match(listSource, /onResetFilters/);
  assert.match(listSource, /Search habits\.\.\./);
  assert.match(listSource, /Reset filters/);
  assert.match(listSource, /onSelectCategoryFilter\?\.\('all'\)/);
});

test('ShareStreakModal uses archival theme tokens instead of legacy habit.color', () => {
  const shareSource = fs.readFileSync(
    path.join(rootDir, 'src/components/ShareStreakModal.tsx'),
    'utf8'
  );

  assert.doesNotMatch(shareSource, /h\.color/);
  assert.match(shareSource, /h\.nature === 'dont' \? destructive : accent/);
  assert.match(shareSource, /bg-destructive-soft text-destructive/);
  assert.match(shareSource, /bg-accent-soft text-accent/);
});
