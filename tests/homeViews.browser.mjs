import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('https://todo.test/');
  const nav = page.getByRole('navigation', { name: 'タスクの表示' });
  const tab = name => nav.getByRole('button', { name, exact: true });
  const mine = tab('自分');
  const all = tab('ぜんぶ');
  const delegated = tab('エージェント');
  const input = page.getByRole('textbox', { name: '新しいタスク', exact: true });
  const task = name => page.locator('.todo-text').filter({ hasText: name });
  const expectTasks = async (...names) => assert.deepEqual(await page.locator('.todo-title').allTextContents(), names);
  const create = async name => {
    await input.fill(name);
    await input.press('Enter');
    await task(name).waitFor();
    await input.press('Escape');
  };
  const settle = () => page.waitForFunction(() => document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity));
  assert.deepEqual(await nav.locator('button').evaluateAll(buttons => buttons.map(b => b.ariaLabel)), ['ぜんぶ', 'エージェント', '自分']);
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  assert.equal(await input.getAttribute('placeholder'), '新しいタスク');
  const slide = () => nav.evaluate(el => getComputedStyle(el).getPropertyValue('--slide').trim());
  assert.equal(await slide(), '0%');
  await mine.tap();
  assert.equal(await slide(), '200%');
  assert.equal(await mine.getAttribute('aria-pressed'), 'true');
  await create('切符を予約する');
  await input.fill('入力途中');
  await delegated.tap();
  assert.equal(await slide(), '100%');
  await expectTasks();
  assert.equal(await input.isVisible(), false);
  await all.tap();
  assert.equal(await input.inputValue(), '入力途中');
  await create('試験勉強');
  await create('応募文を書く');
  await expectTasks('切符を予約する', '試験勉強', '応募文を書く');
  await task('試験勉強').tap();
  const detail = page.getByRole('dialog', { name: 'タスクの詳細' });
  await detail.waitFor();
  assert.equal(await detail.getByRole('button', { name: /着手/ }).count(), 0);
  await detail.getByRole('button', { name: '今日', exact: true }).tap();
  await detail.getByRole('button', { name: '閉じる（Esc）' }).tap();
  await detail.waitFor({ state: 'hidden' });
  await page.evaluate(() => localStorage.setItem('terminal.swipeBot.v1.alice', 'dot'));
  await delegated.tap();
  await page.reload();
  await page.evaluate(() => window.setDot({
    id: 'dot', name: 'ChatGPT Dots', viaMcp: true, autoUntil: Date.now() + 86400000,
  }));
  await task('試験勉強').waitFor();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  await expectTasks('切符を予約する', '試験勉強', '応募文を書く');
  await mine.tap();
  assert.equal(await mine.getAttribute('aria-pressed'), 'true');
  await expectTasks('切符を予約する', '試験勉強');
  await settle();
  const touch = await page.context().newCDPSession(page);
  const box = await task('切符を予約する').boundingBox();
  for (let i = 0; i <= 7; i++) {
    await touch.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart',
      touchPoints: [{ x: box.x + 15 + 16 * i, y: box.y + 20 }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await task('切符を予約する').waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.draftActions.map(a => a.command.botId)), ['dot']);
  await expectTasks('試験勉強');
  await delegated.tap();
  await expectTasks('切符を予約する');
  const update = patch => page.evaluate(patch => {
    window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0], ...patch }]);
  }, patch);
  await update({ delivery: 'sent' });
  await task('通知済み・受取待ち').waitFor();
  const ring = page.locator('.todo-row .todo-ring');
  const motion = () => ring.evaluate(el => {
    const arc = getComputedStyle(el, '::after');
    return [arc.animationName, arc.animationIterationCount];
  });
  assert.deepEqual(await motion(), ['todo-signal', 'infinite']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal((await motion())[0], 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await update({ state: 'running', headline: '候補を調べています' });
  await task('作業中').waitFor();
  assert.deepEqual(await motion(), ['todo-spin', 'infinite']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal((await motion())[0], 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-delegated.png' });
  const timetable = 'https://docs.google.com/spreadsheets/d/example/edit#gid=7';
  await update({ state: 'question', headline: '出発は何時ですか？',
    context: '午前中の便をまとめました。\n\n[候補の一覧](' + timetable + ')' });
  await expectTasks();
  await mine.tap();
  await expectTasks('切符を予約する', '試験勉強');
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-home.png' });
  await task('切符を予約する').getByText('出発は何時ですか？', { exact: true }).tap();
  const question = page.getByRole('dialog', { name: '質問に回答' });
  const link = question.getByRole('link', { name: /候補の一覧/ });
  assert.equal(await link.getAttribute('href'), timetable);
  assert.equal(await question.getByRole('button', { name: 'タスクを完了' }).count(), 0);
  assert.ok(await question.getByRole('button', { name: '回答して続ける' }).isDisabled());
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-question.png' });
  const submit = question.getByRole('button', { name: '回答して続ける' });
  const bottom = async () => submit.evaluate(el => el.getBoundingClientRect().bottom);
  assert.ok(844 - await bottom() < 50);
  await page.setViewportSize({ width: 320, height: 440 });
  await settle();
  assert.ok(await bottom() <= 440);
  await page.setViewportSize({ width: 390, height: 844 });
  await question.getByRole('textbox', { name: '回答' }).fill('朝9時');
  await question.getByRole('button', { name: '閉じる' }).tap();
  await task('切符を予約する').getByText('出発は何時ですか？', { exact: true }).tap();
  assert.equal(await question.getByRole('textbox', { name: '回答' }).inputValue(), '朝9時');
  await page.getByRole('button', { name: '回答して続ける' }).tap();
  await task('切符を予約する').waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.draftActions.at(-1).command), { kind: 'answer', text: '朝9時' });
  await delegated.tap();
  await expectTasks('切符を予約する');
  for (const patch of [{ state: 'result' }, { state: 'failed' },
    { state: 'queued', delivery: 'failed' }, { state: 'queued', delivery: null }]) {
    await update(patch);
    await expectTasks();
    await mine.tap();
    await expectTasks('切符を予約する', '試験勉強');
    await update({ state: 'queued', delivery: 'sent' });
    await expectTasks('試験勉強');
    await delegated.tap();
    await expectTasks('切符を予約する');
  }
  await update({ state: 'cancelled' });
  await expectTasks();
  await mine.tap();
  await expectTasks('切符を予約する', '試験勉強');
  await page.locator('.todo-row').filter({ hasText: '試験勉強' }).getByRole('button', { name: '完了にする' }).tap();
  await task('試験勉強').waitFor({ state: 'hidden' });
  await delegated.tap();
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
  await delegated.tap();
  await expectTasks();
  await all.tap();
  await page.evaluate(() => {
    for (let n = 0; n < 100; n++) store.insertAfter(null, { text: 'テスト' + n, assignedDate: '2020-01-01' });
  });
  await input.fill('下書き');
  await input.press('Escape');
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 680 });
    await page.evaluate(() => scrollTo(0, 1400));
    await settle();
    assert.ok(await nav.evaluate(el => {
      const frame = el.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth && frame.bottom === innerHeight - 12 &&
        document.querySelector('.todo-composer').getBoundingClientRect().bottom <= frame.top - 10 &&
        [...el.querySelectorAll('button')].every(button => button.clientHeight >= 44 && button.scrollWidth <= button.clientWidth);
    }));
    assert.equal(await page.evaluate(() => document.elementFromPoint(25, innerHeight - 4).closest('.todo-row')), null);
    await mine.tap();
    assert.equal(await input.inputValue(), '下書き');
    assert.equal(await page.evaluate(() => scrollY), 0);
    await all.tap();
  }
  for (const [from, to] of [[all, delegated], [delegated, mine], [mine, all]]) {
    const start = await from.boundingBox();
    const end = await to.boundingBox();
    for (let i = 0; i <= 6; i++) {
      await touch.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: start.x + start.width / 2 + (end.x - start.x) * i / 6, y: start.y + 24 }] });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await settle();
    assert.equal(await to.getAttribute('aria-pressed'), 'true');
  }
  assert.equal(await input.inputValue(), '下書き');
  assert.deepEqual(errors, []);
  console.log('Passed home views, creation, reload, exclusive Bot handoffs, completion, bottom bar taps, drag and draft retention.');
} finally {
  await browser.close();
}
