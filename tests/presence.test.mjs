import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
const visitActionCalls = [];
let shouldThrowOnSetItem = false;

globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => {
    if (shouldThrowOnSetItem) {
      throw new Error('Storage quota exceeded');
    }
    storage.set(key, value);
  },
  removeItem: (key) => storage.delete(key),
};
globalThis.recordTestAccountVisit = async (userId) => {
  visitActionCalls.push(userId);
  return { success: true };
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../server/actions') {
      return {
        url: 'data:text/javascript,export const recordAccountVisitAction = globalThis.recordTestAccountVisit;',
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.') || specifier.endsWith('.ts')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});

const {
  LAST_ACKNOWLEDGED_ABSENCE_KEY,
  LAST_VISIT_STORAGE_KEY,
  acknowledgeAbsence,
  checkInactivity,
  getLastVisitKey,
} = await import('../src/lib/utils/presence.ts');

test('acknowledgeAbsence stores user-scoped lastAck and lastVisit and suppresses repeat inactivity prompts without affecting other users', () => {
  storage.clear();
  visitActionCalls.length = 0;
  shouldThrowOnSetItem = false;

  const userA = 'user-a';
  const userB = 'user-b';
  const twoDaysAgoIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

  storage.set(getLastVisitKey(userA), twoDaysAgoIso);
  storage.set(getLastVisitKey(userB), twoDaysAgoIso);

  const beforeAckA = checkInactivity(24, twoDaysAgoIso, userA);
  assert.equal(beforeAckA.wasAway, true);
  assert.ok(beforeAckA.hoursAway >= 48);

  const beforeAckB = checkInactivity(24, twoDaysAgoIso, userB);
  assert.equal(beforeAckB.wasAway, true);

  acknowledgeAbsence(userA);

  const ackKeyA = `${LAST_ACKNOWLEDGED_ABSENCE_KEY}_${userA}`;
  const visitKeyA = `${LAST_VISIT_STORAGE_KEY}_${userA}`;
  const ackKeyB = `${LAST_ACKNOWLEDGED_ABSENCE_KEY}_${userB}`;

  assert.ok(storage.get(ackKeyA), 'userA lastAck key should be persisted');
  assert.ok(storage.get(visitKeyA), 'userA lastVisit key should be persisted');
  assert.notEqual(
    storage.get(visitKeyA),
    twoDaysAgoIso,
    'userA lastVisit should be updated to current visit'
  );
  assert.equal(storage.get(ackKeyB), undefined, 'userB lastAck key should remain untouched');
  assert.equal(storage.get(getLastVisitKey(userB)), twoDaysAgoIso);
  assert.deepEqual(visitActionCalls, [userA]);

  // Even if cloudLastActiveIso still reflects the older timestamp before sync completes,
  // checkInactivity must return wasAway: false for userA.
  const afterAckA = checkInactivity(24, twoDaysAgoIso, userA);
  assert.equal(afterAckA.wasAway, false);
  assert.deepEqual(afterAckA.missedDates, []);

  // userB should still be detected as away.
  const afterAckB = checkInactivity(24, twoDaysAgoIso, userB);
  assert.equal(afterAckB.wasAway, true);
});

test('acknowledgeAbsence exits safely when userId is empty at runtime or localStorage throws', () => {
  storage.clear();
  visitActionCalls.length = 0;
  shouldThrowOnSetItem = false;

  acknowledgeAbsence('');
  assert.equal(storage.size, 0);
  assert.deepEqual(visitActionCalls, []);

  shouldThrowOnSetItem = true;
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    assert.doesNotThrow(() => acknowledgeAbsence('user-restricted'));
  } finally {
    console.error = originalConsoleError;
    shouldThrowOnSetItem = false;
  }
});
