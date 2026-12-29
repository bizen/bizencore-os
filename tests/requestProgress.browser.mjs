import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    locale: 'en-US', timeZone: 'Asia/Tokyo', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  const now = Date.parse('2026-12-29T20:25:15+09:00');
  await page.clock.setFixedTime(now);
  await page.goto('https://todo.test/');
  await page.locator('.todo-composer').waitFor();
  await page.evaluate(() => {
    const taskId = store.insertAfter(null, { text: 'AGI STRATEGY BLUEDOTアプリケーション' });
    const submittedAt = Date.now() - 86 * 60000;
    const deliveredAt = Date.now() - 14 * 60000;
    window.setDot({ id: 'dot', name: 'ChatGPT Dots', viaMcp: true, autoUntil: Date.now() + 86400000 });
    window.updateDrafts([{
      taskId, taskVersion: store.getState().items[taskId].updatedAt, updatedAt: submittedAt,
      botName: 'ChatGPT Dots', botId: 'dot', requestId: 'this-request', attempt: 1,
      state: 'queued', delivery: 'sent', renotifyAt: deliveredAt + 30000, answers: [], headline: '',
      times: { attempt: 1, submittedAt, deliveredAt },
    }]);
  });
  const change = (patch, times) => page.evaluate(({ patch, times }) => {
    const [run] = JSON.parse(localStorage.drafts);
    window.updateDrafts([{ ...run, ...patch, times: { ...run.times, ...times } }]);
  }, { patch, times });
  const agent = page.getByRole('dialog', { name: 'Agent', exact: true });
  const progress = agent.locator('.request-progress');
  const resend = agent.getByRole('button', { name: 'Notify again', exact: true });
  const manual = agent.getByText('Send manually', { exact: true });
  const checkWaiting = async () => {
    assert.equal(await progress.locator('li').count(), 4);
    assert.equal(await progress.locator('li[data-reached]').count(), 2);
    assert.equal(await progress.locator('li[aria-current=step]').count(), 1);
    assert.match(await progress.innerText(), /1h 26m/);
  };
  await page.locator('.todo-text').tap();
  await agent.waitFor();
  await checkWaiting();
  await resend.waitFor();
  await manual.waitFor();
  assert.equal(await page.evaluate(() => window.renotifyArgs), undefined);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await progress.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth));
  }
  await resend.tap();
  assert.equal(await page.evaluate(() => window.renotifyArgs.expectedAttempt), 1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.drafts)[0].delivery), 'pending');
  assert.equal(await resend.count(), 0);
  await change({ delivery: 'sent' }, { deliveredAt: now });
  await checkWaiting();
  await change({ state: 'running', updatedAt: now }, { claimedAt: now });
  assert.equal(await progress.locator('li[data-reached]').count(), 3);
  assert.equal(await manual.count(), 0);
  await change({ state: 'question', headline: 'Which program?', context: 'Only one entry is allowed.' }, { repliedAt: now });
  const reply = page.getByRole('dialog', { name: 'Answer question' }).locator('.request-progress');
  await reply.waitFor();
  assert.equal(await reply.locator('li[data-reached]').count(), 4);
  assert.deepEqual(await page.evaluate(() => window.draftActions), []);
  assert.deepEqual(errors, []);
  console.log('Passed notification, elapsed wait, retry, pickup, question and narrow-screen progress.');
} finally {
  await browser.close();
}
