import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('https://todo.test/');
  const nav = page.getByRole('navigation', { name: 'タスクの表示' });
  const tab = name => nav.getByRole('button', { name, exact: true });
  const mine = tab('自分の番');
  const all = tab('すべて');
  const ongoing = tab('進行中');
  const input = page.getByRole('textbox', { name: '新しいタスク', exact: true });
  const task = name => page.locator('.todo-text').filter({ hasText: name });
  const expectTasks = async (...names) => assert.deepEqual(await page.locator('.todo-title').allTextContents(), names);
  const create = async name => {
    await input.fill(name);
    await input.press('Enter');
    await task(name).waitFor();
    await input.press('Escape');
  };
  const toggleStart = async label => {
    await task('応募文を書く').tap();
    const detail = page.getByRole('dialog', { name: 'タスクの詳細' });
    await detail.getByRole('button', { name: label, exact: true }).tap();
    await detail.getByRole('button', { name: '閉じる（Esc）' }).tap();
    await detail.waitFor({ state: 'hidden' });
  };
  const settle = () => page.waitForFunction(() => document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity));
  assert.equal(await mine.getAttribute('aria-pressed'), 'true');
  await create('切符を予約する');
  await ongoing.tap();
  await expectTasks();
  await create('試験勉強');
  await all.tap();
  await create('応募文を書く');
  await expectTasks('切符を予約する', '試験勉強', '応募文を書く');
  await toggleStart('着手');
  await ongoing.tap();
  await expectTasks('試験勉強', '応募文を書く');
  await page.reload();
  await task('試験勉強').waitFor();
  assert.equal(await mine.getAttribute('aria-pressed'), 'true');
  await expectTasks('切符を予約する', '試験勉強', '応募文を書く');
  await toggleStart('着手を取り消す');
  await expectTasks('切符を予約する', '試験勉強');
  const run = async state => page.evaluate(state => {
    const id = Object.values(store.getState().items).find(i => i.text === '切符を予約する').id;
    window.updateDrafts([{ taskId: id, state, botName: 'OrcaBot', botId: 'orca', attempt: 1,
      headline: state === 'question' ? '出発は何時ですか？' : '候補を調べています' }]);
  }, state);
  await run('running');
  await expectTasks('試験勉強');
  await ongoing.tap();
  await expectTasks('切符を予約する', '試験勉強');
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-ongoing.png' });
  await mine.tap();
  for (const state of ['question', 'result', 'failed']) {
    await run(state);
    await expectTasks('切符を予約する', '試験勉強');
    if (state === 'question') {
      await settle();
      await page.screenshot({ path: '/private/tmp/terminal-home.png' });
    }
    await run('queued');
    await expectTasks('試験勉強');
  }
  await run('cancelled');
  await expectTasks('切符を予約する', '試験勉強');
  await page.locator('.todo-row').filter({ hasText: '試験勉強' }).getByRole('button', { name: '完了にする' }).tap();
  await task('試験勉強').waitFor({ state: 'hidden' });
  await ongoing.tap();
  await expectTasks();
  await all.tap();
  await expectTasks('切符を予約する', '試験勉強', '応募文を書く');
  await page.evaluate(() => {
    const parent = store.insertAfter(null, { text: '出張準備' });
    const due = store.insertAfter(parent, { asChild: true, text: '経費を申請する' });
    store.setDeadline(due, '2020-01-01');
    store.setCollapsed(parent, true);
    store.insertAfter(null, { text: '前日の予定', assignedDate: '2020-01-01' });
    store.insertAfter(null, { text: '後日の予定', assignedDate: '2099-01-01' });
    store.fileCompleted();
  });
  await task('試験勉強').waitFor();
  await mine.tap();
  await expectTasks('切符を予約する', '経費を申請する', '前日の予定');
  await ongoing.tap();
  await expectTasks();
  await all.tap();
  await page.evaluate(() => {
    for (let n = 0; n < 100; n++) store.insertAfter(null, { text: 'テスト' + n, started: true });
  });
  await input.fill('下書き');
  await input.press('Escape');
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 680 });
    await page.evaluate(() => scrollTo(0, 1400));
    await settle();
    assert.ok(await nav.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().top === 0));
    await mine.tap();
    assert.equal(await input.inputValue(), '下書き');
    assert.equal(await page.evaluate(() => scrollY), 0);
    await all.tap();
  }
  assert.deepEqual(errors, []);
  console.log('Passed home views, creation, self-start, reload, Bot handoffs, completion, sticky navigation and draft retention.');
} finally {
  await browser.close();
}
