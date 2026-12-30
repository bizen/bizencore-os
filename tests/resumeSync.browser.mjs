import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.addInitScript(() => {
    window.syncRows = [];
    window.pushes = [];
    window.pushBatch = async args => {
      window.pushes.push(args);
      if (window.pushes.length === 1) throw Error('network unavailable');
      if (window.pushes.length === 2) await new Promise(resolve => { window.release = resolve; });
    };
  });
  await page.goto('https://todo.test/');
  await page.locator('.todo-composer').waitFor();
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  const id = await page.evaluate(() => {
    const taskId = window.store.insertAfter(null, { text: 'offline edit' });
    window.dispatchEvent(new Event('pagehide'));
    return taskId;
  });
  assert.equal(await page.evaluate(() => window.pushes.length), 0);
  assert.ok(await page.evaluate(() => JSON.stringify(localStorage).includes('offline edit')));
  await page.context().setOffline(false);
  await page.waitForFunction(() => window.pushes.length === 2);
  await page.evaluate(id => {
    window.store.setText(id, 'newer edit');
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('online'));
    window.release();
  }, id);
  await page.waitForFunction(() => window.pushes.length === 3);
  await page.evaluate(() => {
    for (let i = 0; i < 51; i++) window.store.insertAfter(null, { text: String(i) });
    window.dispatchEvent(new Event('pagehide'));
  });
  await page.waitForFunction(() => window.pushes.length >= 5);
  const pushes = await page.evaluate(() => window.pushes);
  assert.ok(pushes.every(p => p.expectedUserId === 'alice'));
  assert.deepEqual(pushes.map(p => p.items.length), [1, 1, 1, 50, 1]);
  assert.deepEqual(pushes.slice(0, 3).map(p => JSON.parse(p.items[0].payload).text), ['offline edit', 'offline edit', 'newer edit']);
  assert.deepEqual(errors, []);
  console.log('Passed offline persistence, reconnect, retry, edit in flight, batching and lifecycle flush.');
} finally {
  await browser.close();
}
