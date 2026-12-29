import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const HABIT_1 = '22222222-2222-4222-8222-222222222221';
const HABIT_2 = '22222222-2222-4222-8222-222222222222';
const HABIT_3 = '22222222-2222-4222-8222-222222222223';
const HABIT_4 = '22222222-2222-4222-8222-222222222224';
const HABIT_5 = '22222222-2222-4222-8222-222222222225';
const PROJECT_1 = '33333333-3333-4333-8333-333333333331';
const GROUP_1 = '44444444-4444-4444-8444-444444444441';

const storage = new Map();
globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  set onmessage(_handler) {}
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

// Controllable mock harness for proxy + server supabase client
const harness = {
  proxyGetClaimsCalls: 0,
  proxyHasUser: false,
  supabaseClient: null,
};
globalThis.__perfTestHarness = harness;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react') {
      return {
        url: 'data:text/javascript,export const useEffect = () => {}, useCallback = fn => fn, useSyncExternalStore = (_, snapshot) => snapshot();',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const headers = async () => new Headers();',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/server') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          function createCookieStore() {
            const map = new Map();
            return {
              getAll() { return [...map.values()]; },
              set(nameOrObj, value, options) {
                if (typeof nameOrObj === 'object' && nameOrObj !== null) {
                  map.set(nameOrObj.name, nameOrObj);
                } else {
                  map.set(nameOrObj, { name: nameOrObj, value, options });
                }
              },
            };
          }
          export class NextResponse {
            constructor(status = 200, redirectUrl = null) {
              this.status = status;
              this.redirectUrl = redirectUrl;
              this.headers = new Headers();
              this.cookies = createCookieStore();
            }
            static next() {
              return new NextResponse(200, null);
            }
            static redirect(url) {
              return new NextResponse(307, typeof url === 'string' ? url : url.toString());
            }
          }
          export class NextRequest {}
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@supabase/ssr') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export function createServerClient() {
            return {
              auth: {
                async getClaims() {
                  globalThis.__perfTestHarness.proxyGetClaimsCalls++;
                  if (globalThis.__perfTestHarness.proxyHasUser) {
                    return { data: { claims: { sub: '${USER_ID}' } }, error: null };
                  }
                  return { data: null, error: null };
                },
              },
            };
          }
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier.startsWith('@/')) {
      return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    }
    if (specifier === '../supabase/server') {
      return {
        url: 'data:text/javascript,export async function createServerSupabaseClient() { return globalThis.__perfTestHarness.supabaseClient; }',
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

const { proxy } = await import('../src/proxy.ts');
const { requireAuth, updateProfileAction } = await import('../src/lib/server/auth.ts');
const {
  getHabitsAndLogsAction,
  saveHabitAction,
  saveHabitLogAction,
  saveHabitLogsBatchAction,
  saveDayNoteAction,
  saveProjectAction,
  saveProjectGroupAction,
} = await import('../src/lib/server/actions.ts');
const { purgeExpiredDayNotes } = await import('../src/lib/server/habit-data.ts');
const { useHabitStore, setCurrentUser, clearLocalUserData } = await import('../src/lib/store.ts');

function createMockSupabase(handler) {
  const calls = [];
  let inFlight = 0;
  let maxConcurrency = 0;

  const track = async (entry, fn) => {
    calls.push(entry);
    inFlight++;
    if (inFlight > maxConcurrency) maxConcurrency = inFlight;
    try {
      return await fn();
    } finally {
      inFlight--;
    }
  };

  const client = {
    calls,
    get maxConcurrency() {
      return maxConcurrency;
    },
    auth: {
      async getUser() {
        return track({ kind: 'auth.getUser' }, async () => {
          if (handler?.getUser) return handler.getUser();
          return {
            data: {
              user: {
                id: USER_ID,
                email: 'alice@example.com',
                user_metadata: { display_name: 'Meta Alice' },
                app_metadata: { provider: 'email' },
              },
            },
            error: null,
          };
        });
      },
      async updateUser(payload) {
        return track({ kind: 'auth.updateUser', payload }, async () => ({
          data: { user: { id: USER_ID } },
          error: null,
        }));
      },
    },
    from(table) {
      const state = {
        table,
        op: null,
        columns: null,
        payload: null,
        filters: [],
        options: null,
      };
      const execute = () =>
        track(
          {
            kind: 'db',
            table: state.table,
            op: state.op,
            columns: state.columns,
            payload: state.payload,
            filters: [...state.filters],
            options: state.options,
          },
          async () => {
            if (handler?.query) return handler.query(state);
            return { data: null, error: null, count: 0 };
          }
        );

      const builder = {
        select(columns, options) {
          state.op = 'select';
          state.columns = columns;
          state.options = options ?? null;
          return builder;
        },
        insert(payload) {
          state.op = 'insert';
          state.payload = payload;
          return builder;
        },
        update(payload) {
          state.op = 'update';
          state.payload = payload;
          return builder;
        },
        upsert(payload, options) {
          state.op = 'upsert';
          state.payload = payload;
          state.options = options ?? null;
          return builder;
        },
        delete() {
          state.op = 'delete';
          return builder;
        },
        eq(col, val) {
          state.filters.push(['eq', col, val]);
          return builder;
        },
        in(col, vals) {
          state.filters.push(['in', col, vals]);
          return builder;
        },
        gte(col, val) {
          state.filters.push(['gte', col, val]);
          return builder;
        },
        gt(col, val) {
          state.filters.push(['gt', col, val]);
          return builder;
        },
        lte(col, val) {
          state.filters.push(['lte', col, val]);
          return builder;
        },
        lt(col, val) {
          state.filters.push(['lt', col, val]);
          return builder;
        },
        or(expr) {
          state.filters.push(['or', expr]);
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        range() {
          return builder;
        },
        maybeSingle() {
          return execute();
        },
        then(resolve, reject) {
          return execute().then(resolve, reject);
        },
      };
      return builder;
    },
  };
  return client;
}

function makeMockRequest(urlStr, method = 'GET', headersInit = {}) {
  const url = new URL(urlStr);
  const headers = new Headers(headersInit);
  const cookiesMap = new Map();
  return {
    method,
    headers,
    nextUrl: Object.assign(new URL(url.toString()), {
      clone() {
        return new URL(url.toString());
      },
    }),
    cookies: {
      getAll() {
        return [...cookiesMap.values()];
      },
      set(name, value) {
        cookiesMap.set(name, { name, value });
      },
    },
  };
}

test('proxy() skips supabase.auth.getClaims() on Server Action POSTs while preserving CSP and GET redirects', async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key-test';

  try {
    harness.proxyGetClaimsCalls = 0;
    harness.proxyHasUser = false;

    const actionReq = makeMockRequest('https://app.example.com/', 'POST', {
      'next-action': 'action-id-123',
    });
    const actionRes = await proxy(actionReq);
    assert.equal(
      harness.proxyGetClaimsCalls,
      0,
      'Server Action POST must not call proxy getClaims()'
    );
    assert.equal(actionRes.status, 200);
    assert.ok(actionRes.headers.get('Content-Security-Policy'));
    assert.equal(actionRes.headers.get('X-Content-Type-Options'), 'nosniff');

    const getReq = makeMockRequest('https://app.example.com/', 'GET');
    const getRes = await proxy(getReq);
    assert.equal(harness.proxyGetClaimsCalls, 1, 'GET / navigation must call proxy getClaims()');
    assert.equal(getRes.status, 307);
    assert.equal(new URL(getRes.redirectUrl).pathname, '/login');
    assert.ok(getRes.headers.get('Content-Security-Policy'));
  } finally {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
  }
});

test('requireAuth() skips profiles SELECT by default and queries profiles when includeProfile is true', async () => {
  const mock1 = createMockSupabase();
  harness.supabaseClient = mock1;
  const authDefault = await requireAuth();
  assert.equal(authDefault.user.id, USER_ID);
  assert.equal(authDefault.user.displayName, 'Meta Alice');
  assert.equal(
    mock1.calls.filter((c) => c.kind === 'db' && c.table === 'profiles').length,
    0,
    'requireAuth() must not query profiles by default'
  );

  const mock2 = createMockSupabase({
    query(state) {
      if (state.table === 'profiles' && state.op === 'select') {
        return {
          data: {
            display_name: 'Profile Alice',
            avatar_url: 'https://lh3.googleusercontent.com/a/alice',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = mock2;
  const authWithProfile = await requireAuth({ includeProfile: true });
  assert.equal(authWithProfile.user.displayName, 'Profile Alice');
  assert.equal(authWithProfile.user.avatarUrl, 'https://lh3.googleusercontent.com/a/alice');
  assert.equal(mock2.calls.filter((c) => c.kind === 'db' && c.table === 'profiles').length, 1);

  const mock3 = createMockSupabase({
    query(state) {
      if (state.table === 'profiles' && state.op === 'select') {
        return {
          data: {
            display_name: 'Old Name',
            avatar_url: 'https://lh3.googleusercontent.com/a/avatar',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = mock3;
  const updated = await updateProfileAction('New Name');
  assert.equal(updated.success, true);
  assert.equal(updated.user?.displayName, 'New Name');
  assert.equal(updated.user?.avatarUrl, 'https://lh3.googleusercontent.com/a/avatar');
});

test('getHabitsAndLogsAction runs one profiles query and populates user summary from it', async () => {
  const mock = createMockSupabase({
    query(state) {
      if (state.table === 'profiles' && state.op === 'select') {
        return {
          data: {
            display_name: 'Custom Profile Name',
            avatar_url: 'https://lh3.googleusercontent.com/a/custom',
            last_seen_at: '2026-12-24T10:00:00.000Z',
            updated_at: '2026-12-24T09:00:00.000Z',
          },
          error: null,
        };
      }
      if (state.table === 'habits' || state.table === 'habit_logs' || state.table === 'day_notes') {
        return { data: [], error: null, count: 0 };
      }
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = mock;

  const res = await getHabitsAndLogsAction(USER_ID);
  assert.equal(res.success, true);
  assert.equal(res.user?.username, 'Custom Profile Name');
  assert.equal(res.user?.avatarUrl, 'https://lh3.googleusercontent.com/a/custom');
  assert.equal(res.lastActiveAt, '2026-12-24T10:00:00.000Z');
  assert.equal(
    mock.calls.filter((c) => c.kind === 'db' && c.table === 'profiles').length,
    1,
    'getHabitsAndLogsAction must only query profiles once'
  );
});

test('saveHabitAction, saveHabitLogAction, saveProjectAction, and saveProjectGroupAction execute in 2 total hops with 0 pre-write SELECTs', async () => {
  // 1. saveHabitAction with replacement_habit_id
  const habitMock = createMockSupabase();
  harness.supabaseClient = habitMock;

  const habitRes = await saveHabitAction(
    {
      id: HABIT_1,
      title: 'Quit scrolling',
      description: '',
      category: 'mindfulness',
      color: '#A83B24',
      icon: 'Flame',
      type: 'boolean',
      nature: 'dont',
      replacement_habit_id: HABIT_2,
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      custom_days: [],
      archived: false,
      order: 0,
      created_at: '2026-12-25T00:00:00.000Z',
    },
    USER_ID
  );
  assert.equal(habitRes.success, true);
  assert.equal(habitMock.calls.length, 2, 'saveHabitAction must take exactly 2 Supabase hops');
  assert.equal(habitMock.calls[0].kind, 'auth.getUser');
  assert.equal(habitMock.calls[1].table, 'habits');
  assert.equal(habitMock.calls[1].op, 'upsert');
  assert.equal(habitMock.calls[1].payload.user_id, USER_ID);
  assert.deepEqual(habitMock.calls[1].options, { onConflict: 'id' });
  assert.equal(
    habitMock.calls.filter((c) => c.kind === 'db' && c.op === 'select').length,
    0,
    'saveHabitAction must not issue pre-write SELECT queries'
  );

  // 2. saveHabitLogAction
  const logMock = createMockSupabase();
  harness.supabaseClient = logMock;

  const logRes = await saveHabitLogAction(
    {
      id: 'log-1',
      habit_id: HABIT_1,
      date: '2026-12-25',
      completed: true,
      value: 1,
      created_at: '2026-12-25T00:00:00.000Z',
      updated_at: '2026-12-25T00:00:00.000Z',
    },
    USER_ID
  );
  assert.equal(logRes.success, true);
  assert.equal(logMock.calls.length, 2, 'saveHabitLogAction must take exactly 2 Supabase hops');
  assert.equal(logMock.calls[0].kind, 'auth.getUser');
  assert.equal(logMock.calls[1].table, 'habit_logs');
  assert.equal(logMock.calls[1].op, 'upsert');
  assert.equal(logMock.calls[1].payload.user_id, USER_ID);
  assert.deepEqual(logMock.calls[1].options, { onConflict: 'habit_id,date' });
  assert.equal(
    logMock.calls.filter((c) => c.kind === 'db' && c.op === 'select').length,
    0,
    'saveHabitLogAction must not issue pre-write SELECT queries'
  );

  // 3. saveProjectAction with group_id
  const projectMock = createMockSupabase();
  harness.supabaseClient = projectMock;

  const projectRes = await saveProjectAction(
    {
      id: PROJECT_1,
      title: 'Ship v2',
      notes: 'Fast writes',
      status: 'active',
      group_id: GROUP_1,
      tasks: [],
      order: 0,
      created_at: '2026-12-25T00:00:00.000Z',
    },
    USER_ID
  );
  assert.equal(projectRes.success, true);
  assert.equal(projectMock.calls.length, 2, 'saveProjectAction must take exactly 2 Supabase hops');
  assert.equal(projectMock.calls[0].kind, 'auth.getUser');
  assert.equal(projectMock.calls[1].table, 'projects');
  assert.equal(projectMock.calls[1].op, 'upsert');
  assert.equal(projectMock.calls[1].payload.user_id, USER_ID);
  assert.deepEqual(projectMock.calls[1].options, { onConflict: 'id' });
  assert.equal(
    projectMock.calls.filter((c) => c.kind === 'db' && c.op === 'select').length,
    0,
    'saveProjectAction must not issue pre-write SELECT queries'
  );

  // 4. saveProjectGroupAction
  const groupMock = createMockSupabase();
  harness.supabaseClient = groupMock;

  const groupRes = await saveProjectGroupAction(
    {
      id: GROUP_1,
      name: 'Acme Corp',
      kind: 'org',
      color: '#A83B24',
    },
    USER_ID
  );
  assert.equal(groupRes.success, true);
  assert.equal(
    groupMock.calls.length,
    2,
    'saveProjectGroupAction must take exactly 2 Supabase hops'
  );
  assert.equal(groupMock.calls[0].kind, 'auth.getUser');
  assert.equal(groupMock.calls[1].table, 'project_groups');
  assert.equal(groupMock.calls[1].op, 'upsert');
  assert.equal(groupMock.calls[1].payload.user_id, USER_ID);
  assert.deepEqual(groupMock.calls[1].options, { onConflict: 'id' });
  assert.equal(
    groupMock.calls.filter((c) => c.kind === 'db' && c.op === 'select').length,
    0,
    'saveProjectGroupAction must not issue pre-write SELECT queries'
  );
});

test('saveDayNoteAction returns in 2 awaited hops without awaiting purgeExpiredDayNotes', async () => {
  let releasePurge;
  const slowPurge = new Promise((resolve) => {
    releasePurge = resolve;
  });

  const mock = createMockSupabase({
    async query(state) {
      if (state.table === 'day_notes' && state.op === 'delete') {
        await slowPurge;
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = mock;

  const res = await Promise.race([
    saveDayNoteAction('2026-12-25', 'Focus on deep work', USER_ID),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('saveDayNoteAction blocked on purgeExpiredDayNotes')), 200)
    ),
  ]);
  assert.equal(res.success, true);

  // Release background purge to keep event loop clean
  releasePurge();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(mock.calls.filter((c) => c.kind === 'auth.getUser').length, 1);
  assert.equal(mock.calls.filter((c) => c.kind === 'db' && c.table === 'profiles').length, 0);
  assert.equal(
    mock.calls.filter((c) => c.kind === 'db' && c.table === 'day_notes' && c.op === 'upsert')
      .length,
    1
  );
});

test('saveHabitLogsBatchAction bulk upserts directly in 2 total hops and maps 42501/23503 safely across write actions', async () => {
  const mock = createMockSupabase();
  harness.supabaseClient = mock;

  const res = await saveHabitLogsBatchAction(
    [
      {
        id: 'a',
        habit_id: HABIT_1,
        date: '2026-12-23',
        completed: true,
        value: 1,
        created_at: '2026-12-25T00:00:00.000Z',
        updated_at: '2026-12-25T00:00:00.000Z',
      },
      {
        id: 'b',
        habit_id: HABIT_1,
        date: '2026-12-24',
        completed: true,
        value: 1,
        created_at: '2026-12-25T00:00:00.000Z',
        updated_at: '2026-12-25T00:00:00.000Z',
      },
      {
        id: 'c',
        habit_id: HABIT_2,
        date: '2026-12-24',
        completed: true,
        value: 3,
        created_at: '2026-12-25T00:00:00.000Z',
        updated_at: '2026-12-25T00:00:00.000Z',
      },
    ],
    USER_ID
  );

  assert.equal(res.success, true);
  assert.equal(mock.calls.length, 2, 'Batch log save must take exactly 2 Supabase hops');
  assert.equal(mock.calls[0].kind, 'auth.getUser');
  assert.equal(mock.calls[1].table, 'habit_logs');
  assert.equal(mock.calls[1].op, 'upsert');
  assert.equal(mock.calls[1].payload.length, 3);
  assert.equal(
    mock.calls.filter((c) => c.kind === 'db' && c.op === 'select').length,
    0,
    'saveHabitLogsBatchAction must not issue pre-write SELECT queries'
  );

  // SQLSTATE 42501 (RLS violation) and 23503 (FK violation) map to safe messages without leaking raw DB errors
  for (const code of ['42501', '23503']) {
    const rawError = { code, message: `secret postgres detail for ${code}` };
    harness.supabaseClient = createMockSupabase({
      query() {
        return { data: null, error: rawError };
      },
    });

    const batchErr = await saveHabitLogsBatchAction(
      [
        {
          id: 'a',
          habit_id: HABIT_1,
          date: '2026-12-24',
          completed: true,
          value: 1,
          created_at: '2026-12-25T00:00:00.000Z',
          updated_at: '2026-12-25T00:00:00.000Z',
        },
      ],
      USER_ID
    );
    assert.equal(batchErr.success, false);
    assert.equal(batchErr.error, 'Habit not found.');

    const singleLogErr = await saveHabitLogAction(
      {
        id: 'a',
        habit_id: HABIT_1,
        date: '2026-12-24',
        completed: true,
        value: 1,
        created_at: '2026-12-25T00:00:00.000Z',
        updated_at: '2026-12-25T00:00:00.000Z',
      },
      USER_ID
    );
    assert.equal(singleLogErr.success, false);
    assert.equal(singleLogErr.error, 'Habit not found.');

    const habitWithRepErr = await saveHabitAction(
      {
        id: HABIT_1,
        title: 'Quit scrolling',
        description: '',
        category: 'mindfulness',
        color: '#A83B24',
        icon: 'Flame',
        type: 'boolean',
        nature: 'dont',
        replacement_habit_id: HABIT_2,
        target_value: 1,
        target_unit: '',
        frequency: 'daily',
        custom_days: [],
        archived: false,
        order: 0,
        created_at: '2026-12-25T00:00:00.000Z',
      },
      USER_ID
    );
    assert.equal(habitWithRepErr.success, false);
    assert.equal(habitWithRepErr.error, 'Replacement habit not found.');

    const habitNoRepErr = await saveHabitAction(
      {
        id: HABIT_1,
        title: 'Read daily',
        description: '',
        category: 'learning',
        color: '#A83B24',
        icon: 'Flame',
        type: 'boolean',
        nature: 'do',
        target_value: 1,
        target_unit: '',
        frequency: 'daily',
        custom_days: [],
        archived: false,
        order: 0,
        created_at: '2026-12-25T00:00:00.000Z',
      },
      USER_ID
    );
    assert.equal(habitNoRepErr.success, false);
    assert.equal(habitNoRepErr.error, 'Failed to save habit');

    const projectWithGroupErr = await saveProjectAction(
      {
        id: PROJECT_1,
        title: 'Ship v2',
        notes: '',
        status: 'active',
        group_id: GROUP_1,
        tasks: [],
        order: 0,
        created_at: '2026-12-25T00:00:00.000Z',
      },
      USER_ID
    );
    assert.equal(projectWithGroupErr.success, false);
    assert.equal(projectWithGroupErr.error, 'Organization / person not found.');

    const projectNoGroupErr = await saveProjectAction(
      {
        id: PROJECT_1,
        title: 'Ship v2',
        notes: '',
        status: 'active',
        group_id: null,
        tasks: [],
        order: 0,
        created_at: '2026-12-25T00:00:00.000Z',
      },
      USER_ID
    );
    assert.equal(projectNoGroupErr.success, false);
    assert.equal(projectNoGroupErr.error, 'Failed to save project');
  }

  // When a mixed batch hits 23503/42501, partitions owned vs. unowned habits and upserts owned logs
  const unownedMock = createMockSupabase({
    query(state) {
      if (state.table === 'habit_logs' && state.op === 'upsert') {
        if (state.payload.some((row) => row.habit_id !== HABIT_1)) {
          return { data: null, error: { code: '23503', message: 'fk violation' } };
        }
        return { data: null, error: null };
      }
      if (state.table === 'habits' && state.op === 'select') {
        return { data: [{ id: HABIT_1 }], error: null };
      }
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = unownedMock;
  const partial = await saveHabitLogsBatchAction(
    [
      {
        id: 'a',
        habit_id: HABIT_1,
        date: '2026-12-24',
        completed: true,
        value: 1,
        created_at: '2026-12-25T00:00:00.000Z',
        updated_at: '2026-12-25T00:00:00.000Z',
      },
      {
        id: 'b',
        habit_id: HABIT_2,
        date: '2026-12-24',
        completed: true,
        value: 1,
        created_at: '2026-12-25T00:00:00.000Z',
        updated_at: '2026-12-25T00:00:00.000Z',
      },
    ],
    USER_ID
  );
  assert.equal(partial.success, true);
  assert.deepEqual(partial.missingHabitIds, [HABIT_2]);
  const logUpserts = unownedMock.calls.filter((c) => c.table === 'habit_logs');
  assert.equal(
    logUpserts.length,
    2,
    'Initial batch upsert fails with 23503, then owned subset succeeds'
  );
  assert.equal(logUpserts[1].payload.length, 1);
  assert.equal(logUpserts[1].payload[0].habit_id, HABIT_1);

  // Unmapped DB error codes fall back to the action's generic default error message
  harness.supabaseClient = createMockSupabase({
    query() {
      return { data: null, error: { code: '57014', message: 'internal statement timeout detail' } };
    },
  });
  const unmappedErr = await saveHabitLogAction(
    {
      id: 'a',
      habit_id: HABIT_1,
      date: '2026-12-24',
      completed: true,
      value: 1,
      created_at: '2026-12-25T00:00:00.000Z',
      updated_at: '2026-12-25T00:00:00.000Z',
    },
    USER_ID
  );
  assert.equal(unmappedErr.success, false);
  assert.equal(unmappedErr.error, 'Failed to save habit log');
});

test('store batches absence logs into 2 total hops and sends only changed habits on reorder', async () => {
  clearLocalUserData();
  storage.clear();

  const user = {
    id: USER_ID,
    username: 'Alice',
    email: 'alice@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  setCurrentUser(user);

  const seedHabits = [HABIT_1, HABIT_2, HABIT_3, HABIT_4, HABIT_5].map((id, idx) => ({
    id,
    user_id: USER_ID,
    title: `Habit ${idx + 1}`,
    description: '',
    category: 'productivity',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    target_value: 1,
    target_unit: '',
    frequency: 'daily',
    custom_days: [],
    archived: false,
    sort_order: idx,
    created_at: '2026-12-20T00:00:00.000Z',
  }));

  // Initial sync to populate habits in store
  harness.supabaseClient = createMockSupabase({
    query(state) {
      if (state.table === 'habits' && state.op === 'select') {
        return { data: seedHabits, error: null };
      }
      if (state.table === 'habit_logs' || state.table === 'day_notes') {
        return { data: [], error: null, count: 0 };
      }
      if (state.table === 'profiles') {
        return { data: { display_name: 'Alice', avatar_url: null }, error: null };
      }
      return { data: null, error: null };
    },
  });
  await useHabitStore().syncWithCloud();
  assert.equal(useHabitStore().habits.length, 5);

  // 1. Batch 4 missed logs (simulating handleSaveAbsenceLogs)
  const batchMock = createMockSupabase();
  harness.supabaseClient = batchMock;

  await useHabitStore().saveHabitLogsBatch([
    { habitId: HABIT_1, dateStr: '2026-12-23', completed: true, value: 1 },
    { habitId: HABIT_1, dateStr: '2026-12-24', completed: true, value: 1 },
    { habitId: HABIT_2, dateStr: '2026-12-23', completed: true, value: 1 },
    { habitId: HABIT_2, dateStr: '2026-12-24', completed: true, value: 1 },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(batchMock.calls.length, 2, '4 missed logs must flush in 2 total Supabase hops');
  assert.equal(batchMock.calls[0].kind, 'auth.getUser');
  assert.equal(batchMock.calls[1].table, 'habit_logs');
  assert.equal(batchMock.calls[1].op, 'upsert');
  assert.equal(batchMock.calls[1].payload.length, 4);
  assert.equal(
    batchMock.calls.filter((c) => c.kind === 'db' && c.op === 'select').length,
    0,
    'Batched log flush must not issue pre-write SELECT queries'
  );

  // 2. Reorder only swaps habit 0 and habit 1 out of 5 habits -> only 2 UPDATEs sent
  const reorderMock = createMockSupabase({
    query() {
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = reorderMock;

  const currentHabits = useHabitStore().habits;
  const swapped = [
    currentHabits[1],
    currentHabits[0],
    currentHabits[2],
    currentHabits[3],
    currentHabits[4],
  ];
  await useHabitStore().reorderHabits(swapped);
  await new Promise((resolve) => setTimeout(resolve, 20));

  const habitUpdates = reorderMock.calls.filter(
    (c) => c.kind === 'db' && c.table === 'habits' && c.op === 'update'
  );
  assert.equal(
    habitUpdates.length,
    2,
    'Swapping 2 adjacent habits out of 5 must only UPDATE those 2 rows'
  );

  // No-op reorder sends 0 requests
  const noopMock = createMockSupabase();
  harness.supabaseClient = noopMock;
  await useHabitStore().reorderHabits(useHabitStore().habits);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(noopMock.calls.length, 0, 'No-op reorder must not trigger any cloud requests');

  // 3. Distinct non-conflicting writes (notes + batched logs) drain concurrently
  let concurrentStarted = 0;
  let releaseConcurrent;
  const concurrentBarrier = new Promise((resolve) => {
    releaseConcurrent = resolve;
  });
  const concurrentMock = createMockSupabase({
    async query(state) {
      if (
        (state.table === 'day_notes' && state.op === 'upsert') ||
        (state.table === 'habit_logs' && state.op === 'upsert')
      ) {
        concurrentStarted++;
        if (concurrentStarted === 3) releaseConcurrent();
        await Promise.race([
          concurrentBarrier,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Non-conflicting writes were serialized')), 200)
          ),
        ]);
        return { data: null, error: null };
      }
      if (state.table === 'habits' && state.op === 'select') {
        return { data: [{ id: HABIT_1 }], error: null };
      }
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = concurrentMock;

  useHabitStore().saveDayNote('2026-12-24', 'Note A');
  useHabitStore().saveDayNote('2026-12-25', 'Note B');
  void useHabitStore().toggleHabit(HABIT_1, '2026-12-25', true, 1);
  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.equal(concurrentStarted, 3, 'Expected 2 note upserts and 1 batched log upsert');
  assert.ok(
    concurrentMock.maxConcurrency >= 2,
    'Distinct non-conflicting writes must execute concurrently'
  );

  // 4. Failed batched log write retains pending state and retries on next syncWithCloud()
  let failBatch = true;
  const retryMock = createMockSupabase({
    query(state) {
      if (state.table === 'habits' && state.op === 'select') {
        const inFilter = state.filters.find((f) => f[0] === 'in' && f[1] === 'id')?.[2];
        const rows = Array.isArray(inFilter)
          ? seedHabits.filter((h) => inFilter.includes(h.id))
          : seedHabits;
        return { data: rows, error: null };
      }
      if (state.table === 'habit_logs' && state.op === 'upsert') {
        if (failBatch) return { data: null, error: { message: 'temporary failure' } };
        return { data: null, error: null };
      }
      if (state.table === 'habit_logs' || state.table === 'day_notes') {
        return { data: [], error: null, count: 0 };
      }
      if (state.table === 'profiles') {
        return { data: { display_name: 'Alice', avatar_url: null }, error: null };
      }
      return { data: null, error: null };
    },
  });
  harness.supabaseClient = retryMock;

  await useHabitStore().saveHabitLogsBatch([
    { habitId: HABIT_1, dateStr: '2026-12-22', completed: true, value: 1 },
    { habitId: HABIT_2, dateStr: '2026-12-22', completed: true, value: 1 },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(useHabitStore().syncError, 'Failed batch write must surface syncError');

  failBatch = false;
  await useHabitStore().syncWithCloud();
  assert.equal(useHabitStore().syncError, null, 'Retried batch write must clear syncError');
  assert.equal(
    retryMock.calls.filter((c) => c.table === 'habit_logs' && c.op === 'upsert').length,
    2,
    'Batch write should have been attempted once and retried once'
  );

  clearLocalUserData();
});

test('getHabitsAndLogsAction skips day_notes deletes on delta syncs and runs 1 combined delete on full syncs', async () => {
  const createSyncMock = () =>
    createMockSupabase({
      query(state) {
        if (state.table === 'profiles' && state.op === 'select') {
          return {
            data: {
              display_name: 'Alice',
              avatar_url: null,
              last_seen_at: null,
              updated_at: null,
            },
            error: null,
          };
        }
        if (
          state.table === 'habits' ||
          state.table === 'habit_logs' ||
          state.table === 'day_notes'
        ) {
          return { data: [], error: null, count: 0 };
        }
        return { data: null, error: null };
      },
    });

  // 1. Delta sync must issue 0 day_notes DELETE queries
  const deltaMock = createSyncMock();
  harness.supabaseClient = deltaMock;
  const recentSince = new Date(Date.now() - 60_000).toISOString();
  const deltaRes = await getHabitsAndLogsAction(USER_ID, { sinceUpdatedAt: recentSince });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(deltaRes.success, true);
  assert.equal(deltaRes.syncMode, 'delta');
  const deltaNoteDeletes = deltaMock.calls.filter(
    (c) => c.kind === 'db' && c.table === 'day_notes' && c.op === 'delete'
  );
  assert.equal(
    deltaNoteDeletes.length,
    0,
    'Delta sync must not execute any day_notes DELETE queries'
  );

  // 2. Full window sync must issue exactly 1 combined user-scoped day_notes DELETE query
  const fullMock = createSyncMock();
  harness.supabaseClient = fullMock;
  const fullRes = await getHabitsAndLogsAction(USER_ID);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fullRes.success, true);
  assert.equal(fullRes.syncMode, 'window');
  const fullNoteDeletes = fullMock.calls.filter(
    (c) => c.kind === 'db' && c.table === 'day_notes' && c.op === 'delete'
  );
  assert.equal(
    fullNoteDeletes.length,
    1,
    'Full sync must execute exactly 1 combined day_notes DELETE query'
  );
  assert.deepEqual(
    fullNoteDeletes[0].filters.find((f) => f[0] === 'eq' && f[1] === 'user_id'),
    ['eq', 'user_id', USER_ID]
  );
  const orFilter = fullNoteDeletes[0].filters.find((f) => f[0] === 'or')?.[1];
  assert.match(
    orFilter ?? '',
    /^created_at\.lte\.\d{4}-\d{2}-\d{2}T.*Z,date\.lte\.\d{4}-\d{2}-\d{2}$/,
    'Combined DELETE must filter by created_at.lte.<cutoffIso>,date.lte.<cutoffDateStr>'
  );
});

test('purgeExpiredDayNotes runs one combined user-scoped delete and swallows transient errors', async () => {
  const now = new Date('2026-12-28T12:00:00.000Z');
  const mock = createMockSupabase();
  await purgeExpiredDayNotes(mock, USER_ID, now);

  const deletes = mock.calls.filter(
    (c) => c.kind === 'db' && c.table === 'day_notes' && c.op === 'delete'
  );
  assert.equal(deletes.length, 1);
  assert.deepEqual(deletes[0].filters, [
    ['eq', 'user_id', USER_ID],
    ['or', 'created_at.lte.2026-09-28T12:00:00.000Z,date.lte.2026-09-28'],
  ]);

  // Transient error must not propagate
  const failingMock = createMockSupabase({
    query() {
      throw new Error('transient db error');
    },
  });
  await assert.doesNotReject(() => purgeExpiredDayNotes(failingMock, USER_ID, now));
});
