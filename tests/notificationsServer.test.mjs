import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { getFunctionName } from 'convex/server';
const { outputFiles } = await build({ stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
  export * from './convex/notifications';
  export { push, setTimeZone } from './convex/sync';
  export { complete } from './convex/mcpTasks';
` }, bundle: true, platform: 'node', format: 'esm', write: false });
const functions = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const id = '662a5ff1-a990-4c90-a9bd-2a773844da3c';
const prefs = { deadline: true, morning: false, completion: true, morningTime: '09:00' };
function server(now = Date.parse('2026-10-23T09:00:00Z')) {
  const rows = { agentRuns: [], notificationDevices: [], notificationDeliveries: [], syncItems: [], fileOwners: [], grokBotAssignments: [], grokBotSchedules: [], userPreferences: [{ _id: 'prefs', userId: 'alice', timeZone: 'UTC' }], accountDeletions: [] };
  let account = 'alice', sequence = 0; const jobs = [], fullTaskReads = [];
  const ctx = { auth: { getUserIdentity: async () => account ? { subject: account } : null },
    db: { get: async id => Object.values(rows).flat().find(r => r._id === id) ?? null,
      insert: async (table, value) => { const _id = `id${++sequence}`; rows[table].push({ _id, ...value }); return _id; },
      patch: async (id, value) => Object.assign(await ctx.db.get(id), value),
      delete: async id => { for (const table in rows) rows[table] = rows[table].filter(r => r._id !== id); },
      query: table => {
        const checks = []; let index; const chain = { withIndex(name, apply) {
          index = name;
          const q = Object.fromEntries(['eq','lt','gt','lte'].map(op => [op, (key, value) => { checks.push(row => {
            const a = key.split('.').reduce((r, k) => r?.[k], row);
            return op === 'eq' ? a === value : op === 'lt' ? a < value : op === 'gt' ? a > value : a <= value;
          }); return q; }])); apply(q); return chain;
        }, collect: async () => {
          if (table === 'syncItems' && index === 'by_user') fullTaskReads.push(table);
          return rows[table].filter(row => checks.every(check => check(row)));
        },
          take: async n => (await chain.collect()).slice(0,n), unique: async () => { const r = await chain.collect(); assert.ok(r.length <= 1); return r[0] ?? null; } }; return chain;
      } }, scheduler: { runAfter: async (delay, ref, args) => jobs.push({ delay, name: getFunctionName(ref), args }) } };
  return { rows, jobs, now, ctx, fullTaskReads, identify: value => { account = value; }, call: (name, args = {}) => functions[name]._handler(ctx, args),
    seed: value => rows.syncItems.push({ _id: `task${++sequence}`, userId: 'alice', itemId: value.id, updatedAt: value.updatedAt ?? now, payload: JSON.stringify({ type: 'task', parentId: null, order: 0, text: value.id, done: false, createdAt: 1, ...value }) }) };
}

test('registration is opt-in, account-scoped, validates settings and refuses unsafe subscriptions', async t => {
  const s = server();t.mock.method(Date, 'now', () => s.now);
  await s.call('save', { deviceId: id, platform: 'desktop', preferences: prefs });
  assert.equal(s.rows.notificationDevices.length, 1);
  s.identify('bob');assert.equal((await s.call('state', { deviceId: id })).registered, false);
  s.identify(null);await assert.rejects(s.call('save', { deviceId: id, platform: 'desktop', preferences: prefs }));
  s.identify('alice');await assert.rejects(s.call('save', { deviceId: '../bad', platform: 'desktop', preferences: prefs }));
  await assert.rejects(s.call('save', { deviceId: id, platform: 'desktop', preferences: { ...prefs, morningTime: '25:00' } }));
  await assert.rejects(s.call('save', { deviceId: id, platform: 'web', preferences: prefs, subscription: { endpoint: 'https://127.0.0.1/private', keys: { p256dh: 'a', auth: 'b' } } }));
});

test('idle minutes read no task lists and synced edits or MCP completion wake a check', async t => {
  const s = server();
  let now = s.now;
  t.mock.method(Date, 'now', () => now);
  const second = '732a5ff1-a990-4c90-a9bd-2a773844da3c';
  for (const deviceId of [id, second]) await s.call('save', { deviceId, platform: 'desktop', preferences: prefs });
  s.seed({ id: 'deadline', dueDate: '2026-10-23', dueTime: '13:30' });
  await s.call('collect');
  assert.equal(s.fullTaskReads.length, 1, 'two devices share a read');
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, now + 4 * 3_600_000);
  for (let minute = 0; minute < 60; minute++) {
    now += 60_000;
    await s.call('collect');
    await s.call('pending', { deviceId: id });
  }
  assert.equal(s.fullTaskReads.length, 1);
  const old = JSON.parse(s.rows.syncItems[0].payload);
  await s.call('push', { items: [{ itemId: old.id, updatedAt: now, payload: JSON.stringify({ ...old, dueTime: '10:20' }) }] });
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, now);
  await s.call('collect');
  assert.equal(s.fullTaskReads.length, 2);
  assert.equal((await s.call('pending', { deviceId: id }))[0].taskId, old.id);
  assert.equal(s.fullTaskReads.length, 2, 'the queued notice reads a single task');
  await s.call('complete', { userId: 'alice', taskId: old.id });
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, now);
  now += 60_000;
  await s.call('collect');
  assert.ok((await s.call('pending', { deviceId: id })).some(notice => notice.title.includes('完了')));
});

test('morning-only notifications sleep until the next local morning and replan on time zone changes', async t => {
  const s = server();
  let now = s.now;
  t.mock.method(Date, 'now', () => now);
  await s.call('save', { deviceId: id, platform: 'desktop', preferences: {
    deadline: false, completion: false, morning: true, morningTime: '10:00',
  } });
  await s.call('collect');
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, now + 3_600_000);
  await s.call('setTimeZone', { timeZone: 'Australia/Melbourne', automatic: false });
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, now);
  await s.call('collect');
  const nextMorning = Date.parse('2026-10-24T10:00:00+11:00');
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, nextMorning);
  now = nextMorning;
  await s.call('collect');
  assert.equal(s.rows.notificationDeliveries.length, 1);
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, nextMorning + 86_400_000);
});
test('scheduled collection deduplicates, revalidates deadline edits/undo before display, and honors disable/delete', async t => {
  const s = server();t.mock.method(Date, 'now', () => s.now);
  await s.call('save', { deviceId: id, platform: 'desktop', preferences: prefs });
  s.seed({ id: 'deadline', dueDate: '2026-10-23', dueTime: '09:30' });
  s.seed({ id: 'ai', done: true, completedBy: 'ai', stamps: { done: s.now } });
  await s.call('collect');assert.equal(s.rows.notificationDeliveries.length, 2);
  s.rows.notificationDevices[0].nextCheckAt = s.now;await s.call('collect');assert.equal(s.rows.notificationDeliveries.length, 2);
  assert.equal((await s.call('pending', { deviceId: id })).length, 2);
  s.rows.syncItems[0].payload = JSON.stringify({ ...JSON.parse(s.rows.syncItems[0].payload), done: true });
  s.rows.syncItems[1].payload = JSON.stringify({ ...JSON.parse(s.rows.syncItems[1].payload), done: false });
  assert.equal((await s.call('pending', { deviceId: id })).length, 0);
  s.identify('bob');await assert.rejects(s.call('acknowledge', { id: s.rows.notificationDeliveries[0]._id }));
  s.identify('alice');await s.call('save', { deviceId: id, platform: 'desktop', preferences: { ...prefs, deadline: false, completion: false } });
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, undefined);
  s.rows.accountDeletions.push({ userId: 'alice' });assert.equal(await s.call('state', { deviceId: id }), null);
});
test('web deliveries retry with bounds, discard invalid data and remove expired endpoints without disabling a rotated subscription', async t => {
  const s = server();t.mock.method(Date, 'now', () => s.now);
  await s.call('save', { deviceId: id, platform: 'desktop', preferences: prefs });
  const device = s.rows.notificationDevices[0];device.platform = 'web';device.subscription = { endpoint: 'https://web.push.apple.com/new', keys: { p256dh: 'a', auth: 'b' } };
  s.seed({ id: 'deadline', dueDate: '2026-10-23', dueTime: '09:30' });
  await s.call('collect');const delivery = s.rows.notificationDeliveries[0];assert.equal(s.jobs[0].name, 'pushNotifications:deliver');
  assert.equal((await s.call('delivery', { id: delivery._id })).subscription.endpoint, device.subscription.endpoint);
  await s.call('result', { id: delivery._id, result: 'retry' });assert.equal(delivery.attempts, 1);assert.equal(s.jobs.at(-1).delay, 60000);
  await s.call('result', { id: delivery._id, result: 'retry' });await s.call('result', { id: delivery._id, result: 'retry' });assert.equal(delivery.status, 'failed');
  delivery.status = 'pending';await s.call('result', { id: delivery._id, result: 'expired', endpoint: 'https://web.push.apple.com/old' });assert.equal(device.preferences.deadline, true);
  delivery.status = 'pending';await s.call('result', { id: delivery._id, result: 'expired', endpoint: device.subscription.endpoint });assert.equal(device.subscription, undefined);assert.equal(device.nextCheckAt, undefined);
});

const botPrefs = { ...prefs, deadline: false, completion: false, botAction: true };
function seedBotReply(s, state) {
  const run = { _id: 'run1', userId: 'alice', taskId: 'task1', taskVersion: s.now, attempt: 1, state,
    updatedAt: s.now, headline: 'private reply' };
  s.rows.agentRuns.push(run);
  s.seed({ id: run.taskId, text: 'private title' });
  return run;
}

test('personal Bot questions and failures are opt-in per device, private and deduplicated per attempt', async t => {
  const s = server();
  t.mock.method(Date, 'now', () => s.now);
  const run = seedBotReply(s, 'question');
  const save = preferences => s.call('save', { deviceId: id, platform: 'desktop', preferences });
  const pending = () => s.call('pending', { deviceId: id });
  await save(prefs);
  await functions.notifyAgentReply(s.ctx, run);
  assert.equal(s.rows.notificationDeliveries.length, 0, 'existing completion opt-in does not include Bot replies');
  s.rows.userPreferences = [];
  await save(botPrefs);
  assert.equal(s.rows.notificationDevices[0].nextCheckAt, undefined);
  await functions.notifyAgentReply(s.ctx, run);
  await functions.notifyAgentReply(s.ctx, run);
  assert.equal(s.rows.notificationDeliveries.length, 1);
  assert.equal(s.jobs.length, 0);
  assert.doesNotMatch(JSON.stringify(s.rows.notificationDeliveries), /private/);
  const [notice] = await pending();
  assert.equal(notice.reply, true);
  assert.equal(notice.taskId, run.taskId);
  assert.match(notice.title, /質問/);
  s.identify('bob');
  assert.deepEqual(await pending(), []);
  s.identify('alice');
  run.attempt++;
  assert.deepEqual(await pending(), []);
  run.state = 'result';
  await functions.notifyAgentReply(s.ctx, run);
  assert.deepEqual(await pending(), [], 'results are a separate opt-in');
  run.attempt++;
  run.state = 'failed';
  await functions.notifyAgentReply(s.ctx, run);
  assert.match((await pending())[0].title, /依頼/);
  run.viewedAt = s.now;
  assert.deepEqual(await pending(), []);
  assert.equal(s.fullTaskReads.length, 0);
});

test('web Bot results push immediately but retries suppress stale or handled replies', async t => {
  const s = server();
  t.mock.method(Date, 'now', () => s.now);
  for (const name of ['WEB_PUSH_PUBLIC_KEY', 'WEB_PUSH_PRIVATE_KEY']) {
    const previous = process.env[name];
    process.env[name] = 'stub';
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const run = seedBotReply(s, 'result');
  const subscription = { endpoint: 'https://web.push.apple.com/test', keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } };
  const save = botResult => s.call('save', { deviceId: id, platform: 'web', subscription,
    preferences: { ...botPrefs, botResult } });
  await save(true);
  await functions.notifyAgentReply(s.ctx, run);
  await functions.notifyAgentReply(s.ctx, run);
  const deliveryId = s.rows.notificationDeliveries[0]._id;
  assert.deepEqual(s.jobs, [{ name: 'pushNotifications:deliver', delay: 0, args: { id: deliveryId } }]);
  const deliver = () => s.call('delivery', { id: deliveryId });
  assert.equal((await deliver()).kind, 'botResult');
  for (const field of ['viewedAt', 'acceptedAt', 'purgeAt']) {
    run[field] = s.now;
    assert.equal(await deliver(), null);
    delete run[field];
  }
  const task = s.rows.syncItems[0];
  task.updatedAt++;
  assert.equal(await deliver(), null);
  task.updatedAt--;
  task.deletedAt = s.now;
  assert.equal(await deliver(), null);
  delete task.deletedAt;
  const payload = task.payload;
  task.payload = JSON.stringify({ ...JSON.parse(payload), done: true });
  assert.equal(await deliver(), null);
  task.payload = payload;
  assert.ok(await deliver());
  await save(false);
  assert.equal(await deliver(), null);
});

test('only the registered account can change the language of a pending breakdown notification', async t => {
  const s = server();
  t.mock.method(Date, 'now', () => s.now);
  const run = seedBotReply(s, 'result');
  run.hasPlan = true;
  await s.call('save', { deviceId: id, platform: 'desktop', preferences: { ...botPrefs, botResult: true } });
  await functions.notifyAgentReply(s.ctx, run);
  const pending = async () => (await s.call('pending', { deviceId: id }))[0];
  const original = await pending();
  assert.equal(original.title, 'ブレイクダウンが届きました');
  s.identify('bob');
  await s.call('setLanguage', { deviceId: id, language: 'en' });
  s.identify('alice');
  assert.deepEqual(await pending(), original);
  await s.call('setLanguage', { deviceId: id, language: 'en' });
  const english = await pending();
  assert.equal(english.title, 'Your breakdown is ready');
  assert.equal(english.id, original.id);
  assert.doesNotMatch(JSON.stringify(english), /private/);
});
