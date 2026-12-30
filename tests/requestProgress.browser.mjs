import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    locale: 'en-US', timezoneId: 'Asia/Tokyo', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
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
  const loadingSteps = tracker => tracker.locator('li').evaluateAll(steps =>
    steps.flatMap((step, index) => step.getAnimations({ subtree: true })
      .filter(animation => animation.effect.getTiming().iterations === Infinity)
      .map(() => index)));
  const checkSteps = async (tracker, timestamps, elapsed) => {
    const steps = tracker.locator('li');
    assert.equal(await steps.count(), 4);
    assert.equal(await tracker.locator('li[data-reached]').count(), timestamps.length);
    assert.equal(await tracker.locator('li[aria-current=step]').count(), 1);
    assert.equal(await steps.nth(timestamps.length - 1).getAttribute('aria-current'), 'step');
    for (const [index, time] of timestamps.entries()) {
      assert.match(await steps.nth(index).getAttribute('aria-label') ?? '', new RegExp(time));
      assert.ok(await steps.nth(index).evaluate(el => el.getBoundingClientRect().height <= 6));
    }
    assert.equal(await tracker.locator('.request-elapsed').textContent(), elapsed);
  };
  const resumeAt = async minutes => {
    await page.clock.setFixedTime(now + minutes * 60000);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  await page.locator('.todo-text').tap();
  await agent.waitFor();
  await checkSteps(progress, ['18:59', '20:11'], '1h 26m');
  assert.deepEqual(await loadingSteps(progress), [1]);
  const travel = await progress.locator('[aria-current=step]').evaluate(step => {
    const animation = step.getAnimations({ subtree: true }).find(a => a.effect.getTiming().iterations === Infinity);
    const position = fraction => {
      animation.currentTime = animation.effect.getTiming().duration * fraction;
      return new DOMMatrix(getComputedStyle(step, '::after').transform).m41;
    };
    return (position(.65) - position(.05)) / step.clientWidth;
  });
  assert.ok(travel > .65, 'The active segment should fill from left to right');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.deepEqual(await loadingSteps(progress), []);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await progress.getByRole('status').innerText(), 'Waiting for Dot');
  assert.doesNotMatch(await progress.innerText(), /18:59|20:11|Working|Reply/);
  const historyToggle = agent.getByText('Request history', { exact: true });
  await historyToggle.tap();
  assert.match(await agent.locator('.agent-timeline').innerText(), /Requested[\s\S]*6:59:[\s\S]*Last notified[\s\S]*8:11:/);
  await historyToggle.tap();
  await resend.waitFor();
  await manual.waitFor();
  assert.equal(await page.evaluate(() => window.renotifyArgs), undefined);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await agent.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1 &&
      document.documentElement.scrollWidth <= innerWidth &&
      [...panel.querySelectorAll('.request-progress, .request-progress li')].every(el => el.scrollWidth <= el.clientWidth + 1)));
  }
  await change({ reminderDueAt: now + 60000 }, {});
  await agent.getByText(/send one reminder/).waitFor();
  await change({ reminderDueAt: null, remindedAt: now }, {});
  assert.equal(await progress.getByRole('status').innerText(), 'Reminded · Awaiting pickup');
  await change({ stalledAt: now }, {});
  assert.equal(await progress.getByRole('status').innerText(), 'Still unclaimed');
  assert.deepEqual(await loadingSteps(progress), []);
  await change({ stalledAt: null, remindedAt: null }, {});
  await resumeAt(1);
  await checkSteps(progress, ['18:59', '20:11'], '1h 27m');
  assert.equal(await page.evaluate(() => window.renotifyArgs), undefined);
  await resend.tap();
  assert.equal(await page.evaluate(() => window.renotifyArgs.expectedAttempt), 1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.drafts)[0].delivery), 'pending');
  assert.equal(await resend.count(), 0);
  await checkSteps(progress, ['18:59'], '1h 27m');
  await change({ delivery: 'sent' }, { deliveredAt: now + 60000 });
  await checkSteps(progress, ['18:59', '20:26'], '1h 27m');
  await resumeAt(2);
  await change({ state: 'running', updatedAt: now + 120000 }, { claimedAt: now + 120000 });
  await checkSteps(progress, ['18:59', '20:26', '20:27'], '1h 28m');
  assert.deepEqual(await loadingSteps(progress), [2]);
  assert.equal(await progress.getByRole('status').innerText(), 'Working');
  assert.equal(await manual.count(), 0);
  await change({ stalledAt: now + 120000 }, {});
  await agent.getByText(/hasn’t been restarted/).waitFor();
  assert.deepEqual(await loadingSteps(progress), []);
  await change({ stalledAt: null }, {});
  await resumeAt(3);
  await change({ headline: 'Checking the application requirements', updatedAt: now + 180000 }, {});
  assert.match(await progress.locator('.request-update').innerText(), /20:28.*requirements/);
  await resumeAt(4);
  await change({ state: 'question', headline: 'Which program?', context: 'Only one entry is allowed.' }, { repliedAt: now + 240000 });
  const reply = page.getByRole('dialog', { name: 'Answer question' }).locator('.request-progress');
  await reply.waitFor();
  await resumeAt(5);
  await checkSteps(reply, ['18:59', '20:26', '20:27', '20:29'], '1h 30m');
  assert.deepEqual(await loadingSteps(reply), []);
  await page.keyboard.press('Escape');
  await reply.waitFor({ state: 'detached' });
  await change({ state: 'failed', headline: 'No reply', delivery: undefined }, { claimedAt: undefined, repliedAt: now + 240000 });
  await page.locator('.todo-check').tap();
  await progress.waitFor();
  assert.equal(await progress.locator('li[data-reached]').count(), 1);
  assert.equal(await progress.locator('li[aria-current=step]').count(), 0);
  assert.deepEqual(await loadingSteps(progress), []);
  await agent.getByText('Request history').click();
  const history = await agent.locator('.agent-timeline').innerText();
  assert.match(history, /Failed/);
  assert.doesNotMatch(history, /Replied|Last notified/);
  assert.deepEqual(await page.evaluate(() => window.draftActions), []);
  assert.deepEqual(errors, []);
  console.log('Passed notification, elapsed wait, retry, pickup, question and narrow-screen progress.');
} finally {
  await browser.close();
}
