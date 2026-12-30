import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  for (const en of [false, true]) {
    const t = (ja, english) => en ? english : ja;
    const page = await browser.newPage({ locale: t('ja-JP', 'en-US'), viewport: { width: en ? 320 : 390, height: 780 },
      hasTouch: true, isMobile: true, reducedMotion: en ? 'reduce' : 'no-preference' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url() === 'https://todo.test/'
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    await page.goto('https://todo.test/');
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const mine = button(t('自分', 'Me'));
    await mine.waitFor();
    const names = [t('打合せを調整', 'Arrange a meeting'), t('応募文案', 'Application draft')];
    const [q, r] = await page.evaluate(({ names, en }) => {
      const items = names.map(text => {
        const taskId = window.store.insertAfter(null, { text });
        return { taskId, taskVersion: window.store.getState().items[taskId].updatedAt,
          botId: 'orca', botName: 'OrcaBot', attempt: 1, answers: [] };
      });
      window.updateDrafts([
        { ...items[0], state: 'question', headline: en ? 'What time works?' : 'ご都合はいかがですか？', choices: ['10:00', '14:00'] },
        { ...items[1], state: 'result', headline: en ? 'Draft is ready' : '応募文案を作りました', draft: 'Full body' },
      ]);
      return items.map(item => item.taskId);
    }, { names, en });
    const row = id => page.locator(`[data-row-id="${id}"]`);
    const actions = id => row(id).locator('.me-actions');
    const reader = page.locator('.result-reader');
    const close = button(t('閉じる', 'Close'), reader);
    const set = (id, patch) => page.evaluate(([id, patch]) => {
      window.updateDrafts(JSON.parse(localStorage.drafts).map(run => run.taskId === id ? { ...run, ...patch } : run));
    }, [id, patch]);
    const submitted = () => page.evaluate(() => window.draftActions.map(action => [action.command, action.expectedAttempt]));
    assert.equal(await page.locator('.me-actions').count(), 0);
    await mine.tap();
    const input = actions(q).getByRole('textbox');
    const choice = button(t('「10:00」と回答', 'Send answer: 10:00'));
    await choice.waitFor();
    assert.equal(await actions(r).count(), 0, 'an unread result cannot be accepted from a headline');
    assert.deepEqual(await page.evaluate(() => window.receipts), []);
    await input.fill('午前中で');
    assert.ok(await choice.isDisabled(), 'a choice must not discard a typed response');
    await button(t('ぜんぶ', 'All')).tap();
    assert.equal(await page.locator('.me-actions').count(), 0);
    await mine.tap();
    await row(q).locator('.todo-result-preview').tap();
    assert.equal(await reader.getByRole('textbox').inputValue(), '午前中で');
    await reader.getByRole('textbox').fill('11:00');
    await close.tap();
    assert.equal(await input.inputValue(), '11:00');
    await set(q, { attempt: 2, headline: 'Which slot?' });
    await row(q).getByText('Which slot?').waitFor();
    assert.equal(await input.inputValue(), '');
    await row(r).locator('.todo-result-preview').tap();
    await reader.getByText('Full body').waitFor();
    await close.tap();
    const revise = button(t('修正', 'Revise'), actions(r));
    await revise.waitFor();
    assert.ok(await page.locator('.todo-list').evaluate(node => node.scrollWidth <= node.clientWidth));
    if (process.env.ME_SCREENSHOT) await page.screenshot({ path: '/tmp/terminal-me-' + en + '.png' });
    await revise.tap();
    await actions(r).getByRole('textbox').fill('Shorter');
    await row(r).locator('.todo-result-preview').tap();
    assert.equal(await reader.getByRole('textbox').inputValue(), 'Shorter');
    await close.tap();
    await button(t('修正を送信', 'Send changes'), actions(r)).tap();
    await row(r).waitFor({ state: 'detached' });
    assert.deepEqual(await submitted(), [[{ kind: 'revise', text: 'Shorter' }, 1]]);
    await choice.evaluate(node => { node.click(); node.click(); });
    await row(q).waitFor({ state: 'detached' });
    assert.deepEqual(await submitted(), [[{ kind: 'revise', text: 'Shorter' }, 1], [{ kind: 'answer', text: '10:00' }, 2]]);
    await set(q, { state: 'question', headline: 'Any notes?', choices: [] });
    await input.fill('Please confirm');
    await page.evaluate(() => { window.submitError = true; });
    const send = button(t('回答を送信', 'Send answer'), actions(q));
    await send.tap();
    await actions(q).getByRole('alert').waitFor();
    assert.equal(await input.inputValue(), 'Please confirm');
    await page.evaluate(() => { window.submitError = false; });
    await send.tap();
    await row(q).waitFor({ state: 'detached' });
    assert.deepEqual((await submitted()).at(-1), [{ kind: 'answer', text: 'Please confirm' }, 3]);
    await set(r, { state: 'result', headline: 'Revision', draft: 'Short text' });
    await row(r).locator('.todo-result-preview').tap();
    await reader.getByText('Short text').waitFor();
    await close.tap();
    await button(t('受け取って続ける', 'Accept and continue'), actions(r)).evaluate(node => { node.click(); node.click(); });
    assert.equal(await page.evaluate(() => window.receipts.filter(r => r.action === 'continue').length), 1);
    await actions(r).waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.receipts.at(-1).action), 'continue');
    assert.equal(await page.evaluate(id => window.store.getState().items[id].done, r), false);
    await set(q, { state: 'question', headline: 'Stale?', taskVersion: 0 });
    await row(q).getByText('Stale?').waitFor();
    assert.equal(await actions(q).count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Passed Me decisions in Japanese and English, draft recovery, stale versions, retry, one-tap replies and reviewed results.');
} finally { await browser.close(); }
