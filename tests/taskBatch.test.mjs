import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/lib/taskStore.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
});
const { taskStore, batchTargets } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const today = '2026-12-29';
const add = (parent = null) => taskStore.insertAfter(parent, { asChild: true, text: '設計' });
const items = () => taskStore.getState().items;

test('one completion and undo cover overlapping selections, preserving completed work and other tasks', () => {
  const parent = add();
  const done = add(parent);
  const leaf = add(done);
  const sibling = add(parent);
  const other = add();
  taskStore.update(done, { done: true, completedBy: 'ai', completedByClient: 'Assistant', filed: true });
  const before = taskStore.getState();
  const targets = batchTargets(before.items, [parent, sibling, parent], 'complete');
  assert.deepEqual(targets.sort(), [parent, sibling, leaf].sort());
  assert.equal(taskStore.batch([parent, sibling], 'complete', today), 0);
  assert.equal(taskStore.getState(), before);
  assert.equal(taskStore.batch([...targets, parent], 'complete', today), 3);
  assert.equal(taskStore.getState().rev, before.rev + 1);
  for (const id of targets) {
    assert.equal(items()[id].done, true);
    assert.equal(items()[id].completedBy, 'user');
    assert.equal(items()[id].completedByClient, undefined);
  }
  assert.deepEqual(items()[done], before.items[done]);
  assert.deepEqual(items()[other], before.items[other]);
  assert.equal(taskStore.batch(targets, 'complete', today), 0);
  taskStore.undo();
  for (const id of targets) assert.equal(items()[id].done, false);
  assert.deepEqual(items()[done], before.items[done]);
});

test('confirming deletion cannot expand to new descendants and one undo restores the confirmed subtree', () => {
  const parent = add();
  const first = add(parent);
  taskStore.toggleDone(first);
  const targets = batchTargets(items(), [parent], 'delete');
  assert.deepEqual(targets, [parent, first]);
  const second = add(parent);
  const before = taskStore.getState();
  assert.equal(taskStore.batch(targets, 'delete', today), 0);
  assert.equal(taskStore.getState(), before);
  const all = [parent, first, second];
  assert.equal(taskStore.batch(all, 'delete', today), 3);
  for (const id of all) assert.ok(items()[id].deletedAt);
  taskStore.undo();
  for (const id of all) assert.equal(items()[id].deletedAt, undefined);
  assert.equal(items()[first].done, true);
  assert.equal(items()[second].parentId, parent);
});

test('missing, deleted, locked or non-task selections reject the whole batch', () => {
  const ordinary = add();
  const parent = add();
  const locked = add(parent);
  taskStore.setLocked(locked, true);
  const label = taskStore.addSection();
  const deleted = add();
  taskStore.remove(deleted);
  const before = taskStore.getState();
  for (const action of ['complete', 'delete', 'today', 'unschedule']) {
    for (const invalid of ['missing', deleted, locked, label]) {
      assert.equal(batchTargets(before.items, [ordinary, invalid], action), null);
      assert.equal(taskStore.batch([ordinary, invalid], action, today), 0);
    }
  }
  for (const action of ['complete', 'delete']) {
    assert.equal(batchTargets(before.items, [ordinary, parent], action), null);
    assert.equal(taskStore.batch([ordinary, parent], action, today), 0);
  }
  assert.equal(taskStore.getState(), before);
});

test('scheduling touches only selected rows and skips invalid dates and no-op changes', () => {
  const parent = add();
  const child = add(parent);
  const other = add();
  taskStore.update(other, { assignedDate: today });
  const before = taskStore.getState();
  assert.equal(taskStore.batch([parent], 'today', '2026-02-29'), 0);
  assert.equal(taskStore.batch([], 'today', today), 0);
  assert.equal(taskStore.getState(), before);
  assert.deepEqual(batchTargets(items(), [parent, other], 'today'), [parent, other]);
  assert.equal(taskStore.batch([parent, other], 'today', today), 1);
  assert.equal(items()[parent].assignedDate, today);
  assert.equal(items()[child].assignedDate, undefined);
  assert.deepEqual(items()[other], before.items[other]);
  assert.equal(taskStore.batch([parent, other], 'unschedule', today), 2);
  assert.equal(items()[parent].assignedDate, undefined);
  assert.equal(items()[other].assignedDate, undefined);
  taskStore.undo();
  assert.equal(items()[parent].assignedDate, today);
  assert.equal(items()[other].assignedDate, today);
  taskStore.undo();
  assert.equal(items()[parent].assignedDate, undefined);
  assert.equal(items()[other].assignedDate, today);
});
