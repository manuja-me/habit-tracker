import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const actionsSource = readFileSync(
  new URL('../src/lib/server/actions.ts', import.meta.url),
  'utf8'
);
const authSource = readFileSync(new URL('../src/lib/server/auth.ts', import.meta.url), 'utf8');
const callbackSource = readFileSync(
  new URL('../src/app/auth/callback/route.ts', import.meta.url),
  'utf8'
);

function extractExportedFunction(source, name) {
  const start = source.indexOf(`export async function ${name}`);
  assert.notEqual(start, -1, `Expected exported function ${name}`);
  const rest = source.slice(start + 1);
  const nextExport = rest.search(/\nexport\s+(?:async\s+function|interface|const)\b/);
  return nextExport === -1 ? source.slice(start) : source.slice(start, start + 1 + nextExport);
}

function extractInternalFunction(source, name) {
  const match = source.match(new RegExp(`(?:async )?function ${name}[\\s\\S]*?\\n\\}`));
  assert.ok(match, `Expected internal function ${name}`);
  return match[0];
}

test('actions.ts removes all legacy PIN, owner, service_role, and admin account remnants', () => {
  for (const forbidden of [
    'OWNER_USER_ID',
    'service_role',
    'SUPABASE_SERVICE_ROLE_KEY',
    'adminDeleteUserAction',
    'getAdminUsersAction',
    'createServiceSupabaseClient',
  ]) {
    assert.equal(
      actionsSource.includes(forbidden),
      false,
      `Forbidden remnant found in actions.ts: ${forbidden}`
    );
  }
});

test('actions.ts enforces requireAuth via requireExpectedAccount and scopes every table read/write to user.id', () => {
  const helperBody = extractInternalFunction(actionsSource, 'requireExpectedAccount');
  assert.ok(
    helperBody.includes('await requireAuth()'),
    'requireExpectedAccount must call requireAuth()'
  );
  assert.ok(
    helperBody.includes('auth.user.id !== expectedUserId'),
    'requireExpectedAccount must reject account mismatch'
  );

  const deleteHelperBody = extractInternalFunction(actionsSource, 'deleteOwnedRecord');
  assert.ok(
    deleteHelperBody.includes('await requireExpectedAccount(expectedUserId)'),
    'deleteOwnedRecord must enforce requireExpectedAccount'
  );
  assert.ok(deleteHelperBody.includes('isValidUuid(id)'), 'deleteOwnedRecord must validate UUID');
  assert.ok(
    deleteHelperBody.includes(".eq('user_id', user.id)"),
    'deleteOwnedRecord must scope delete to user.id'
  );
  assert.ok(
    deleteHelperBody.includes('getErrorMessage('),
    'deleteOwnedRecord must sanitize errors with getErrorMessage'
  );

  const upsertHelperBody = extractInternalFunction(actionsSource, 'upsertOwnedRecord');
  assert.match(
    upsertHelperBody,
    /\.upsert\(\{\s*\.\.\.payload,\s*(?:id,\s*)?user_id:\s*userId\s*\},\s*\{\s*onConflict:\s*'id'\s*\}\)/,
    'upsertOwnedRecord must perform a user-scoped .upsert(..., { onConflict: "id" })'
  );
  assert.equal(
    upsertHelperBody.includes('.select('),
    false,
    'upsertOwnedRecord must not run a pre-write .select() query'
  );
  assert.equal(
    upsertHelperBody.includes('.update('),
    false,
    'upsertOwnedRecord must use .upsert() rather than separate .update()'
  );
  assert.equal(
    upsertHelperBody.includes('.insert('),
    false,
    'upsertOwnedRecord must use .upsert() rather than separate .insert()'
  );

  const directlyScopedActions = [
    'getHabitsAndLogsAction',
    'getHistoricalHabitLogsAction',
    'recordAccountVisitAction',
    'reorderHabitsAction',
    'saveDayNoteAction',
    'savePausePeriodsAction',
    'getProjectsAction',
  ];

  for (const name of directlyScopedActions) {
    const body = extractExportedFunction(actionsSource, name);
    assert.ok(
      body.includes('await requireExpectedAccount(expectedUserId)'),
      `${name} must enforce requireExpectedAccount`
    );
    const hasUserScope =
      body.includes(".eq('user_id', user.id)") || body.includes(".eq('id', user.id)");
    assert.ok(hasUserScope, `${name} must scope DB operations to user.id`);
  }

  for (const name of ['saveHabitLogAction', 'saveHabitLogsBatchAction']) {
    const body = extractExportedFunction(actionsSource, name);
    assert.ok(
      body.includes('await requireExpectedAccount(expectedUserId)'),
      `${name} must enforce requireExpectedAccount`
    );
    assert.match(
      body,
      /buildHabitLogUpsertRow\([^)]*user\.id/,
      `${name} must scope upserted habit_logs rows to user.id`
    );
    assert.match(
      body,
      /\.from\('habit_logs'\)[\s\S]*?\.upsert\([\s\S]*?onConflict:\s*'habit_id,date'/,
      `${name} must upsert directly into habit_logs on (habit_id,date)`
    );
    assert.equal(
      body.includes('.select('),
      false,
      `${name} must not run a pre-write .select() query`
    );
  }

  const upsertDelegatedActions = [
    ['saveHabitAction', 'habits'],
    ['saveProjectAction', 'projects'],
    ['saveProjectGroupAction', 'project_groups'],
  ];

  for (const [name, table] of upsertDelegatedActions) {
    const body = extractExportedFunction(actionsSource, name);
    assert.ok(
      body.includes('await requireExpectedAccount(expectedUserId)'),
      `${name} must enforce requireExpectedAccount`
    );
    assert.match(
      body,
      new RegExp(`await upsertOwnedRecord\\(supabase,\\s*'${table}',\\s*[^,]+,\\s*user\\.id,`),
      `${name} must delegate user-scoped upsert to upsertOwnedRecord`
    );
    assert.equal(
      body.includes('.select('),
      false,
      `${name} must not run a pre-write .select() query`
    );
    assert.equal(body.includes('.update('), false, `${name} must not duplicate .update()`);
    assert.equal(body.includes('.insert('), false, `${name} must not duplicate .insert()`);
  }

  const deleteDelegatedActions = [
    ['deleteHabitAction', 'habits'],
    ['deleteProjectGroupAction', 'project_groups'],
    ['deleteProjectAction', 'projects'],
  ];

  for (const [name, table] of deleteDelegatedActions) {
    const body = extractExportedFunction(actionsSource, name);
    assert.match(
      body,
      new RegExp(`return deleteOwnedRecord\\(\\s*'${table}',`),
      `${name} must delegate to deleteOwnedRecord`
    );
    assert.equal(body.includes('.delete('), false, `${name} must not duplicate .delete()`);
  }
});

test('actions.ts validates UUIDs, numeric bounds, cross-row ownership, and suppresses raw DB error messages', () => {
  const validateHabit = extractInternalFunction(actionsSource, 'validateHabitFields');
  assert.ok(validateHabit.includes('isValidUuid(habit.id)'));
  assert.match(
    validateHabit,
    /habit\.target_value\s*<=\s*0\s*\|\|\s*habit\.target_value\s*>\s*1_000_000/
  );
  assert.match(validateHabit, /habit\.order\s*<\s*0\s*\|\|\s*habit\.order\s*>\s*100_000/);
  assert.ok(validateHabit.includes('isValidUuid(replacementId)'));
  assert.ok(
    validateHabit.includes('replacementId === habit.id'),
    'validateHabitFields must forbid self-replacement'
  );
  assert.ok(actionsSource.includes("'weekly'"), 'actions.ts must allow weekly frequency');
  assert.match(
    validateHabit,
    /Number\.isInteger\(habit\.weekly_target\)[\s\S]*?<\s*1[\s\S]*?>\s*7/,
    'validateHabitFields must validate weekly_target is an integer between 1 and 7'
  );
  assert.ok(
    validateHabit.includes("habit.frequency === 'weekly' && habit.nature === 'dont'"),
    'validateHabitFields must reject weekly frequency on quit habits'
  );

  const saveHabit = extractExportedFunction(actionsSource, 'saveHabitAction');
  assert.ok(
    saveHabit.includes('validateHabitFields(habit,'),
    'saveHabitAction must delegate validation to validateHabitFields'
  );
  assert.ok(
    saveHabit.includes('getWriteErrorMessage(') &&
      saveHabit.includes("'Replacement habit not found.'"),
    'saveHabitAction must map RLS/FK violations to safe replacement-habit error'
  );

  const saveLog = extractExportedFunction(actionsSource, 'saveHabitLogAction');
  assert.ok(
    saveLog.includes('validateHabitLogInput('),
    'saveHabitLogAction must delegate log validation to validateHabitLogInput'
  );
  assert.ok(
    saveLog.includes('buildHabitLogUpsertRow('),
    'saveHabitLogAction must delegate row normalization to buildHabitLogUpsertRow'
  );
  assert.ok(
    saveLog.includes('getWriteErrorMessage(') && saveLog.includes("'Habit not found.'"),
    'saveHabitLogAction must map RLS/FK violations to safe habit-not-found error'
  );

  const saveLogsBatch = extractExportedFunction(actionsSource, 'saveHabitLogsBatchAction');
  assert.ok(
    saveLogsBatch.includes('validateHabitLogInput('),
    'saveHabitLogsBatchAction must delegate log validation to validateHabitLogInput'
  );
  assert.ok(
    saveLogsBatch.includes('buildHabitLogUpsertRow('),
    'saveHabitLogsBatchAction must delegate row normalization to buildHabitLogUpsertRow'
  );
  assert.ok(
    saveLogsBatch.includes('getWriteErrorMessage(') && saveLogsBatch.includes("'Habit not found.'"),
    'saveHabitLogsBatchAction must map RLS/FK violations to safe habit-not-found error'
  );

  const bulkImport = extractExportedFunction(actionsSource, 'bulkImportDataAction');
  assert.ok(
    bulkImport.includes('validateHabitLogInput('),
    'bulkImportDataAction must delegate log validation to validateHabitLogInput'
  );
  assert.ok(
    bulkImport.includes('buildHabitLogUpsertRow('),
    'bulkImportDataAction must delegate row normalization to buildHabitLogUpsertRow'
  );

  const habitLogValidationSource = readFileSync(
    new URL('../src/lib/server/habit-log-validation.ts', import.meta.url),
    'utf8'
  );
  assert.ok(habitLogValidationSource.includes('isValidUuid(log.habit_id)'));
  assert.match(habitLogValidationSource, /log\.value\s*<\s*0\s*\|\|\s*log\.value\s*>\s*1_000_000/);
  assert.ok(habitLogValidationSource.includes('VALID_LOG_STATUSES.has(log.status)'));
  assert.ok(habitLogValidationSource.includes('status: resolvedStatus'));

  const getHabitsAndLogs = extractExportedFunction(actionsSource, 'getHabitsAndLogsAction');
  assert.ok(
    getHabitsAndLogs.includes('fetchActiveHabitLogs('),
    'getHabitsAndLogsAction must delegate log fetching to fetchActiveHabitLogs'
  );
  const logSyncSource = readFileSync(
    new URL('../src/lib/server/log-sync.ts', import.meta.url),
    'utf8'
  );
  assert.ok(
    logSyncSource.includes(
      "'id, habit_id, date, completed, value, status, created_at, updated_at, habits!inner(id)'"
    ),
    'log-sync.ts must select status column from habit_logs'
  );
  const habitDataSource = readFileSync(
    new URL('../src/lib/server/habit-data.ts', import.meta.url),
    'utf8'
  );
  assert.ok(
    habitDataSource.includes(
      "select('id, habit_id, date, completed, value, status, created_at, updated_at')"
    ),
    'habit-data.ts must select status column from habit_logs'
  );

  const reorder = extractExportedFunction(actionsSource, 'reorderHabitsAction');
  assert.ok(reorder.includes('isValidUuid(h.id)'));
  assert.match(reorder, /h\.order\s*<\s*0\s*\|\|\s*h\.order\s*>\s*100_000/);

  const saveProject = extractExportedFunction(actionsSource, 'saveProjectAction');
  assert.ok(saveProject.includes('isValidUuid(project?.id)'));
  assert.ok(saveProject.includes('isValidUuid(groupId)'));
  assert.ok(
    saveProject.includes('getWriteErrorMessage(') &&
      saveProject.includes("'Organization / person not found.'"),
    'saveProjectAction must map RLS/FK violations to safe organization-not-found error'
  );

  const saveProjectGroup = extractExportedFunction(actionsSource, 'saveProjectGroupAction');
  assert.ok(saveProjectGroup.includes('isValidUuid('), 'saveProjectGroupAction must validate UUID');

  const deleteHelperBody = extractInternalFunction(actionsSource, 'deleteOwnedRecord');
  assert.ok(deleteHelperBody.includes('isValidUuid('), 'deleteOwnedRecord must validate UUID');
  for (const name of ['deleteHabitAction', 'deleteProjectGroupAction', 'deleteProjectAction']) {
    const body = extractExportedFunction(actionsSource, name);
    assert.ok(body.includes('deleteOwnedRecord('), `${name} must delegate UUID validation`);
  }

  // Raw DB errors must go through getErrorMessage allowlist rather than being returned verbatim
  const errorHelper = actionsSource.match(/function getErrorMessage[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(errorHelper.includes('SAFE_CLIENT_ERRORS.has(err.message)'));
  assert.ok(errorHelper.includes('return defaultMessage;'));
  const writeErrorHelper = extractInternalFunction(actionsSource, 'getWriteErrorMessage');
  assert.ok(
    actionsSource.includes("'42501'") && actionsSource.includes("'23503'"),
    'actions.ts must map SQLSTATE 42501 and 23503 ownership/FK violations'
  );
  assert.ok(
    writeErrorHelper.includes('return getErrorMessage(err, defaultMessage);'),
    'getWriteErrorMessage must fall back to getErrorMessage for unmapped errors'
  );
  assert.equal(
    /\breturn\s+\{[^}]*error:\s*error\.message\b/.test(actionsSource),
    false,
    'must not return raw Supabase error.message'
  );
});

test('auth.ts verifies sessions with getUser(), never getSession(), and avoids account enumeration', () => {
  assert.equal(
    authSource.includes('getSession('),
    false,
    'auth.ts must never trust getSession() alone'
  );

  const requireAuthBody = extractExportedFunction(authSource, 'requireAuth');
  assert.ok(requireAuthBody.includes('supabase.auth.getUser()'));
  assert.ok(requireAuthBody.includes('isValidUuid(authUser.id)'));

  const signIn = extractExportedFunction(authSource, 'signInWithPasswordAction');
  assert.ok(signIn.includes("'Invalid email or password.'"));
  assert.equal(
    /\breturn\s+\{[^}]*error:\s*error\.message\b/.test(signIn),
    false,
    'signIn must use generic error'
  );

  const signUp = extractExportedFunction(authSource, 'signUpWithPasswordAction');
  assert.ok(signUp.includes('validatePassword('));
  assert.ok(signUp.includes('validateDisplayName('));
  assert.ok(
    signUp.includes('data.user.identities.length === 0'),
    'signUp must mask existing-email enumeration'
  );
  assert.equal(
    /\breturn\s+\{[^}]*error:\s*error\.message\b/.test(signUp),
    false,
    'signUp must suppress raw auth error.message'
  );

  const reset = extractExportedFunction(authSource, 'requestPasswordResetAction');
  const successReturns = reset.match(/return\s*\{\s*success:\s*true\s*\}/g) ?? [];
  assert.ok(
    successReturns.length >= 2,
    'requestPasswordResetAction must return generic success on both errors and exceptions'
  );
  assert.equal(
    /\breturn\s+\{[^}]*error:\s*error\.message\b/.test(reset),
    false,
    'reset must suppress raw auth error.message'
  );

  assert.ok(authSource.includes('safeAvatarUrl('));
  assert.ok(callbackSource.includes('sanitizeRedirectPath('));
  assert.ok(callbackSource.includes('exchangeCodeForSession('));
});

test('actions.ts removes count: exact from habit_logs queries and schema.sql indexes (user_id, updated_at DESC)', () => {
  assert.equal(
    actionsSource.includes("count: 'exact'"),
    false,
    'actions.ts must not issue { count: "exact" } queries on habit_logs'
  );
  const schemaSource = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  assert.ok(
    schemaSource.includes(
      'CREATE INDEX idx_habit_logs_user_updated_at ON public.habit_logs(user_id, updated_at DESC);'
    ),
    'schema.sql must define composite index on habit_logs(user_id, updated_at DESC)'
  );
});
