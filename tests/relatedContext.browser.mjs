import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  for (const en of [true, false]) {
    const t = (ja, english) => en ? english : ja;
    const page = await browser.newPage({ locale: t('ja-JP', 'en-US'), viewport: { width: en ? 320 : 390, height: 765 },
      hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url() === 'https://todo.test/'
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    await page.goto('https://todo.test/');
    await page.locator('.todo-composer').waitFor();
    const ref = await page.evaluate(() => {
      const taskId = window.store.insertAfter(null, { text: 'Antifund', note: 'private' });
      const version = window.store.getState().items[taskId].updatedAt;
      const ref = { taskId, attempt: 1, version, listId: 'smart:funding' };
      window.handoffOptions = [{ ...ref, title: 'Antifund', headline: 'Requirements', hasResult: true, answerCount: 1 }];
      window.updateDrafts([{ taskId, attempt: 1, state: 'result', acceptedAt: Date.now(), taskVersion: version,
        botName: 'OrcaBot', botId: 'orca', headline: 'Requirements', draft: 'A full draft', requestNote: 'secret',
        answers: [{ question: 'When?', answer: 'Friday' }], resources: [{ title: 'Source', url: 'https://example.org' }] }]);
      window.store.insertAfter(null, { text: 'Sequoia' });
      return ref;
    });
    await page.getByText('Sequoia', { exact: true }).tap();
    await page.getByRole('button', { name: t('Botに依頼', 'Ask a bot'), exact: true }).tap();
    const panel = page.locator('.agent-draft:visible');
    const check = panel.locator('.plan-handoffs input');
    assert.ok(!await check.isChecked());
    await panel.locator('.shared-result summary').tap();
    await panel.getByText('A full draft').waitFor();
    const preview = await panel.locator('.shared-result').innerText();
    assert.match(preview, /Friday/);
    assert.match(preview, /example.org/);
    assert.doesNotMatch(preview, /secret|private/);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await check.check();
    await panel.getByRole('button', { name: 'OrcaBot', exact: true }).tap();
    assert.ok(!await check.isChecked());
    await check.check();
    assert.deepEqual(await page.evaluate(() => window.draftActions), []);
    await panel.getByRole('button', { name: t('OrcaBotに依頼', 'Send to OrcaBot'), exact: true }).tap();
    assert.deepEqual(await page.evaluate(() => window.draftActions[0].command.handoffs), [ref]);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Passed private list context preview, explicit selection and bot switching.');
} finally {
  await browser.close();
}
