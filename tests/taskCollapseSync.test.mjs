import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

async function load(entryPoint) {
  const { outputFiles } = await build({ entryPoints: [entryPoint], bundle: true, platform: 'node', format: 'esm', write: false });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}
const { restamp, mergeItems } = await load('src/lib/itemMerge.ts');
const { mergeRows } = await load('convex/sync.ts');

test('explicit start is independent of scheduling, syncs across clients and can be undone', async () => {
  const { taskStore, flushPersist } = await load('src/lib/taskStore.ts');
  const id = taskStore.insertAfter(null, { text: 'Read', started: true });
  const current = () => taskStore.getState().items[id];
  const first = current();
  assert.equal(first.started, true);
  assert.equal(first.assignedDate, undefined);
  taskStore.setStarted(id, true);
  assert.equal(current(), first);
  const row = item => ({ itemId: item.id, updatedAt: item.updatedAt, payload: JSON.stringify(item) });
  const oldEdit = structuredClone(first);
  delete oldEdit.started;
  delete oldEdit.stamps.started;
  oldEdit.text = 'Review';
  oldEdit.updatedAt = oldEdit.stamps.text = first.updatedAt + 50;
  for (const [a, b] of [[first, oldEdit], [oldEdit, first]]) {
    const synced = JSON.parse(mergeRows(row(a), row(b)).payload);
    assert.equal(synced.started, true);
    assert.equal(synced.text, 'Review');
  }
  taskStore.setStarted(id, false);
  const stopped = current();
  assert.equal(stopped.started, undefined);
  taskStore.mergeRemote([row(oldEdit)]);
  assert.equal(current().text, 'Review');
  assert.equal(current().started, undefined);
  taskStore.undo();
  assert.equal(current().started, true);
  assert.equal(current().text, 'Review');
  assert.ok(current().stamps.started > stopped.stamps.started);
  const remote = restamp(current(), { ...current(), started: undefined }, current().updatedAt + 1);
  taskStore.mergeRemote([row(remote)]);
  assert.equal(current().started, undefined);
  taskStore.update(id, { started: false });
  assert.equal(current().started, undefined);
  const section = taskStore.insertAfter(null, { type: 'section', started: true });
  taskStore.setStarted(section, true);
  assert.equal(taskStore.getState().items[section].started, undefined);
  flushPersist();
});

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

test('task store saves and restores collapse and self-start, including remote coercion', async () => {
  const saved = new Map();
  globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  try {
    const { taskStore, flushPersist } = await load('src/lib/taskStore.ts');
    const id = taskStore.insertAfter(null);
    taskStore.setText(id, 'Container');
    taskStore.insertAfter(id, { asChild: true, text: 'Child' });
    taskStore.setCollapsed(id, true);
    taskStore.setStarted(id, true);
    flushPersist();
    const persisted = JSON.parse(saved.get('chrct.tasks.v2')).find(item => item.id === id);
    assert.equal(persisted.collapsed, true);
    assert.equal(persisted.started, true);
    taskStore.mergeRemote([{ itemId: 'second-device', updatedAt: persisted.updatedAt, payload: JSON.stringify({ ...persisted, id: 'second-device' }) }]);
    assert.equal(taskStore.getState().items['second-device'].collapsed, true);
    assert.equal(taskStore.getState().items['second-device'].started, true);
    taskStore.setCollapsed(id, false);
    taskStore.setStarted(id, false);
    flushPersist();
    const cleared = JSON.parse(saved.get('chrct.tasks.v2')).find(item => item.id === id);
    assert.equal(cleared.collapsed, undefined);
    assert.equal(cleared.started, undefined);
    const label = taskStore.addSection();
    taskStore.setCollapsed(label, true);
    assert.equal(taskStore.getState().items[label].collapsed, undefined);
    flushPersist();
  } finally { delete globalThis.localStorage; }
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
  assert.equal(current().nested.done, false);
  assert.equal(taskStore.batch([parent.id, child.id], 'complete', '2026-12-29'), 2);
  flushPersist();
});
