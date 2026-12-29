import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'en-GB', viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('https://todo.test/');
  const button = name => page.getByRole('button', { name, exact: true });
  const language = async lang => {
    await page.locator(`html[lang="${lang}"] .todo-composer:visible`).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const settings = async en => {
    await page.locator('summary[aria-label]').filter({ has: page.locator('.lucide-ellipsis') }).tap();
    await button(en ? 'Settings' : '設定').tap();
    await button(en ? 'General' : '一般').tap();
    return page.getByRole('combobox', { name: en ? 'Language' : '言語', exact: true });
  };
  const change = async (select, value) => {
    await Promise.all([page.waitForEvent('load'), select.selectOption(value)]);
  };
  await language('en');
  const tabs = page.getByRole('navigation', { name: 'Task views' });
  assert.deepEqual(await tabs.locator('button').evaluateAll(buttons => buttons.map(b => b.ariaLabel)), ['All', 'Agents', 'Me']);
  assert.equal(await button('All').getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => window.updateDrafts([]));
  const title = 'VCに応募する';
  const input = page.getByRole('textbox', { name: 'New task', exact: true });
  await input.fill(title);
  await input.press('Enter');
  const task = page.locator('.todo-text').filter({ hasText: title });
  await task.waitFor();
  await input.fill('Unsent');
  const select = await settings(true);
  page.once('dialog', dialog => dialog.dismiss());
  await select.selectOption('ja');
  assert.equal(await input.inputValue(), 'Unsent');
  assert.equal(await select.inputValue(), 'system');
  assert.ok(await page.locator('.settings-content').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: '/tmp/terminal-language.png' });
  page.once('dialog', dialog => dialog.accept());
  await change(select, 'ja');
  await language('ja');
  await page.reload();
  assert.equal(await button('ぜんぶ').getAttribute('aria-pressed'), 'true');
  await task.waitFor();
  await change(await settings(false), 'en');
  await language('en');
  await page.setViewportSize({ width: 390, height: 844 });
  const english = await settings(true);
  assert.equal(await english.inputValue(), 'en');
  await change(english, 'system');
  await language('en');
  assert.equal(await page.evaluate(() => localStorage.getItem('terminal.language.v1')), null);
  await button('All').tap();
  await task.tap();
  await button('Ask a bot').tap();
  await button('OrcaBot').tap();
  await page.getByText(/can create subtasks/).waitFor();
  await button('Send to OrcaBot').tap();
  assert.equal(await page.evaluate(() => window.draftActions[0].command.autoPlan), true);
  assert.equal(await page.evaluate(() => window.draftActions[0].language), 'en');
  await page.evaluate(() => window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0],
    state: 'result', hasPlan: true, headline: 'Application plan', draft: 'Check deadlines first.', steps: [
      { text: 'Research investors', owner: 'ai', ready: true },
      { text: 'Choose a firm', owner: 'human', ready: false },
    ] }]));
  await task.tap();
  const review = page.getByRole('dialog', { name: 'Review breakdown' });
  await review.waitFor();
  assert.ok(await review.locator('.plan-review').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: '/tmp/terminal-language-plan.png' });
  assert.deepEqual(errors, []);
  console.log('Passed device language, manual overrides, reload, saved text and English breakdown.');
} finally {
  await browser.close();
}
