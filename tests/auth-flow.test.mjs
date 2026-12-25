import assert from 'node:assert/strict';
import test from 'node:test';

const {
  isValidUuid,
  isValidEmail,
  validatePassword,
  validateDisplayName,
  sanitizeRedirectPath,
  safeAvatarUrl,
} = await import('../src/lib/auth/validation.ts');
const { getPublicSupabaseConfig, isSupabaseConfigured } =
  await import('../src/lib/supabase/config.ts');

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
