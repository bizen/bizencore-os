import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convexTest } from 'convex-test';
import { build } from 'esbuild';
import { api } from '../convex/_generated/api.js';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * as sync from './convex/sync';
    export * as fileCleanup from './convex/fileCleanup';
    export {default as schema} from './convex/schema';` },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { sync, fileCleanup, schema } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

async function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const db = convexTest(schema, { './_generated/api.js': () => ({}), './sync.ts': () => sync, './fileCleanup.ts': () => fileCleanup });
  const alice = db.withIdentity({ subject: 'alice' });
  const itemId = 'trip';
  const attachmentId = 'ticket';
  const storageId = await db.run(ctx => ctx.storage.store(new Blob(['Tokyo'])));
  const file = { kind: 'file', id: attachmentId, title: 'ticket.txt', storageId, createdAt: 1 };
  const push = (updatedAt, deletedAt, attachment = file) => alice.mutation(api.sync.push, { items: [{
    itemId, updatedAt, deletedAt, payload: JSON.stringify({ text: 'Trip', attachments: [attachment] }),
  }] });
  await push(1);
  await db.run(ctx => ctx.db.insert('fileOwners', { userId: 'alice', itemId, attachmentId, storageId }));
  const url = () => alice.query(api.sync.fileUrl, { taskId: itemId, attachmentId });
  const stored = () => db.run(async ctx => !!await ctx.db.system.get(storageId));
  const advance = async ms => {
    t.mock.timers.tick(ms);
    await db.finishInProgressScheduledFunctions();
  };
  return { db, push, url, stored, advance, file };
}

test('undo a synced task deletion restores file access and prevents its scheduled removal', async t => {
  const { push, url, stored, advance } = await fixture(t);
  assert.ok(await url());
  await push(2, 2);
  assert.equal(await url(), null);
  await advance(6_000);
  assert.ok(await stored());
  await push(3);
  await advance(60_000);
  assert.ok(await url());
  assert.ok(await stored());
});

test('a second deletion has its own grace period and eventually removes storage and ownership', async t => {
  const { db, push, stored, advance } = await fixture(t);
  await push(2, 2);
  await advance(5_000);
  await push(3);
  await push(4, 4);
  await advance(56_000);
  assert.ok(await stored());
  await advance(5_000);
  assert.equal(await stored(), false);
  assert.equal(await db.run(ctx => ctx.db.query('fileOwners').first()), null);
});

test('explicit file removal on a live task remains immediate', async t => {
  const { file, push, stored } = await fixture(t);
  await push(2, undefined, { ...file, deletedAt: 2 });
  assert.equal(await stored(), false);
});

test('a stale deletion job cannot clean up files if the account and task were recreated', async t => {
  const { db, push, advance } = await fixture(t);
  await push(2, 2);
  const replacement = await db.run(async ctx => {
    const row = await ctx.db.query('syncItems').unique();
    const owner = await ctx.db.query('fileOwners').unique();
    await ctx.storage.delete(owner.storageId);
    await ctx.db.delete(owner._id);
    await ctx.db.delete(row._id);
    const { userId, itemId, attachmentId } = owner;
    const storageId = await ctx.storage.store(new Blob(['New ticket']));
    await ctx.db.insert('fileOwners', { userId, itemId, attachmentId, storageId });
    await ctx.db.insert('syncItems', { userId, itemId, updatedAt: 2, deletedAt: 2, payload: '{}' });
    return storageId;
  });
  await advance(61_000);
  assert.ok(await db.run(ctx => ctx.db.system.get(replacement)));
});
