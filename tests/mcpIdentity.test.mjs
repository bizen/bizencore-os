import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['api/_lib/mcpServer.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { createBizencoreMcp } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

test('MCP initialization advertises the public Cirno app icon without accessing task data', async () => {
  const { handler } = createBizencoreMcp({ signingKey: new Uint8Array(32).fill(1), readApp: async () => '',
    fetchData: async () => { throw new Error('Initialization must not access task data'); } });
  for (const protocolVersion of ['2025-06-18', '2025-11-25']) {
    const response = await handler(new Request('https://fixture.test/mcp', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion, capabilities: {}, clientInfo: { name: 'fixture', version: '1' },
      } }),
    }));
    assert.equal(response.status, 200);
    const text = await response.text();
    const body = JSON.parse(text.startsWith('event:') ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text);
    const info = body.result.serverInfo;
    assert.equal(info.name, 'bizencore');
    assert.deepEqual(info.icons, [{ src: 'https://terminal.bizencore.com/icons/icon-512.png?v=cirno-1', mimeType: 'image/png', sizes: ['512x512'] }]);
    const png = await readFile(`public${new URL(info.icons[0].src).pathname}`);
    assert.equal(png.readUInt32BE(16), 512);
    assert.equal(png.readUInt32BE(20), 512);
  }
});

test('Dot tools opt in on the web host and use only the dedicated queue', async () => {
  const calls = [];
  const requestId = 'fb9ab719-3022-49df-b1d7-3c53d51c4084';
  const missingId = '93ddc831-e6e5-4705-a675-6b859450d262';
  const job = { taskId: 't2', attempt: 1, title: 'VCに応募する', autoPlan: true };
  function host(dotTools) {
    const { handler } = createBizencoreMcp({
      signingKey: new Uint8Array(32).fill(1), readApp: async () => '', dotTools,
      fetchData: async (_, path, args) => {
        calls.push([path, args]);
        return { 'dot/connect': { connected: true }, 'dot/claim': { job: args.requestId === requestId ? job : null }, 'dot/report': { accepted: true } }[path];
      },
    });
    return async (method, params = {}) => {
      const response = await handler(new Request('https://fixture.test/mcp', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }));
      const text = await response.text();
      return JSON.parse(text.split('\n').find(line => line.startsWith('data: '))?.slice(6) ?? text);
    };
  }
  const web = host(true);
  const names = async rpc => (await rpc('tools/list')).result.tools.map(t => t.name).filter(n => n.includes('_dot')).sort();
  assert.deepEqual(await names(host(false)), []);
  assert.deepEqual(await names(web), ['claim_dot_job', 'connect_dot', 'report_dot_job']);
  const call = (name, args = {}) => web('tools/call', { name, arguments: args });
  const result = async (...args) => JSON.parse((await call(...args)).result.content[0].text);
  assert.deepEqual(await result('connect_dot'), { connected: true });
  assert.deepEqual(await result('claim_dot_job', { request_id: missingId }), { job: null });
  assert.deepEqual(await result('claim_dot_job', { request_id: requestId }), { job });
  const breakdown = { taskId: job.taskId, attempt: job.attempt, headline: '応募の準備', kind: 'result', body: '条件を調べてから下書きを作ります。', steps: [
    { text: '応募条件を調べる', owner: 'ai', ready: true },
    { text: '応募書類を下書きする', owner: 'ai', ready: false },
    { text: '応募する', owner: 'human', ready: false },
  ] };
  assert.deepEqual(await result('report_dot_job', breakdown), { accepted: true });
  const report = { taskId: 't1', attempt: 1, headline: '完成', kind: 'result', body: '本文' };
  assert.deepEqual(await result('report_dot_job', report), { accepted: true });
  const file = { title: '比較表', url: 'https://example.org/prices.xlsx' };
  const question = { ...report, kind: 'question', headline: '何名ですか？', choices: ['4人', '8人'], resources: [file] };
  assert.deepEqual(await result('report_dot_job', question), { accepted: true });
  for (const invalid of [
    { body: '  ' }, { attempt: 0 }, { headline: 'x'.repeat(121) }, { kind: 'complete' },
    { kind: 'question', steps: breakdown.steps }, { steps: [{ text: '応募する', owner: 'human', ready: true }] },
    { choices: ['結果には選択肢なし'] }, { kind: 'question', choices: [' '] },
    { kind: 'question', choices: Array(9).fill('あり') },
    { resources: Array(11).fill(file) }, { kind: 'progress', resources: [file] },
    { resources: [{ ...file, url: 'javascript:alert(1)' }] },
    { resources: [{ ...file, url: 'https://me:secret@example.org/' }] },
  ]) {
    const response = await call('report_dot_job', { ...report, ...invalid });
    assert.ok(response.error || response.result.isError);
  }
  assert.deepEqual(calls, [
    ['dot/connect', {}], ['dot/claim', { requestId: missingId }], ['dot/claim', { requestId }],
    ['dot/report', breakdown], ['dot/report', report], ['dot/report', question],
  ]);
});
