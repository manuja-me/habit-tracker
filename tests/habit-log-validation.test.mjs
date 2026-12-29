import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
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

const { VALID_LOG_STATUSES, validateHabitLogInput, buildHabitLogUpsertRow } =
  await import('../src/lib/server/habit-log-validation.ts');

const VALID_HABIT_ID = '22222222-2222-4222-8222-222222222221';
const VALID_USER_ID = '11111111-1111-4111-8111-111111111111';

function makeLog(overrides = {}) {
  return {
    id: 'log-1',
    habit_id: VALID_HABIT_ID,
    date: '2026-12-25',
    completed: true,
    value: 1,
    created_at: '2026-12-25T00:00:00.000Z',
    updated_at: '2026-12-25T00:00:00.000Z',
    ...overrides,
  };
}

test('VALID_LOG_STATUSES contains completed, incomplete, and skipped', () => {
  assert.deepEqual([...VALID_LOG_STATUSES], ['completed', 'incomplete', 'skipped']);
});

test('validateHabitLogInput accepts valid logs and boundary values', () => {
  assert.deepEqual(validateHabitLogInput(makeLog()), { valid: true });
  assert.deepEqual(validateHabitLogInput(makeLog({ value: 0 }), 'format'), { valid: true });
  assert.deepEqual(validateHabitLogInput(makeLog({ value: 1_000_000 }), 'format'), { valid: true });
  assert.deepEqual(validateHabitLogInput(makeLog({ value: 2.5 }), 'calendar'), { valid: true });
  assert.deepEqual(validateHabitLogInput(makeLog({ status: 'completed' })), { valid: true });
  assert.deepEqual(validateHabitLogInput(makeLog({ status: 'incomplete' })), { valid: true });
  assert.deepEqual(validateHabitLogInput(makeLog({ status: 'skipped' })), { valid: true });
  assert.deepEqual(validateHabitLogInput(makeLog({ date: '2024-02-29' }), 'calendar'), {
    valid: true,
  });
});

test('validateHabitLogInput rejects nullish, non-object, and invalid UUID habit_id inputs', () => {
  for (const invalid of [
    null,
    undefined,
    'not-an-object',
    42,
    makeLog({ habit_id: '' }),
    makeLog({ habit_id: 'not-a-uuid' }),
    makeLog({ habit_id: 123 }),
  ]) {
    assert.deepEqual(validateHabitLogInput(invalid, 'format'), {
      valid: false,
      error: 'Invalid habit ID.',
    });
    assert.deepEqual(validateHabitLogInput(invalid, 'calendar'), {
      valid: false,
      error: 'Invalid habit ID.',
    });
  }
});

test('validateHabitLogInput enforces format vs calendar date validation modes', () => {
  for (const malformed of ['', '2026-1-5', '2026/12/25', 'not-a-date', null, undefined, 20261225]) {
    assert.deepEqual(validateHabitLogInput(makeLog({ date: malformed }), 'format'), {
      valid: false,
      error: 'Invalid date format.',
    });
    assert.deepEqual(validateHabitLogInput(makeLog({ date: malformed }), 'calendar'), {
      valid: false,
      error: 'Invalid date format.',
    });
  }

  // Format mode preserves DATE_RE semantics while calendar mode rejects impossible calendar dates
  for (const impossibleDate of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10']) {
    assert.deepEqual(validateHabitLogInput(makeLog({ date: impossibleDate }), 'format'), {
      valid: true,
    });
    assert.deepEqual(validateHabitLogInput(makeLog({ date: impossibleDate }), 'calendar'), {
      valid: false,
      error: 'Invalid date format.',
    });
  }
});

test('validateHabitLogInput rejects non-finite and out-of-bounds values', () => {
  for (const invalidValue of [
    -0.001,
    -1,
    1_000_000.01,
    1_000_001,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    '1',
    null,
    undefined,
  ]) {
    assert.deepEqual(validateHabitLogInput(makeLog({ value: invalidValue })), {
      valid: false,
      error: 'Invalid log value.',
    });
  }
});

test('validateHabitLogInput rejects invalid statuses', () => {
  for (const invalidStatus of ['', 'done', 'SKIPPED', null, 123, true]) {
    assert.deepEqual(validateHabitLogInput(makeLog({ status: invalidStatus })), {
      valid: false,
      error: 'Invalid log status.',
    });
  }
});

test('validateHabitLogInput preserves validation error precedence order', () => {
  assert.deepEqual(
    validateHabitLogInput({
      habit_id: 'bad',
      date: 'bad',
      value: -5,
      status: 'bad',
    }),
    { valid: false, error: 'Invalid habit ID.' }
  );

  assert.deepEqual(
    validateHabitLogInput({
      habit_id: VALID_HABIT_ID,
      date: 'bad',
      value: -5,
      status: 'bad',
    }),
    { valid: false, error: 'Invalid date format.' }
  );

  assert.deepEqual(
    validateHabitLogInput({
      habit_id: VALID_HABIT_ID,
      date: '2026-12-25',
      value: -5,
      status: 'bad',
    }),
    { valid: false, error: 'Invalid log value.' }
  );

  assert.deepEqual(
    validateHabitLogInput({
      habit_id: VALID_HABIT_ID,
      date: '2026-12-25',
      value: 5,
      status: 'bad',
    }),
    { valid: false, error: 'Invalid log status.' }
  );
});

test('buildHabitLogUpsertRow resolves completed, incomplete, and skipped logs consistently', () => {
  const updatedAt = '2026-12-25T12:00:00.000Z';

  assert.deepEqual(
    buildHabitLogUpsertRow(
      makeLog({ completed: true, value: 3, status: undefined }),
      VALID_USER_ID,
      updatedAt
    ),
    {
      habit_id: VALID_HABIT_ID,
      user_id: VALID_USER_ID,
      date: '2026-12-25',
      completed: true,
      value: 3,
      status: 'completed',
      updated_at: updatedAt,
    }
  );

  assert.deepEqual(
    buildHabitLogUpsertRow(
      makeLog({ completed: false, value: 0, status: undefined }),
      VALID_USER_ID,
      updatedAt
    ),
    {
      habit_id: VALID_HABIT_ID,
      user_id: VALID_USER_ID,
      date: '2026-12-25',
      completed: false,
      value: 0,
      status: 'incomplete',
      updated_at: updatedAt,
    }
  );

  // Skipped logs always zero out value and force completed to false
  assert.deepEqual(
    buildHabitLogUpsertRow(
      makeLog({ completed: true, value: 42, status: 'skipped' }),
      VALID_USER_ID,
      updatedAt
    ),
    {
      habit_id: VALID_HABIT_ID,
      user_id: VALID_USER_ID,
      date: '2026-12-25',
      completed: false,
      value: 0,
      status: 'skipped',
      updated_at: updatedAt,
    }
  );

  // Non-skipped status derives resolved status from completed flag
  assert.deepEqual(
    buildHabitLogUpsertRow(
      makeLog({ completed: false, value: 2, status: 'completed' }),
      VALID_USER_ID,
      updatedAt
    ),
    {
      habit_id: VALID_HABIT_ID,
      user_id: VALID_USER_ID,
      date: '2026-12-25',
      completed: false,
      value: 2,
      status: 'incomplete',
      updated_at: updatedAt,
    }
  );

  // Default updatedAt emits a valid ISO timestamp
  const rowWithDefaultTimestamp = buildHabitLogUpsertRow(makeLog(), VALID_USER_ID);
  assert.ok(Number.isFinite(Date.parse(rowWithDefaultTimestamp.updated_at)));
});
