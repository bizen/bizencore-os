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
const remove = (...ids) => {
  assert.equal(taskStore.batch(ids, 'delete', today), ids.length);
  return taskStore.getState().rev;
};

test('each swipe can be undone once, in any order, without rewinding later edits or keyboard undo', () => {
  const a = add(), b = add(), c = add(), other = add();
  const first = remove(a);
  const middle = remove(b);
  const last = remove(c);
  taskStore.setText(other, '校正');
  const deleted = items()[b];
  assert.equal(taskStore.undoDeletion(middle), true);
  assert.equal(taskStore.undoDeletion(middle), false);
  assert.ok(items()[b].stamps.deleted > deleted.stamps.deleted);
  assert.equal(items()[b].deletedAt, undefined);
  assert.ok(items()[a].deletedAt && items()[c].deletedAt);
  assert.equal(items()[other].text, '校正');
  taskStore.undo();
  assert.equal(items()[other].text, '設計');
  assert.equal(items()[b].deletedAt, undefined);
  taskStore.undo();
  assert.equal(taskStore.deletionStatus(last), 'stale');
  assert.equal(items()[c].deletedAt, undefined);
  assert.ok(items()[a].deletedAt);
  assert.equal(taskStore.undoDeletion(first), true);
  for (const id of [a, b, c]) assert.equal(items()[id].deletedAt, undefined);
});

test('restore a parent group before a separately deleted child', () => {
  const parent = add(), child = add(parent), sibling = add(parent);
  const first = remove(child);
  const second = remove(parent, sibling);
  assert.equal(taskStore.deletionStatus(first), 'blocked');
  assert.equal(taskStore.undoDeletion(first), false);
  assert.equal(taskStore.undoDeletion(second), true);
  assert.ok(items()[child].deletedAt);
  assert.equal(items()[sibling].deletedAt, undefined);
  assert.equal(taskStore.deletionStatus(first), 'ready');
  assert.equal(taskStore.undoDeletion(first), true);
  assert.equal(items()[child].parentId, parent);
});

test('undo keeps synced content, but a newer deletion invalidates the entire group', () => {
  const a = add(), b = add();
  const first = remove(a);
  const sync = (id, patch, field) => {
    const item = items()[id];
    const updatedAt = item.updatedAt + 50;
    const remote = { ...item, ...patch, updatedAt, stamps: { ...item.stamps, [field]: updatedAt } };
    taskStore.mergeRemote([{ itemId: id, updatedAt, deletedAt: remote.deletedAt, payload: JSON.stringify(remote) }]);
  };
  sync(a, { text: '同期された内容' }, 'text');
  assert.equal(taskStore.undoDeletion(first), true);
  assert.equal(items()[a].text, '同期された内容');
  const second = remove(a, b);
  sync(b, { deletedAt: items()[b].deletedAt + 50 }, 'deleted');
  const before = taskStore.getState();
  assert.equal(taskStore.deletionStatus(second), 'stale');
  assert.equal(taskStore.undoDeletion(second), false);
  assert.equal(taskStore.getState(), before);
});

test('expired history and a replaced store cannot restore old deletions', () => {
  const a = add(), b = add();
  const first = remove(a);
  for (let i = 0; i < 50; i++) taskStore.toggleDone(b);
  assert.equal(taskStore.deletionStatus(first), 'stale');
  const second = remove(b);
  taskStore.replaceAll(taskStore.allItems());
  assert.equal(taskStore.undoDeletion(second), false);
  assert.equal(taskStore.canUndo(), false);
});

test('a remote deletion winning an equal-stamp tie cannot be undone by the local receipt', () => {
  const id = add();
  const rev = remove(id);
  const item = items()[id];
  const deletedAt = item.deletedAt + 1;
  taskStore.mergeRemote([{ itemId: id, updatedAt: item.updatedAt, deletedAt, payload: JSON.stringify(item) }]);
  assert.equal(items()[id].deletedAt, deletedAt);
  assert.equal(taskStore.undoDeletion(rev), false);
});

test('one completion and undo cover overlapping selections, preserving completed work and other tasks', () => {
  const parent = add();
  const done = add(parent);
  taskStore.update(done, { done: true, completedBy: 'ai', completedByClient: 'Assistant', filed: true });
  const leaf = add(done);
  const sibling = add(parent);
  const other = add();
  const before = taskStore.getState();
  assert.equal(batchTargets(before.items, [parent, sibling, parent], 'complete'), null);
  assert.equal(taskStore.toggleDone(parent), false);
  taskStore.update(parent, { done: true });
  assert.equal(taskStore.getState(), before);
  const targets = batchTargets(before.items, [parent, sibling, parent, leaf], 'complete');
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

test('missing, deleted or non-task selections reject the whole batch', () => {
  const ordinary = add();
  const label = taskStore.addSection();
  const deleted = add();
  taskStore.remove(deleted);
  const before = taskStore.getState();
  for (const action of ['complete', 'delete', 'today', 'unschedule']) {
    for (const invalid of ['missing', deleted, label]) {
      assert.equal(batchTargets(before.items, [ordinary, invalid], action), null);
      assert.equal(taskStore.batch([ordinary, invalid], action, today), 0);
    }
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

test('parent completion and reopening preserve completed and filed children', () => {
  const parent = add();
  const child = add(parent);
  const grandchild = add(child);
  assert.equal(taskStore.toggleDone(parent), false);
  assert.equal(taskStore.toggleDone(grandchild), true);
  assert.equal(taskStore.toggleDone(child), true);
  taskStore.fileCompleted();
  const before = items();
  assert.equal(taskStore.toggleDone(parent), true);
  assert.equal(taskStore.toggleDone(parent), true);
  assert.equal(items()[parent].done, false);
  assert.deepEqual(items()[child], before[child]);
  assert.deepEqual(items()[grandchild], before[grandchild]);
});

test('subtasks added in the inspector append after existing children while legacy inserts still prepend', () => {
  const parent = add();
  const first = add(parent);
  const last = taskStore.insertAfter(parent, { asChild: true, appendChild: true, text: 'Submit' });
  const prepended = add(parent);
  assert.equal(items()[last].parentId, parent);
  assert.ok(items()[prepended].order < items()[first].order && items()[first].order < items()[last].order);
});
