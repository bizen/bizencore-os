import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  for (const en of [false, true]) {
    const t = (ja, english) => en ? english : ja;
    const page = await browser.newPage({ locale: t('ja-JP', 'en-US'), viewport: { width: en ? 320 : 390, height: 844 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(4000);
    await page.route('**/*', route => route.request().url() === 'https://todo.test/'
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    await page.goto('https://todo.test/');
    const btn = name => page.getByRole('button', { name, exact: true });
    const open = btn(t('リストを選択', 'Choose list'));
    const picker = page.getByRole('dialog', { name: t('リスト', 'Lists'), exact: true });
    const back = btn(t('一覧に戻る', 'Back to all tasks'));
    const funding = t('資金調達', 'Fundraising');
    const ask = btn(t('未分類をBotに相談', 'Ask a bot to sort'));
    const titles = () => page.locator('.todo-title').allTextContents();
    await open.waitFor();
    const ids = await page.evaluate(() => {
      window.updateDrafts([]);
      const add = (text, note) => window.store.insertAfter(null, { text, note });
      const a = add('Antifundに応募する');
      const child = window.store.insertAfter(a, { asChild: true, text: 'Draft email' });
      const b = add('Sequoiaの担当者を調べる');
      const c = add('明日の件', 'private memo');
      add('Schedule call');
      return { a, b, c, child };
    });
    const original = await titles();
    await open.tap();
    await btn(funding).tap();
    assert.deepEqual(await titles(), original.slice(0, 3));
    const input = page.getByRole('textbox', { name: t('新しいタスク', 'New task'), exact: true });
    await input.fill('Send deck');
    await input.press('Enter');
    await input.press('Escape');
    assert.equal((await titles()).at(-1), 'Send deck');
    await back.tap();
    assert.deepEqual(await titles(), [...original, 'Send deck']);
    await open.tap();
    await ask.tap();
    await picker.getByRole('combobox').selectOption('orca');
    await picker.getByRole('checkbox', { name: 'Schedule call' }).uncheck();
    assert.deepEqual(await page.evaluate(() => window.classifications), []);
    assert.ok(await picker.evaluate(el => el.scrollWidth === el.clientWidth));
    if (process.env.LIST_SCREENSHOT) await page.screenshot({ path: '/tmp/picker-' + en + '.png' });
    await btn(t('1件の分類を依頼', 'Send 1 to sort')).tap();
    await btn(t('キャンセル', 'Cancel')).tap();
    assert.deepEqual(await page.evaluate(() => window.classifications), [{
      expectedUserId: 'alice', botId: 'orca', titles: ['明日の件'], taskIds: [ids.c],
      lists: [{ id: 'smart:funding', name: funding }], ...(en ? { language: 'en' } : {}),
    }]);
    await picker.getByRole('textbox').fill('Writing');
    await picker.getByRole('textbox').press('Enter');
    await back.tap();
    await page.locator('.todo-text').filter({ hasText: 'Antifund' }).tap();
    const details = page.getByRole('dialog', { name: t('タスクの詳細', 'Task details') });
    await details.locator('.intent-list summary').tap();
    const choice = details.getByRole('combobox', { name: t('リストの指定', 'List assignment') });
    await choice.selectOption('smart:none');
    assert.equal(await choice.inputValue(), 'smart:none');
    await choice.selectOption('');
    assert.ok((await details.locator('.intent-list summary').innerText()).includes(funding));
    await choice.selectOption({ label: 'Writing' });
    assert.ok(await details.evaluate(el => el.scrollWidth === el.clientWidth));
    if (process.env.LIST_SCREENSHOT) await page.screenshot({ path: '/tmp/list-details-' + en + '.png' });
    await page.keyboard.press('Escape');
    await open.tap();
    await btn('Writing').tap();
    assert.deepEqual(await titles(), original.slice(0, 2));
    await back.tap();
    await page.evaluate(({ a, b, child }) => {
      const items = window.store.getState().items;
      if (items[a].parentId || items[child].parentId !== a) throw Error('Task moved');
      window.store.toggleDone(b);
      window.store.toggleDone(Object.values(items).find(item => item.text === 'Send deck').id);
    }, ids);
    await open.tap();
    assert.equal(await btn(funding).count(), 0);
    assert.equal(await btn('Writing').count(), 1);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Passed mobile personal lists in Japanese and English, inheritance, overrides, retirement, consent and payload.');
} finally {
  await browser.close();
}
