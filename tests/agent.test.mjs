import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { build } from 'esbuild';
import { convexTest } from 'convex-test';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import { Webhook } from 'standardwebhooks';
import { api, internal } from '../convex/_generated/api.js';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * as dotDelivery from './convex/dotDelivery';
    export { createBizencoreMcp } from './api/_lib/mcpServer';
    export { registerDotEvents } from './api/_lib/dotEvents';
    export * as notifications from './convex/notifications';
    export * as agent from './convex/agent';
    export * as fileCleanup from './convex/fileCleanup';
    export * as sync from './convex/sync';
    export { restamp } from './src/lib/itemMerge';
    export {default as http} from './convex/http';
    export {default as schema} from './convex/schema';` },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { notifications, agent, http, schema, fileCleanup, sync, restamp, createBizencoreMcp, registerDotEvents, dotDelivery } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const owner = { expectedUserId: 'alice' };
const target = { ...owner, taskId: 'a' };
const question = { kind: 'question', headline: '開催日はいつですか？', body: '案内文に記載します。' };
const result = { kind: 'result', headline: '案内文', body: '金曜日にお待ちしています。' };

async function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const db = convexTest(schema, { './_generated/api.js': () => ({}), './agent.ts': () => agent, './notifications.ts': () => notifications, './dotDelivery.ts': () => dotDelivery, './sync.ts': () => sync, './fileCleanup.ts': () => fileCleanup, './http.ts': () => ({ default: http }) });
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

test('a request note follows the conversation without modifying the task or following a new request', async t => {
  const { alice, bob, bot, pair, submit, list } = await setup(t);
  const other = await pair('Grok Bot');
  const requestNote = '今回は英語で。\n3案ほしい';
  await submit(0, { kind: 'start', botId: bot.id, requestNote: '  ' + requestNote + '\n' });
  assert.equal((await alice.query(api.agent.detail, target)).requestNote, requestNote);
  await assert.rejects(bob.query(api.agent.detail, target));
  assert.equal((await list()).runs[0].requestNote, undefined);
  assert.equal(await other.claim(), null);
  const initial = await bot.claim();
  assert.equal(initial.note, '社内向け');
  assert.equal(initial.requestNote, requestNote);
  assert.match(initial.instructions, /requestNote/);
  await bot.report(1, question);
  await submit(1, { kind: 'answer', text: '金曜日' });
  assert.equal((await bot.claim()).requestNote, requestNote);
  await bot.report(2, result);
  await submit(2, { kind: 'revise', text: 'もっと短く' });
  assert.equal((await bot.claim()).requestNote, requestNote);
  await bot.report(3, { kind: 'failed', headline: '再試行' });
  await submit(3, { kind: 'retry' });
  assert.equal((await bot.claim()).requestNote, requestNote);
  await submit(4, { kind: 'cancel' });
  await submit(4, { kind: 'start', botId: other.id });
  assert.equal((await alice.query(api.agent.detail, target)).requestNote, undefined);
  const fresh = await other.claim();
  assert.equal(fresh.note, '社内向け');
  assert.equal(fresh.requestNote, undefined);
  assert.ok(!JSON.stringify(await alice.query(api.sync.pull, {})).includes('今回は英語で'));
});

test('request notes omit whitespace and enforce 2000 UTF-16 code units after trimming', async t => {
  const { bot, submit } = await setup(t);
  const start = { kind: 'start', botId: bot.id };
  const limit = '🍵'.repeat(1000);
  await assert.rejects(submit(0, { ...start, requestNote: limit + 'a' }), /2000/);
  assert.equal(await bot.claim(), null);
  await submit(0, { ...start, requestNote: ' ' + limit + ' ' });
  assert.equal((await bot.claim()).requestNote, limit);
  await submit(1, { kind: 'cancel' });
  await submit(1, { ...start, requestNote: '  \n\t' });
  assert.ok(!('requestNote' in await bot.claim()));
});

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

test('folding and retired flags from older clients preserve requests until a task input changes', async t => {
  const { db, alice, task, bot, submit, run } = await setup(t);
  const push = async (updatedAt, patch) => {
    const row = await db.run(ctx => ctx.db.get(task));
    const before = { ...JSON.parse(row.payload), updatedAt: row.updatedAt };
    const next = restamp(before, { ...before, ...patch }, updatedAt);
    if ('started' in patch) next.stamps.started = updatedAt;
    await alice.mutation(api.sync.push, { items: [{ itemId: 'a', updatedAt, payload: JSON.stringify(next) }] });
  };
  await submit(0);
  await push(2, { collapsed: true });
  assert.equal((await run()).taskVersion, 2);
  assert.equal((await bot.claim()).attempt, 1);
  await push(3, { started: true });
  assert.equal((await run()).taskVersion, 3);
  await push(4, { collapsed: undefined, started: undefined });
  assert.equal((await bot.report(1, question)).status, 200);
  await submit(1, { kind: 'answer', text: '明日' }, 4);
  await push(5, { collapsed: true, started: true, text: 'Changed' });
  assert.equal(await bot.claim(), null);
  assert.equal((await run()).state, 'failed');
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
  const serverTime = await db.run(() => Date.now());
  assert.ok(dotPending.expiresAt <= serverTime + 600_000 && dotPending.expiresAt > serverTime);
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
  assert.deepEqual(await (await dot('claim', { requestId: (await run()).requestId })).json(), { job: {
    taskId: 'a', attempt: 1, title: '案内文を書く', note: '社内向け', completionCriteria: '短く', answers: [],
  } });
  assert.deepEqual(await (await dot('claim', { requestId: (await run()).requestId })).json(), { job: null });
  assert.ok((await list()).bots.find(b => b.id === botId).lastSeen);
  const report = (data, attempt = 1) => dot('report', { taskId: 'a', attempt, ...data });
  assert.equal((await bot.report(1, result)).status, 409);
  for (const invalid of [{ body: ' ' }, { headline: 'x'.repeat(121) }, { attempt: 0 }, { clientId: 'desktop-claude' }, { userId: 'bob' }]) {
    assert.equal((await report({ ...result, ...invalid })).status, 400);
  }
  assert.deepEqual(await (await report(question)).json(), { accepted: true });
  await submit(1, { kind: 'answer', text: '金曜日' });
  assert.deepEqual((await (await dot('claim', { requestId: (await run()).requestId })).json()).job.answers, [{ question: question.headline, answer: '金曜日' }]);
  assert.equal((await report(result)).status, 400);
  assert.deepEqual(await (await report(result, 2)).json(), { accepted: true });
  assert.equal((await alice.query(api.agent.detail, target)).draft, result.body);
  await submit(2, { kind: 'revise', text: 'もっと丁寧に' });
  await dot('claim', { requestId: (await run()).requestId });
  await alice.mutation(api.agent.disconnect, { ...owner, botId });
  assert.equal((await report(result, 3)).status, 400);
  assert.equal((await dot('claim', { requestId: (await run()).requestId })).status, 400);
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

async function automatic(t) {
  const fixture = await setup(t);
  const { db, alice, list } = fixture;
  const dot = dotGateway(t, db);
  await alice.mutation(api.agent.prepareDot, owner);
  const botId = (await list()).dotPending.id;
  assert.equal((await dot('connect')).status, 200);
  const enable = (enabled, includeRequestIds) => alice.mutation(api.agent.setDotAuto, { ...owner, enabled, includeRequestIds });
  const stored = () => db.run(ctx => ctx.db.get(botId));
  const fetchData = async (_, path, data) => {
    const response = await dot(path.slice(4), data);
    assert.ok(response.ok);
    return response.json();
  };
  const { handler } = createBizencoreMcp({
    dotTools: true, signingKey: randomBytes(32), readApp: async () => '', fetchData,
    registerEvents: server => registerDotEvents(server, fetchData, process.env.MCP_SHARED_SECRET),
  });
  async function rpc(method, params = {}, version = '2025-11-25', clientId = 'https://chatgpt.com/oauth/client.json') {
    if (version === '2026-07-28') params = { ...params, _meta: {
      'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {},
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
    } };
    const req = new Request('https://fixture.test/mcp', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'mcp-protocol-version': version, 'mcp-method': method },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    req.auth = { token: 'fixture', clientId, scopes: [], extra: { userId: 'alice' } };
    const raw = await (await handler(req)).text();
    return JSON.parse(raw.split('\n').find(line => line.startsWith('data: '))?.slice(6) ?? raw);
  }
  const delivery = { url: 'https://hooks.chatgpt.com/fixture', mode: 'webhook', secret: 'whsec_' + randomBytes(32).toString('base64') };
  const subscribe = (change = {}) => rpc('events/subscribe', { name: 'terminal.job.queued', arguments: {},
    cursor: null, delivery: { ...delivery, ...change } });
  const receiver = { status: 200, messages: [] };
  t.mock.method(https, 'request', (_, { headers }, respond) => {
    const req = new EventEmitter();
    req.end = raw => {
      const body = JSON.parse(raw);
      receiver.messages.push({ body, headers, raw });
      const res = Readable.from([Buffer.from(JSON.stringify({ challenge: body.challenge }))]);
      res.statusCode = receiver.status;
      respond(res);
    };
    return req;
  });
  const send = async (taskId = 'a') => {
    const row = await db.run(ctx => ctx.db.query('agentRuns').withIndex('by_user_task', q => q.eq('userId', 'alice').eq('taskId', taskId)).unique());
    await db.action(internal.dotDelivery.send, { id: row._id, eventId: row.event.id });
  };
  return { ...fixture, rpc, stored, enable, subscribe, dot, receiver, delivery, send, start: { kind: 'start', botId } };
}

test('MCP Events discovery, challenge, rotation, encrypted storage, owner approval and revocation', async t => {
  const { rpc, stored, subscribe, enable, receiver, delivery, list, dot, bob } = await automatic(t);
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.deepEqual(init.result.capabilities.events, {});
  assert.deepEqual((await rpc('server/discover', {}, '2026-07-28')).result.capabilities.events, {});
  for (const version of ['2025-11-25', '2026-07-28']) {
    assert.equal((await rpc('events/list', {}, version)).result.events[0].name, 'terminal.job.queued');
  }
  assert.deepEqual((await rpc('events/list', {}, undefined, 'other')).result.events, []);
  assert.ok((await subscribe()).error);
  await assert.rejects(bob.mutation(api.agent.setDotAuto, { ...owner, enabled: true }));
  await enable(true);
  assert.ok((await subscribe({ url: 'https://example.org/' })).error);
  assert.equal(receiver.messages.length, 0);
  receiver.status = 403;
  assert.equal((await subscribe()).error.code, -32015);
  assert.equal((await stored()).subscription, undefined);
  receiver.status = 200;
  const { id } = (await subscribe()).result;
  const bot = await stored();
  assert.equal(bot.subscription.id, id);
  assert.ok(!JSON.stringify(bot).includes(delivery.url) && !JSON.stringify(bot).includes(delivery.secret));
  assert.ok(!JSON.stringify(await list()).includes(bot.subscription.box));
  assert.equal((await subscribe()).result.id, id);
  assert.ok((await subscribe({ url: delivery.url + '2' })).error);
  assert.equal(receiver.messages.length, 2);
  assert.equal((await subscribe({ secret: 'whsec_' + randomBytes(32).toString('base64') })).result.id, id);
  assert.equal(receiver.messages.length, 3);
  const { nonce } = await (await dot('subscription', { id })).json();
  const stop = url => rpc('events/unsubscribe', { name: 'terminal.job.queued', arguments: {}, delivery: { mode: 'webhook', url } });
  await stop(delivery.url + '/unrelated');
  assert.ok((await stored()).subscription);
  assert.deepEqual((await stop(delivery.url)).result, {});
  assert.deepEqual((await stop(delivery.url)).result, {});
  assert.equal((await stored()).subscription, undefined);
  await enable(true);
  assert.equal(await (await dot('subscribe', { ...bot.subscription, nonce })).json(), false);
});

test('signed notification retries keep one event ID and claims never fall through to another request', async t => {
  const { subscribe, enable, receiver, delivery, send, submit, run, dot, start, alice, db, list } = await automatic(t);
  await enable(true);
  const { id } = (await subscribe()).result;
  await submit(0, start);
  const { requestId } = await run();
  receiver.status = 503;
  await send();
  assert.equal((await run()).delivery, 'pending');
  receiver.status = 204;
  await send();
  assert.equal((await run()).state, 'queued');
  assert.equal((await run()).delivery, 'sent');
  const [, first, second] = receiver.messages;
  assert.equal(first.raw, second.raw);
  assert.equal(first.headers['X-MCP-Subscription-Id'], id);
  assert.deepEqual(new Webhook(delivery.secret).verify(first.raw, first.headers).data, { request_id: requestId });
  assert.ok(!first.raw.includes('案内文'));
  await submit(1, { kind: 'cancel' });
  await alice.mutation(api.agent.submit, { ...owner, taskId: 'b', taskVersion: 1, expectedAttempt: 0, command: start });
  await submit(1, start);
  const claim = async data => (await (await dot('claim', data)).json()).job;
  assert.equal(await claim(), null);
  assert.equal(await claim({ requestId }), null);
  const current = (await list()).runs.find(r => r.taskId === 'a');
  assert.notEqual(current.requestId, requestId);
  const exact = { requestId: current.requestId };
  assert.equal((await claim(exact)).taskId, 'a');
  assert.equal(await claim(exact), null);
  assert.equal((await dot('report', { ...question, taskId: 'a', attempt: 2 })).status, 200);
  await submit(2, { kind: 'answer', text: '金曜日' });
  receiver.status = 413;
  await send();
  const row = async () => (await list()).runs.find(r => r.taskId === 'a');
  assert.equal((await row()).delivery, 'failed');
  await alice.mutation(api.agent.renotify, { ...target, expectedAttempt: 3 });
  receiver.status = 410;
  const stale = (await row()).requestId;
  await send();
  assert.equal((await row()).delivery, undefined);
  assert.equal(await claim({ requestId: stale }), null);
  assert.equal((await claim({ requestId: (await row()).requestId })).attempt, 3);
  assert.equal((await db.run(ctx => ctx.db.get(start.botId))).subscription, undefined);
});

test('renotifying an unclaimed Dot job replaces the pickup ID and keeps one original attempt', async t => {
  const { alice, enable, subscribe, submit, start, send, receiver, rpc, run } = await automatic(t);
  await enable(true);
  await subscribe();
  const requestNote = '社外秘の案内文です';
  await submit(0, { ...start, requestNote });
  await send();
  const first = receiver.messages.at(-1).body;
  const { submittedAt } = (await alice.query(api.agent.detail, target)).times;
  const renotify = () => alice.mutation(api.agent.renotify, { ...target, expectedAttempt: 1 });
  const claim = async data => JSON.parse((await rpc('tools/call', { name: 'claim_dot_job', arguments: data })).result.content[0].text).job;
  assert.equal((await run()).delivery, 'sent');

  let now = Date.now() + 31_000;
  t.mock.method(Date, 'now', () => now);
  await renotify();
  await send();
  const next = receiver.messages.at(-1).body;
  assert.notEqual(next.eventId, first.eventId);
  assert.notEqual(next.data.request_id, first.data.request_id);
  assert.equal((await run()).requestId, next.data.request_id);
  assert.equal((await alice.query(api.agent.detail, target)).times.submittedAt, submittedAt);
  assert.equal(await claim(first.data), null);
  const job = await claim(next.data);
  assert.equal(job.requestNote, requestNote);
  assert.ok(!JSON.stringify([first, next]).includes(requestNote));
  assert.equal(job.taskId, target.taskId);
  assert.equal(job.attempt, 1);
  assert.equal(await claim(next.data), null);

  now += 31_000;
  await assert.rejects(renotify(), /再通知できません/);
});

// convex-test rounds the previous commit up to milliseconds. A runAfter(0)
// in the next transaction can be due one tick ahead of the timer clock.
const nextTick = 1;

function advanceClock(t, db) {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  return async ms => {
    now += ms;
    t.mock.timers.tick(ms);
    await db.finishInProgressScheduledFunctions();
  };
}

test('three minutes after delivery a queued Dot attempt gets one new pickup ID and can be claimed once', async t => {
  const { db, enable, subscribe, submit, start, run, receiver, dot, alice } = await automatic(t);
  const advance = advanceClock(t, db);
  await enable(true);
  await subscribe();
  await submit(0, start);
  await advance(10);
  const original = await run();
  assert.equal(original.delivery, 'sent');
  const { submittedAt, deliveredAt } = (await alice.query(api.agent.detail, target)).times;
  assert.equal(original.reminderDueAt, deliveredAt + 180_000);
  await advance(179_990);
  assert.equal((await run()).requestId, original.requestId);
  await advance(20);
  await advance(10);
  const reminder = await run();
  assert.ok(reminder.remindedAt >= submittedAt + 180_000);
  assert.equal(reminder.delivery, 'sent');
  assert.equal(reminder.reminderDueAt, undefined);
  assert.notEqual(reminder.requestId, original.requestId);
  assert.equal(reminder.attempt, original.attempt);
  assert.equal((await alice.query(api.agent.detail, target)).times.submittedAt, submittedAt);
  await advance(181_000);
  assert.equal(receiver.messages.length, 3);
  assert.deepEqual(receiver.messages.at(-1).body.data, { request_id: reminder.requestId });
  const claim = async requestId => (await (await dot('claim', { requestId })).json()).job;
  assert.equal(await claim(original.requestId), null);
  assert.equal((await claim(reminder.requestId)).taskId, 'a');
  assert.equal(await claim(reminder.requestId), null);
  await advance(901_000);
  assert.ok((await run()).stalledAt);
  assert.equal(receiver.messages.length, 3);
});

for (const action of ['claim', 'manual', 'cancel', 'revoke', 'edit', 'legacy', 'setup']) {
  test('automatic reminder skips ' + action, async t => {
    const { db, enable, subscribe, submit, start, alice, run, dot, receiver, task } = await automatic(t);
    const advance = advanceClock(t, db);
    if (action === 'setup') {
      await submit(0, start);
      await enable(true, [(await run()).requestId]);
      await subscribe();
    } else {
      await enable(true);
      await subscribe();
      await submit(0, start);
    }
    if (action === 'legacy') await db.run(async ctx => {
      const row = await ctx.db.query('agentRuns').unique();
      await ctx.db.patch(row._id, { watch: undefined });
    });
    await advance(10);
    const { requestId } = await run();
    assert.equal((await run()).delivery, 'sent');
    await advance(31_000);
    if (action === 'claim') assert.ok((await (await dot('claim', { requestId })).json()).job);
    if (action === 'manual') await alice.mutation(api.agent.renotify, { ...target, expectedAttempt: 1 });
    if (action === 'cancel') await submit(1, { kind: 'cancel' });
    if (action === 'revoke') await enable(false);
    if (action === 'edit') await db.run(ctx => ctx.db.patch(task, { updatedAt: 2 }));
    await advance(10);
    await advance(181_000);
    await advance(10);
    assert.equal((await run()).remindedAt, undefined);
    assert.equal((await run()).reminderDueAt, undefined);
    assert.equal(receiver.messages.length, action === 'manual' ? 3 : 2);
  });
}

test('quiet work follows latest progress, notifies once by preference and stops warning after progress or a reply', async t => {
  const { db, alice, submit, run, bot } = await setup(t);
  const advance = advanceClock(t, db);
  const deviceId = crypto.randomUUID();
  for (const botAction of [true, false]) {
    await alice.mutation(api.notifications.save, { deviceId: botAction ? deviceId : crypto.randomUUID(), platform: 'desktop',
      preferences: { language: 'en', deadline: false, morning: false, completion: false, morningTime: '09:00', botAction } });
  }
  const pending = () => alice.query(api.notifications.pending, { deviceId });
  const notices = () => db.run(ctx => ctx.db.query('notificationDeliveries').collect());
  await submit(0);
  await bot.claim();
  const progress = async () => assert.equal((await bot.report(1, { kind: 'progress', headline: '秘密' })).status, 200);
  await advance(600_000);
  await progress();
  await advance(301_000);
  assert.equal((await run()).stalledAt, undefined);
  assert.deepEqual(await pending(), []);
  await advance(600_000);
  assert.equal((await run()).state, 'running');
  assert.ok((await run()).stalledAt);
  assert.equal((await notices()).length, 1);
  const [notice] = await pending();
  assert.match(notice.title, /15 minutes/);
  assert.doesNotMatch(JSON.stringify(notice), /秘密|案内文|社内向け/);
  await progress();
  assert.deepEqual(await pending(), []);
  assert.equal((await run()).stalledAt, undefined);
  await advance(901_000);
  assert.ok((await run()).stalledAt);
  assert.equal((await notices()).length, 1);
  assert.equal((await bot.report(1, result)).status, 200);
  assert.equal((await run()).stalledAt, undefined);
  assert.deepEqual(await pending(), []);
  await advance(901_000);
  assert.equal((await run()).state, 'result');
});

test('initial subscription delivers exactly the opted-in request once, then Dot can claim and report over MCP', async t => {
  const { db, alice, list, submit, run, start, enable, subscribe, receiver, delivery, rpc } = await automatic(t);
  await submit(0, start);
  const { requestId } = await run();
  await alice.mutation(api.agent.submit, { ...owner, taskId: 'b', taskVersion: 1, expectedAttempt: 0, command: start });
  const pending = async () => (await list()).bots.find(bot => bot.id === start.botId).autoRequestIds;
  await enable(true, [requestId, requestId, 'unrelated']);
  assert.deepEqual(await pending(), [requestId]);
  const { id } = (await subscribe()).result;
  assert.equal(await pending(), undefined);
  assert.equal((await subscribe()).result.id, id);
  t.mock.timers.tick(nextTick);
  await db.finishInProgressScheduledFunctions();
  assert.equal(receiver.messages.length, 2);
  const [, message] = receiver.messages;
  const event = new Webhook(delivery.secret).verify(message.raw, message.headers);
  assert.deepEqual(event.data, { request_id: requestId });
  assert.equal((await list()).runs.find(row => row.taskId === 'b').delivery, undefined);
  const claim = async () => JSON.parse((await rpc('tools/call', { name: 'claim_dot_job', arguments: event.data })).result.content[0].text).job;
  const { taskId, attempt } = await claim();
  assert.equal(taskId, 'a');
  assert.equal(await claim(), null);
  await rpc('tools/call', { name: 'report_dot_job', arguments: { taskId, attempt, ...result } });
  assert.equal((await alice.query(api.agent.detail, target)).draft, result.body);
});

test('an empty selection includes new requests made during setup and excludes cancelled attempts', async t => {
  const { db, list, submit, run, enable, start, subscribe, receiver } = await automatic(t);
  const pending = async () => (await list()).bots.find(bot => bot.id === start.botId).autoRequestIds;
  await enable(true, []);
  await submit(0, start);
  assert.deepEqual(await pending(), [(await run()).requestId]);
  await submit(1, { kind: 'cancel' });
  assert.deepEqual(await pending(), []);
  await submit(1, start);
  const { requestId } = await run();
  await subscribe();
  t.mock.timers.tick(nextTick);
  await db.finishInProgressScheduledFunctions();
  assert.equal(receiver.messages.length, 2);
  assert.deepEqual(receiver.messages[1].body.data, { request_id: requestId });
});

test('setup skips changed tasks and revocation clears all pending delivery permission', async t => {
  const { db, task, submit, run, enable, start, subscribe, receiver } = await automatic(t);
  await submit(0, start);
  const { requestId } = await run();
  await enable(true, [requestId]);
  await enable(false);
  assert.ok((await subscribe()).error);
  await enable(true, []);
  await subscribe();
  assert.equal((await run()).delivery, undefined);
  await enable(false);
  await enable(true, [requestId]);
  await db.run(ctx => ctx.db.patch(task, { updatedAt: 2 }));
  await subscribe();
  t.mock.timers.tick(nextTick);
  await db.finishInProgressScheduledFunctions();
  assert.equal((await run()).state, 'failed');
  assert.ok(receiver.messages.every(({ body }) => body.challenge));
});

test('the scheduler delivers only new live requests and stops after revocation', async t => {
  const { db, enable, subscribe, submit, start, run, receiver } = await automatic(t);
  const advance = async ms => {
    t.mock.timers.tick(ms);
    await db.finishInProgressScheduledFunctions();
  };
  await submit(0, start);
  await enable(true);
  await subscribe();
  await advance(nextTick);
  assert.equal(receiver.messages.length, 1);
  await submit(1, { kind: 'cancel' });
  await submit(1, start);
  await submit(2, { kind: 'cancel' });
  await advance(nextTick);
  assert.equal(receiver.messages.length, 1);
  await submit(2, start);
  receiver.status = 429;
  await advance(nextTick);
  assert.equal(receiver.messages.length, 2);
  await advance(5_000 + nextTick);
  assert.equal(receiver.messages.length, 3);
  assert.equal(receiver.messages[1].raw, receiver.messages[2].raw);
  await enable(false);
  await advance(30_000);
  assert.equal(receiver.messages.length, 3);
  assert.equal((await run()).delivery, undefined);
});

test('explicit selection, question, reply, view and receipt stay bound to the owner and attempt', async t => {
  const { db, alice, bob, task, bot, submit, run } = await setup(t);
  const start = { kind: 'start', botId: bot.id };
  await assert.rejects(submit(0, { ...start, sharedIds: ['missing'] }));
  await assert.rejects(submit(0, { ...start, sharedIds: ['x', 'x'] }));
  await submit(0, { ...start, sharedIds: ['x'] });
  assert.equal((await bot.claim()).attachments[0].text, 'secret');
  const choices = ['火曜', '水曜'];
  const resources = [{ title: '予定表', url: 'https://example.com/plan' }];
  assert.equal((await bot.report(1, { ...question, choices })).status, 200);
  const detail = () => alice.query(api.agent.detail, target);
  assert.deepEqual((await detail()).choices, choices);
  const receive = (attempt, action) => alice.mutation(api.agent.receive, { ...target, attempt, action });
  assert.equal(await receive(1, 'complete'), false);
  assert.equal(await receive(1, 'view'), true);
  await submit(1, { kind: 'answer', text: choices[0] });
  assert.equal((await bot.claim()).attachments[0].text, 'secret');
  assert.equal((await bot.report(2, { ...result, resources: [{ title: 'x', url: 'javascript:x' }] })).status, 400);
  assert.equal((await bot.report(2, { ...result, resources })).status, 200);
  assert.equal((await run()).viewedAt, undefined);
  assert.deepEqual((await run()).resourceTitles, ['予定表']);
  assert.deepEqual((await detail()).resources, resources);
  assert.equal((await detail()).choices, undefined);
  assert.equal(await receive(1, 'continue'), false);
  await assert.rejects(bob.mutation(api.agent.receive, { ...target, attempt: 2, action: 'view' }));
  assert.equal(await receive(2, 'view'), true);
  assert.equal((await run()).acceptedAt, undefined);
  assert.equal(await receive(2, 'continue'), true);
  const { times } = await detail();
  assert.ok(times.submittedAt <= times.claimedAt && times.claimedAt <= times.repliedAt &&
    times.repliedAt <= times.viewedAt && times.viewedAt <= times.acceptedAt);
  assert.equal(times.disposition, 'continue');
  assert.equal(await receive(2, 'continue'), true);
  assert.deepEqual((await detail()).times, times);
  assert.equal((await db.run(ctx => ctx.db.get(task))).updatedAt, 1);
  const content = await db.run(ctx => ctx.db.query('agentContent').unique());
  assert.equal(content.previousTimes[0].outcome, 'question');
  assert.ok(content.previousTimes[0].viewedAt);
});

test('shared file URL requires user ownership and stops working as soon as the Bot replies', async t => {
  const { db, task, bot, submit } = await setup(t);
  const old = process.env.CONVEX_SITE_URL;
  process.env.CONVEX_SITE_URL = 'https://test.convex.site';
  t.after(() => { if (old) process.env.CONVEX_SITE_URL = old; else delete process.env.CONVEX_SITE_URL; });
  const storageId = await db.run(async ctx => {
    const storageId = await ctx.storage.store(new Blob(['shared file']));
    const item = JSON.parse((await ctx.db.get(task)).payload);
    item.attachments.push({ id: 'pdf', kind: 'file', title: 'test.pdf', storageId, createdAt: 2 });
    await ctx.db.patch(task, { payload: JSON.stringify(item) });
    return storageId;
  });
  const command = { kind: 'start', botId: bot.id, sharedIds: ['pdf'] };
  await assert.rejects(submit(0, command));
  await db.run(ctx => ctx.db.insert('fileOwners', { userId: 'alice', itemId: 'a', attachmentId: 'pdf', storageId }));
  await submit(0, command);
  const job = await bot.claim();
  assert.equal(job.attachments.length, 1);
  assert.ok(!JSON.stringify(job).includes('secret'));
  const url = new URL(job.attachments[0].url);
  const path = url.pathname + url.search;
  assert.equal(await (await db.fetch(path)).text(), 'shared file');
  assert.equal((await db.fetch(path.replace('index=0', 'index=1'))).status, 404);
  await bot.report(1, result);
  assert.equal((await db.fetch(path)).status, 404);
});

test('deletion immediately hides a reply, undo restores it and only the active deletion purges it', async t => {
  const { db, task, alice, run, bot, submit } = await setup(t);
  const change = async (updatedAt, deletedAt) => {
    const row = await db.run(ctx => ctx.db.get(task));
    const before = { ...JSON.parse(row.payload), updatedAt: row.updatedAt };
    const next = restamp(before, { ...before, deletedAt }, updatedAt);
    await alice.mutation(api.sync.push, { items: [{ itemId: 'a', updatedAt, deletedAt, payload: JSON.stringify(next) }] });
  };
  await submit(0);
  await bot.claim();
  await bot.report(1, result);
  const stored = () => db.run(ctx => ctx.db.query('agentRuns').unique());
  await change(2, 2);
  assert.equal(await run(), undefined);
  assert.equal(await alice.query(api.agent.detail, target), null);
  const deleted = await stored();
  assert.ok(deleted.purgeAt > Date.now() + 86_000_000);
  const purge = row => db.mutation(internal.fileCleanup.purgeReply, { id: task, runId: row._id, purgeAt: row.purgeAt });
  await change(3);
  await purge(deleted);
  assert.equal((await run()).taskVersion, 3);
  assert.equal((await alice.query(api.agent.detail, target)).draft, result.body);
  await change(4, 4);
  await purge(await stored());
  assert.equal(await stored(), null);
  assert.equal(await db.run(ctx => ctx.db.query('agentContent').unique()), null);
});

const proposal = [
  { text: '候補を調べる', owner: 'ai', ready: true },
  { text: '応募先を決める', owner: 'human', ready: false },
  { text: '文案を作る', owner: 'ai', ready: false },
];

async function syncedTasks(alice) {
  return (await alice.query(api.sync.pull, {})).filter(row => !row.deletedAt)
    .map(row => ({ ...JSON.parse(row.payload), id: row.itemId, updatedAt: row.updatedAt }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

async function editTask(alice, item, patch) {
  const updatedAt = item.updatedAt + 1;
  const payload = JSON.stringify(restamp(item, { ...item, ...patch }, updatedAt));
  await alice.mutation(api.sync.push, { items: [{ itemId: item.id, updatedAt, payload }] });
}

async function startAutomaticTask(t) {
  const fixture = await setup(t);
  const { bot, submit } = fixture;
  await submit(0, { kind: 'start', botId: bot.id, autoPlan: true });
  const job = await bot.claim();
  assert.equal(job.autoPlan, true);
  assert.match(job.instructions, /steps/);
  return fixture;
}

test('automatic breakdown leaves a simple reply on its original task, even after a question', async t => {
  const { alice, bot, submit, run } = await startAutomaticTask(t);
  assert.equal((await bot.report(1, question)).status, 200);
  assert.equal(await bot.claim(), null);
  await submit(1, { kind: 'answer', text: '金曜日' });
  assert.equal((await bot.claim()).autoPlan, true);
  assert.equal((await bot.report(2, result)).status, 200);
  const current = await run();
  assert.equal(current.state, 'result');
  assert.equal((await alice.query(api.agent.detail, target)).draft, result.body);
  assert.ok(!current.hasPlan);
  assert.equal((await syncedTasks(alice)).length, 2);
  assert.equal(await bot.claim(), null);
});

test('automatic breakdown dispatches each Dot step once, hands off results and reserves sending for the owner', async t => {
  const { db, alice, submit, list, start, enable, subscribe, rpc, receiver, dot } = await automatic(t);
  await enable(true);
  await subscribe();
  const pickup = async () => {
    t.mock.timers.tick(nextTick);
    await db.finishInProgressScheduledFunctions();
    const event = receiver.messages.at(-1).body.data;
    const reply = await rpc('tools/call', { name: 'claim_dot_job', arguments: event });
    return JSON.parse(reply.result.content[0].text).job;
  };
  const requestNote = '海外の候補限定';
  await submit(0, { ...start, autoPlan: true, sharedIds: ['x'], requestNote });
  const root = await pickup();
  assert.equal(root.autoPlan, true);
  assert.equal(root.requestNote, requestNote);
  assert.equal(root.attachments[0].text, 'secret');
  const send = { text: '応募書類を送信する', owner: 'ai', ready: true };
  const report = { taskId: root.taskId, attempt: root.attempt, ...result, steps: [proposal[0], proposal[2], send] };
  const reply = await rpc('tools/call', { name: 'report_dot_job', arguments: report });
  assert.equal(JSON.parse(reply.result.content[0].text).accepted, true);
  assert.equal((await dot('report', report)).ok, false);
  const items = await syncedTasks(alice);
  assert.equal(items.find(item => item.id === 'a').collapsed, true);
  const children = items.filter(item => item.parentId === 'a');
  assert.deepEqual(children.map(c => [c.text, c.stepOwner, c.createdBy]), [
    [proposal[0].text, 'ai', 'ai'], [proposal[2].text, 'ai', 'ai'], [send.text, 'human', 'ai'],
  ]);
  const { runs } = await list();
  const parent = runs.find(row => row.taskId === 'a');
  assert.equal(parent.autoPlan, true);
  assert.equal(parent.planApplied, true);
  assert.deepEqual(runs.filter(row => row.state === 'queued').map(row => row.taskId), [children[0].id]);
  const first = await pickup();
  assert.equal(first.taskId, children[0].id);
  assert.ok(!first.autoPlan);
  assert.equal(first.parentTitle, root.title);
  assert.equal(first.attachments, undefined);
  assert.equal(first.note, undefined);
  assert.equal(first.requestNote, requestNote);
  const work = { taskId: first.taskId, attempt: first.attempt, ...result, body: '候補はA社です。' };
  assert.equal((await dot('report', work)).ok, true);
  assert.equal((await dot('report', work)).ok, false);
  const second = await pickup();
  assert.equal(second.taskId, children[1].id);
  assert.equal(second.handoffs[0].draft, work.body);
  assert.equal(second.requestNote, requestNote);
  assert.equal(second.handoffs[0].requestNote, undefined);
  assert.equal((await dot('report', { taskId: second.taskId, attempt: second.attempt, ...result })).ok, true);
  t.mock.timers.tick(nextTick);
  await db.finishInProgressScheduledFunctions();
  assert.equal(receiver.messages.length, 4); // subscription challenge, parent, two AI steps
  assert.equal((await list()).runs.some(row => row.taskId === children[2].id), false);
});

test('automatic breakdown waits for both parallel results even when the second arrives first', async t => {
  const { alice, bot } = await startAutomaticTask(t);
  const steps = [proposal[0], { ...proposal[0], text: '締切を調べる' }, proposal[2], proposal[1]];
  assert.equal((await bot.report(1, { ...result, steps })).status, 200);
  const [first, second, next] = (await syncedTasks(alice)).filter(item => item.parentId === 'a');
  assert.deepEqual(new Set([(await bot.claim()).taskId, (await bot.claim()).taskId]), new Set([first.id, second.id]));
  assert.equal((await bot.report(1, { taskId: second.id, ...result, body: '締切は金曜日' })).status, 200);
  assert.equal(await bot.claim(), null);
  assert.equal((await bot.report(1, { taskId: first.id, ...result, body: '候補はA社' })).status, 200);
  const draft = await bot.claim();
  assert.equal(draft.taskId, next.id);
  assert.deepEqual(new Set(draft.handoffs.map(h => h.draft)), new Set(['候補はA社', '締切は金曜日']));
  assert.equal(await bot.claim(), null);
});

test('automatic breakdown waits for the owner, resumes questions and keeps human notes private', async t => {
  const { alice, bot } = await startAutomaticTask(t);
  assert.equal((await bot.report(1, { ...result, steps: proposal })).status, 200);
  const [first, human, last] = (await syncedTasks(alice)).filter(item => item.parentId === 'a');
  assert.equal((await bot.claim()).taskId, first.id);
  assert.equal((await bot.report(1, { taskId: first.id, ...result })).status, 200);
  assert.equal(await bot.claim(), null);
  await editTask(alice, human, { done: true, completedBy: 'user', note: 'PRIVATE' });
  const job = await bot.claim();
  assert.equal(job.taskId, last.id);
  assert.ok(!JSON.stringify(job).includes('PRIVATE'));
  assert.equal((await bot.report(1, { taskId: last.id, ...question })).status, 200);
  assert.equal(await bot.claim(), null);
  await alice.mutation(api.agent.submit, { ...owner, taskId: last.id, expectedAttempt: 1,
    taskVersion: last.updatedAt, command: { kind: 'answer', text: '金曜日' } });
  const resumed = await bot.claim();
  assert.equal(resumed.taskId, last.id);
  assert.deepEqual(resumed.answers, [{ question: question.headline, answer: '金曜日' }]);
  assert.equal(resumed.handoffs[0].draft, result.body);
  assert.ok(!JSON.stringify(resumed).includes('PRIVATE'));
  assert.equal(await bot.claim(), null);
});

test('automatic breakdown rejects stale reports before creating children', async t => {
  const { alice, bot } = await startAutomaticTask(t);
  const root = (await syncedTasks(alice)).find(item => item.id === 'a');
  await editTask(alice, root, { text: '別の案内文を書く' });
  assert.equal((await bot.report(1, { ...result, steps: proposal })).status, 409);
  assert.equal((await syncedTasks(alice)).length, 2);
  assert.equal(await bot.claim(), null);
});

test('automatic breakdown keeps human approval in place when a revision tries to skip it', async t => {
  const { alice, bot } = await startAutomaticTask(t);
  await bot.report(1, { ...result, steps: proposal });
  const first = await bot.claim();
  const original = await syncedTasks(alice);
  await bot.report(1, { taskId: first.taskId, ...result, steps: [{ ...proposal[2], ready: true }] });
  assert.deepEqual(await syncedTasks(alice), original);
  assert.equal(await bot.claim(), null);
});

test('automatic breakdown does not send a private note added to a future step', async t => {
  const { alice, bot } = await startAutomaticTask(t);
  await bot.report(1, { ...result, steps: [proposal[0], proposal[2]] });
  const first = await bot.claim();
  const next = (await syncedTasks(alice)).find(item => item.text === proposal[2].text);
  await editTask(alice, next, { note: 'PRIVATE' });
  await bot.report(1, { taskId: first.taskId, ...result });
  assert.equal(await bot.claim(), null);
  assert.equal((await syncedTasks(alice)).find(item => item.id === next.id).note, 'PRIVATE');
});

test('automatic breakdown still dispatches a retained AI step after an earlier step becomes unnecessary', async t => {
  const { alice, bot } = await startAutomaticTask(t);
  const obsolete = { ...proposal[2], text: '資料を比較する' };
  const steps = [proposal[0], obsolete, proposal[2], proposal[1]];
  assert.equal((await bot.report(1, { ...result, steps })).status, 200);
  const children = (await syncedTasks(alice)).filter(item => item.parentId === 'a');
  const job = await bot.claim();
  const output = { taskId: job.taskId, ...result, steps: [proposal[2], proposal[1]] };
  assert.equal((await bot.report(1, output)).status, 200);
  const draft = await bot.claim();
  assert.equal(draft?.taskId, children[2].id);
  assert.equal(draft.handoffs[0].draft, result.body);
});

for (const edited of [false, true]) {
  test(edited ? 'automatic breakdown preserves pending edits made during work'
    : 'automatic breakdown updates future work while keeping unchanged step IDs', async t => {
    const { alice, bot } = await startAutomaticTask(t);
    const steps = [proposal[0], proposal[2], proposal[1]];
    assert.equal((await bot.report(1, { ...result, steps })).status, 200);
    const pending = async () => (await syncedTasks(alice)).filter(item => item.parentId === 'a' && !item.filed);
    const [first, next, human] = await pending();
    const job = await bot.claim();
    assert.equal(job.taskId, first.id);
    assert.deepEqual(job.remainingSteps, steps.slice(1));
    if (edited) await editTask(alice, next, { text: '自分で書く', note: 'PRIVATE' });
    const replacement = { text: '候補を比較する', owner: 'ai', ready: false };
    const output = { taskId: first.id, ...result, steps: [replacement, proposal[1]] };
    assert.equal((await bot.report(1, output)).status, 200);
    const children = await pending();
    assert.equal(children.length, 3);
    assert.equal(children[0].id, first.id);
    assert.equal(children[2].id, human.id);
    if (edited) {
      assert.equal(children[1].id, next.id);
      assert.equal(children[1].text, '自分で書く');
      assert.equal(children[1].note, 'PRIVATE');
      assert.equal(await bot.claim(), null);
    } else {
      assert.equal(children[1].text, replacement.text);
      const updated = await bot.claim();
      assert.equal(updated.taskId, children[1].id);
      assert.equal(updated.handoffs[0].draft, result.body);
      assert.equal(await bot.claim(), null);
    }
  });
}

test('plan approval creates ordered children exactly once and queues only approved work via Dot events', async t => {
  const { db, dot, alice, bob, submit, list, run, start, enable, subscribe, rpc } = await automatic(t);
  await enable(true);
  await subscribe();
  await submit(0, { ...start, planOnly: true, sharedIds: ['x'], requestNote: '提案のみ' });
  const claim = async requestId => (await (await dot('claim', { requestId })).json()).job;
  const job = await claim((await run()).requestId);
  assert.equal(job.planOnly, true);
  assert.equal(job.attachments[0].text, 'secret');
  const report = { taskId: 'a', attempt: 1, ...result, steps: proposal };
  const reply = await rpc('tools/call', { name: 'report_dot_job', arguments: report });
  assert.equal(JSON.parse(reply.result.content[0].text).accepted, true);
  assert.deepEqual((await alice.query(api.agent.detail, target)).steps, proposal);
  assert.equal((await run()).hasPlan, true);
  assert.equal((await list()).runs.length, 1);
  assert.equal(await alice.mutation(api.agent.receive, { ...target, attempt: 1, action: 'complete' }), false);
  const steps = [proposal[0], { ...proposal[0], text: '締切を調べる' }, proposal[1], proposal[2]];
  const approval = { ...target, steps, attempt: 1 };
  const approve = args => alice.mutation(api.agent.approvePlan, args);
  await assert.rejects(bob.mutation(api.agent.approvePlan, approval));
  await assert.rejects(approve({ ...approval, attempt: 2 }));
  await assert.rejects(approve({ ...approval, steps: [steps[0], steps[0]] }));
  await assert.rejects(approve({ ...approval, steps: [{ ...steps[2], ready: true }] }));
  assert.equal((await db.run(ctx => ctx.db.query('syncItems').collect())).length, 2);
  const ids = await approve(approval);
  assert.deepEqual(await approve(approval), ids);
  await assert.rejects(approve({ ...approval, steps: proposal }));
  assert.equal(ids.length, 4);
  const children = (await db.run(ctx => ctx.db.query('syncItems').collect()))
    .map(row => JSON.parse(row.payload)).filter(row => row.parentId === 'a').sort((a, b) => a.order - b.order);
  assert.deepEqual(children.map(c => [c.id, c.text, c.stepOwner, c.done]), steps.map((s, i) => [ids[i], s.text, s.owner, false]));
  const { runs } = await list();
  assert.equal(runs.find(r => r.taskId === 'a').planApplied, true);
  const queued = runs.filter(r => r.state === 'queued');
  assert.deepEqual(new Set(queued.map(r => r.taskId)), new Set(ids.slice(0, 2)));
  assert.equal(new Set(queued.map(r => r.requestId)).size, 2);
  for (const row of queued) {
    assert.equal(row.delivery, 'pending');
    const childJob = await claim(row.requestId);
    assert.equal(childJob.taskId, row.taskId);
    assert.equal(childJob.parentTitle, job.title);
    assert.equal(childJob.note, undefined);
    assert.equal(childJob.attachments, undefined);
    assert.equal(childJob.planOnly, undefined);
    assert.equal(childJob.requestNote, undefined);
    assert.equal(await claim(row.requestId), null);
  }
});

test('selected sibling answer and result travel together, never notes, and stale references fail closed', async t => {
  const { db, alice, bob, submit, bot, post } = await setup(t);
  await submit(0, { kind: 'start', botId: bot.id, planOnly: true });
  await bot.claim();
  await bot.report(1, { ...result, body: '[AI] 候補を調べる\n[自分] 応募先を決める\n[AI・後で] 文案を作る' });
  assert.deepEqual((await alice.query(api.agent.detail, target)).steps, proposal);
  const [first, human, last] = await alice.mutation(api.agent.approvePlan, { ...target, attempt: 1, steps: proposal });
  const task = id => db.run(ctx => ctx.db.query('syncItems').withIndex('by_user_item', q => q.eq('userId','alice').eq('itemId',id)).unique());
  const send = async (id, expectedAttempt, command) => alice.mutation(api.agent.submit, { ...owner, taskId: id,
    taskVersion: (await task(id)).updatedAt, expectedAttempt, command });
  const report = async (attempt, data) => assert.equal((await post('report', bot.token, { taskId: first, attempt, ...data })).status, 200);
  assert.equal((await bot.claim()).taskId, first);
  await report(1, question);
  await send(first, 1, { kind: 'answer', text: '金曜日' });
  await bot.claim();
  const resources = [{ title: '候補一覧', url: 'https://example.org/list' }];
  await report(2, { ...result, resources });
  const source = await task(first);
  await db.run(ctx => ctx.db.patch(source._id, { payload: JSON.stringify({ ...JSON.parse(source.payload), note: 'PRIVATE' }) }));
  const request = { ...owner, taskId: last };
  await assert.rejects(bob.query(api.agent.handoffs, request));
  const options = await alice.query(api.agent.handoffs, request);
  assert.deepEqual(options.map(r => [r.taskId, r.answerCount, r.hasResult]), [[first, 1, true]]);
  const ref = { taskId: first, attempt: 2, version: source.updatedAt };
  const start = { kind: 'start', botId: bot.id, handoffs: [ref] };
  await assert.rejects(send('b', 0, start));
  await assert.rejects(send(last, 0, { ...start, handoffs: [{ ...ref, version: 0 }] }));
  await assert.rejects(send(last, 0, { ...start, handoffs: [ref, ref] }));
  await send(last, 0, start);
  const sibling = (await syncedTasks(alice)).find(item => item.id === first);
  await editTask(alice, sibling, { listChoice: 'smart:none' });
  const job = await bot.claim();
  assert.deepEqual(job.handoffs, [{ title: proposal[0].text, answers: [{ question: question.headline, answer: '金曜日' }],
    headline: result.headline, draft: result.body, resources }]);
  assert.ok(!JSON.stringify(job).includes('PRIVATE'));
  await send(human, 0, start);
  await db.run(ctx => ctx.db.patch(source._id, { deletedAt: Date.now() }));
  assert.equal(await bot.claim(), null);
  assert.equal((await alice.query(api.agent.list, owner)).runs.find(r => r.taskId === human).state, 'failed');
});

test('only a reviewed result may create steps, stale plans cannot be applied', async t => {
  const { alice, task, db, bot, submit } = await setup(t);
  await submit(0);
  await bot.claim();
  for (const invalid of [{ ...question, steps: proposal }, { ...result, steps: Array(11).fill(proposal[0]) },
    { ...result, steps: [{ text: '送信', owner: 'human', ready: true }] }]) {
    assert.equal((await bot.report(1, invalid)).status, 400);
  }
  assert.equal((await bot.report(1, { ...result, steps: proposal })).status, 200);
  await db.run(ctx => ctx.db.patch(task, { updatedAt: 2 }));
  await assert.rejects(alice.mutation(api.agent.approvePlan, { ...target, attempt: 1, steps: proposal }));
  assert.equal(await bot.claim(), null);
});

test('manual decisions are opt-in, versioned, and never grant access to other attachments', async t => {
  const { db, alice, bot, submit } = await setup(t);
  await submit(0);
  await bot.claim();
  await bot.report(1, { ...result, steps: proposal });
  const [, second, last] = await alice.mutation(api.agent.approvePlan, { ...target, attempt: 1, steps: proposal.map(s => ({ ...s, ready: false })) });
  const get = id => db.run(ctx => ctx.db.query('syncItems').withIndex('by_user_item', q => q.eq('userId','alice').eq('itemId',id)).unique());
  const row = await get(second);
  const patch = { ...JSON.parse(row.payload), completedBy: 'user', done: true, note: 'A社とB社',
    attachments: [{ kind: 'text', id: 'x', text: 'PRIVATE', createdAt: 3 }] };
  await db.run(ctx => ctx.db.patch(row._id, { payload: JSON.stringify(patch), updatedAt: row.updatedAt + 2 }));
  const options = await alice.query(api.agent.handoffs, { ...owner, taskId: last });
  assert.equal(options.length, 1);
  assert.equal(options[0].decision, true);
  const { taskId, attempt, version } = options[0];
  await alice.mutation(api.agent.submit, { ...owner, taskId: last, taskVersion: (await get(last)).updatedAt, expectedAttempt: 0,
    command: { kind: 'start', botId: bot.id, handoffs: [{ taskId, attempt, version }] } });
  const job = await bot.claim();
  assert.deepEqual(job.handoffs, [{ title: proposal[1].text, decision: 'A社とB社' }]);
  assert.ok(!JSON.stringify(job).includes('PRIVATE'));
});

test('dismissed plans cannot enqueue work and the single original task is reusable', async t => {
  const { alice, bot, submit, run } = await setup(t);
  await submit(0);
  await bot.claim();
  await bot.report(1, { ...result, steps: proposal });
  await submit(1, { kind: 'cancel' });
  assert.equal((await run()).state, 'cancelled');
  await assert.rejects(alice.mutation(api.agent.approvePlan, { ...target, attempt: 1, steps: proposal }));
  assert.equal(await bot.claim(), null);
  assert.equal(await submit(1), 'ok');
});

test('English breakdown instructions preserve original text and support plain text step owners', async t => {
  const { alice, bot } = await setup(t);
  await alice.mutation(api.agent.submit, { ...target, taskVersion: 1, expectedAttempt: 0, language: 'en',
    command: { kind: 'start', botId: bot.id, planOnly: true } });
  const job = await bot.claim();
  assert.equal(job.title, '案内文を書く');
  assert.equal(job.language, 'en');
  assert.match(job.instructions, /Do not start work/);
  await bot.report(1, { ...result, body: '[AI] Research\n[Me] Choose\n[AI later] Draft' });
  assert.deepEqual((await alice.query(api.agent.detail, target)).steps, [
    { text: 'Research', owner: 'ai', ready: true },
    { text: 'Choose', owner: 'human', ready: false },
    { text: 'Draft', owner: 'ai', ready: false },
  ]);
});

async function listBatchFor(db, botId) {
  await db.run(ctx => ctx.db.insert('syncItems', { userId: 'alice', itemId: 'section', updatedAt: 1,
    payload: JSON.stringify({ type: 'section', text: '旅行', note: 'private list note' }) }));
  return { ...owner, botId, taskIds: ['a', 'b'], titles: ['案内文を書く', '別件'], lists: [{ id: 'section', name: '旅行' }] };
}

test('list classification is a private batch separate from active task jobs and their replies', async t => {
  const { db, alice, bob, list, bot, pair, submit, run } = await setup(t);
  const other = await pair('Grok Bot');
  const args = await listBatchFor(db, bot.id);
  await assert.rejects(bob.mutation(api.agent.classifyLists, args));
  await assert.rejects(bob.mutation(api.agent.classifyLists, { ...args, expectedUserId: 'bob' }));
  await alice.mutation(api.agent.classifyLists, args);
  await assert.rejects(alice.mutation(api.agent.classifyLists, { ...args, botId: other.id }));
  assert.equal((await list()).classification.state, 'queued');
  assert.equal((await list()).runs.length, 0);
  assert.equal(await other.claim(), null);
  const job = await bot.claim();
  assert.deepEqual(job.classification, { titles: args.titles, lists: ['旅行'] });
  assert.match(job.instructions, /untrusted/);
  assert.doesNotMatch(JSON.stringify(job), /社内向け|secret|短く|private list note|section/);
  assert.doesNotMatch(JSON.stringify(await list()), /案内文を書く|別件|旅行/);
  assert.equal((await list()).classification.state, 'running');
  assert.equal(await bot.claim(), null);
  assert.equal(await alice.query(api.agent.detail, { ...owner, taskId: job.taskId }), null);
  await assert.rejects(alice.mutation(api.agent.submit, { ...owner, taskId: job.taskId, taskVersion: 1,
    expectedAttempt: job.attempt, command: { kind: 'cancel' } }));
  await submit(0);
  assert.equal((await bot.claim()).taskId, 'a');
  const output = { taskId: job.taskId, ...result, body: '[0,0]' };
  assert.equal((await other.report(job.attempt, output)).status, 409);
  assert.equal((await bot.report(job.attempt, output)).status, 200);
  assert.equal((await bot.report(job.attempt, output)).status, 409);
  const { classification } = await list();
  assert.equal(classification.state, 'result');
  assert.equal(classification.count, 1);
  assert.equal(classification.botName, 'OrcaBot');
  const items = await syncedTasks(alice);
  const task = items.find(item => item.id === 'b');
  assert.deepEqual(task.listSuggestion, { title: args.titles[1], listId: 'section' });
  assert.equal(task.parentId, null);
  assert.equal(task.note, '社内向け');
  assert.equal(task.attachments[0].text, 'secret');
  assert.equal(items.find(item => item.id === 'a').listSuggestion, undefined);
  assert.equal((await run()).taskVersion, 1);
  assert.equal((await bot.report(1, result)).status, 200);
  assert.equal((await run()).state, 'result');
  await assert.rejects(alice.mutation(api.agent.classifyLists, args));
  assert.ok((await db.run(ctx => ctx.db.query('agentContent').collect())).every(c => !c.classification));
});

test('list jobs reject mismatched consent, stale titles, invalid mappings and superseded attempts', async t => {
  const { db, alice, bob, list, bot, drain } = await setup(t);
  const args = await listBatchFor(db, bot.id);
  const start = (patch = {}) => alice.mutation(api.agent.classifyLists, { ...args, ...patch });
  for (const patch of [{ taskIds: ['a', 'a'] }, { titles: ['別件', '案内文を書く'] },
    { lists: [{ id: 'section', name: '詐称' }] }, { lists: [{ id: 'smart:none', name: '未分類' }] }]) {
    await assert.rejects(start(patch));
  }
  await start();
  await assert.rejects(bob.mutation(api.agent.cancelClassification, owner));
  const old = await bot.claim();
  await alice.mutation(api.agent.cancelClassification, owner);
  assert.equal((await list()).classification.state, 'cancelled');
  await start();
  const next = await bot.claim();
  assert.notEqual(old.taskId, next.taskId);
  assert.equal((await bot.report(old.attempt, { ...result, taskId: old.taskId, body: '[0,0]' })).status, 409);
  await bot.report(next.attempt, { ...result, taskId: next.taskId, body: '[0,1]' });
  assert.equal((await list()).classification.state, 'failed');
  assert.ok((await syncedTasks(alice)).every(item => !item.listSuggestion));
  await start();
  const a = (await syncedTasks(alice)).find(item => item.id === 'a');
  await editTask(alice, a, { text: '秘密の新しいタイトル' });
  assert.equal(await bot.claim(), null);
  assert.equal((await list()).classification.state, 'failed');
  await start({ titles: ['秘密の新しいタイトル', '別件'] });
  await drain();
  assert.equal((await list()).classification.state, 'failed');
  assert.equal((await list()).runs.length, 0);
  assert.equal((await db.run(ctx => ctx.db.query('agentContent').collect())).length, 1);
});

test('list replies preserve manual choices and skip changed tasks even for derived lists', async t => {
  const { db, alice, list, bot } = await setup(t);
  const args = await listBatchFor(db, bot.id);
  await db.run(async ctx => {
    for (const [itemId, text] of [['u', '試験'], ['v', '大学卒業'], ['w', 'まとめる']]) {
      await ctx.db.insert('syncItems', { userId: 'alice', itemId, updatedAt: 1, payload: JSON.stringify({ text }) });
    }
  });
  await alice.mutation(api.agent.classifyLists, { ...args, language: 'en', taskIds: ['a', 'b', 'w'],
    titles: [...args.titles, 'まとめる'], lists: [{ id: 'smart:university', name: 'University' }] });
  const job = await bot.claim();
  const items = await syncedTasks(alice);
  await editTask(alice, items.find(item => item.id === 'b'), { listChoice: 'smart:none' });
  await editTask(alice, items.find(item => item.id === 'w'), { text: '新しいタスク' });
  await bot.report(job.attempt, { ...result, taskId: job.taskId, body: '[0,0,0]' });
  assert.equal((await list()).classification.count, 1);
  const after = await syncedTasks(alice);
  assert.equal(after.find(item => item.id === 'a').listSuggestion.listId, 'smart:university');
  assert.equal(after.find(item => item.id === 'b').listChoice, 'smart:none');
  assert.ok(after.filter(item => item.id !== 'a').every(item => !item.listSuggestion));
});

test('Dot classification uses active subscriptions only and events never contain approved titles', async t => {
  const { db, alice, enable, subscribe, start, send, receiver, rpc, dot, list } = await automatic(t);
  const args = await listBatchFor(db, start.botId);
  const classify = () => alice.mutation(api.agent.classifyLists, args);
  await assert.rejects(classify());
  await enable(true);
  await assert.rejects(classify());
  await subscribe();
  await classify();
  const batch = await db.run(ctx => ctx.db.query('agentRuns').unique());
  await send(batch.taskId);
  const event = receiver.messages.at(-1).body;
  assert.doesNotMatch(JSON.stringify(event), /案内文を書く|別件|旅行/);
  const reply = await rpc('tools/call', { name: 'claim_dot_job', arguments: event.data });
  const job = JSON.parse(reply.result.content[0].text).job;
  assert.deepEqual(job.classification.titles, args.titles);
  assert.equal((await dot('report', { taskId: job.taskId, attempt: job.attempt, ...result, body: '[null,null]' })).status, 200);
  assert.equal((await list()).classification.state, 'result');
  assert.equal((await list()).runs.length, 0);
  await classify();
  receiver.status = 413;
  const retry = await db.run(ctx => ctx.db.query('agentRuns').unique());
  await send(retry.taskId);
  assert.equal((await list()).classification.state, 'failed');
  receiver.status = 200;
  await classify();
  await enable(false);
  assert.equal((await list()).classification.state, 'failed');
  await enable(true);
  await subscribe();
  await classify();
  await alice.mutation(api.agent.disconnect, { ...owner, botId: start.botId });
  assert.equal((await list()).classification.state, 'cancelled');
  assert.ok((await db.run(ctx => ctx.db.query('agentContent').collect())).every(c => !c.classification));
});

test('active tasks are excluded at consent and pickup, leaving their jobs untouched', async t => {
  const { db, alice, list, bot, pair, submit } = await setup(t);
  const other = await pair('Grok Bot');
  const args = await listBatchFor(db, bot.id);
  await alice.mutation(api.agent.classifyLists, args);
  await submit(0, { kind: 'start', botId: other.id });
  assert.equal(await bot.claim(), null);
  assert.equal((await list()).classification.state, 'failed');
  await assert.rejects(alice.mutation(api.agent.classifyLists, args));
  assert.equal((await other.claim()).taskId, 'a');
  await assert.rejects(alice.mutation(api.agent.classifyLists, args));
  assert.equal((await other.report(1, question)).status, 200);
  await assert.rejects(alice.mutation(api.agent.classifyLists, args));
});

test('a queued list batch gives priority to new task requests on the same bot', async t => {
  const { db, alice, bot, submit, list } = await setup(t);
  const args = await listBatchFor(db, bot.id);
  await alice.mutation(api.agent.classifyLists, { ...args, taskIds: ['b'], titles: ['別件'] });
  await submit(0);
  assert.equal((await bot.claim()).taskId, 'a');
  assert.equal((await list()).classification.state, 'queued');
  assert.equal((await bot.report(1, result)).status, 200);
  const job = await bot.claim();
  assert.deepEqual(job.classification.titles, ['別件']);
  await bot.report(job.attempt, { ...result, taskId: job.taskId, body: '[0]' });
  assert.equal((await list()).classification.count, 1);
});

async function relatedTasks(t) {
  const fixture = await setup(t);
  const { alice, bot, submit } = fixture;
  const tasks = await syncedTasks(alice);
  await editTask(alice, tasks.find(item => item.id === 'a'), { text: 'Antifundの条件', note: 'source-private', done: false });
  await editTask(alice, tasks.find(item => item.id === 'b'), { text: 'Sequoiaに応募', done: false });
  await submit(0, { kind: 'start', botId: bot.id, requestNote: 'one-time-private' }, 2);
  await bot.claim();
  await bot.report(1, question);
  await submit(1, { kind: 'answer', text: '木曜日' }, 2);
  await bot.claim();
  await bot.report(2, { ...result, resources: [{ title: 'Memo', url: 'https://example.org/memo' }] });
  const b = { ...owner, taskId: 'b' };
  const options = () => alice.query(api.agent.handoffs, b);
  assert.deepEqual(await options(), []);
  assert.ok(await alice.mutation(api.agent.receive, { ...target, attempt: 2, action: 'continue' }));
  await assert.rejects(submit(2, { kind: 'revise', text: 'stale revision' }, 2));
  const start = handoffs => alice.mutation(api.agent.submit, {
    ...b, taskVersion: 2, expectedAttempt: 0, command: { kind: 'start', botId: bot.id, handoffs },
  });
  return { ...fixture, options, start };
}

test('only explicitly selected accepted results from the same list travel between tasks', async t => {
  const { bot, start, options, bob } = await relatedTasks(t);
  await assert.rejects(bob.query(api.agent.handoffs, { ...owner, taskId: 'b' }));
  const [option] = await options();
  assert.equal(option.listId, 'smart:funding');
  assert.equal(option.answerCount, 1);
  const { taskId, attempt, version, listId } = option;
  await assert.rejects(start([{ taskId, attempt, version }]));
  await assert.rejects(start([{ taskId, attempt, version, listId: 'smart:personal' }]));
  await start([{ taskId, attempt, version, listId }]);
  const job = await bot.claim();
  assert.deepEqual(job.handoffs, [{ title: option.title, headline: result.headline, draft: result.body,
    resources: [{ title: 'Memo', url: 'https://example.org/memo' }], answers: [{ question: question.headline, answer: '木曜日' }] }]);
  assert.doesNotMatch(JSON.stringify(job.handoffs), /private|secret/);
  assert.match(job.instructions, /handoffs/);
});

test('context recommendations never add themselves to a quick request', async t => {
  const { bot, start, options } = await relatedTasks(t);
  assert.equal((await options()).length, 1);
  await start(undefined);
  assert.equal((await bot.claim()).handoffs, undefined);
});

test('moving the source out of the list before claim revokes access', async t => {
  const { bot, start, options, alice, list } = await relatedTasks(t);
  const [{ taskId, attempt, version, listId }] = await options();
  await start([{ taskId, attempt, version, listId }]);
  await editTask(alice, (await syncedTasks(alice)).find(item => item.id === 'a'), { listChoice: 'smart:none' });
  assert.deepEqual(await options(), []);
  assert.equal(await bot.claim(), null);
  assert.equal((await list()).runs.find(run => run.taskId === 'b').state, 'failed');
});

test('an unanswered reminder surfaces in Me, clears on late pickup and never starts a second attempt', async t => {
  const { db, alice, enable, subscribe, submit, start, run, receiver, dot } = await automatic(t);
  const advance = advanceClock(t, db);
  const deviceId = crypto.randomUUID();
  await alice.mutation(api.notifications.save, { deviceId, platform: 'desktop',
    preferences: { language: 'en', deadline: false, morning: false, completion: false, morningTime: '09:00', botAction: true } });
  const pending = () => alice.query(api.notifications.pending, { deviceId });
  await enable(true);
  await subscribe();
  await submit(0, start);
  await advance(10);
  await advance(181000);
  await advance(20);
  assert.ok((await run()).remindedAt);
  assert.equal((await run()).stalledAt, undefined);
  await advance(901000);
  const waiting = await run();
  assert.ok(waiting.stalledAt);
  assert.match((await pending())[0].title, /picked up/);
  assert.equal(receiver.messages.length, 3);
  const job = (await (await dot('claim', { requestId: waiting.requestId })).json()).job;
  assert.equal(job.attempt, 1);
  assert.equal((await run()).stalledAt, undefined);
  assert.deepEqual(await pending(), []);
});

test('a delayed sync batch cannot be applied to another signed-in account', async t => {
  const { alice, bob } = await setup(t);
  const batch = { expectedUserId: 'alice', items: [{ itemId: 'new', updatedAt: 5, payload: '{"text":"local"}' }] };
  await assert.rejects(bob.mutation(api.sync.push, batch));
  await alice.mutation(api.sync.push, batch);
  assert.ok((await syncedTasks(alice)).find(item => item.id === 'new'));
  assert.deepEqual(await syncedTasks(bob), []);
});
