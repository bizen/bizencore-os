import assert from 'node:assert/strict';
import dns from 'node:dns';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Webhook } from 'standardwebhooks';

const { outputFiles } = await build({
  entryPoints: ['shared/dotWebhook.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
});
const { validateDestination, verifyDestination, deliverEvent } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const key = size => 'whsec_' + Buffer.alloc(size, 42).toString('base64');
const destination = { url: 'https://hooks.chatgpt.com/secret-path?private=value', secret: key(32) };
const event = {
  eventId: 'evt_1', name: 'dot.requested', timestamp: '2026-12-01T12:00:00Z',
  data: { request_id: 'req_1' }, cursor: null,
};

function receiver(t) {
  const server = {
    addresses: ['1.1.1.1', '2606:4700:4700::1111'],
    status: 200, reply: payload => JSON.stringify({ challenge: payload.challenge }),
    requests: [], lookups: [],
  };
  t.mock.method(dns, 'lookup', (host, options, callback) => {
    server.lookups.push({ host, options });
    callback(null, server.addresses.map(address => ({ address, family: isIP(address) })));
  });
  t.mock.method(https, 'request', (url, options, respond) => {
    const req = new EventEmitter();
    req.end = body => {
      options.lookup(url.hostname, { all: true }, (error, addresses) => {
        if (error) return req.emit('error', error);
        const payload = JSON.parse(body);
        server.requests.push({ url, options, body, payload, addresses });
        const res = Readable.from([Buffer.from(server.reply(payload))]);
        res.statusCode = server.status;
        res.headers = { location: 'http://127.0.0.1/' };
        respond(res);
      });
    };
    return req;
  });
  return server;
}

test('requires approved HTTPS hosts and canonical whsec_ keys decoding to 24–64 bytes', () => {
  for (const url of ['https://chatgpt.com', 'https://openai.com:443/', 'https://a.b.openai.com/cb']) {
    for (const size of [24, 32, 64]) validateDestination({ url, secret: key(size) });
  }
  for (const url of [
    'bad url', 'https://[secret', 'http://chatgpt.com', 'https://evilchatgpt.com', 'https://openai.com.evil.org',
    'https://openai.com:444', 'https://user@openai.com', 'https://chatgpt.com/#x', 'https://127.0.0.1',
  ]) assert.throws(() => validateDestination({ ...destination, url }), { message: 'Invalid webhook destination' });
  for (const secret of [key(23), key(65), key(32).slice(6), key(32).slice(0, -1), key(32) + '\n', key(32) + '!']) {
    assert.throws(() => validateDestination({ ...destination, secret }), { message: 'Invalid webhook destination' });
    assert.throws(() => validateDestination({ ...destination, previousSecret: secret }));
  }
});

test('each verification uses a fresh signed challenge and a new pinned TLS connection', async t => {
  const server = receiver(t);
  await verifyDestination(destination, 'sub_1');
  await verifyDestination(destination, 'sub_1');
  assert.equal(server.lookups.length, 2);
  const [first, second] = server.requests;
  assert.notEqual(first.payload.challenge, second.payload.challenge);
  assert.notEqual(first.options.headers['webhook-id'], second.options.headers['webhook-id']);
  const { url, options, body, payload, addresses } = first;
  assert.equal(url.href, destination.url);
  assert.equal(options.agent, false);
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.method, 'POST');
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(addresses.map(a => a.address), server.addresses);
  assert.deepEqual(server.lookups[0], { host: url.hostname, options: { all: true } });
  assert.equal(options.headers['X-MCP-Subscription-Id'], 'sub_1');
  assert.equal(payload.type, 'verification');
  assert.deepEqual(new Webhook(destination.secret).verify(body, options.headers), payload);
});

test('requires 2xx and a bounded matching echo, without following redirects or disclosing errors', async t => {
  const server = receiver(t);
  for (const [status, reply] of [
    [302, server.reply], [500, server.reply], [200, () => 'secret-path'],
    [200, () => '{"challenge":"bad"}'], [200, p => ' '.repeat(16384) + server.reply(p)],
  ]) {
    server.status = status;
    server.reply = reply;
    await assert.rejects(verifyDestination(destination, 'sub_1'), /^Error: Webhook (challenge|request) failed$/);
  }
  assert.equal(server.requests.length, 5);
});

test('blocks mixed DNS results before sending verification and delivery, including after rebinding', async t => {
  const server = receiver(t);
  await verifyDestination(destination, 'sub_1');
  for (const ip of [
    '127.0.0.1', '10.0.0.1', '100.64.0.1', '169.254.169.254', '192.0.2.1', '::1',
    '::ffff:127.0.0.1', 'fc00::1', '2001:db8::1', '64:ff9b::a00:1', 'fe80::1', '2002:abcd::1',
  ]) {
    server.addresses = ['1.1.1.1', ip];
    await assert.rejects(verifyDestination(destination, 'sub_1'), /Webhook request failed/);
    await assert.rejects(deliverEvent(destination, 'sub_1', event), /Webhook request failed/);
  }
  assert.equal(server.requests.length, 1);
});

test('only delivers the reference, signs exact bytes with active keys, and returns the original status', async t => {
  const server = receiver(t);
  const rotating = { ...destination, previousSecret: key(24), previousUntil: Date.now() + 60_000 };
  const withDetails = { ...event, data: { ...event.data, title: 'private' }, owner: 'private' };
  server.status = 307;
  assert.equal(await deliverEvent(rotating, 'sub_1', withDetails), 307);
  assert.equal(server.requests.length, 1);
  const { body, options: { headers } } = server.requests[0];
  assert.equal(headers['webhook-id'], event.eventId);
  assert.equal(headers['Content-Length'], Buffer.byteLength(body));
  assert.deepEqual(new Webhook(rotating.secret).verify(body, headers), event);
  assert.deepEqual(new Webhook(rotating.previousSecret).verify(body, headers), event);
  server.status = 429;
  rotating.previousUntil = Date.now() - 1;
  assert.equal(await deliverEvent(rotating, 'sub_1', event), 429);
  const retry = server.requests[1];
  assert.deepEqual(new Webhook(rotating.secret).verify(retry.body, retry.options.headers), event);
  assert.throws(() => new Webhook(rotating.previousSecret).verify(retry.body, retry.options.headers));
  await assert.rejects(deliverEvent(destination, 'sub_1', { ...event, name: 'あ'.repeat(100000) }));
  assert.equal(server.requests.length, 2);
});

test('rejects transport errors and timeouts without exposing the original error', async t => {
  const controller = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => controller.signal);
  t.mock.method(https, 'request', () => {
    const req = new EventEmitter();
    req.end = () => req.emit('error', new Error(JSON.stringify(destination)));
    return req;
  });
  await assert.rejects(verifyDestination(destination, 'sub_1'), { message: 'Webhook request failed' });
  assert.equal(timeout.mock.calls[0].arguments[0], 10_000);
  controller.abort();
  await assert.rejects(deliverEvent(destination, 'sub_1', event), { message: 'Webhook timeout' });
});
