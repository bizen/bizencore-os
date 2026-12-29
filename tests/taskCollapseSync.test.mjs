import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

async function load(entryPoint) {
  const { outputFiles } = await build({ entryPoints: [entryPoint], bundle: true, platform: 'node', format: 'esm', write: false });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}
const { restamp, mergeItems } = await load('src/lib/itemMerge.ts');
const { mergeRows } = await load('convex/sync.ts');

test('collapse sync is independent of content, survives older clients and accepts a later expand', () => {
  const base = restamp(undefined, { id: 'parent', type: 'task', done: false, text: 'Container', updatedAt: 1 }, 1);
  const folded = restamp(base, { ...base, collapsed: true }, 2);
  const edited = restamp(base, { ...base, note: 'Other device' }, 3);
  for (const [a, b] of [[folded, edited], [edited, folded]]) {
    const remote = mergeItems(a, b);
    assert.equal(remote.collapsed, true);
    assert.equal(remote.note, 'Other device');
    assert.equal(remote.done, false);
  }
  const legacy = { ...base, text: 'Old client edit', updatedAt: 100, stamps: { text: 100 } };
  assert.equal(mergeItems(folded, legacy).collapsed, true);
  const expanded = restamp(folded, { ...folded, collapsed: undefined }, 4);
  const row = item => ({ updatedAt: item.updatedAt, payload: JSON.stringify(item) });
  assert.equal(JSON.parse(mergeRows(row(folded), row(expanded)).payload).collapsed, undefined);
  assert.equal(mergeItems(expanded, legacy).collapsed, undefined);
});

test('task store saves and restores collapse and expansion, including remote coercion', async () => {
  const saved = new Map();
  globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  try {
    const { taskStore, flushPersist } = await load('src/lib/taskStore.ts');
    const id = taskStore.insertAfter(null);
    taskStore.setText(id, 'Container');
    taskStore.insertAfter(id, { asChild: true, text: 'Child' });
    taskStore.setCollapsed(id, true);
    flushPersist();
    const persisted = JSON.parse(saved.get('chrct.tasks.v2')).find(item => item.id === id);
    assert.equal(persisted.collapsed, true);
    taskStore.mergeRemote([{ itemId: 'second-device', updatedAt: persisted.updatedAt, payload: JSON.stringify({ ...persisted, id: 'second-device' }) }]);
    assert.equal(taskStore.getState().items['second-device'].collapsed, true);
    taskStore.setCollapsed(id, false);
    flushPersist();
    assert.equal(JSON.parse(saved.get('chrct.tasks.v2')).find(item => item.id === id).collapsed, undefined);
    const label = taskStore.addSection();
    taskStore.setCollapsed(label, true);
    assert.equal(taskStore.getState().items[label].collapsed, undefined);
    flushPersist();
  } finally { delete globalThis.localStorage; }
});

test('retiring self-start preserves dates and the latest task version for Bot replies', async () => {
  const { taskStore, flushPersist } = await load('src/lib/taskStore.ts');
  const row = item => ({ itemId: item.id, updatedAt: item.updatedAt, payload: JSON.stringify(item) });
  for (const assignedDate of [undefined, '2027-03-01']) {
    const task = restamp(undefined, { id: assignedDate ?? 'unscheduled', type: 'task', done: false,
      text: 'Book hotel', dueDate: '2027-03-05', assignedDate }, 2);
    const old = { ...task, updatedAt: 3, started: true, stamps: { ...task.stamps, started: 3 } };
    taskStore.mergeRemote([row(task)]);
    taskStore.mergeRemote([row(old)]);
    for (const synced of [taskStore.getState().items[task.id],
      JSON.parse(mergeRows(row(task), row(old)).payload), JSON.parse(mergeRows(row(old), row(task)).payload)]) {
      assert.equal(synced.started, undefined);
      assert.equal(synced.stamps.started, undefined);
      assert.equal(synced.updatedAt, 3);
      assert.equal(synced.text, task.text);
      assert.equal(synced.assignedDate, assignedDate);
      assert.equal(synced.dueDate, task.dueDate);
    }
  }
  flushPersist();
});

test('retired locks do not block parent completion, undo or syncing folded subtrees', async () => {
  const { taskStore, flushPersist } = await load('src/lib/taskStore.ts');
  const parent = { id: 'legacy', type: 'task', done: false, text: 'Trip', collapsed: true, locked: true,
    updatedAt: 100, stamps: { lock: 100, collapse: 90, done: 50 } };
  const child = { id: 'nested', type: 'task', parentId: parent.id, text: 'Book hotel', locked: true, updatedAt: 101 };
  const row = item => ({ itemId: item.id, updatedAt: item.updatedAt, payload: JSON.stringify(item) });
  taskStore.mergeRemote([row(parent), row(child)]);
  const current = () => taskStore.getState().items;
  assert.equal(current().legacy.locked, undefined);
  assert.equal(current().legacy.stamps.lock, undefined);
  assert.equal(current().legacy.collapsed, true);
  assert.equal(taskStore.toggleDone(parent.id), false);
  assert.equal(current().nested.done, false);
  assert.equal(taskStore.toggleDone(child.id), true);
  assert.equal(taskStore.toggleDone(parent.id), true);
  assert.equal(current().nested.done, true);
  const old = row(parent);
  const completed = row(current().legacy);
  for (const [a, b] of [[old, completed], [completed, old]]) {
    const synced = JSON.parse(mergeRows(a, b).payload);
    assert.equal(synced.locked, undefined);
    assert.equal(synced.stamps.lock, undefined);
    assert.equal(synced.done, true);
    assert.equal(synced.completedBy, 'user');
    assert.equal(synced.collapsed, true);
  }
  taskStore.undo();
  assert.equal(current().legacy.done, false);
  assert.equal(current().nested.done, true);
  taskStore.undo();
  assert.equal(current().nested.done, false);
  assert.equal(taskStore.batch([parent.id, child.id], 'complete', '2026-12-29'), 2);
  flushPersist();
});

test('the assigned owner survives sync, a legacy client edit, local undo, and a later reassignment', async () => {
  const { taskStore, flushPersist } = await load('src/lib/taskStore.ts');
  const base = restamp(undefined, { id: 'planned-step', type: 'task', done: false, text: 'Research', updatedAt: 1 }, 1);
  const planned = restamp(base, { ...base, stepOwner: 'ai' }, 2);
  const old = { ...base, text: 'Legacy edit', updatedAt: 9, stamps: { text: 9 } };
  const row = item => ({ itemId: item.id, updatedAt: item.updatedAt, payload: JSON.stringify(item) });
  for (const [a, b] of [[planned, old], [old, planned]]) {
    const merged = JSON.parse(mergeRows(row(a), row(b)).payload);
    assert.equal(merged.stepOwner, 'ai');
    assert.equal(merged.stamps.stepOwner, 2);
    assert.equal(merged.text, old.text);
  }
  taskStore.mergeRemote([row(planned)]);
  const current = () => taskStore.getState().items[base.id];
  assert.equal(current().stepOwner, 'ai');
  taskStore.update(base.id, { stepOwner: 'human' });
  assert.equal(current().stepOwner, 'human');
  taskStore.undo();
  assert.equal(current().stepOwner, 'ai');
  const reset = restamp(planned, { ...planned, stepOwner: undefined }, 12);
  assert.equal(mergeItems(reset, planned).stepOwner, undefined);
  const invalid = { ...planned, id: 'invalid', stepOwner: 'anyone' };
  taskStore.mergeRemote([row(invalid)]);
  assert.equal(taskStore.getState().items.invalid.stepOwner, undefined);
  flushPersist();
});
