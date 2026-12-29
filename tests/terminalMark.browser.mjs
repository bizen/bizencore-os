import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.addInitScript(() => { window.holdLaunch = true; });
  await page.goto('https://todo.test/');
  const launch = page.locator('.launch-mark');
  const mark = page.locator('.todo-mark');
  const release = () => page.evaluate(() => { window.holdLaunch = false; window.updateDrafts([]); });
  const row = page.locator('[data-row-id="demo0"]');
  const update = (state, attempt = 1) => page.evaluate(({ state, attempt }) => window.updateDrafts([{
    taskId: 'demo0', taskVersion: 1, botId: 'dot', botName: 'ChatGPT Dots', requestId: 'example',
    state, attempt, delivery: 'sent', headline: '確認', answers: [],
  }]), { state, attempt });
  await launch.waitFor();
  assert.equal(await mark.count(), 0);
  const loader = page.locator('.launch-brand svg');
  assert.equal(await loader.locator('circle').count(), 3);
  const frames = await loader.evaluate(svg => {
    const animations = svg.getAnimations({ subtree: true });
    window.sourceRing = svg.querySelector('.launch-mark');
    return [0, 900, 1800].map(time => {
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = time;
      }
      return Array.from(svg.querySelectorAll('circle'), circle => {
        const r = circle.getBoundingClientRect();
        return [Math.round(r.x + r.width / 2), Math.round(r.width), Number(getComputedStyle(circle).opacity)];
      });
    });
  });
  assert.deepEqual(frames[0], [[174, 40, .22], [188, 52, .48], [202, 64, 1]]);
  assert.deepEqual(frames[1], [[195, 64, 0], [195, 64, 0], [195, 64, 1]]);
  assert.deepEqual(frames[2], frames[0]);
  await release();
  await mark.waitFor({ state: 'attached' });
  const path = await launch.evaluate(el => {
    if (el !== window.sourceRing || getComputedStyle(document.querySelector('.todo-mark')).visibility !== 'hidden') throw Error('duplicate or replaced ring');
    const flight = el.getAnimations().find(a => !a.animationName);
    flight.pause();
    const samples = [0, .5, 1].map(t => {
      flight.currentTime = t * flight.effect.getTiming().duration;
      const r = el.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2, r.width + parseFloat(getComputedStyle(el).strokeWidth)];
    });
    flight.finish();
    return samples;
  });
  await launch.waitFor({ state: 'detached' });
  const box = await mark.boundingBox();
  assert.ok(Math.abs(path[0][0] - 202) < 1 && Math.abs(path[2][0] - 195) < 1);
  assert.ok(Math.abs(path[0][1] - 402) < 1 && Math.abs(path[2][1] - (box.y + box.height / 2)) < 1);
  for (const i of [1, 2]) assert.ok(path[0][i] > path[1][i] && path[1][i] > path[2][i]);
  assert.ok(Math.abs(path[2][2] - box.width) < .1);
  await page.evaluate(() => {
    window.setDot({ id: 'dot', name: 'ChatGPT Dots', viaMcp: true, autoUntil: Date.now() + 86400000 });
    store.mergeRemote([0, 1].map(order => {
      const id = 'demo' + order;
      return { itemId: id, updatedAt: 1, payload: JSON.stringify({ id, order, type: 'task', done: false,
        parentId: null, text: id, createdAt: 1, updatedAt: 1 }) };
    }));
  });
  const motion = () => mark.evaluate(el => el.getAnimations({ subtree: true }).map(a => a.animationName || 'pop'));
  await update('queued');
  await row.getByText('通知済み・受取待ち').waitFor();
  assert.deepEqual(await motion(), []);
  await update('running');
  await row.getByText('作業中').waitFor();
  assert.deepEqual(await motion(), ['mark-working']);
  await page.getByRole('button', { name: '自分', exact: true }).tap();
  assert.deepEqual(await motion(), ['mark-working']);
  for (const state of ['question', 'result']) {
    await update(state);
    await mark.locator('.todo-mark-ripple').waitFor({ state: 'attached' });
    assert.deepEqual(await motion(), ['mark-reply']);
    await mark.locator('.todo-mark-ripple').waitFor({ state: 'detached' });
    await update(state);
    await page.getByRole('button', { name: 'ぜんぶ', exact: true }).tap();
    assert.deepEqual(await motion(), []);
  }
  await page.locator('[data-row-id="demo1"] .todo-check').tap();
  assert.deepEqual(await motion(), ['pop']);
  await page.reload();
  await launch.waitFor();
  await release();
  await mark.waitFor({ state: 'attached' });
  await page.setViewportSize({ width: 430, height: 900 });
  await launch.waitFor({ state: 'detached' });
  assert.equal(await mark.evaluate(el => el.getBoundingClientRect().x + 12), 215);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await launch.waitFor();
  assert.equal(await loader.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  await release();
  await mark.waitFor();
  assert.equal(await launch.count(), 0);
  await update('running');
  await row.getByText('作業中').waitFor();
  assert.deepEqual(await motion(), []);
  await update('result');
  await page.waitForSelector('.todo-row[data-state=result]');
  assert.deepEqual(await motion(), []);
  assert.deepEqual(errors, []);
  console.log('Passed continuous launch, working, reply, completion and reduced motion', path);
} finally {
  await browser.close();
}
