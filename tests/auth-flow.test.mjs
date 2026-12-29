import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const {
  hasRecoveryAmr,
  isLoopbackHost,
  isValidUuid,
  isValidEmail,
  parseConfiguredAppOrigin,
  validateEmail,
  validatePassword,
  validateDisplayName,
  sanitizeRedirectPath,
  safeAvatarUrl,
} = await import('../src/lib/auth/validation.ts');
const { getPublicSupabaseConfig, isSupabaseConfigured } =
  await import('../src/lib/supabase/config.ts');

let mockSupabaseClient = null;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return { url: 'mock://next-headers', shortCircuit: true };
    }
    if (specifier === '../supabase/server' && context.parentURL?.includes('/src/')) {
      return { url: 'mock://supabase-server', shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.includes('/src/')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://next-headers') {
      return {
        format: 'module',
        shortCircuit: true,
        source:
          'export async function headers() { return new Headers(); }\nexport async function cookies() { return { getAll: () => [], set: () => {} }; }',
      };
    }
    if (url === 'mock://supabase-server') {
      return {
        format: 'module',
        shortCircuit: true,
        source:
          'export async function createServerSupabaseClient() { return globalThis.__mockAuthSupabaseClient ?? null; }',
      };
    }
    return nextLoad(url, context);
  },
});

const { changePasswordAction, updatePasswordAction } = await import('../src/lib/server/auth.ts');

function setMockSupabase(client) {
  mockSupabaseClient = client;
  globalThis.__mockAuthSupabaseClient = mockSupabaseClient;
}

const TEST_USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const TEST_AUTH_USER = {
  id: TEST_USER_ID,
  email: 'alice@example.com',
  app_metadata: { provider: 'email' },
  user_metadata: { display_name: 'Alice' },
};

function createMockSupabase({
  user = TEST_AUTH_USER,
  claims = { sub: TEST_USER_ID, amr: [{ method: 'password', timestamp: 1700000000 }] },
  claimsError = null,
  signInError = null,
  updateUserError = null,
  signOutError = null,
} = {}) {
  const calls = [];
  return {
    calls,
    auth: {
      async getUser() {
        calls.push(['getUser']);
        if (!user) {
          return { data: { user: null }, error: { message: 'No session' } };
        }
        return { data: { user }, error: null };
      },
      async getClaims() {
        calls.push(['getClaims']);
        if (claimsError) {
          return { data: null, error: claimsError };
        }
        return { data: claims ? { claims } : null, error: null };
      },
      async signInWithPassword(credentials) {
        calls.push(['signInWithPassword', credentials]);
        if (signInError) {
          return { data: { user: null, session: null }, error: signInError };
        }
        return { data: { user, session: { access_token: 'fresh' } }, error: null };
      },
      async updateUser(attrs) {
        calls.push(['updateUser', attrs]);
        if (updateUserError) {
          return { data: { user: null }, error: updateUserError };
        }
        return { data: { user }, error: null };
      },
      async signOut(options) {
        calls.push(['signOut', options]);
        if (signOutError) {
          return { error: signOutError };
        }
        return { error: null };
      },
    },
  };
}

function withEnv(overrides, fn) {
  const keys = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const key of keys) {
    if (key in overrides) {
      if (overrides[key] === undefined) delete process.env[key];
      else process.env[key] = overrides[key];
    } else {
      delete process.env[key];
    }
  }
  try {
    return fn();
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('isValidUuid accepts RFC 4122 UUIDs and rejects malformed values', () => {
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidUuid('550E8400-E29B-41D4-A716-446655440000'), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(''), false);
  assert.equal(isValidUuid(null), false);
  assert.equal(isValidUuid(undefined), false);
});

test('isValidEmail accepts valid emails and rejects malformed or oversized inputs', () => {
  assert.equal(isValidEmail('alice@example.com'), true);
  assert.equal(isValidEmail('  alice.smith+tag@sub.example.co.uk  '), true);

  assert.equal(isValidEmail('alice.example.com'), false);
  assert.equal(isValidEmail('alice @example.com'), false);
  assert.equal(isValidEmail('alice@example .com'), false);
  assert.equal(isValidEmail('alice@domain'), false);
  assert.equal(isValidEmail('alice@domain.c'), false);
  assert.equal(isValidEmail('@example.com'), false);
  assert.equal(isValidEmail(`${'a'.repeat(244)}@example.com`), false);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail(null), false);
  assert.equal(isValidEmail(undefined), false);
});

test('validateEmail trims, lowercases, accepts valid addresses, and rejects invalid inputs', () => {
  assert.deepEqual(validateEmail('alice@example.com'), {
    valid: true,
    email: 'alice@example.com',
  });
  assert.deepEqual(validateEmail('  Alice.Smith+Tag@Sub.Example.CO.UK  '), {
    valid: true,
    email: 'alice.smith+tag@sub.example.co.uk',
  });

  const expectedError = {
    valid: false,
    error: 'Please enter a valid email address.',
  };
  assert.deepEqual(validateEmail(''), expectedError);
  assert.deepEqual(validateEmail('   '), expectedError);
  assert.deepEqual(validateEmail('alice.example.com'), expectedError);
  assert.deepEqual(validateEmail('alice @example.com'), expectedError);
  assert.deepEqual(validateEmail('alice@domain'), expectedError);
  assert.deepEqual(validateEmail('alice@domain.c'), expectedError);
  assert.deepEqual(validateEmail(`${'a'.repeat(244)}@example.com`), expectedError);
  assert.deepEqual(validateEmail(/** @type {any} */ (null)), expectedError);
  assert.deepEqual(validateEmail(/** @type {any} */ (undefined)), expectedError);
});

test('validatePassword enforces length bounds (8..128)', () => {
  assert.equal(validatePassword('').valid, false);
  assert.equal(validatePassword('1234567').valid, false);
  assert.equal(validatePassword('12345678').valid, true);
  assert.equal(validatePassword('a'.repeat(128)).valid, true);
  assert.equal(validatePassword('a'.repeat(129)).valid, false);
  assert.equal(validatePassword(/** @type {any} */ (null)).valid, false);
});

test('validateDisplayName trims whitespace and enforces 2..80 characters', () => {
  assert.equal(validateDisplayName('').valid, false);
  assert.equal(validateDisplayName('   ').valid, false);
  assert.equal(validateDisplayName(' a ').valid, false);
  assert.equal(validateDisplayName('Al').valid, true);
  assert.equal(validateDisplayName('  Alice  ').valid, true);
  assert.equal(validateDisplayName('x'.repeat(80)).valid, true);
  assert.equal(validateDisplayName('x'.repeat(81)).valid, false);
  assert.equal(validateDisplayName(/** @type {any} */ (undefined)).valid, false);
});

test('sanitizeRedirectPath blocks CWE-601 open redirects, auth loops, and preserves valid app paths', () => {
  const maliciousVectors = [
    '//evil.com',
    '//evil.com/path',
    'https://evil.com',
    'http://evil.com/login',
    '/\\evil.com',
    '\\evil.com',
    'javascript:alert(1)',
    '/javascript:alert(1)',
    '/foo:bar',
    '/login',
    '/login?next=/',
    '/register',
    '/register#top',
    '/valid\r\nSet-Cookie: evil=1',
    '/valid\u0000path',
    'relative/path',
    '',
    null,
    undefined,
  ];
  for (const vector of maliciousVectors) {
    assert.equal(
      sanitizeRedirectPath(vector),
      '/',
      `expected ${JSON.stringify(vector)} to sanitize to '/'`
    );
  }

  assert.equal(sanitizeRedirectPath('/'), '/');
  assert.equal(sanitizeRedirectPath('/?tab=week'), '/?tab=week');
  assert.equal(sanitizeRedirectPath('/reset-password'), '/reset-password');
  assert.equal(sanitizeRedirectPath('  /?view=projects#top  '), '/?view=projects#top');
});

test('isLoopbackHost matches loopback hosts with optional ports and rejects non-loopback values', () => {
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost('LOCALHOST'), true);
  assert.equal(isLoopbackHost('localhost:3000'), true);
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('127.0.0.1:8080'), true);
  assert.equal(isLoopbackHost('[::1]'), true);
  assert.equal(isLoopbackHost('[::1]:3000'), true);
  assert.equal(isLoopbackHost('  localhost:3000  '), true);

  assert.equal(isLoopbackHost('example.com'), false);
  assert.equal(isLoopbackHost('localhost.evil.com'), false);
  assert.equal(isLoopbackHost('127.0.0.2'), false);
  assert.equal(isLoopbackHost('::1'), false);
  assert.equal(isLoopbackHost('http://localhost:3000'), false);
  assert.equal(isLoopbackHost('localhost:abc'), false);
  assert.equal(isLoopbackHost(''), false);
  assert.equal(isLoopbackHost('   '), false);
  assert.equal(isLoopbackHost(null), false);
  assert.equal(isLoopbackHost(undefined), false);
});

test('parseConfiguredAppOrigin accepts HTTPS and loopback HTTP origins and rejects unsafe or invalid inputs', () => {
  assert.equal(parseConfiguredAppOrigin('https://app.example.com'), 'https://app.example.com');
  assert.equal(
    parseConfiguredAppOrigin('  https://app.example.com:8443/dashboard?tab=today#top  '),
    'https://app.example.com:8443'
  );
  assert.equal(parseConfiguredAppOrigin('http://localhost'), 'http://localhost');
  assert.equal(parseConfiguredAppOrigin('http://localhost:3000/auth'), 'http://localhost:3000');
  assert.equal(parseConfiguredAppOrigin('http://127.0.0.1'), 'http://127.0.0.1');
  assert.equal(parseConfiguredAppOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.equal(parseConfiguredAppOrigin('http://[::1]'), 'http://[::1]');
  assert.equal(parseConfiguredAppOrigin('http://[::1]:3000/login'), 'http://[::1]:3000');

  assert.equal(parseConfiguredAppOrigin('http://app.example.com'), null);
  assert.equal(parseConfiguredAppOrigin('http://localhost.evil.com'), null);
  assert.equal(parseConfiguredAppOrigin('http://127.0.0.2:3000'), null);
  assert.equal(parseConfiguredAppOrigin('https://user:pass@app.example.com'), null);
  assert.equal(parseConfiguredAppOrigin('https://user@app.example.com'), null);
  assert.equal(parseConfiguredAppOrigin('https://:pass@app.example.com'), null);
  assert.equal(parseConfiguredAppOrigin('http://user:pass@localhost:3000'), null);
  assert.equal(parseConfiguredAppOrigin('ftp://app.example.com'), null);
  assert.equal(parseConfiguredAppOrigin('javascript:alert(1)'), null);
  assert.equal(parseConfiguredAppOrigin('not-a-url'), null);
  assert.equal(parseConfiguredAppOrigin('http://localhost:notaport'), null);
  assert.equal(parseConfiguredAppOrigin(''), null);
  assert.equal(parseConfiguredAppOrigin('   '), null);
  assert.equal(parseConfiguredAppOrigin(null), null);
  assert.equal(parseConfiguredAppOrigin(undefined), null);
});

test('safeAvatarUrl accepts HTTPS URLs without credentials and rejects unsafe schemes', () => {
  assert.equal(
    safeAvatarUrl('https://lh3.googleusercontent.com/a/avatar-123'),
    'https://lh3.googleusercontent.com/a/avatar-123'
  );
  assert.equal(safeAvatarUrl('http://lh3.googleusercontent.com/a/avatar-123'), null);
  assert.equal(safeAvatarUrl('https://user:pass@example.com/avatar.png'), null);
  assert.equal(safeAvatarUrl('javascript:alert(1)'), null);
  assert.equal(safeAvatarUrl('data:image/png;base64,iVBORw0KGgo='), null);
  assert.equal(safeAvatarUrl(''), null);
  assert.equal(safeAvatarUrl(null), null);
  assert.equal(safeAvatarUrl(undefined), null);
});

test('getPublicSupabaseConfig validates scheme, credentials, loopback, and normalizes dashboard URLs', () => {
  withEnv({}, () => {
    assert.equal(getPublicSupabaseConfig(), null);
    assert.equal(isSupabaseConfigured(), false);
  });

  withEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: 'http://my-project.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-123',
    },
    () => {
      assert.equal(getPublicSupabaseConfig(), null);
      assert.equal(isSupabaseConfigured(), false);
    }
  );

  withEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: 'https://user:secret@my-project.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-123',
    },
    () => {
      assert.equal(getPublicSupabaseConfig(), null);
    }
  );

  withEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: 'https://your-project-url.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-123',
    },
    () => {
      assert.equal(getPublicSupabaseConfig(), null);
    }
  );

  withEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-anon-key',
    },
    () => {
      assert.deepEqual(getPublicSupabaseConfig(), {
        url: 'http://127.0.0.1:54321',
        anonKey: 'local-anon-key',
      });
      assert.equal(isSupabaseConfigured(), true);
    }
  );

  withEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.com/dashboard/project/abc123def',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'pub-key-456',
    },
    () => {
      assert.deepEqual(getPublicSupabaseConfig(), {
        url: 'https://abc123def.supabase.co',
        anonKey: 'pub-key-456',
      });
    }
  );

  withEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: '"https://abc123def.supabase.co/rest/v1/"',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '"anon-key-789"',
    },
    () => {
      assert.deepEqual(getPublicSupabaseConfig(), {
        url: 'https://abc123def.supabase.co',
        anonKey: 'anon-key-789',
      });
    }
  );
});

test('hasRecoveryAmr detects recovery AMR entries and rejects non-recovery methods', () => {
  assert.equal(hasRecoveryAmr([{ method: 'recovery', timestamp: 1700000000 }]), true);
  assert.equal(
    hasRecoveryAmr([
      { method: 'password', timestamp: 1700000000 },
      { method: 'recovery', timestamp: 1700000001 },
    ]),
    true
  );
  assert.equal(hasRecoveryAmr(['recovery']), true);
  assert.equal(hasRecoveryAmr(['RECOVERY']), true);

  assert.equal(hasRecoveryAmr([{ method: 'password', timestamp: 1700000000 }]), false);
  assert.equal(hasRecoveryAmr([{ method: 'mfa/recovery_code', timestamp: 1700000000 }]), false);
  assert.equal(hasRecoveryAmr(['password', 'otp', 'mfa/recovery_code']), false);
  assert.equal(hasRecoveryAmr([]), false);
  assert.equal(hasRecoveryAmr(null), false);
  assert.equal(hasRecoveryAmr(undefined), false);
  assert.equal(hasRecoveryAmr('recovery'), false);
});

test('changePasswordAction rejects missing, oversized, or incorrect current password without updating password', async () => {
  const mock = createMockSupabase();
  setMockSupabase(mock);

  const missingResult = await changePasswordAction('', 'ValidNewPass123!');
  assert.deepEqual(missingResult, { success: false, error: 'Current password is required.' });
  assert.equal(mock.calls.length, 0);

  const oversizedResult = await changePasswordAction('x'.repeat(129), 'ValidNewPass123!');
  assert.deepEqual(oversizedResult, { success: false, error: 'Current password is incorrect.' });
  assert.equal(mock.calls.length, 0);

  const wrongPasswordMock = createMockSupabase({
    signInError: { message: 'Invalid login credentials' },
  });
  setMockSupabase(wrongPasswordMock);

  const wrongResult = await changePasswordAction('WrongPass123!', 'ValidNewPass123!');
  assert.deepEqual(wrongResult, { success: false, error: 'Current password is incorrect.' });
  assert.deepEqual(
    wrongPasswordMock.calls.map(([name]) => name),
    ['getUser', 'signInWithPassword']
  );
  assert.deepEqual(wrongPasswordMock.calls[1][1], {
    email: 'alice@example.com',
    password: 'WrongPass123!',
  });
});

test('changePasswordAction re-authenticates, updates password, and revokes other sessions', async () => {
  const mock = createMockSupabase();
  setMockSupabase(mock);

  const result = await changePasswordAction('CurrentPass123!', 'BrandNewPass456!');
  assert.deepEqual(result, { success: true });
  assert.deepEqual(mock.calls, [
    ['getUser'],
    ['signInWithPassword', { email: 'alice@example.com', password: 'CurrentPass123!' }],
    ['updateUser', { password: 'BrandNewPass456!' }],
    ['signOut', { scope: 'others' }],
  ]);

  // If signOut({ scope: 'others' }) fails after updateUser succeeds, still report success cleanly.
  const signOutErrMock = createMockSupabase({
    signOutError: { message: 'Transient revoke error' },
  });
  setMockSupabase(signOutErrMock);
  const originalConsoleError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const partialResult = await changePasswordAction('CurrentPass123!', 'BrandNewPass789!');
    assert.deepEqual(partialResult, { success: true });
    assert.ok(
      signOutErrMock.calls.some(([name, opts]) => name === 'signOut' && opts?.scope === 'others')
    );
    assert.ok(logged.length >= 1, 'should log signOut error server-side');
  } finally {
    console.error = originalConsoleError;
  }
});

test('updatePasswordAction rejects non-recovery sessions and never calls updateUser', async () => {
  const normalSessionMock = createMockSupabase({
    claims: { sub: TEST_USER_ID, amr: [{ method: 'password', timestamp: 1700000000 }] },
  });
  setMockSupabase(normalSessionMock);

  const normalResult = await updatePasswordAction('ValidTestPass123!');
  assert.equal(normalResult.success, false);
  assert.match(normalResult.error ?? '', /new link/i);
  assert.deepEqual(
    normalSessionMock.calls.map(([name]) => name),
    ['getUser', 'getClaims']
  );

  const mfaRecoveryMock = createMockSupabase({
    claims: { sub: TEST_USER_ID, amr: [{ method: 'mfa/recovery_code', timestamp: 1700000000 }] },
  });
  setMockSupabase(mfaRecoveryMock);
  const mfaResult = await updatePasswordAction('ValidTestPass123!');
  assert.equal(mfaResult.success, false);
  assert.deepEqual(
    mfaRecoveryMock.calls.map(([name]) => name),
    ['getUser', 'getClaims']
  );

  const claimsErrorMock = createMockSupabase({
    claimsError: { message: 'Invalid JWT' },
  });
  setMockSupabase(claimsErrorMock);
  const claimsErrResult = await updatePasswordAction('ValidTestPass123!');
  assert.equal(claimsErrResult.success, false);
  assert.deepEqual(
    claimsErrorMock.calls.map(([name]) => name),
    ['getUser', 'getClaims']
  );
});

test('updatePasswordAction allows recovery sessions and revokes other sessions after update', async () => {
  const recoveryMock = createMockSupabase({
    claims: { sub: TEST_USER_ID, amr: [{ method: 'recovery', timestamp: 1700000000 }] },
  });
  setMockSupabase(recoveryMock);

  const result = await updatePasswordAction('RecoveredPass123!');
  assert.deepEqual(result, { success: true });
  assert.deepEqual(recoveryMock.calls, [
    ['getUser'],
    ['getClaims'],
    ['updateUser', { password: 'RecoveredPass123!' }],
    ['signOut', { scope: 'others' }],
  ]);

  const signOutErrMock = createMockSupabase({
    claims: { sub: TEST_USER_ID, amr: ['recovery'] },
    signOutError: { message: 'Network blip' },
  });
  setMockSupabase(signOutErrMock);
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const partialResult = await updatePasswordAction('RecoveredPass456!');
    assert.deepEqual(partialResult, { success: true });
    assert.ok(
      signOutErrMock.calls.some(([name, opts]) => name === 'signOut' && opts?.scope === 'others')
    );
  } finally {
    console.error = originalConsoleError;
  }
});

test('SettingsModal requires current password and submits to changePasswordAction', () => {
  const settingsSource = readFileSync(
    new URL('../src/components/SettingsModal.tsx', import.meta.url),
    'utf8'
  );
  assert.ok(
    settingsSource.includes('autoComplete="current-password"'),
    'SettingsModal must render a current-password input'
  );
  assert.ok(
    settingsSource.includes('changePasswordAction(currentPasswordInput, newPasswordInput)'),
    'SettingsModal must submit current and new password to changePasswordAction'
  );
  assert.equal(
    settingsSource.includes('updatePasswordAction'),
    false,
    'SettingsModal must not call recovery-only updatePasswordAction'
  );
});
