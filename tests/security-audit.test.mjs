import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migrationSql = readFileSync(
  new URL('../supabase/migrations/20261222000000_supabase_auth_schema.sql', import.meta.url),
  'utf8'
);
const schemaSql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const proxySource = readFileSync(new URL('../src/proxy.ts', import.meta.url), 'utf8');
const confettiSource = readFileSync(new URL('../src/lib/utils/confetti.ts', import.meta.url), 'utf8');

const TABLES = ['profiles', 'habits', 'habit_logs', 'day_notes', 'project_groups', 'projects'];

for (const [label, sql] of [
  ['migration SQL', migrationSql],
  ['schema.sql', schemaSql],
]) {
  test(`${label}: enables strict RLS on all 6 tables, revokes anon, uses (select auth.uid()), and pins search_path`, () => {
    for (const table of TABLES) {
      assert.ok(
        sql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`),
        `${label} must enable RLS on public.${table}`
      );
      assert.ok(
        new RegExp(`REVOKE\\s+ALL\\s+ON\\s+TABLE[\\s\\S]*?public\\.${table}[\\s\\S]*?FROM\\s+anon;`).test(sql),
        `${label} must revoke anon access on public.${table}`
      );
      assert.ok(
        sql.includes(`CREATE POLICY "${table}_select_own"`),
        `${label} must define select policy for ${table}`
      );
      assert.ok(
        sql.includes(`CREATE POLICY "${table}_insert_own"`),
        `${label} must define insert policy for ${table}`
      );
      assert.ok(
        sql.includes(`CREATE POLICY "${table}_update_own"`),
        `${label} must define update policy for ${table}`
      );
      assert.ok(
        sql.includes(`CREATE POLICY "${table}_delete_own"`),
        `${label} must define delete policy for ${table}`
      );
    }

    assert.ok(sql.includes('(select auth.uid())'), `${label} must wrap auth.uid() in (select auth.uid())`);
    const bareAuthUid = sql.replaceAll('(select auth.uid())', '').match(/\bauth\.uid\(\)/);
    assert.equal(bareAuthUid, null, `${label} must not contain unwrapped auth.uid() calls`);

    const searchPathMatches = sql.match(/SET search_path = public/g) ?? [];
    assert.ok(searchPathMatches.length >= 2, `${label} must pin SET search_path = public on both trigger functions`);

    // Cross-row ownership checks in RLS policies
    assert.match(
      sql,
      /CREATE POLICY "habit_logs_insert_own"[\s\S]*?FROM public\.habits h[\s\S]*?h\.id = habit_id[\s\S]*?h\.user_id = \(select auth\.uid\(\)\)/,
      `${label} must enforce parent habit ownership on habit_logs insert`
    );
    assert.match(
      sql,
      /CREATE POLICY "habit_logs_update_own"[\s\S]*?FROM public\.habits h[\s\S]*?h\.id = habit_id[\s\S]*?h\.user_id = \(select auth\.uid\(\)\)/,
      `${label} must enforce parent habit ownership on habit_logs update`
    );
    assert.match(
      sql,
      /CREATE POLICY "habits_insert_own"[\s\S]*?FROM public\.habits r[\s\S]*?r\.id = replacement_habit_id[\s\S]*?r\.user_id = \(select auth\.uid\(\)\)/,
      `${label} must enforce replacement_habit_id ownership on habits insert`
    );
    assert.match(
      sql,
      /CREATE POLICY "habits_update_own"[\s\S]*?FROM public\.habits r[\s\S]*?r\.id = replacement_habit_id[\s\S]*?r\.user_id = \(select auth\.uid\(\)\)/,
      `${label} must enforce replacement_habit_id ownership on habits update`
    );
    assert.match(
      sql,
      /CREATE POLICY "projects_insert_own"[\s\S]*?FROM public\.project_groups g[\s\S]*?g\.id = group_id[\s\S]*?g\.user_id = \(select auth\.uid\(\)\)/,
      `${label} must enforce group_id ownership on projects insert`
    );
  });

  test(`${label}: contains zero legacy PIN, 1001, or active app_users remnants`, () => {
    assert.equal(sql.includes('pin_hash'), false, `${label} must not contain pin_hash`);
    assert.equal(/\b1001\b/.test(sql), false, `${label} must not contain legacy 1001 owner ID`);

    // Only allow app_users inside the initial DROP TABLE IF EXISTS cleanup statement
    const withoutDropBlock = sql.replace(/DROP TABLE IF EXISTS[\s\S]*?CASCADE;/, '');
    assert.equal(withoutDropBlock.includes('app_users'), false, `${label} must not reference app_users outside DROP TABLE cleanup`);
  });
}

test('proxy.ts enforces nonce CSP, strict security headers, auth redirects, and zero hardcoded keys', () => {
  assert.ok(proxySource.includes('crypto.randomUUID()'), 'proxy.ts must generate a per-request nonce');
  assert.ok(proxySource.includes("'nonce-${nonce}'"), 'proxy.ts must attach nonce to script-src CSP');
  assert.ok(proxySource.includes("frame-ancestors 'none'"));
  assert.ok(proxySource.includes("response.headers.set('X-Content-Type-Options', 'nosniff')"));
  assert.ok(proxySource.includes("response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')"));
  assert.ok(proxySource.includes('supabase.auth.getUser()'), 'proxy.ts must validate session via getUser()');
  assert.equal(proxySource.includes('getSession('), false, 'proxy.ts must not trust getSession() alone');
  assert.match(proxySource, /if \(!hasUser && pathname === '\/'\)[\s\S]*?loginUrl\.pathname = '\/login'/);
  assert.match(proxySource, /if \(!supabaseConfig\)[\s\S]*?pathname === '\/'[\s\S]*?loginUrl\.pathname = '\/login'/);
  assert.match(
    proxySource,
    /pathname === '\/'[\s\S]*?searchParams\.has\('code'\)[\s\S]*?callbackUrl\.pathname = '\/auth\/callback'/,
    'proxy.ts must forward root PKCE ?code= callbacks to /auth/callback'
  );

  // No hardcoded JWTs, Supabase project URLs, or service_role keys
  assert.equal(/eyJ[A-Za-z0-9_-]{10,}/.test(proxySource), false, 'proxy.ts must not hardcode JWTs');
  assert.equal(/https:\/\/[a-z0-9-]+\.supabase\.co/i.test(proxySource), false, 'proxy.ts must not hardcode Supabase URL');
  assert.equal(proxySource.includes('service_role'), false, 'proxy.ts must not reference service_role');
});

test('confetti.ts disables web worker (CSP-safe) and respects reduced motion', () => {
  assert.ok(confettiSource.includes('useWorker: false'));
  assert.ok(confettiSource.includes('disableForReducedMotion: true'));
});
