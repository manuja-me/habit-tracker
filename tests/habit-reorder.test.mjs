import test from 'node:test';
import assert from 'node:assert/strict';

const { getHabitSection, moveHabitToTargetInSection, moveHabitByStepInSection } =
  await import('../src/lib/utils/habit-reorder.ts');

function makeHabit(id, overrides = {}) {
  return {
    id,
    title: `Habit ${id}`,
    category: 'health',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: '2026-01-01',
    ...overrides,
  };
}

test('getHabitSection classifies do and undefined as do, and dont as dont', () => {
  assert.equal(getHabitSection(makeHabit('a', { nature: 'do' })), 'do');
  assert.equal(getHabitSection(makeHabit('b', { nature: undefined })), 'do');
  assert.equal(getHabitSection(makeHabit('c', { nature: 'dont' })), 'dont');
});

test('moveHabitToTargetInSection reorders within Build and Quit sections', () => {
  const do1 = makeHabit('do-1', { nature: 'do' });
  const do2 = makeHabit('do-2', { nature: 'do' });
  const do3 = makeHabit('do-3', { nature: 'do' });
  const dont1 = makeHabit('dont-1', { nature: 'dont' });
  const dont2 = makeHabit('dont-2', { nature: 'dont' });
  const all = [do1, do2, do3, dont1, dont2];

  // Move do-1 down to do-3
  const movedDown = moveHabitToTargetInSection(all, [do1, do2, do3], 'do-1', 'do-3');
  assert.equal(movedDown.moved, true);
  assert.equal(movedDown.fromSectionIndex, 0);
  assert.equal(movedDown.toSectionIndex, 2);
  assert.equal(movedDown.sectionTotal, 3);
  assert.deepEqual(
    movedDown.habits.map((h) => h.id),
    ['do-2', 'do-3', 'do-1', 'dont-1', 'dont-2']
  );

  // Move do-3 up to do-1
  const movedUp = moveHabitToTargetInSection(all, [do1, do2, do3], 'do-3', 'do-1');
  assert.equal(movedUp.moved, true);
  assert.equal(movedUp.fromSectionIndex, 2);
  assert.equal(movedUp.toSectionIndex, 0);
  assert.equal(movedUp.sectionTotal, 3);
  assert.deepEqual(
    movedUp.habits.map((h) => h.id),
    ['do-3', 'do-1', 'do-2', 'dont-1', 'dont-2']
  );

  // Move dont-2 up to dont-1
  const movedQuit = moveHabitToTargetInSection(all, [dont1, dont2], 'dont-2', 'dont-1');
  assert.equal(movedQuit.moved, true);
  assert.equal(movedQuit.fromSectionIndex, 1);
  assert.equal(movedQuit.toSectionIndex, 0);
  assert.equal(movedQuit.sectionTotal, 2);
  assert.deepEqual(
    movedQuit.habits.map((h) => h.id),
    ['do-1', 'do-2', 'do-3', 'dont-2', 'dont-1']
  );
});

test('moveHabitToTargetInSection preserves hidden and filtered habits in place', () => {
  const visible1 = makeHabit('vis-1', { category: 'health' });
  const hidden1 = makeHabit('hid-1', { category: 'finance' });
  const visible2 = makeHabit('vis-2', { category: 'health' });
  const hidden2 = makeHabit('hid-2', { category: 'learning' });
  const visible3 = makeHabit('vis-3', { category: 'health' });
  const all = [visible1, hidden1, visible2, hidden2, visible3];
  const filteredSection = [visible1, visible2, visible3];

  const movedDown = moveHabitToTargetInSection(all, filteredSection, 'vis-1', 'vis-2');
  assert.equal(movedDown.moved, true);
  assert.deepEqual(
    movedDown.habits.map((h) => h.id),
    ['hid-1', 'vis-2', 'vis-1', 'hid-2', 'vis-3']
  );
  // Visible order is now [vis-2, vis-1, vis-3]
  assert.deepEqual(
    movedDown.habits.filter((h) => h.category === 'health').map((h) => h.id),
    ['vis-2', 'vis-1', 'vis-3']
  );

  const movedUp = moveHabitToTargetInSection(all, filteredSection, 'vis-3', 'vis-1');
  assert.equal(movedUp.moved, true);
  assert.deepEqual(
    movedUp.habits.map((h) => h.id),
    ['vis-3', 'vis-1', 'hid-1', 'vis-2', 'hid-2']
  );
  assert.deepEqual(
    movedUp.habits.filter((h) => h.category === 'health').map((h) => h.id),
    ['vis-3', 'vis-1', 'vis-2']
  );
});

test('moveHabitToTargetInSection rejects cross-section drops and no-ops without mutating', () => {
  const do1 = makeHabit('do-1', { nature: 'do' });
  const do2 = makeHabit('do-2', { nature: 'do' });
  const dont1 = makeHabit('dont-1', { nature: 'dont' });
  const all = [do1, do2, dont1];

  const crossDoToDont = moveHabitToTargetInSection(all, all, 'do-1', 'dont-1');
  assert.equal(crossDoToDont.moved, false);
  assert.equal(crossDoToDont.habits, all);

  const crossDontToDo = moveHabitToTargetInSection(all, all, 'dont-1', 'do-1');
  assert.equal(crossDontToDo.moved, false);
  assert.equal(crossDontToDo.habits, all);

  const sameItem = moveHabitToTargetInSection(all, all, 'do-1', 'do-1');
  assert.equal(sameItem.moved, false);
  assert.equal(sameItem.habits, all);

  const missingDragged = moveHabitToTargetInSection(all, all, 'missing', 'do-1');
  assert.equal(missingDragged.moved, false);
  assert.equal(missingDragged.habits, all);

  const missingTarget = moveHabitToTargetInSection(all, all, 'do-1', 'missing');
  assert.equal(missingTarget.moved, false);
  assert.equal(missingTarget.habits, all);
});

test('moveHabitByStepInSection steps within section, clamps at boundaries, and never crosses sections', () => {
  const do1 = makeHabit('do-1', { nature: 'do' });
  const hiddenDo = makeHabit('do-hidden', { nature: 'do', category: 'finance' });
  const do2 = makeHabit('do-2', { nature: 'do' });
  const dont1 = makeHabit('dont-1', { nature: 'dont' });
  const dont2 = makeHabit('dont-2', { nature: 'dont' });
  const all = [do1, hiddenDo, do2, dont1, dont2];
  const displayed = [do1, do2, dont1, dont2];

  // Step do-1 down by 1 -> swaps past hiddenDo to do-2's slot
  const stepDown = moveHabitByStepInSection(all, displayed, 'do-1', 1);
  assert.equal(stepDown.moved, true);
  assert.equal(stepDown.fromSectionIndex, 0);
  assert.equal(stepDown.toSectionIndex, 1);
  assert.equal(stepDown.sectionTotal, 2);
  assert.deepEqual(
    stepDown.habits.map((h) => h.id),
    ['do-hidden', 'do-2', 'do-1', 'dont-1', 'dont-2']
  );

  // Boundary clamp: do-1 up by -1 is a no-op
  const clampTop = moveHabitByStepInSection(all, displayed, 'do-1', -1);
  assert.equal(clampTop.moved, false);
  assert.equal(clampTop.toSectionIndex, 0);
  assert.equal(clampTop.habits, all);

  // Cross-section boundary: do-2 down by +1 does NOT cross into dont-1
  const clampBuildBottom = moveHabitByStepInSection(all, displayed, 'do-2', 1);
  assert.equal(clampBuildBottom.moved, false);
  assert.equal(clampBuildBottom.toSectionIndex, 1);
  assert.equal(clampBuildBottom.habits, all);

  // Cross-section boundary: dont-1 up by -1 does NOT cross into do-2
  const clampQuitTop = moveHabitByStepInSection(all, displayed, 'dont-1', -1);
  assert.equal(clampQuitTop.moved, false);
  assert.equal(clampQuitTop.toSectionIndex, 0);
  assert.equal(clampQuitTop.habits, all);

  // Large positive delta clamps to last slot in section
  const largeStep = moveHabitByStepInSection(all, displayed, 'do-1', 10);
  assert.equal(largeStep.moved, true);
  assert.equal(largeStep.toSectionIndex, 1);

  // Zero or non-integer delta is a no-op
  assert.equal(moveHabitByStepInSection(all, displayed, 'do-1', 0).moved, false);
  assert.equal(moveHabitByStepInSection(all, displayed, 'do-1', 1.5).moved, false);
});

test('MinimalHabitItem, DailyHabitsList, and ShortcutsModal wire pointer handle and keyboard reorder UI', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const rootDir = process.cwd();

  const itemSource = fs.readFileSync(
    path.join(rootDir, 'src/components/MinimalHabitItem.tsx'),
    'utf8'
  );
  assert.doesNotMatch(itemSource, /draggable=\{/);
  assert.doesNotMatch(itemSource, /onDragStart|onDragOver|onDrop|onDragEnd/);
  assert.match(itemSource, /data-habit-id=\{habit\.id\}/);
  assert.match(itemSource, /touch-none/);
  assert.match(itemSource, /select-none/);
  assert.match(itemSource, /triggerLabel=\{`Reorder \$\{habit\.title\}`\}/);
  assert.doesNotMatch(itemSource, /hidden sm:flex[^"]*GripVertical/);

  const listSource = fs.readFileSync(
    path.join(rootDir, 'src/components/DailyHabitsList.tsx'),
    'utf8'
  );
  assert.match(listSource, /setPointerCapture/);
  assert.match(listSource, /aria-live="polite"/);
  assert.match(listSource, /e\.key === 'Escape'/);
  assert.match(listSource, /onReorderPointerCancel/);

  const modalSource = fs.readFileSync(
    path.join(rootDir, 'src/components/ShortcutsModal.tsx'),
    'utf8'
  );
  assert.match(modalSource, /Alt\+↑/);
  assert.match(modalSource, /Alt\+↓/);
});
