import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const cookieValues = new Map();
let query;
let reserve = () => ({ data: 0, error: null });
globalThis.authTestCookies = {
  get: (key) => cookieValues.has(key) ? { value: cookieValues.get(key) } : undefined,
  set: (key, value) => cookieValues.set(key, value),
  delete: (key) => cookieValues.delete(key),
};
globalThis.authTestSupabase = {
  rpc: (...args) => reserve(...args),
  from: (table) => {
    const filters = [];
    let operation = 'select';
    let payload;
    const builder = {
      select: () => builder,
      update: (data) => { operation = 'update'; payload = data; return builder; },
      insert: (data) => { operation = 'insert'; payload = data; return builder; },
      delete: () => { operation = 'delete'; return builder; },
      upsert: (data) => { operation = 'upsert'; payload = data; return builder; },
      eq: (key, value) => { filters.push(['eq', key, value]); return builder; },
      gt: (key, value) => { filters.push(['gt', key, value]); return builder; },
      lte: (key, value) => { filters.push(['lte', key, value]); return builder; },
      is: (key, value) => { filters.push(['is', key, value]); return builder; },
      single: () => query({ table, operation, payload, filters, single: true }),
      maybeSingle: () => query({ table, operation, payload, filters, single: true }),
      then: (resolve) => resolve(query({ table, operation, payload, filters, single: false })),
    };
    return builder;
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const cookies = () => globalThis.authTestCookies; export const headers = () => new Map();',
        shortCircuit: true,
      };
    }
    if (specifier === './supabase') {
      return {
        url: 'data:text/javascript,export const getServerSupabase = () => globalThis.authTestSupabase; export const getCleanSupabaseConfig = () => ({});',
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

const { COOKIE_NAME, OWNER_USER_ID, createSessionToken, hashPin, hashPinScrypt } = await import('../src/lib/server/auth-utils.ts');
const { changePinAction, deactivateAccountAction, getCurrentUserAction, getVaultKeyAction, lockSessionAction, reactivateAccountAction, validateInviteTokenAction, verifyPinAction } = await import('../src/lib/server/auth.ts');
const { recordAccountVisitAction } = await import('../src/lib/server/actions.ts');
const { purgeUserData } = await import('../src/lib/server/user-management.ts');
const member = {
  userId: '11111111-1111-1111-1111-111111111111',
  username: 'Member',
  role: 'member',
  sessionVersion: '21111111-1111-1111-1111-111111111111',
};
const memberRow = {
  id: member.userId,
  username: member.username,
  role: member.role,
  session_version: member.sessionVersion,
  deactivated_at: null,
};

test('invalid invitations are rejected before a database lookup', async () => {
  query = () => assert.fail('Malformed input reached the database');
  assert.equal((await validateInviteTokenAction({})).valid, false);
  assert.equal((await validateInviteTokenAction('malformed.token.extra')).valid, false);
});

test('member permissions reflect the current account role', async () => {
  cookieValues.set(COOKIE_NAME, createSessionToken({ ...member, role: 'owner' }));
  query = () => ({ data: { ...memberRow, username: 'Current Name' } });
  const user = await getCurrentUserAction();
  assert.equal(user.role, 'member');
  assert.equal(user.username, 'Current Name');
});

test('locking an older tab preserves the cookie for the newer account', async () => {
  const currentSession = createSessionToken(member);
  cookieValues.set(COOKIE_NAME, currentSession);
  await lockSessionAction('22222222-2222-2222-2222-222222222222');
  assert.equal(cookieValues.get(COOKIE_NAME), currentSession);
  query = () => ({ error: null });
  await lockSessionAction(member.userId);
  assert.equal(cookieValues.has(COOKIE_NAME), false);
});

test('a PIN change requires the verified credential to still be current', async () => {
  const currentHash = hashPin('123456');
  cookieValues.set(COOKIE_NAME, createSessionToken(member));
  query = ({ table, operation, filters, single }) => {
    if (table === 'auth_rate_limits') return { data: null };
    if (operation === 'update') {
      assert.deepEqual(filters, [['eq', 'id', member.userId], ['eq', 'session_version', member.sessionVersion], ['eq', 'pin_hash', currentHash]]);
      return { data: null };
    }
    const row = { ...memberRow, pin_hash: currentHash };
    return { data: single ? row : [row] };
  };
  assert.deepEqual(await changePinAction('123456', '246802', member.userId), {
    success: false,
    error: 'Account credentials changed. Please try again.',
  });
});

test('auto-purge only cascades when a member still meets the expiry cutoff', async () => {
  const cutoff = '2026-11-16T00:00:00.000Z';
  query = ({ table, operation, filters }) => {
    assert.equal(table, 'app_users');
    assert.equal(operation, 'delete');
    assert.deepEqual(filters, [['eq', 'id', member.userId], ['eq', 'role', 'member'], ['lte', 'deactivated_at', cutoff]]);
    return { data: null };
  };
  assert.equal(await purgeUserData(globalThis.authTestSupabase, member.userId, cutoff), false);
});

test('sessions from a previous credential version are revoked even if issued recently', async () => {
  const oldToken = createSessionToken(member);
  cookieValues.set(COOKIE_NAME, oldToken);
  query = () => ({
    data: {
      ...memberRow,
      session_version: '31111111-1111-1111-1111-111111111111',
    },
  });
  const user = await getCurrentUserAction();
  assert.equal(user, null);
});

test('active sessions are NOT revoked when updated_at is newer but PIN was never changed', async () => {
  const token = createSessionToken({ ...member, issuedAt: Date.now() - 10000 });
  cookieValues.set(COOKIE_NAME, token);
  query = () => ({
    data: {
      ...memberRow,
      updated_at: new Date(Date.now() - 1000).toISOString(),
      pin_changed_at: null,
    },
  });
  const user = await getCurrentUserAction();
  assert.equal(user?.userId, member.userId);
});

test('VULN-01: verifyPinAction uses verifyPinHash without pin_lookup_hash bypass and changePinAction does not store pin_lookup_hash', async () => {
  const realHash = await hashPinScrypt('482910');
  const fakeLookupHash = hashPin('999999');
  let capturedUpdatePayload = null;
  cookieValues.clear();
  query = ({ table, operation, payload, single }) => {
    if (table === 'auth_rate_limits') return { data: null };
    if (operation === 'update') {
      capturedUpdatePayload = payload;
      return { data: single ? { id: member.userId } : [{ id: member.userId }] };
    }
    const row = {
      ...memberRow,
      pin_hash: realHash,
      pin_lookup_hash: fakeLookupHash,
      deactivated_at: null,
    };
    return { data: single ? row : [row] };
  };

  // Pin matching only pin_lookup_hash must NOT authenticate
  const spoofedRes = await verifyPinAction('999999', member.username);
  assert.equal(spoofedRes.success, false);

  // Real PIN authenticates via verifyPinHash and clears rate limits
  const validRes = await verifyPinAction('482910', member.username);
  assert.equal(validRes.success, true);

  // Changing PIN must not store pin_lookup_hash
  cookieValues.set(COOKIE_NAME, createSessionToken(member));
  const changeRes = await changePinAction('482910', '739182', member.userId);
  assert.equal(changeRes.success, true);
  assert.equal('pin_lookup_hash' in capturedUpdatePayload, false);
});

test('VULN-02: getCurrentUserAction fails closed on DB error or deactivated owner session', async () => {
  const activeOwner = { ...member, userId: OWNER_USER_ID, username: 'owner', role: 'owner' };
  const deactivatedOwner = { ...activeOwner, isDeactivated: true };

  // 1. Primary query DB error must return null even for OWNER_USER_ID
  cookieValues.set(COOKIE_NAME, createSessionToken(activeOwner));
  query = () => ({ data: null, error: { message: 'connection refused' } });
  assert.equal(await getCurrentUserAction(), null);

  query = () => ({ data: null, error: { code: '42703', message: 'column session_version does not exist' } });
  assert.equal(await getCurrentUserAction(), null);

  for (const owner of [activeOwner, deactivatedOwner]) {
    cookieValues.set(COOKIE_NAME, createSessionToken(owner));
    query = () => ({ data: null, error: null });
    assert.equal(await getCurrentUserAction(), null);
  }
});

test('VULN-06: auth actions hide raw DB error strings and return generic safe errors', async () => {
  const currentHash = hashPin('123456');
  cookieValues.set(COOKIE_NAME, createSessionToken(member));

  let deactivatedAt = null;
  query = ({ table, operation, single }) => {
    if (table === 'auth_rate_limits') return { data: null };
    if (operation === 'update') {
      return { data: null, error: { message: 'PG_INTERNAL_SECRET_SCHEMA_DETAIL: constraint foo_bar' } };
    }
    const row = { ...memberRow, pin_hash: currentHash, deactivated_at: deactivatedAt };
    return { data: single ? row : [row] };
  };

  const changeRes = await changePinAction('123456', '246802', member.userId);
  assert.equal(changeRes.success, false);
  assert.doesNotMatch(changeRes.error, /PG_INTERNAL_SECRET_SCHEMA_DETAIL/);

  const deactivateRes = await deactivateAccountAction('123456', member.userId);
  assert.equal(deactivateRes.success, false);
  assert.doesNotMatch(deactivateRes.error, /PG_INTERNAL_SECRET_SCHEMA_DETAIL/);

  deactivatedAt = new Date().toISOString();
  cookieValues.set(COOKIE_NAME, createSessionToken({ ...member, isDeactivated: true }));
  const reactivateRes = await reactivateAccountAction(member.userId);
  assert.equal(reactivateRes.success, false);
  assert.equal(reactivateRes.error, 'Failed to reactivate account.');
});

test('VULN-08: lockSessionAction revokes tokens issued at/before lock while allowing immediate re-login', async () => {
  const issuedAt = Date.now();
  const lockedToken = createSessionToken({ ...member, issuedAt });
  cookieValues.set(COOKIE_NAME, lockedToken);

  let version = member.sessionVersion;
  query = ({ table, operation, payload, filters }) => {
    if (table === 'app_users' && operation === 'update') {
      assert.deepEqual(filters, [['eq', 'id', member.userId], ['eq', 'session_version', version]]);
      version = payload.session_version;
      return { data: null, error: null };
    }
    return {
      data: { ...memberRow, session_version: version },
    };
  };

  await lockSessionAction(member.userId);
  assert.equal(cookieValues.has(COOKIE_NAME), false);
  assert.notEqual(version, member.sessionVersion);

  // Replaying the pre-lock token (even in a copied cookie jar) must be rejected
  cookieValues.set(COOKIE_NAME, lockedToken);
  assert.equal(await getCurrentUserAction(), null);

  // A new token issued immediately after lock succeeds
  const freshToken = createSessionToken({ ...member, sessionVersion: version });
  cookieValues.set(COOKIE_NAME, freshToken);
  assert.equal((await getCurrentUserAction())?.userId, member.userId);
});

test('login reserves quota first and fails closed if the limiter is unavailable', async () => {
  cookieValues.clear();
  query = () => assert.fail('Credentials were read without reserving quota');
  try {
    reserve = (name, args) => {
      assert.equal(name, 'reserve_pin_attempt');
      assert.match(args.account_key, /^[a-f0-9]{64}$/);
      return { data: 120 };
    };
    assert.equal((await verifyPinAction('482910', member.username)).waitSeconds, 120);
    reserve = () => ({ data: null, error: { message: 'counter unavailable' } });
    assert.equal((await verifyPinAction('482910', member.username)).success, false);
    assert.equal(cookieValues.has(COOKIE_NAME), false);
  } finally {
    reserve = () => ({ data: 0, error: null });
  }
});

test('login selects just the requested account and issues its verified version', async () => {
  cookieValues.clear();
  const pin = '482910';
  const pinHash = await hashPinScrypt(pin);
  const secondAccount = { ...memberRow, id: '22222222-2222-2222-2222-222222222222', username: 'Second' };
  let version = member.sessionVersion;
  query = ({ operation, filters, single }) => {
    assert.ok(single);
    if (operation === 'update') {
      assert.deepEqual(filters, [['eq', 'id', secondAccount.id], ['eq', 'session_version', member.sessionVersion], ['eq', 'pin_hash', pinHash]]);
      return { data: version === member.sessionVersion ? { id: secondAccount.id } : null };
    }
    assert.deepEqual(filters, [['eq', 'username', secondAccount.username]]);
    return { data: { ...secondAccount, pin_hash: pinHash } };
  };
  assert.equal((await verifyPinAction(pin, secondAccount.username)).user?.userId, secondAccount.id);
  cookieValues.clear();
  version = '41111111-1111-1111-1111-111111111111';
  assert.equal((await verifyPinAction(pin, secondAccount.username)).success, false);
  assert.equal(cookieValues.has(COOKIE_NAME), false);
});

test('stale account changes are rejected before credential checks or mutations', async () => {
  const previousUserId = '33333333-3333-3333-3333-333333333333';
  const accountChanged = { success: false, error: 'The signed-in account changed. Lock and unlock Zenith to continue.' };
  let activeRow = memberRow;
  cookieValues.set(COOKIE_NAME, createSessionToken(member));
  query = ({ table, operation, filters }) => {
    assert.equal(table, 'app_users');
    assert.equal(operation, 'select');
    assert.deepEqual(filters, [['eq', 'id', member.userId]]);
    return { data: activeRow };
  };

  const originalReserve = reserve;
  reserve = () => assert.fail('Mismatched accounts must not reserve PIN attempts');
  try {
    assert.deepEqual(await changePinAction('482910', '237814', previousUserId), accountChanged);
    assert.deepEqual(await deactivateAccountAction('482910', previousUserId), accountChanged);
    assert.deepEqual(await changePinAction('482910', '237814'), accountChanged);
    assert.deepEqual(await deactivateAccountAction('482910'), accountChanged);
    activeRow = { ...memberRow, deactivated_at: new Date().toISOString() };
    cookieValues.set(COOKIE_NAME, createSessionToken({ ...member, isDeactivated: true }));
    assert.deepEqual(await reactivateAccountAction(previousUserId), accountChanged);
    assert.deepEqual(await reactivateAccountAction(), accountChanged);
  } finally {
    reserve = originalReserve;
  }
});

test('deactivation and reactivation invalidate earlier sessions and protect the cache key', async () => {
  const originalToken = createSessionToken(member);
  const row = { ...memberRow, pin_hash: hashPin('482910') };
  cookieValues.set(COOKIE_NAME, originalToken);
  query = ({ operation, payload, filters }) => {
    if (operation === 'update') {
      assert.ok(filters.some(([operator, column, value]) => (
        operator === 'eq' && column === 'session_version' && value === row.session_version
      )));
      Object.assign(row, payload);
    }
    return { data: { ...row } };
  };

  const key = await getVaultKeyAction(member.userId);
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(await getVaultKeyAction('other-account'), null);
  assert.equal((await deactivateAccountAction('482910', member.userId)).success, true);
  assert.notEqual(row.session_version, member.sessionVersion);

  const reactivation = await verifyPinAction('482910', member.username);
  assert.equal(reactivation.requiresReactivation, true);
  const pendingToken = cookieValues.get(COOKIE_NAME);
  assert.equal(await getVaultKeyAction(member.userId), null);
  const pendingVersion = row.session_version;
  assert.equal((await reactivateAccountAction(member.userId)).success, true);
  assert.notEqual(row.session_version, pendingVersion);
  assert.equal(await getVaultKeyAction(member.userId), key);

  for (const token of [originalToken, pendingToken]) {
    cookieValues.set(COOKIE_NAME, token);
    assert.equal(await getCurrentUserAction(), null);
    assert.equal(await getVaultKeyAction(member.userId), null);
  }
});

test('recordAccountVisitAction updates last_login_at without touching updated_at', async () => {
  cookieValues.set(COOKIE_NAME, createSessionToken(member));
  let updatedPayload = null;
  globalThis.authTestSupabase = {
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () => ({
          data: {
            ...memberRow,
            pin_changed_at: null,
            updated_at: new Date().toISOString(),
          },
        }),
        update: (payload) => {
          updatedPayload = payload;
          return builder;
        },
        then: (resolve) => resolve({ error: null }),
      };
      return builder;
    },
  };

  const result = await recordAccountVisitAction(member.userId);
  assert.equal(result.success, true);
  assert.ok(updatedPayload?.last_login_at);
  assert.equal(updatedPayload?.updated_at, undefined);
});
