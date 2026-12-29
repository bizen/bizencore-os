import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('https://todo.test/');
  const button = name => page.getByRole('button', { name, exact: true });
  const row = title => page.locator('.todo-row').filter({ has: page.getByText(title, { exact: true }) });
  const open = title => row(title).locator('.todo-text').tap();
  const taskId = await page.evaluate(() => {
    window.updateDrafts([]);
    return store.insertAfter(null, { text: 'VCに応募する', assignedDate: '2020-01-01' });
  });
  await button('ぜんぶ').tap();
  await open('VCに応募する');
  await button('Botに依頼').tap();
  await button('OrcaBot').tap();
  assert.equal(await button('ブレイクダウンを依頼').count(), 0);
  await button('OrcaBotに依頼').tap();
  assert.deepEqual(await page.evaluate(() => window.draftActions[0].command), { kind: 'start', botId: 'orca', autoPlan: true });
  await page.evaluate(() => window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0],
    state: 'result', hasPlan: true, headline: '応募準備を分担する', draft: '候補を絞ったら応募文を作りましょう。', steps: [
      { text: 'VCの候補を調べる', owner: 'ai', ready: true },
      { text: '応募先を決める', owner: 'human', ready: false },
      { text: '応募文の下書き', owner: 'ai', ready: false },
    ] }]));
  await open('VCに応募する');
  const dialog = page.getByRole('dialog', { name: 'ブレイクダウンの確認' });
  await dialog.waitFor();
  assert.equal(await button('受け取って続ける').count() + await button('タスクを完了').count(), 0);
  assert.equal(await page.evaluate(() => approvals.length), 0);
  const send = button('確定して1件を依頼');
  assert.ok(await send.isEnabled());
  assert.ok(await dialog.locator('.plan-review').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: '/private/tmp/terminal-steps-qa.png' });
  await button('修正を依頼').tap();
  await page.getByRole('textbox', { name: '修正内容' }).fill('もっと簡潔に');
  await button('戻る').tap();
  const first = dialog.getByRole('group', { name: 'サブタスク1の担当' });
  await first.getByRole('button', { name: '自分' }).tap();
  await button('サブタスクを作成').waitFor();
  await first.getByRole('button', { name: 'AI' }).tap();
  await dialog.getByRole('checkbox', { name: '今すぐ依頼' }).first().check();
  await button('サブタスクを追加').tap();
  assert.ok(await send.isDisabled());
  const title = index => dialog.getByRole('textbox', { name: 'サブタスク' + index });
  await title(4).fill('応募先を決める');
  await dialog.getByText('同じ名前のサブタスクがあります。').waitFor();
  assert.ok(await send.isDisabled());
  await title(4).fill('応募フォームを送る');
  await button('サブタスク2を外す').tap();
  await title(1).fill('応募条件を調べる');
  await page.evaluate(() => { window.approvalError = true; });
  await send.tap();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await page.evaluate(() => Object.keys(store.getState().items).length), 1);
  await page.evaluate(() => { window.approvalError = false; });
  await send.tap();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.approvals.at(-1)), {
    expectedUserId: 'alice', taskId, attempt: 1, steps: [
      { text: '応募条件を調べる', owner: 'ai', ready: true },
      { text: '応募文の下書き', owner: 'ai', ready: false },
      { text: '応募フォームを送る', owner: 'human', ready: false },
    ],
  });
  await button('エージェント').tap();
  assert.deepEqual(await page.locator('.todo-title').allTextContents(), ['応募条件を調べる']);
  const source = await page.evaluate(() => {
    const runs = JSON.parse(localStorage.drafts);
    const job = runs.find(r => r.state === 'queued');
    const result = { taskId: job.taskId, attempt: job.attempt, version: job.taskVersion };
    Object.assign(job, { state: 'result', headline: '募集条件', draft: '応募期限は来週', canShare: true });
    window.handoffOptions = [{ ...result, title: '応募条件を調べる', headline: '募集条件', hasResult: true, answerCount: 2 }];
    window.updateDrafts(runs);
    return result;
  });
  await button('ぜんぶ').tap();
  await open('応募文の下書き');
  const share = page.locator('.plan-handoffs input');
  assert.ok(!await share.isChecked());
  await share.check();
  await button('OrcaBot').tap();
  assert.ok(!await share.isChecked());
  await share.check();
  await page.evaluate(() => {
    window.handoffOptions[0].version += 1;
    window.updateDrafts(JSON.parse(localStorage.drafts).map(r => ({ ...r, updatedAt: Date.now() })));
  });
  await page.locator('.plan-handoffs input:not(:checked)').waitFor();
  await share.check();
  await button('OrcaBotに依頼').tap();
  assert.deepEqual(await page.evaluate(() => window.draftActions.at(-1).command), {
    kind: 'start', botId: 'orca', handoffs: [{ ...source, version: source.version + 1 }],
  });
  await page.evaluate(() => {
    const taskId = store.insertAfter(null, { text: 'ほかのVCに応募する' });
    const task = store.getState().items[taskId];
    window.updateDrafts([...JSON.parse(localStorage.drafts), {
      taskId, attempt: 1, botId: 'orca', botName: 'OrcaBot', taskVersion: task.updatedAt, answers: [],
      state: 'result', hasPlan: true, planOnly: true, headline: '追加のブレイクダウン', draft: '面談前に資料を準備する。',
    }]);
  });
  await open('ほかのVCに応募する');
  await dialog.getByText('面談前に資料を準備する。').waitFor();
  assert.ok(await button('サブタスクを作成').isDisabled());
  await title(1).fill('面談資料を準備する');
  assert.ok(await button('サブタスクを作成').isEnabled());
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.drafts);
    runs.at(-1).taskVersion -= 1;
    window.updateDrafts(runs);
  });
  await dialog.getByText(/タスクが更新されました/).waitFor();
  assert.equal(await button('サブタスクを作成').count(), 0);
  assert.equal(await page.evaluate(() => approvals.length), 2);
  await dialog.getByText('依頼の管理').tap();
  await button('ブレイクダウンを取り消す').tap();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => draftActions.at(-1).command), { kind: 'cancel' });
  assert.deepEqual(errors, []);
  console.log('Passed plan editing, sharing, opt-in dispatch, retry and mobile layout.');
} finally {
  await browser.close();
}
