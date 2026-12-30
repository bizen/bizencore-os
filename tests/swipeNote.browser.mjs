import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  for (const width of [390, 320]) {
    const en = width === 320;
    const page = await browser.newPage({ locale: en ? 'en-US' : 'ja-JP', viewport: { width, height: 680 },
      hasTouch: true, isMobile: true, reducedMotion: en ? 'reduce' : 'no-preference' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url() === 'https://todo.test/'
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    await page.addInitScript(() => {
      localStorage.setItem('terminal.swipeBot.v1.alice', 'orca');
      localStorage.setItem('drafts', '[]');
      window.pulses = [];
      navigator.vibrate = value => window.pulses.push(value);
    });
    await page.goto('https://todo.test/');
    await page.locator('.todo-composer').waitFor();
    const id = await page.evaluate(() => store.insertAfter(null, { text: 'VCに応募する', note: '既存メモ' }));
    const row = page.locator('[data-row-id="' + id + '"]');
    await row.waitFor();
    const actions = () => page.evaluate(() => window.draftActions);
    const panel = page.getByRole('dialog', { name: 'Agent', exact: true });
    const note = panel.getByRole('textbox', { name: en ? 'Request note' : '今回の依頼メモ' });
    const send = panel.getByRole('button', { name: en ? 'Send to OrcaBot' : 'OrcaBotに依頼' });
    const cdp = await page.context().newCDPSession(page);
    const drag = async (distances, end = 'touchEnd') => {
      const rect = await row.boundingBox();
      const start = rect.x + (distances[0] < 0 ? rect.width - 56 : 56);
      const touch = (type, dx) => cdp.send('Input.dispatchTouchEvent', { type,
        touchPoints: dx === undefined ? [] : [{ x: start + dx, y: rect.y + 28 }] });
      await touch('touchStart', 0);
      for (const d of distances) await touch('touchMove', d);
      if (distances.at(-1) > rect.width / 2) {
        const front = await row.locator('.todo-front').boundingBox();
        const trash = await row.locator('.todo-delete').boundingBox();
        assert.ok(trash.x >= front.x, 'deep right swipe never exposes the delete panel');
      }
      await touch(end);
    };
    const check = row.locator('.todo-check');
    await check.tap();
    assert.equal(await check.getAttribute('aria-pressed'), 'true');
    await check.tap();
    assert.equal(await check.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.evaluate(() => pulses.length), en ? 0 : 1);
    await page.evaluate(() => { window.pulses = []; });
    await drag([-16, -50, -66]);
    assert.equal(await page.evaluate(() => pulses.length), 0);
    await drag([-16, -50, -86, -100], 'touchCancel');
    assert.equal(await page.evaluate(() => pulses.length), en ? 0 : 1);
    assert.equal(await row.count(), 1);
    const deep = [16, 50, 90, 132, 170, 202];
    await drag(deep, 'touchCancel');
    await drag([...deep, 120, 32]);
    assert.equal(await panel.count(), 0);
    assert.deepEqual(await actions(), []);
    await page.evaluate(() => { window.pulses = []; });
    await drag([...deep, 191]);
    await note.waitFor();
    assert.ok(await note.evaluate(el => document.activeElement === el));
    assert.equal(await page.evaluate(() => pulses.length), en ? 0 : 2);
    assert.deepEqual(await actions(), []);
    await note.fill('   ');
    assert.ok(await send.isDisabled());
    await note.fill('海外VC限定で、過去の採択企業も調べて');
    await panel.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(a => a.finished)));
    await page.screenshot({ path: '/private/tmp/terminal-swipe-note-' + width + '.png' });
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await panel.getByRole('button', { name: en ? 'Close' : '閉じる' }).tap();
    await panel.waitFor({ state: 'detached' });
    assert.deepEqual(await actions(), []);
    await row.locator('.todo-title').tap();
    await page.getByRole('button', { name: en ? 'Ask a bot' : 'Botに依頼', exact: true }).tap();
    await panel.getByRole('button', { name: en ? 'Add a note' : 'メモを添える' }).tap();
    await note.waitFor();
    assert.equal(await note.inputValue(), '');
    assert.ok(await note.evaluate(el => document.activeElement === el));
    await note.fill('  海外VC限定で  ');
    await page.evaluate(() => { window.submitError = true; });
    await send.tap();
    await panel.getByRole('alert').waitFor();
    assert.equal(await note.inputValue(), '  海外VC限定で  ');
    await page.evaluate(() => { window.submitError = false; });
    await send.tap();
    await panel.waitFor({ state: 'detached' });
    assert.equal((await actions()).length, 2);
    assert.deepEqual((await actions())[1].command, { kind: 'start', botId: 'orca', requestNote: '海外VC限定で', autoPlan: true });
    assert.equal(await page.evaluate(id => store.getState().items[id].note, id), '既存メモ');
    await drag(deep);
    await panel.waitFor();
    assert.equal(await note.count(), 0);
    await panel.locator('.agent-timeline summary').tap();
    await panel.getByText(/海外VC限定で/).waitFor();
    await panel.getByRole('button', { name: en ? 'Close' : '閉じる' }).tap();
    await panel.waitFor({ state: 'detached' });
    await page.evaluate(() => window.updateDrafts([]));
    await drag([...deep, 83, 78]);
    assert.equal((await actions()).length, 3);
    assert.deepEqual((await actions())[2].command, { kind: 'start', botId: 'orca', autoPlan: true });
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => window.updateDrafts(JSON.parse(localStorage.drafts).map(run => ({
      ...run, state: 'running', stalledAt: Date.now(),
    }))));
    await row.getByText(en ? 'No recent update' : '進捗の更新なし').tap();
    await panel.waitFor();
    assert.equal((await actions()).length, 3, 'opening a quiet request must not resubmit it');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Two-stage swipe, cancel, retry, history, note isolation, haptics and reduced motion passed.');
} finally { await browser.close(); }
