import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { convexTest } from 'convex-test';
import { api, internal } from '../convex/_generated/api.js';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * as sync from './convex/sync';
    export * as mcpTasks from './convex/mcpTasks';
    export { default as schema } from './convex/schema';
    export { restamp, changedGroups } from './src/lib/itemMerge';
    export { taskStore, flushPersist } from './src/lib/taskStore';` },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { sync, mcpTasks, schema, restamp, changedGroups, taskStore, flushPersist } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const row = item => ({ itemId: item.id, updatedAt: item.updatedAt, payload: JSON.stringify(item) });
const task = restamp(undefined, { id: 'a', text: 'VC deck', type: 'task', parentId: null, order: 0, done: false, createdAt: 1 }, 1);
const suggestion = { title: task.text, listId: 'smart:funding' };

test('manual classification and suggestions merge independently across devices and legacy clients', () => {
  const pinned = restamp(task, { ...task, listChoice: 'smart:none' }, 2);
  const suggested = restamp(task, { ...task, listSuggestion: suggestion }, 3);
  const old = { ...task, note: 'old client', updatedAt: 9, stamps: { note: 9 } };
  const merge = (a, b) => JSON.parse(sync.mergeRows(row(a), row(b)).payload);
  for (const [a, b] of [[pinned, suggested], [suggested, pinned]]) {
    const combined = merge(a, b);
    for (const merged of [merge(combined, old), merge(old, combined)]) {
      assert.equal(merged.listChoice, 'smart:none');
      assert.equal(merged.stamps.listChoice, 2);
      assert.deepEqual(merged.listSuggestion, suggestion);
      assert.equal(merged.stamps.listSuggestion, 3);
      assert.equal(merged.note, 'old client');
      const reset = restamp(pinned, { ...pinned, listChoice: undefined }, 4);
      assert.equal(merge(merged, reset).listChoice, undefined);
      assert.deepEqual(merge(reset, merged).listSuggestion, suggestion);
    }
  }
});

test('classification is undoable, private to a top-level task, and respects manual hierarchy edits', t => {
  t.after(flushPersist);
  const current = id => taskStore.getState().items[id];
  const first = taskStore.insertAfter(null, { text: 'Deck', listChoice: 'smart:funding' });
  assert.equal(current(first).listChoice, 'smart:funding');
  taskStore.undo();
  assert.ok(current(first).deletedAt);
  const section = taskStore.insertAfter(null, { type: 'section', listChoice: 'invalid' });
  const id = taskStore.insertAfter(null, { text: task.text, listChoice: 'smart:product' });
  const before = current(id);
  taskStore.setListChoice(id, ' smart:none ');
  assert.deepEqual(changedGroups(before, current(id)), ['listChoice']);
  taskStore.mergeRemote([row(restamp(before, { ...before, listSuggestion: suggestion }, before.updatedAt + 2))]);
  assert.equal(current(id).listChoice, 'smart:none');
  taskStore.undo();
  assert.equal(current(id).listChoice, 'smart:product');
  assert.deepEqual(current(id).listSuggestion, suggestion);
  assert.equal(taskStore.indent(id), true);
  assert.equal(current(id).parentId, section);
  assert.equal(current(id).listChoice, undefined);
  taskStore.setListChoice(id, 'smart:personal');
  assert.equal(current(id).listChoice, 'smart:personal');
  assert.equal(current(id).parentId, section);
  assert.equal(taskStore.outdent(id), true);
  assert.equal(current(id).listChoice, 'smart:none');
  taskStore.setListChoice(id, ' ');
  assert.equal(current(id).listChoice, undefined);
  const child = taskStore.insertAfter(id, { asChild: true, listChoice: 'invalid' });
  for (const itemId of [section, child]) {
    taskStore.setListChoice(itemId, 'smart:funding');
    assert.equal(current(itemId).listChoice, undefined);
  }
});

test('list-only writes preserve a matching run and are never included in MCP views', async () => {
  const db = convexTest(schema, { './_generated/api.js': () => ({}), './sync.ts': () => sync, './mcpTasks.ts': () => mcpTasks });
  const userId = 'alice';
  const owner = db.withIdentity({ subject: userId });
  const push = item => owner.mutation(api.sync.push, { items: [row(item)] });
  await push(task);
  const runId = await db.run(async ctx => ctx.db.insert('agentRuns', {
    userId, taskId: task.id, taskVersion: 1, attempt: 1, updatedAt: 1, headline: '', state: 'running',
    botId: await ctx.db.insert('agentBots', { userId, name: 'OrcaBot' }), botName: 'OrcaBot',
    contentId: await ctx.db.insert('agentContent', { userId, answers: [] }),
  }));
  const run = () => db.run(ctx => ctx.db.get(runId));
  const pinned = restamp(task, { ...task, listChoice: 'smart:personal' }, 2);
  await push(pinned);
  assert.equal((await run()).taskVersion, 2);
  await db.run(ctx => mcpTasks.writeItem(ctx, userId, { ...pinned, listSuggestion: suggestion, updatedAt: 3 }));
  assert.equal((await run()).taskVersion, 3);
  const saved = JSON.parse((await owner.query(api.sync.pull, {}))[0].payload);
  assert.equal(saved.listChoice, pinned.listChoice);
  assert.deepEqual(saved.listSuggestion, suggestion);
  for (const view of [
    await db.query(internal.mcpTasks.taskView, { userId }),
    await db.query(internal.mcpTasks.list, { userId }),
    await db.query(internal.mcpTasks.get, { userId, taskId: task.id }),
  ]) {
    assert.match(JSON.stringify(view), /VC deck/);
    assert.doesNotMatch(JSON.stringify(view), /smart:|listChoice|listSuggestion/);
  }
  const edited = restamp(saved, { ...saved, text: 'Changed', listChoice: undefined }, 4);
  await push(edited);
  await push(restamp(edited, { ...edited, listChoice: 'smart:none' }, 5));
  assert.equal((await run()).taskVersion, 3);
});
