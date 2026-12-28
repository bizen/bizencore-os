import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { build } from 'esbuild';
import { convexTest } from 'convex-test';
import { api } from '../convex/_generated/api.js';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * as agent from './convex/agent';
    export * as sync from './convex/sync';
    export {default as http} from './convex/http';
    export {default as schema} from './convex/schema';` },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { agent, http, schema, sync } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const owner = { expectedUserId: 'alice' };
const target = { ...owner, taskId: 'a' };
const question = { kind: 'question', headline: '開催日はいつですか？', body: '案内文に記載します。' };
const result = { kind: 'result', headline: '案内文', body: '金曜日にお待ちしています。' };

async function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const db = convexTest(schema, { './_generated/api.js': () => ({}), './agent.ts': () => agent, './sync.ts': () => sync, './http.ts': () => ({ default: http }) });
  const alice = db.withIdentity({ subject: 'alice' });
  const bob = db.withIdentity({ subject: 'bob' });
  const task = await db.run(async ctx => {
    const add = (itemId, text) => ctx.db.insert('syncItems', {
      userId: 'alice', itemId, updatedAt: 1, payload: JSON.stringify({ text, note: '社内向け', completionCriteria: '短く',
        attachments: [{ kind: 'text', id: 'x', text: 'secret', createdAt: 1 }] }),
    });
    await add('b', '別件');
    return add('a', '案内文を書く');
  });
  const post = (path, token, body) => db.fetch('/agent/' + path, { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
  }, body: JSON.stringify(body ?? {}) });
  const list = () => alice.query(api.agent.list, owner);
  const pair = async name => {
    const code = randomBytes(32).toString('hex');
    await alice.mutation(api.agent.prepare, { ...owner, name, pairingHash: createHash('sha256').update(code).digest('hex') });
    const response = await post('pair', code);
    assert.equal(response.status, 200);
    const { token } = await response.json();
    assert.equal((await post('pair', code)).status, 401);
    assert.equal((await post('claim', code)).status, 401);
    assert.ok(!JSON.stringify(await list()).includes(token));
    const id = (await list()).bots.find(bot => bot.name === name).id;
    return { id, token, report: (attempt, output) => post('report', token, { taskId: 'a', attempt, ...output }),
      claim: async () => (await (await post('claim', token)).json()).job };
  };
  const bot = await pair('OrcaBot');
  const submit = (expectedAttempt, command = { kind: 'start', botId: bot.id }, taskVersion = 1) => alice.mutation(api.agent.submit,
    { ...target, expectedAttempt, taskVersion, command });
  const run = async () => (await list()).runs[0];
  const drain = () => db.finishAllScheduledFunctions(() => t.mock.timers.runAll());
  return { db, alice, bob, task, post, pair, bot, submit, run, drain, list };
}

test('only the selected Bot can claim an unsorted row, ask, resume, report and revise', async t => {
  const { db, alice, bob, task, pair, bot, submit, run } = await setup(t);
  const other = await pair('ChatGPT Dots');
  assert.equal(await submit(0), 'ok');
  await assert.rejects(submit(0));
  assert.equal((await run()).state, 'queued');
  assert.equal(await other.claim(), null);
  assert.deepEqual(await bot.claim(), { taskId: 'a', attempt: 1, title: '案内文を書く', note: '社内向け', completionCriteria: '短く', answers: [] });
  assert.equal(await bot.claim(), null);
  assert.equal((await run()).state, 'running');
  assert.equal((await other.report(1, result)).status, 409);
  assert.equal((await bot.report(1, { kind: 'progress', headline: '調査中' })).status, 200);
  assert.equal((await run()).headline, '調査中');
  assert.equal((await bot.report(1, question)).status, 200);
  assert.equal((await run()).state, 'question');
  assert.equal((await alice.query(api.agent.detail, target)).context, question.body);
  assert.equal(await bob.query(api.agent.list, owner), null);
  await assert.rejects(bob.query(api.agent.detail, target));
  await assert.rejects(bob.mutation(api.agent.submit, { ...target, taskVersion: 1, expectedAttempt: 1, command: { kind: 'answer', text: 'x' } }));
  await submit(1, { kind: 'answer', text: '金曜日' });
  await assert.rejects(submit(1, { kind: 'answer', text: '別の回答' }));
  assert.deepEqual((await bot.claim()).answers, [{ question: question.headline, answer: '金曜日' }]);
  assert.equal((await bot.report(1, result)).status, 409);
  assert.equal((await bot.report(2, result)).status, 200);
  assert.equal((await run()).state, 'result');
  assert.equal((await alice.query(api.agent.detail, target)).draft, result.body);
  await submit(2, { kind: 'revise', text: 'もっと丁寧に' });
  const next = await bot.claim();
  assert.equal(next.previousDraft, result.body);
  assert.equal(next.revision, 'もっと丁寧に');
  assert.equal((await bot.report(3, { ...result, body: '金曜日にお越しください。' })).status, 200);
  assert.equal((await alice.query(api.agent.detail, target)).draft, '金曜日にお越しください。');
  assert.equal((await db.run(ctx => ctx.db.get(task))).updatedAt, 1);
});

test('edits, cancellation, timeouts, invalid results and stale deliveries protect the current attempt', async t => {
  const { db, task, bot, submit, run, drain } = await setup(t);
  assert.equal(await submit(0, undefined, 2), 'sync');
  await submit(0);
  await db.run(ctx => ctx.db.patch(task, { updatedAt: 2 }));
  assert.equal(await bot.claim(), null);
  assert.equal((await run()).state, 'failed');
  await submit(1, undefined, 2);
  await bot.claim();
  await submit(2, { kind: 'cancel' });
  assert.equal((await bot.report(2, result)).status, 409);
  assert.equal((await run()).state, 'cancelled');
  await submit(2, undefined, 2);
  await drain();
  assert.equal((await run()).state, 'failed');
  await submit(3, { kind: 'retry' }, 2);
  assert.equal((await bot.claim()).attempt, 4);
  assert.equal((await bot.report(4, { ...result, body: '' })).status, 400);
  await db.run(ctx => ctx.db.patch(task, { updatedAt: 3 }));
  assert.equal((await bot.report(4, result)).status, 409);
  assert.equal((await run()).state, 'failed');
});

test('revoking a connection immediately invalidates its secret and never transfers pending work', async t => {
  const { db, alice, bot, submit, pair, post, run } = await setup(t);
  await submit(0);
  await alice.mutation(api.agent.disconnect, { ...owner, botId: bot.id });
  assert.equal((await run()).state, 'cancelled');
  assert.equal((await post('claim', bot.token)).status, 401);
  const newBot = await pair('OrcaBot');
  assert.equal(await newBot.claim(), null);
  await assert.rejects(submit(1));
  await submit(1, { kind: 'start', botId: newBot.id });
  await db.run(ctx => ctx.db.insert('accountDeletions', { userId: 'alice', phase: 'data', updatedAt: 1, attempts: 0, retrying: false, nextAttemptAt: 1 }));
  assert.equal((await post('claim', newBot.token)).status, 401);
  assert.equal(await alice.query(api.agent.list, owner), null);
});

function dotGateway(t, db) {
  const old = process.env.MCP_SHARED_SECRET;
  const secret = randomBytes(32).toString('hex');
  process.env.MCP_SHARED_SECRET = secret;
  t.after(() => {
    if (old === undefined) delete process.env.MCP_SHARED_SECRET;
    else process.env.MCP_SHARED_SECRET = old;
  });
  return (path, data = {}, token = secret) => db.fetch('/mcp/dot/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ userId: 'alice', clientId: 'https://chatgpt.com/oauth/client.json', ...data }),
  });
}

test('Dot activation requires a live, owner-approved window and the authenticated ChatGPT gateway', async t => {
  const { db, alice, bob, list, post, submit } = await setup(t);
  const dot = dotGateway(t, db);
  assert.equal((await dot('connect')).status, 400);
  await assert.rejects(bob.mutation(api.agent.prepareDot, owner));
  const code = randomBytes(32).toString('hex');
  await alice.mutation(api.agent.prepare, { ...owner, name: 'ChatGPT Dots', pairingHash: createHash('sha256').update(code).digest('hex') });
  assert.equal((await dot('connect')).status, 400);
  await alice.mutation(api.agent.prepareDot, owner);
  assert.equal((await post('pair', code)).status, 401);
  const { dotPending } = await list();
  assert.ok(dotPending.expiresAt <= Date.now() + 600_000 && dotPending.expiresAt > Date.now());
  await assert.rejects(submit(0, { kind: 'start', botId: dotPending.id }));
  assert.equal((await dot('connect', {}, 'invalid')).status, 401);
  assert.equal((await dot('connect', { userId: 'bob' })).status, 400);
  assert.equal((await dot('connect', { clientId: 'desktop-codex', clientName: 'ChatGPT' })).status, 400);
  assert.equal((await dot('claim')).status, 400);
  assert.equal(http.lookup('/desktop-mcp/dot/connect', 'POST'), null);
  await db.run(ctx => ctx.db.patch(dotPending.id, { expiresAt: Date.now() - 1 }));
  assert.equal((await dot('connect')).status, 400);
  assert.equal((await list()).dotPending, null);
  await alice.mutation(api.agent.prepareDot, owner);
  await alice.mutation(api.agent.disconnect, { ...owner, botId: (await list()).dotPending.id });
  assert.equal((await dot('connect')).status, 400);
});

test('Dot receives only its assigned job over MCP and cannot write after disconnect', async t => {
  const { db, alice, list, bot, submit, run } = await setup(t);
  const dot = dotGateway(t, db);
  await alice.mutation(api.agent.prepareDot, owner);
  const botId = (await list()).dotPending.id;
  assert.deepEqual(await (await dot('connect')).json(), { connected: true });
  const linked = await list();
  assert.equal(linked.dotPending, null);
  assert.equal(linked.bots.find(b => b.id === botId).viaMcp, true);
  assert.equal(linked.bots.find(b => b.id === botId).lastSeen, undefined);
  await assert.rejects(alice.mutation(api.agent.prepare, { ...owner, name: 'ChatGPT Dots', pairingHash: 'a'.repeat(64) }));
  await submit(0, { kind: 'start', botId });
  assert.deepEqual(await (await dot('connect')).json(), { connected: true });
  assert.equal((await run()).state, 'queued');
  assert.equal(await bot.claim(), null);
  assert.equal((await dot('claim', { clientId: 'unknown' })).status, 400);
  assert.equal((await dot('claim', { userId: 'bob' })).status, 400);
  assert.deepEqual(await (await dot('claim')).json(), { job: {
    taskId: 'a', attempt: 1, title: '案内文を書く', note: '社内向け', completionCriteria: '短く', answers: [],
  } });
  assert.deepEqual(await (await dot('claim')).json(), { job: null });
  assert.ok((await list()).bots.find(b => b.id === botId).lastSeen);
  const report = (data, attempt = 1) => dot('report', { taskId: 'a', attempt, ...data });
  assert.equal((await bot.report(1, result)).status, 409);
  for (const invalid of [{ body: ' ' }, { headline: 'x'.repeat(121) }, { attempt: 0 }, { clientId: 'desktop-claude' }, { userId: 'bob' }]) {
    assert.equal((await report({ ...result, ...invalid })).status, 400);
  }
  assert.deepEqual(await (await report(question)).json(), { accepted: true });
  await submit(1, { kind: 'answer', text: '金曜日' });
  assert.deepEqual((await (await dot('claim')).json()).job.answers, [{ question: question.headline, answer: '金曜日' }]);
  assert.equal((await report(result)).status, 400);
  assert.deepEqual(await (await report(result, 2)).json(), { accepted: true });
  assert.equal((await alice.query(api.agent.detail, target)).draft, result.body);
  await submit(2, { kind: 'revise', text: 'もっと丁寧に' });
  await dot('claim');
  await alice.mutation(api.agent.disconnect, { ...owner, botId });
  assert.equal((await report(result, 3)).status, 400);
  assert.equal((await dot('claim')).status, 400);
  assert.equal((await run()).state, 'cancelled');
});

test('OAuth polling cannot claim or report a bearer job, and account deletion blocks reconnects', async t => {
  const { db, alice, bot, submit } = await setup(t);
  const dot = dotGateway(t, db);
  await alice.mutation(api.agent.prepareDot, owner);
  assert.equal((await dot('connect')).status, 200);
  await submit(0);
  assert.deepEqual(await (await dot('claim')).json(), { job: null });
  assert.equal((await bot.claim()).taskId, 'a');
  assert.equal((await dot('report', { ...result, taskId: 'a', attempt: 1 })).status, 400);
  assert.equal((await bot.report(1, result)).status, 200);
  await db.run(ctx => ctx.db.insert('accountDeletions', { userId: 'alice', phase: 'data', updatedAt: 1, attempts: 0, retrying: false, nextAttemptAt: 1 }));
  assert.equal((await dot('claim')).status, 400);
  assert.equal((await dot('connect')).status, 400);
});

test('an existing bearer Dot cannot be taken over through OAuth', async t => {
  const { db, alice, pair, submit } = await setup(t);
  const legacy = await pair('ChatGPT Dots');
  const dot = dotGateway(t, db);
  await assert.rejects(alice.mutation(api.agent.prepareDot, owner));
  assert.equal((await dot('connect')).status, 400);
  await submit(0, { kind: 'start', botId: legacy.id });
  assert.equal((await dot('claim')).status, 400);
  assert.equal((await legacy.claim()).taskId, 'a');
  assert.equal((await dot('report', { ...result, taskId: 'a', attempt: 1 })).status, 400);
  assert.equal((await legacy.report(1, result)).status, 200);
});
