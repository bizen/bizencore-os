import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';
import { enterTaskEditing } from './taskEditing.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.addInitScript(() => {
    const key = 'chrct.tasks.v2';
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify([
      { id: 'parent', text: '読書リスト', collapsed: true },
      { id: 'child', text: '本を一冊読む', parentId: 'parent' },
    ].map(item => ({ type: 'task', order: 0, done: false, locked: true, createdAt: 1, updatedAt: 1, ...item }))));
  });
  await page.goto('https://todo.test/');
  const parent = page.locator('[data-row-id="parent"]');
  const child = page.locator('[data-row-id="child"]');
  const expand = parent.getByRole('button', { name: '読書リストのサブタスクを展開' });
  await expand.waitFor();
  assert.equal(await child.count(), 0);
  const target = await expand.boundingBox();
  assert.ok(target.width >= 44 && target.height >= 44);
  await expand.tap();
  await child.waitFor();
  await parent.getByRole('button', { name: '残りのサブタスクを確認' }).waitFor();
  assert.equal(await child.locator('.todo-check').getAttribute('aria-pressed'), 'false');
  await child.locator('.todo-text').tap();
  const panel = page.getByRole('dialog', { name: 'タスクの詳細' });
  await panel.getByText('その他', { exact: true }).tap();
  assert.equal(await panel.getByRole('switch', { name: 'タスクロック' }).count(), 0);
  assert.ok(await panel.getByRole('button', { name: 'タスクを削除' }).isEnabled());
  assert.ok(await panel.getByRole('button', { name: 'Botに依頼' }).isEnabled());
  await panel.getByRole('button', { name: '閉じる（Esc）' }).tap();
  await enterTaskEditing(page);
  await child.locator('.row-title').fill('本を二冊読む');
  await child.locator('.check').click();
  await parent.locator('.check').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('chrct.tasks.v2')).every(task => task.done && !task.locked));
  await page.reload();
  await page.waitForFunction(() => window.store?.getState().items.child?.done);
  assert.equal(await page.evaluate(() => window.store.getState().items.child.text), '本を二冊読む');
  assert.deepEqual(errors, []);
  console.log('Passed: legacy tasks can expand, edit, delegate and complete independently of previous lock settings.');
} finally { await browser.close(); }
