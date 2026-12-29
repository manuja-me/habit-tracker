import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const migrationSql = readFileSync(
  new URL('../supabase/migrations/20261222000000_supabase_auth_schema.sql', import.meta.url),
  'utf8'
);
const rlsFixMigrationSql = readFileSync(
  new URL('../supabase/migrations/20261223000000_fix_habits_rls_recursion.sql', import.meta.url),
  'utf8'
);
const schemaSql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const proxySource = readFileSync(new URL('../src/proxy.ts', import.meta.url), 'utf8');
const packageJsonSource = readFileSync(new URL('../package.json', import.meta.url), 'utf8');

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
        new RegExp(
          `REVOKE\\s+ALL\\s+ON\\s+TABLE[\\s\\S]*?public\\.${table}[\\s\\S]*?FROM\\s+anon;`
        ).test(sql),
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

    assert.ok(
      sql.includes('(select auth.uid())'),
      `${label} must wrap auth.uid() in (select auth.uid())`
    );
    const bareAuthUid = sql.replaceAll('(select auth.uid())', '').match(/\bauth\.uid\(\)/);
    assert.equal(bareAuthUid, null, `${label} must not contain unwrapped auth.uid() calls`);

    const searchPathMatches = sql.match(/SET search_path = public/g) ?? [];
    assert.ok(
      searchPathMatches.length >= 2,
      `${label} must pin SET search_path = public on both trigger functions`
    );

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
      /CREATE POLICY "projects_insert_own"[\s\S]*?FROM public\.project_groups g[\s\S]*?g\.id = group_id[\s\S]*?g\.user_id = \(select auth\.uid\(\)\)/,
      `${label} must enforce group_id ownership on projects insert`
    );
  });

  test(`${label}: contains zero legacy PIN, 1001, or active app_users remnants`, () => {
    assert.equal(sql.includes('pin_hash'), false, `${label} must not contain pin_hash`);
    assert.equal(/\b1001\b/.test(sql), false, `${label} must not contain legacy 1001 owner ID`);

    // Only allow app_users inside the initial DROP TABLE IF EXISTS cleanup statement
    const withoutDropBlock = sql.replace(/DROP TABLE IF EXISTS[\s\S]*?CASCADE;/, '');
    assert.equal(
      withoutDropBlock.includes('app_users'),
      false,
      `${label} must not reference app_users outside DROP TABLE cleanup`
    );
  });
}

for (const [label, sql] of [
  ['fix_habits_rls_recursion migration', rlsFixMigrationSql],
  ['schema.sql', schemaSql],
]) {
  test(`${label}: avoids habits RLS 42P17 recursion with pinned user_owns_habit helper`, () => {
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.user_owns_habit\(target_habit_id UUID\)[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = public[\s\S]*?user_id = \(select auth\.uid\(\)\)/,
      `${label} must define SECURITY DEFINER public.user_owns_habit with pinned search_path`
    );
    assert.ok(
      sql.includes('REVOKE ALL ON FUNCTION public.user_owns_habit(UUID) FROM PUBLIC, anon;'),
      `${label} must revoke public and anon execute on user_owns_habit`
    );
    assert.ok(
      sql.includes('GRANT EXECUTE ON FUNCTION public.user_owns_habit(UUID) TO authenticated;'),
      `${label} must grant execute on user_owns_habit to authenticated`
    );
    const bareAuthUid = sql.replaceAll('(select auth.uid())', '').match(/\bauth\.uid\(\)/);
    assert.equal(bareAuthUid, null, `${label} must not contain unwrapped auth.uid() calls`);

    for (const policy of ['habits_insert_own', 'habits_update_own']) {
      const match = sql.match(new RegExp(`CREATE POLICY "${policy}"[\\s\\S]*?;`));
      assert.ok(match, `${label} must define ${policy}`);
      assert.ok(
        match[0].includes('public.user_owns_habit(replacement_habit_id)'),
        `${label} ${policy} must validate replacement_habit_id via user_owns_habit`
      );
      assert.equal(
        /FROM\s+public\.habits\b/i.test(match[0]),
        false,
        `${label} ${policy} must not query public.habits directly (triggers 42P17)`
      );
    }
  });
}

test('proxy.ts enforces nonce CSP, strict security headers, auth redirects, and zero hardcoded keys', () => {
  assert.ok(
    proxySource.includes('crypto.randomUUID()'),
    'proxy.ts must generate a per-request nonce'
  );
  assert.ok(
    proxySource.includes("'nonce-${nonce}'"),
    'proxy.ts must attach nonce to script-src CSP'
  );
  assert.ok(proxySource.includes("frame-ancestors 'none'"));
  assert.ok(proxySource.includes("response.headers.set('X-Content-Type-Options', 'nosniff')"));
  assert.ok(
    proxySource.includes(
      "response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')"
    )
  );
  assert.ok(
    proxySource.includes('supabase.auth.getClaims('),
    'proxy.ts must validate session via getClaims()'
  );
  assert.equal(
    proxySource.includes('supabase.auth.getUser('),
    false,
    'proxy.ts must not call supabase.auth.getUser() directly'
  );
  assert.equal(
    proxySource.includes('getSession('),
    false,
    'proxy.ts must not trust getSession() alone'
  );
  assert.match(
    proxySource,
    /if \(!hasUser && pathname === '\/'\)[\s\S]*?redirectWithResponseCookies\([^)]*'\/login'/
  );
  assert.match(
    proxySource,
    /if \(!supabaseConfig\)[\s\S]*?pathname === '\/'[\s\S]*?loginUrl\.pathname = '\/login'/
  );
  assert.match(
    proxySource,
    /pathname === '\/'[\s\S]*?searchParams\.has\('code'\)[\s\S]*?callbackUrl\.pathname = '\/auth\/callback'/,
    'proxy.ts must forward root PKCE ?code= callbacks to /auth/callback'
  );

  // No hardcoded JWTs, Supabase project URLs, or service_role keys
  assert.equal(/eyJ[A-Za-z0-9_-]{10,}/.test(proxySource), false, 'proxy.ts must not hardcode JWTs');
  assert.equal(
    /https:\/\/[a-z0-9-]+\.supabase\.co/i.test(proxySource),
    false,
    'proxy.ts must not hardcode Supabase URL'
  );
  assert.equal(
    proxySource.includes('service_role'),
    false,
    'proxy.ts must not reference service_role'
  );
});

test('canvas-confetti overlay utility and dependency are removed', () => {
  assert.equal(existsSync(new URL('../src/lib/utils/confetti.ts', import.meta.url)), false);
  assert.equal(packageJsonSource.includes('canvas-confetti'), false);
});

test('weekly quota migration and schema.sql allow weekly frequency and validate weekly_target (1..7)', () => {
  const weeklyMigrationSql = readFileSync(
    new URL(
      '../supabase/migrations/20261225000003_add_weekly_quota_frequency.sql',
      import.meta.url
    ),
    'utf8'
  );

  for (const [label, sql] of [
    ['weekly quota migration', weeklyMigrationSql],
    ['schema.sql', schemaSql],
  ]) {
    assert.match(
      sql,
      /frequency IN \('daily', 'weekdays', 'weekends', 'custom', 'weekly'\)/,
      `${label} must allow 'weekly' frequency`
    );
    assert.match(
      sql,
      /weekly_target\s+INTEGER[\s\S]*?weekly_target BETWEEN 1 AND 7/,
      `${label} must define validated weekly_target (1..7)`
    );
    assert.match(
      sql,
      /frequency <> 'weekly' OR weekly_target BETWEEN 1 AND 7/,
      `${label} must require weekly_target between 1 and 7 for weekly habits`
    );
  }
});

test('dependabot.yml configures groups, 7-day cooldown, and major-version ignore rules', () => {
  const dependabotConfig = readFileSync(
    new URL('../.github/dependabot.yml', import.meta.url),
    'utf8'
  );

  const npmBlockMatch = dependabotConfig.match(
    /- package-ecosystem:\s*'npm'[\s\S]*?(?=\n\s*- package-ecosystem:|$)/
  );
  const actionsBlockMatch = dependabotConfig.match(
    /- package-ecosystem:\s*'github-actions'[\s\S]*?(?=\n\s*- package-ecosystem:|$)/
  );

  assert.ok(npmBlockMatch, 'dependabot.yml must configure npm updates');
  assert.ok(actionsBlockMatch, 'dependabot.yml must configure github-actions updates');

  const npmBlock = npmBlockMatch[0];
  const actionsBlock = actionsBlockMatch[0];

  assert.match(
    npmBlock,
    /cooldown:\s*\n\s+default-days:\s*7\b/,
    'npm updates must set a 7-day release cooldown'
  );
  assert.match(
    actionsBlock,
    /cooldown:\s*\n\s+default-days:\s*7\b/,
    'github-actions updates must set a 7-day release cooldown'
  );

  assert.match(
    npmBlock,
    /groups:[\s\S]*?dependency-type:\s*'production'[\s\S]*?update-types:\s*\n\s+- 'minor'\s*\n\s+- 'patch'/,
    'npm updates must group minor and patch production dependency updates'
  );
  assert.match(
    npmBlock,
    /groups:[\s\S]*?dependency-type:\s*'development'[\s\S]*?update-types:\s*\n\s+- 'minor'\s*\n\s+- 'patch'/,
    'npm updates must group minor and patch development dependency updates'
  );
  assert.match(
    actionsBlock,
    /groups:[\s\S]*?github-actions:[\s\S]*?update-types:\s*\n\s+- 'minor'\s*\n\s+- 'patch'/,
    'github-actions updates must group minor and patch action updates'
  );

  assert.match(
    npmBlock,
    /ignore:[\s\S]*?dependency-name:\s*'eslint'[\s\S]*?update-types:\s*\n\s+- 'version-update:semver-major'/,
    'npm updates must ignore eslint major version updates'
  );
  assert.match(
    npmBlock,
    /ignore:[\s\S]*?dependency-name:\s*'typescript'[\s\S]*?update-types:\s*\n\s+- 'version-update:semver-major'/,
    'npm updates must ignore typescript major version updates'
  );
  assert.match(
    npmBlock,
    /ignore:[\s\S]*?dependency-name:\s*'@types\/node'[\s\S]*?versions:\s*\n\s+- '>=23'/,
    'npm updates must ignore @types/node versions >=23 to match Node 22 in CI'
  );
});
