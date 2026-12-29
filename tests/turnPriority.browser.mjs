import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 320, height: 620 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(3500);
  await page.route('**/*', route => route.request().url().startsWith('https://todo.test/')
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('https://todo.test/');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('自分').tap();
  await button('Botへの依頼を試す').tap();
  await button('京都での散歩コースを考える').tap();
  await button('夕暮れに').tap();
  await page.getByText(/夕暮れの東山/).waitFor();
  await button('自分のBotを接続').tap();
  await page.getByRole('dialog', { name: '自分のBot' }).waitFor();
  assert.ok(await page.locator('.bot-steps').evaluate(list => list.scrollWidth <= list.clientWidth));
  await button('閉じる').tap();
  assert.deepEqual(await page.evaluate(() => [draftActions, botActions, Object.keys(store.getState().items)]), [[], [], []]);
  await page.evaluate(() => window.setDot({ id: 'dot', expiresAt: Date.now() + 600000 }));
  await button('Dotの設定を続ける').tap();
  await page.getByText(/まで接続待ち/).waitFor();
  await button('閉じる').tap();
  const ids = await page.evaluate(() => {
    window.setDot(null);
    return Array.from({ length: 28 }, (_, i) => store.insertAfter(null, { text: 'task-' + i,
      assignedDate: i < 24 ? '2020-01-01' : undefined }));
  });
  const run = (i, state, extra = {}) => ({ state, taskId: ids[i], taskVersion: 1, botId: 'orca', botName: 'OrcaBot',
    attempt: 1, answers: [], headline: '返信' + i, body: 'テスト', ...extra });
  const replies = [run(24, 'result', { acceptedAt: 10, viewedAt: 10 }), run(25, 'failed'),
    run(26, 'result'), run(27, 'question')];
  const input = page.getByRole('textbox', { name: '新しいタスク', exact: true });
  await input.fill('まだ編集中');
  await page.evaluate(() => scrollTo(0, 580));
  const track = page.locator('[data-row-id="' + ids[10] + '"]');
  const before = (await track.boundingBox()).y;
  await page.evaluate(replies => window.updateDrafts(replies), replies);
  await button('新しい返信').waitFor();
  const titles = await page.locator('.todo-title').allTextContents();
  assert.deepEqual(titles.slice(0, 5), ['task-27', 'task-26', 'task-25', 'task-0', 'task-1']);
  assert.equal(titles.at(-1), 'task-24');
  assert.ok(Math.abs((await track.boundingBox()).y - before) <= 1);
  assert.equal(await input.inputValue(), 'まだ編集中');
  assert.equal(await page.locator('.todo-result-preview[data-unread]').count(), 2);
  await button('新しい返信').tap();
  await button('task-24の成果を見る').tap();
  await page.locator('dialog.result-reader[open]').waitFor();
  await page.goto('https://todo.test/?reply=' + ids[27] + '&keep=1#retained');
  await page.getByRole('dialog', { name: '質問に回答' }).waitFor();
  assert.equal(await button('自分').getAttribute('aria-pressed'), 'true');
  assert.equal(page.url(), 'https://todo.test/?keep=1#retained');
  assert.deepEqual(await page.evaluate(() => window.draftActions), []);
  const filed = await page.evaluate(() => {
    const parent = store.insertAfter(null, { text: '親' });
    const child = store.insertAfter(parent, { asChild: true, text: '受け取り済み' });
    store.toggleDone(child);
    store.fileCompleted();
    store.setCollapsed(parent, true);
    window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0], taskId: child }]);
    return child;
  });
  await page.goto('https://todo.test/?reply=' + filed);
  await page.locator('dialog.result-reader[open]').waitFor();
  assert.equal(await button('ぜんぶ').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => window.draftActions), []);
  assert.deepEqual(errors, []);
  console.log('Passed offline practice, resumed setup, reply priority, reading position, accepted history, deep link and no sends.');
} finally {
  await browser.close();
}
