import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  ProjectBoardCoordinator,
  getProjectBoardCoordinator,
  getProjectsStorageKey,
  readCachedProjectsBoard,
  resetProjectBoardCoordinators,
} from '../src/lib/utils/projectWriteQueue.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PROJ_1 = '22222222-2222-4222-8222-222222222221';
const PROJ_2 = '22222222-2222-4222-8222-222222222222';
const PROJ_3 = '22222222-2222-4222-8222-222222222223';
const GROUP_1 = '33333333-3333-4333-8333-333333333331';
const GROUP_2 = '33333333-3333-4333-8333-333333333332';

const storage = new Map();
let setItemCalls = 0;

globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => {
    setItemCalls += 1;
    storage.set(key, String(value));
  },
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
};

function resetEnv() {
  resetProjectBoardCoordinators();
  storage.clear();
  setItemCalls = 0;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeProject(id, overrides = {}) {
  return {
    id,
    title: `Project ${id.slice(-1)}`,
    notes: '',
    status: 'active',
    group_id: null,
    tasks: Array.from({ length: 10 }, (_, idx) => ({
      id: `t-${idx}`,
      title: `Task ${idx}`,
      done: false,
    })),
    order: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeGroup(id, overrides = {}) {
  return {
    id,
    name: `Org ${id.slice(-1)}`,
    kind: 'org',
    color: '#FE8019',
    ...overrides,
  };
}

async function seedCoordinator(coordinator, projects, groups = []) {
  await coordinator.reconcile({
    getProjects: async () => ({
      success: true,
      isConfigured: true,
      projects,
      groups,
    }),
  });
  coordinator.flushCacheWrite();
  setItemCalls = 0;
}

test('mutations on distinct projects run concurrently without serializing behind one queue', async () => {
  resetEnv();
  const coordinator = new ProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 25 });
  const p1 = makeProject(PROJ_1);
  const p2 = makeProject(PROJ_2);
  await seedCoordinator(coordinator, [p1, p2]);

  const gate1 = deferred();
  const gate2 = deferred();
  const started = [];
  let inFlightCount = 0;
  let maxConcurrent = 0;

  const actions = {
    saveProject: async (project) => {
      started.push(project.id);
      inFlightCount += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlightCount);
      try {
        if (project.id === PROJ_1) await gate1.promise;
        else if (project.id === PROJ_2) await gate2.promise;
        return { success: true };
      } finally {
        inFlightCount -= 1;
      }
    },
    deleteProject: async () => ({ success: true }),
  };

  const p1Write = coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, title: 'Updated 1' }),
    actions,
    true
  );
  const p2Write = coordinator.updateProject(
    PROJ_2,
    (p) => ({ ...p, title: 'Updated 2' }),
    actions,
    true
  );

  // Allow microtasks to dispatch both lanes immediately
  await Promise.resolve();
  assert.deepEqual(started, [PROJ_1, PROJ_2]);
  assert.equal(
    maxConcurrent,
    2,
    'Distinct projects must execute concurrently (regression if serialized)'
  );

  // Project 2 finishes before Project 1 is even unblocked
  gate2.resolve();
  const r2 = await p2Write;
  assert.deepEqual(r2, { success: true });

  // AddForm creating a 3rd project also runs immediately without waiting on Project 1
  const p3 = makeProject(PROJ_3, { title: 'New Project 3' });
  const r3 = await coordinator.addProject(p3, actions, true);
  assert.deepEqual(r3, { success: true });
  assert.equal(started.includes(PROJ_3), true);

  gate1.resolve();
  const r1 = await p1Write;
  assert.deepEqual(r1, { success: true });
  coordinator.flushCacheWrite();
});

test('ten rapid edits on one project coalesce to at most 2 saveProject calls and resolve all callers with accurate Result', async () => {
  resetEnv();
  const coordinator = new ProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 25 });
  const p1 = makeProject(PROJ_1);
  await seedCoordinator(coordinator, [p1]);

  const firstGate = deferred();
  const secondGate = deferred();
  const savedSnapshots = [];

  const actions = {
    saveProject: async (project) => {
      savedSnapshots.push(structuredClone(project));
      if (savedSnapshots.length === 1) {
        await firstGate.promise;
        return { success: true };
      }
      await secondGate.promise;
      return { success: true };
    },
    deleteProject: async () => ({ success: true }),
  };

  const promises = [];
  for (let i = 0; i < 10; i += 1) {
    promises.push(
      coordinator.updateProject(
        PROJ_1,
        (p) => ({
          ...p,
          tasks: p.tasks.map((t, idx) => (idx === i ? { ...t, done: true } : t)),
        }),
        actions,
        true
      )
    );
  }

  // First toggle dispatched immediately; remaining 9 coalesced
  await Promise.resolve();
  assert.equal(savedSnapshots.length, 1);
  assert.equal(savedSnapshots[0].tasks.filter((t) => t.done).length, 1);

  firstGate.resolve();
  const firstResult = await promises[0];
  assert.deepEqual(firstResult, { success: true });

  // Second (trailing) flush runs with all 10 toggles applied
  await Promise.resolve();
  assert.equal(savedSnapshots.length, 2);
  assert.equal(savedSnapshots[1].tasks.filter((t) => t.done).length, 10);

  secondGate.resolve();
  const allResults = await Promise.all(promises);
  assert.equal(savedSnapshots.length, 2, '10 rapid edits must trigger at most 2 server actions');
  for (const res of allResults) {
    assert.deepEqual(res, { success: true });
  }
  assert.equal(coordinator.getBoard().projects[0].tasks.filter((t) => t.done).length, 10);
  coordinator.flushCacheWrite();
});

test('coalesced callers receive exact error Result when trailing flush fails and failed lane rolls back only its own entity', async () => {
  resetEnv();
  const coordinator = new ProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 25 });
  const p1 = makeProject(PROJ_1, { title: 'P1 Original' });
  const p2 = makeProject(PROJ_2, { title: 'P2 Original' });
  await seedCoordinator(coordinator, [p1, p2]);

  const p1Gate1 = deferred();
  const p1Gate2 = deferred();
  const p2Gate = deferred();
  let p1Calls = 0;

  const actions = {
    saveProject: async (project) => {
      if (project.id === PROJ_1) {
        p1Calls += 1;
        if (p1Calls === 1) {
          await p1Gate1.promise;
          return { success: true };
        }
        await p1Gate2.promise;
        return { success: false, error: 'Validation failed on P1' };
      }
      await p2Gate.promise;
      return { success: true };
    },
    deleteProject: async () => ({ success: true }),
  };

  // Start edits on P1 (1 in-flight + 2 coalesced) and P2 (1 in-flight)
  const p1Edit1 = coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, title: 'P1 Step 1' }),
    actions,
    true
  );
  const p1Edit2 = coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, title: 'P1 Step 2' }),
    actions,
    true
  );
  const p1Edit3 = coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, notes: 'P1 Notes' }),
    actions,
    true
  );
  const p2Edit1 = coordinator.updateProject(
    PROJ_2,
    (p) => ({ ...p, title: 'P2 Updated' }),
    actions,
    true
  );

  p1Gate1.resolve();
  assert.deepEqual(await p1Edit1, { success: true });

  // Fail trailing flush for P1 while P2 is still in-flight
  p1Gate2.resolve();
  const [res2, res3] = await Promise.all([p1Edit2, p1Edit3]);
  assert.deepEqual(res2, { success: false, error: 'Validation failed on P1' });
  assert.deepEqual(res3, { success: false, error: 'Validation failed on P1' });

  // P1 rolled back to Step 1 (last confirmed); P2 still has its pending optimistic edit
  const midBoard = coordinator.getBoard();
  assert.equal(midBoard.projects.find((p) => p.id === PROJ_1).title, 'P1 Step 1');
  assert.equal(midBoard.projects.find((p) => p.id === PROJ_1).notes, '');
  assert.equal(midBoard.projects.find((p) => p.id === PROJ_2).title, 'P2 Updated');

  // P2 finishes and commits cleanly
  p2Gate.resolve();
  assert.deepEqual(await p2Edit1, { success: true });
  assert.equal(coordinator.getBoard().projects.find((p) => p.id === PROJ_2).title, 'P2 Updated');
  coordinator.flushCacheWrite();
});

test('group-creation to project-assignment dependency ordering waits for group save before saveProject', async () => {
  resetEnv();
  const coordinator = new ProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 25 });
  const p1 = makeProject(PROJ_1, { group_id: null });
  await seedCoordinator(coordinator, [p1], []);

  const groupGate = deferred();
  const events = [];
  const serverGroups = new Set();

  const actions = {
    saveGroup: async (group) => {
      events.push(`saveGroup:start:${group.id}`);
      await groupGate.promise;
      serverGroups.add(group.id);
      events.push(`saveGroup:end:${group.id}`);
      return { success: true };
    },
    deleteGroup: async () => ({ success: true }),
    saveProject: async (project) => {
      events.push(`saveProject:start:${project.id}:group=${project.group_id}`);
      if (project.group_id && !serverGroups.has(project.group_id)) {
        return { success: false, error: 'Organization / person not found.' };
      }
      events.push(`saveProject:end:${project.id}`);
      return { success: true };
    },
    deleteProject: async () => ({ success: true }),
  };

  const g1 = makeGroup(GROUP_1);
  const groupSavePromise = coordinator.saveGroup(g1, actions, true);

  // Immediately assign the newly created group to an existing project AND add a new project in that group
  const assignPromise = coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, group_id: GROUP_1 }),
    actions,
    true
  );
  const addPromise = coordinator.addProject(
    makeProject(PROJ_2, { group_id: GROUP_1 }),
    actions,
    true
  );

  // Neither saveProject should have started yet while saveGroup is still in flight
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, [`saveGroup:start:${GROUP_1}`]);

  groupGate.resolve();
  const [gRes, assignRes, addRes] = await Promise.all([
    groupSavePromise,
    assignPromise,
    addPromise,
  ]);
  assert.deepEqual(gRes, { success: true });
  assert.deepEqual(assignRes, { success: true });
  assert.deepEqual(addRes, { success: true });

  const groupEndIdx = events.indexOf(`saveGroup:end:${GROUP_1}`);
  const p1StartIdx = events.indexOf(`saveProject:start:${PROJ_1}:group=${GROUP_1}`);
  const p2StartIdx = events.indexOf(`saveProject:start:${PROJ_2}:group=${GROUP_1}`);
  assert.ok(groupEndIdx >= 0 && p1StartIdx > groupEndIdx && p2StartIdx > groupEndIdx);
  coordinator.flushCacheWrite();
});

test('project-save to group-deletion dependency ordering prevents Organization / person not found errors', async () => {
  resetEnv();
  const coordinator = new ProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 25 });
  const g1 = makeGroup(GROUP_1);
  const p1 = makeProject(PROJ_1, { group_id: GROUP_1 });
  await seedCoordinator(coordinator, [p1], [g1]);

  const projectGate = deferred();
  const deleteGroupGate = deferred();
  const events = [];
  const serverGroups = new Set([GROUP_1]);
  let projectSaveCount = 0;

  const actions = {
    saveGroup: async () => ({ success: true }),
    deleteGroup: async (groupId) => {
      events.push(`deleteGroup:start:${groupId}`);
      await deleteGroupGate.promise;
      serverGroups.delete(groupId);
      events.push(`deleteGroup:end:${groupId}`);
      return { success: true };
    },
    saveProject: async (project) => {
      projectSaveCount += 1;
      const callNum = projectSaveCount;
      events.push(`saveProject#${callNum}:start:group=${project.group_id}`);
      if (callNum === 1) {
        await projectGate.promise;
      }
      if (project.group_id && !serverGroups.has(project.group_id)) {
        return { success: false, error: 'Organization / person not found.' };
      }
      events.push(`saveProject#${callNum}:end:group=${project.group_id}`);
      return { success: true };
    },
    deleteProject: async () => ({ success: true }),
  };

  // Start an edit on p1 (which belongs to g1), then queue a second edit and delete g1
  const edit1 = coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, title: 'Edit 1' }),
    actions,
    true
  );
  const edit2 = coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, title: 'Edit 2' }),
    actions,
    true
  );
  const delGroup = coordinator.removeGroupConfirmed(g1, actions, true);

  // Optimistically g1 is removed and p1.group_id is null
  assert.equal(coordinator.getBoard().groups.length, 0);
  assert.equal(coordinator.getBoard().projects[0].group_id, null);

  // deleteGroup must NOT start until edit1 finishes
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, [`saveProject#1:start:group=${GROUP_1}`]);

  projectGate.resolve();
  assert.deepEqual(await edit1, { success: true });

  // Now deleteGroup runs before edit2's trailing flush
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(events.includes(`deleteGroup:start:${GROUP_1}`));
  assert.equal(projectSaveCount, 1, 'Trailing project edit waits for active group delete');

  deleteGroupGate.resolve();
  const [delRes, edit2Res] = await Promise.all([delGroup, edit2]);
  assert.deepEqual(delRes, { success: true });
  assert.deepEqual(edit2Res, { success: true });

  // Second project save ran AFTER deleteGroup with group_id=null
  assert.ok(events.includes('saveProject#2:start:group=null'));
  assert.equal(coordinator.getBoard().projects[0].group_id, null);
  assert.equal(coordinator.getBoard().projects[0].title, 'Edit 2');
  coordinator.flushCacheWrite();
});

test('project-update to project-deletion cancels pending coalesced updates and chains delete behind in-flight save', async () => {
  resetEnv();
  const coordinator = new ProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 25 });
  const p1 = makeProject(PROJ_1);
  await seedCoordinator(coordinator, [p1]);

  const saveGate = deferred();
  const events = [];
  let saveCalls = 0;
  let deleteCalls = 0;

  const actions = {
    saveProject: async (project) => {
      saveCalls += 1;
      events.push(`save:start:${saveCalls}:${project.title}`);
      await saveGate.promise;
      events.push(`save:end:${saveCalls}`);
      return { success: true };
    },
    deleteProject: async (id) => {
      deleteCalls += 1;
      events.push(`delete:start:${id}`);
      return { success: true };
    },
  };

  const u1 = coordinator.updateProject(PROJ_1, (p) => ({ ...p, title: 'T1' }), actions, true);
  const u2 = coordinator.updateProject(PROJ_1, (p) => ({ ...p, title: 'T2' }), actions, true);
  const u3 = coordinator.updateProject(PROJ_1, (p) => ({ ...p, title: 'T3' }), actions, true);

  // Now delete the project while u1 is in-flight and u2/u3 are pending coalesced updates
  const del = coordinator.removeProject(PROJ_1, actions, true);

  // Optimistically removed immediately
  assert.equal(coordinator.getBoard().projects.length, 0);

  // Pending coalesced updates u2/u3 are cancelled immediately and do not hang
  const [r2, r3] = await Promise.all([u2, u3]);
  assert.deepEqual(r2, { success: true });
  assert.deepEqual(r3, { success: true });

  // Delete has not run yet because u1 is still in-flight
  await Promise.resolve();
  assert.equal(deleteCalls, 0);

  saveGate.resolve();
  const [r1, rDel] = await Promise.all([u1, del]);
  assert.deepEqual(r1, { success: true });
  assert.deepEqual(rDel, { success: true });

  assert.equal(
    saveCalls,
    1,
    'Cancelled pending updates must not trigger an extra saveProject call'
  );
  assert.equal(deleteCalls, 1);
  assert.deepEqual(events, ['save:start:1:T1', 'save:end:1', `delete:start:${PROJ_1}`]);
  coordinator.flushCacheWrite();
});

test('hydrateFromCache loads localStorage immediately and reconcile does not clobber edits made while getProjects is in flight', async () => {
  resetEnv();
  const cachedP1 = makeProject(PROJ_1, { title: 'Cached P1' });
  const cachedP2 = makeProject(PROJ_2, { title: 'Cached P2' });
  localStorage.setItem(
    getProjectsStorageKey(USER_ID),
    JSON.stringify({ projects: [cachedP1, cachedP2], groups: [makeGroup(GROUP_1)] })
  );

  const coordinator = getProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 25 });
  const hydrated = coordinator.hydrateFromCache();
  assert.ok(hydrated !== null, 'Valid localStorage cache must hydrate immediately');
  assert.equal(hydrated.projects.length, 2);
  assert.equal(hydrated.projects[0].title, 'Cached P1');

  const getProjectsGate = deferred();
  const actions = {
    getProjects: async () => {
      await getProjectsGate.promise;
      // Server returns stale P1 and updated P2 (e.g. edited on another device)
      return {
        success: true,
        isConfigured: true,
        projects: [
          makeProject(PROJ_1, { title: 'Stale Server P1' }),
          makeProject(PROJ_2, { title: 'Fresh Server P2' }),
        ],
        groups: [makeGroup(GROUP_1), makeGroup(GROUP_2)],
      };
    },
    saveProject: async () => ({ success: true }),
    deleteProject: async () => ({ success: true }),
  };

  const reconcilePromise = coordinator.reconcile(actions);
  await Promise.resolve();

  // While getProjectsAction is in flight, user edits P1 (and it even completes before getProjects returns!)
  // AND adds P3!
  const editP1Result = await coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, title: 'Newer Local P1' }),
    actions,
    true
  );
  assert.deepEqual(editP1Result, { success: true });

  const addP3Result = await coordinator.addProject(
    makeProject(PROJ_3, { title: 'New Local P3' }),
    actions,
    true
  );
  assert.deepEqual(addP3Result, { success: true });

  // Now getProjectsAction resolves with stale server data
  getProjectsGate.resolve();
  const reconciled = await reconcilePromise;
  assert.equal(reconciled.isConfigured, true);

  const board = reconciled.board;
  assert.equal(
    board.projects.find((p) => p.id === PROJ_1)?.title,
    'Newer Local P1',
    'Reconcile must not overwrite edits made during getProjectsAction'
  );
  assert.equal(
    board.projects.find((p) => p.id === PROJ_2)?.title,
    'Fresh Server P2',
    'Untouched entities should reconcile from server'
  );
  assert.equal(
    board.projects.find((p) => p.id === PROJ_3)?.title,
    'New Local P3',
    'Newly added projects during reload must be preserved'
  );
  assert.equal(board.groups.length, 2);
  coordinator.flushCacheWrite();
});

test('localStorage cache writes coalesce rapid completions into a single write and support offline mode', async () => {
  resetEnv();
  const coordinator = new ProjectBoardCoordinator(USER_ID, { cacheWriteDelayMs: 40 });
  const p1 = makeProject(PROJ_1);
  const p2 = makeProject(PROJ_2);
  await seedCoordinator(coordinator, [p1, p2]);

  const actions = {
    saveProject: async () => ({ success: true }),
    deleteProject: async () => ({ success: true }),
  };

  // Complete several rapid writes across lanes
  await Promise.all([
    coordinator.updateProject(PROJ_1, (p) => ({ ...p, title: 'A1' }), actions, true),
    coordinator.updateProject(PROJ_2, (p) => ({ ...p, title: 'B1' }), actions, true),
  ]);
  await coordinator.updateProject(PROJ_1, (p) => ({ ...p, title: 'A2' }), actions, true);
  await coordinator.updateProject(PROJ_2, (p) => ({ ...p, title: 'B2' }), actions, true);

  // Immediately after rapid completions, no synchronous setItem should have occurred
  assert.equal(setItemCalls, 0, 'Rapid completions should schedule coalesced cache write');

  // Wait for debounce window to elapse -> single coalesced write
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(setItemCalls, 1, 'Rapid completions should coalesce into one localStorage.setItem');

  const cached = readCachedProjectsBoard(USER_ID);
  assert.equal(cached.projects.find((p) => p.id === PROJ_1)?.title, 'A2');
  assert.equal(cached.projects.find((p) => p.id === PROJ_2)?.title, 'B2');

  // Offline mode (isCloud === false) skips server actions completely
  let serverCalled = false;
  const offlineRes = await coordinator.updateProject(
    PROJ_1,
    (p) => ({ ...p, title: 'Offline Edit' }),
    {
      saveProject: async () => {
        serverCalled = true;
        return { success: true };
      },
      deleteProject: async () => ({ success: true }),
    },
    false
  );
  assert.deepEqual(offlineRes, { success: true });
  assert.equal(serverCalled, false);
  assert.equal(coordinator.getBoard().projects.find((p) => p.id === PROJ_1)?.title, 'Offline Edit');
  assert.equal(coordinator.flushCacheWrite(), true);
  assert.equal(
    readCachedProjectsBoard(USER_ID).projects.find((p) => p.id === PROJ_1)?.title,
    'Offline Edit'
  );
});

test('ProjectsView uses ProjectBoardCoordinator instead of a single boardWrites queue', () => {
  const source = readFileSync(
    new URL('../src/components/ProjectsView.tsx', import.meta.url),
    'utf8'
  );
  assert.equal(
    source.includes('const boardWrites = new Map'),
    false,
    'ProjectsView must not re-introduce a single boardWrites serialization map'
  );
  assert.ok(source.includes('getProjectBoardCoordinator'));
  assert.ok(source.includes('coordinator.hydrateFromCache()'));
  assert.ok(source.includes('coordinator.reconcile('));
});
