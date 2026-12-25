import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Resolve extensionless relative TypeScript imports when running directly under Node's test runner
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts')) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const { reorderHabitInSection } = await import('../src/lib/utils/habit-reorder.ts');

function makeHabit(id, overrides = {}) {
  return {
    id,
    title: `Habit ${id}`,
    category: 'productivity',
    color: '#FE8019',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('Moves a habit up and down within the Build section', () => {
  const habits = [
    makeHabit('b1', { title: 'Meditate', nature: 'do', order: 0 }),
    makeHabit('b2', { title: 'Read', nature: 'do', order: 1 }),
    makeHabit('b3', { title: 'Walk', nature: 'do', order: 2 }),
    makeHabit('q1', { title: 'No soda', nature: 'dont', order: 3 }),
  ];
  const doHabits = habits.filter((h) => h.nature !== 'dont');

  const movedUp = reorderHabitInSection(habits, doHabits, 'b2', 'up');
  assert.equal(movedUp.moved, true);
  assert.equal(movedUp.newSectionIndex, 0);
  assert.equal(movedUp.sectionTotal, 3);
  assert.deepEqual(
    movedUp.habits.map((h) => h.id),
    ['b2', 'b1', 'b3', 'q1']
  );

  const movedDown = reorderHabitInSection(habits, doHabits, 'b2', 'down');
  assert.equal(movedDown.moved, true);
  assert.equal(movedDown.newSectionIndex, 2);
  assert.equal(movedDown.sectionTotal, 3);
  assert.deepEqual(
    movedDown.habits.map((h) => h.id),
    ['b1', 'b3', 'b2', 'q1']
  );
});

test('Moves a habit up and down within the Quit section without disturbing Build habits', () => {
  const habits = [
    makeHabit('b1', { title: 'Meditate', nature: 'do', order: 0 }),
    makeHabit('q1', { title: 'No soda', nature: 'dont', order: 1 }),
    makeHabit('b2', { title: 'Read', nature: 'do', order: 2 }),
    makeHabit('q2', { title: 'No late snacking', nature: 'dont', order: 3 }),
    makeHabit('q3', { title: 'No doomscrolling', nature: 'dont', order: 4 }),
  ];
  const dontHabits = habits.filter((h) => h.nature === 'dont');

  const movedUp = reorderHabitInSection(habits, dontHabits, 'q2', 'up');
  assert.equal(movedUp.moved, true);
  assert.equal(movedUp.newSectionIndex, 0);
  assert.equal(movedUp.sectionTotal, 3);
  assert.deepEqual(
    movedUp.habits.filter((h) => h.nature === 'dont').map((h) => h.id),
    ['q2', 'q1', 'q3']
  );
  assert.deepEqual(
    movedUp.habits.filter((h) => h.nature !== 'dont').map((h) => h.id),
    ['b1', 'b2']
  );

  const movedDown = reorderHabitInSection(habits, dontHabits, 'q1', 'down');
  assert.equal(movedDown.moved, true);
  assert.equal(movedDown.newSectionIndex, 1);
  assert.equal(movedDown.sectionTotal, 3);
  assert.deepEqual(
    movedDown.habits.filter((h) => h.nature === 'dont').map((h) => h.id),
    ['q2', 'q1', 'q3']
  );
});

test('Returns boundary no-ops at the first and last positions and for single-item sections', () => {
  const habits = [
    makeHabit('b1', { order: 0 }),
    makeHabit('b2', { order: 1 }),
    makeHabit('q1', { nature: 'dont', order: 2 }),
  ];
  const doHabits = habits.filter((h) => h.nature !== 'dont');
  const dontHabits = habits.filter((h) => h.nature === 'dont');

  const topNoOp = reorderHabitInSection(habits, doHabits, 'b1', 'up');
  assert.equal(topNoOp.moved, false);
  assert.equal(topNoOp.newSectionIndex, 0);
  assert.strictEqual(topNoOp.habits, habits);

  const bottomNoOp = reorderHabitInSection(habits, doHabits, 'b2', 'down');
  assert.equal(bottomNoOp.moved, false);
  assert.equal(bottomNoOp.newSectionIndex, 1);
  assert.strictEqual(bottomNoOp.habits, habits);

  const singleUp = reorderHabitInSection(habits, dontHabits, 'q1', 'up');
  assert.equal(singleUp.moved, false);
  assert.strictEqual(singleUp.habits, habits);

  const singleDown = reorderHabitInSection(habits, dontHabits, 'q1', 'down');
  assert.equal(singleDown.moved, false);
  assert.strictEqual(singleDown.habits, habits);

  const missing = reorderHabitInSection(habits, doHabits, 'does-not-exist', 'up');
  assert.equal(missing.moved, false);
  assert.equal(missing.newSectionIndex, -1);
  assert.strictEqual(missing.habits, habits);
});

test('Reorders by one visible slot when a filter hides intermediate habits', () => {
  // Simulate filterCategory === 'pending' hiding completed habits b2 and b3
  const habits = [
    makeHabit('b1', { title: 'Pending 1', order: 0 }),
    makeHabit('b2', { title: 'Completed A', order: 1 }),
    makeHabit('b3', { title: 'Completed B', order: 2 }),
    makeHabit('b4', { title: 'Pending 2', order: 3 }),
    makeHabit('b5', { title: 'Pending 3', order: 4 }),
  ];
  const pendingDoHabits = [habits[0], habits[3], habits[4]];

  const movePending2Up = reorderHabitInSection(habits, pendingDoHabits, 'b4', 'up');
  assert.equal(movePending2Up.moved, true);
  assert.equal(movePending2Up.newSectionIndex, 0);
  assert.equal(movePending2Up.sectionTotal, 3);
  assert.deepEqual(
    movePending2Up.habits.map((h) => h.id),
    ['b4', 'b1', 'b2', 'b3', 'b5']
  );

  // Visible pending items are now [b4, b1, b5]
  const visibleAfterUp = movePending2Up.habits.filter((h) => ['b1', 'b4', 'b5'].includes(h.id));
  assert.deepEqual(
    visibleAfterUp.map((h) => h.id),
    ['b4', 'b1', 'b5']
  );

  // Now move b4 back down by one visible slot (past b1, while b2 & b3 stay hidden)
  const movePending2Down = reorderHabitInSection(
    movePending2Up.habits,
    visibleAfterUp,
    'b4',
    'down'
  );
  assert.equal(movePending2Down.moved, true);
  assert.equal(movePending2Down.newSectionIndex, 1);
  assert.deepEqual(
    movePending2Down.habits.filter((h) => ['b1', 'b4', 'b5'].includes(h.id)).map((h) => h.id),
    ['b1', 'b4', 'b5']
  );
  // Hidden completed habits remain intact
  assert.equal(movePending2Down.habits.length, 5);
  assert.deepEqual(
    movePending2Down.habits.filter((h) => ['b2', 'b3'].includes(h.id)).map((h) => h.id),
    ['b2', 'b3']
  );
});
