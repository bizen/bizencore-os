import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 320, height: 635 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.request().url().startsWith('https://todo.test/')
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.addInitScript(() => localStorage.setItem('terminal.swipeBot.v1.alice', 'orca'));
  await page.goto('https://todo.test/');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('自分').tap();
  const titles = () => page.locator('.todo-title').allTextContents();
  const inspect = page.getByRole('dialog', { name: 'タスクの詳細' });
  const panel = page.getByRole('dialog', { name: 'Agent', exact: true });
  const touch = await page.context().newCDPSession(page);
  async function swipe(name) {
    const text = page.getByText(name, { exact: true }).first();
    await text.scrollIntoViewIfNeeded();
    const rect = await text.boundingBox();
    for (let i = 0; i < 8; i++) await touch.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x: rect.x + 10 + i * 14, y: rect.y + 10 }],
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await page.locator('.todo-composer').waitFor();
  const parent = await page.evaluate(() => {
    window.updateDrafts([]);
    return store.insertAfter(null, { text: 'VCに応募する', assignedDate: '2020-01-01' });
  });
  await page.getByText('VCに応募する', { exact: true }).tap();
  await button('サブタスクを追加').tap();
  const input = inspect.getByRole('textbox', { name: '新しいサブタスク' });
  await input.fill('候補を調べる');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert.equal(await inspect.locator('.step-name').count(), 0);
  await input.press('Enter');
  await input.fill('応募先を決める');
  await button('追加').tap();
  assert.deepEqual(await inspect.locator('.step-name span').allTextContents(), ['候補を調べる', '応募先を決める']);
  assert.ok(await button('サブタスク完了後に完了できます').isDisabled());
  assert.ok(await inspect.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await button('閉じる（Esc）').tap();
  assert.deepEqual(await titles(), ['候補を調べる', '応募先を決める']);
  await button('ぜんぶ').tap();
  await button('VCに応募するのサブタスクを収納').tap();
  assert.deepEqual(await titles(), ['VCに応募する']);
  assert.equal(await page.locator('.step-progress').innerText(), '0/2');
  await swipe('VCに応募する');
  await inspect.waitFor();
  assert.deepEqual(await page.evaluate(() => draftActions), []);
  await button('応募先を決めるを完了にする').tap();
  await button('閉じる（Esc）').tap();
  assert.equal(await page.locator('.step-progress').innerText(), '1/2');
  await button('VCに応募するのサブタスクを展開').tap();
  await swipe('候補を調べる');
  await button('エージェント').tap();
  assert.deepEqual(await titles(), ['候補を調べる']);
  assert.equal(await page.evaluate(() => draftActions.length), 1);
  assert.equal(await page.evaluate(() => draftActions[0].command.autoPlan), true);
  await page.evaluate(() => {
    const run = JSON.parse(localStorage.drafts)[0];
    window.updateDrafts([{ ...run, state: 'question', headline: 'どの地域？' }]);
  });
  await button('自分').tap();
  await page.getByText('応募先を決める', { exact: true }).waitFor({ state: 'hidden' });
  assert.deepEqual(await titles(), ['候補を調べる']);
  await page.getByText('どの地域？').waitFor();
  await page.evaluate(() => window.updateDrafts([]));
  await page.locator('.todo-check').tap();
  await page.waitForFunction(() => document.querySelectorAll('.todo-title').length === 1);
  assert.deepEqual(await titles(), ['VCに応募する']);
  await button('完了にする').tap();
  assert.ok(await page.evaluate(id => store.getState().items[id].done, parent));
  await page.locator('.todo-title').waitFor({ state: 'detached' });
  await page.evaluate(() => {
    const data = [
      { id: 'plan', text: '海外VCに応募する', collapsed: true, assignedDate: '2020-01-01' },
      { id: 'a', text: '現地調査', stepOwner: 'ai' },
      { id: 'b', text: '選択', stepOwner: 'human' },
      { id: 'c', text: '英文を書く', stepOwner: 'ai' },
      { id: 'd', text: '送信', stepOwner: 'human' },
      { id: 'e', text: 'ピッチの改善', stepOwner: 'ai' },
    ];
    store.mergeRemote(data.map((item, order) => ({ itemId: item.id, updatedAt: 1, payload: JSON.stringify({
      ...item, type: 'task', done: false, parentId: order ? 'plan' : null, order, createdAt: 1, updatedAt: 1,
    }) })));
    window.updateDrafts([
      { taskId: 'plan', state: 'result', planApplied: true, hasPlan: true, headline: 'ブレイクダウン' },
      { taskId: 'a', state: 'running', headline: '調査中' },
      { taskId: 'e', state: 'question', headline: '紹介先は？' },
    ]);
  });
  await page.getByText('紹介先は？').waitFor();
  assert.deepEqual(await titles(), ['ピッチの改善']);
  await page.evaluate(() => {
    const runs = JSON.parse(localStorage.drafts);
    window.updateDrafts([runs[0], { taskId: 'a', state: 'result', acceptedAt: 3, canShare: true, headline: '候補' }, runs[2]]);
    store.toggleDone('a');
  });
  assert.deepEqual(await titles(), ['ピッチの改善', '選択']);
  await swipe('選択');
  await panel.waitFor();
  assert.equal(await page.evaluate(() => draftActions.length), 1);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await button('ぜんぶ').tap();
  await button('海外VCに応募するのサブタスクを展開').tap();
  assert.equal(await page.getByText('AIに依頼する', { exact: true }).count(), 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: '/private/tmp/terminal-subtasks.png' });
  await button('海外VCに応募するのサブタスクを収納').tap();
  await page.evaluate(() => {
    store.toggleDone('a');
    const { items } = store.getState();
    const job = (id, state) => ({ taskId: id, taskVersion: items[id].updatedAt,
      botId: 'orca', botName: 'OrcaBot', state, attempt: 1, answers: [], headline: '' });
    window.updateDrafts([
      { ...job('plan', 'result'), planApplied: true, autoPlan: true, hasPlan: true },
      job('a', 'running'),
    ]);
  });
  await page.getByText('作業中 · 現地調査').waitFor();
  await button('自分').tap();
  assert.deepEqual(await titles(), []);
  await button('エージェント').tap();
  assert.deepEqual(await titles(), ['現地調査']);
  await page.evaluate(() => {
    const [plan, job] = JSON.parse(localStorage.drafts);
    window.updateDrafts([plan, { ...job, state: 'question', headline: 'どの国を調べる？' }]);
  });
  await button('ぜんぶ').tap();
  await page.getByText('回答待ち · どの国を調べる？').tap();
  await page.getByRole('dialog', { name: '質問に回答' }).getByRole('button', { name: '閉じる' }).tap();
  await button('自分').tap();
  assert.deepEqual(await titles(), ['現地調査']);
  await page.getByText('どの国を調べる？').tap();
  await page.getByRole('textbox', { name: '回答' }).fill('米国');
  await button('回答して続ける').tap();
  assert.deepEqual(await page.evaluate(() => draftActions.at(-1).command), { kind: 'answer', text: '米国' });
  await page.evaluate(() => {
    const [plan, job] = JSON.parse(localStorage.drafts);
    window.updateDrafts([plan, { ...job, state: 'result', draft: 'VCリスト', headline: '候補一覧' }]);
  });
  await page.getByText('候補一覧').waitFor();
  assert.deepEqual(await titles(), ['現地調査', '選択']);
  await button('ぜんぶ').tap();
  await page.getByText('自分 · 選択').waitFor();
  await button('海外VCに応募するのサブタスクを展開').tap();
  assert.equal(await page.getByText('AI · 前の作業待ち', { exact: true }).count(), 2);
  await page.getByText('海外VCに応募する', { exact: true }).tap();
  assert.deepEqual(await inspect.locator('.step-name small').allTextContents(), ['AI', '自分', 'AI', '自分', 'AI']);
  assert.ok(await inspect.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.screenshot({ path: '/private/tmp/terminal-auto-steps.png' });
  assert.deepEqual(errors, []);
  console.log('Passed mobile subtask editing, protected completion, progress, swiping, ordered plan, explicit sharing and tab ownership.');
} finally { await browser.close(); }
