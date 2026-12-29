import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
const errors = [];
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(4000);
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('https://todo.test/');
  await page.locator('.todo-composer').waitFor();
  await page.evaluate(() => {
    const titles = ['旅程を決める', '東京駅から金沢までの切符を手配する', '打ち合わせの議事録を共有', '撮影の準備', 'カメラを充電する', '参考資料をまとめる'];
    store.mergeRemote(Array.from({ length: 250 }, (_, order) => {
      const id = 'demo' + order;
      return { itemId: id, updatedAt: 1, payload: JSON.stringify({ id, order, type: 'task', done: false,
        parentId: order === 4 ? 'demo3' : null, text: titles[order] ?? '確認事項 ' + order,
        note: order === 0 ? '10月の連休 · 2泊3日' : order === 2 ? '金曜日まで' : undefined,
        locked: order === 5, createdAt: 1, updatedAt: 1 }) };
    }));
  });
  const all = page.getByRole('navigation', { name: 'タスクの表示' }).getByRole('button', { name: 'ぜんぶ' });
  await all.tap();
  const check = page.locator('[data-row-id="demo0"] .todo-check');
  await check.waitFor();
  assert.equal(await page.locator('.todo-row').count(), 250);
  const times = await page.evaluate(async () => {
    const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const values = [];
    const button = document.querySelector('[data-row-id="demo0"] .todo-check');
    for (let n = 0; n < 12; n++) {
      await frames();
      const start = performance.now();
      button.click();
      await frames();
      if (button.getAttribute('aria-pressed') !== String(n % 2 === 0)) throw new Error('Toggle did not render');
      if (n > 1) values.push(performance.now() - start);
    }
    return values.sort((a, b) => a - b);
  });
  console.log('250 tasks, click to second animation frame, ms', times, 'errors', errors);
  assert.deepEqual(errors, []);
  assert.ok((times[4] + times[5]) / 2 < 100, '250 rows must still respond within 100ms at median');
  const button = name => page.getByRole('button', { name, exact: true });
  const select = n => page.locator('[data-row-id="demo' + n + '"] .todo-select');
  const batch = async () => {
    await page.locator('.todo-options > summary').tap();
    await button('一括編集').tap();
    await button('終了').waitFor();
    assert.equal(await page.locator('.tasks-toolbar,.tasks-layout,.mascot,.task-scroll-rail').count(), 0);
  };
  const settle = () => page.waitForFunction(() => document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity));
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-list-quality.png' });
  const composer = page.locator('.todo-composer');
  for (const position of ['top', 'middle', 'end']) {
    await page.evaluate(pos => scrollTo(0, pos === 'top' ? 0 : pos === 'middle' ? 950 : document.body.scrollHeight), position);
    await settle();
    const geometry = await composer.evaluate(node => {
      const shape = getComputedStyle(node, '::after');
      const dock = document.querySelector('.todo-views').getBoundingClientRect();
      const gap = dock.top - node.getBoundingClientRect().bottom + parseFloat(shape.bottom);
      return [shape.borderBottomLeftRadius, shape.borderBottomRightRadius, Math.round(gap), getComputedStyle(node, '::before').content];
    });
    assert.deepEqual(geometry, ['26px', '26px', 12, 'none']);
    await page.screenshot({ path: '/private/tmp/terminal-compose-' + position + '.png' });
  }
  await page.evaluate(() => scrollTo(0, 0));
  const detail = page.getByRole('dialog', { name: 'タスクの詳細' });
  const task = page.locator('[data-row-id="demo1"] .todo-text');
  await task.tap();
  await detail.waitFor();
  await settle();
  assert.equal(await detail.getByRole('textbox').count(), 2);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BUTTON', 'opening a task must not summon the keyboard');
  await page.screenshot({ path: '/private/tmp/terminal-intent-quality.png' });
  await detail.getByRole('button', { name: '今日', exact: true }).tap();
  await detail.getByRole('button', { name: '期限', exact: true }).tap();
  await detail.getByLabel('期限の日付').fill('2027-01-12');
  await detail.getByRole('button', { name: /ゴール/ }).tap();
  await detail.getByLabel('ゴール').fill('希望日に2枚予約');
  await detail.getByRole('button', { name: /参考資料/ }).tap();
  await detail.getByLabel('資料を添える').fill('日程の候補を確認');
  await button('資料を追加').tap();
  await detail.locator('.intent-tools summary').first().tap();
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 650 });
    await settle();
    assert.ok(await detail.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'all fields fit the detail sheet');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button('閉じる（Esc）').tap();
  await task.tap();
  assert.equal(await detail.getByLabel('ゴール').inputValue(), '希望日に2枚予約');
  await detail.getByRole('button', { name: /参考資料/ }).tap();
  assert.equal(await detail.locator('.context-item').count(), 1);
  await button('Botに依頼').tap();
  const agent = page.getByRole('dialog', { name: 'Agent', exact: true });
  await agent.waitFor();
  assert.equal(await page.evaluate(() => window.draftActions.length), 0);
  await page.keyboard.press('Escape');
  await agent.waitFor({ state: 'detached' });
  await task.tap();
  await settle();
  const head = await detail.locator('.inspector-head').boundingBox();
  const drag = async distance => {
    await page.mouse.move(head.x + 80, head.y + 10);
    await page.mouse.down();
    await page.mouse.move(head.x + 80, head.y + 10 + distance, { steps: 8 });
    await page.mouse.up();
    await settle();
  };
  await drag(36);
  assert.ok(await detail.isVisible());
  await drag(140);
  await detail.waitFor({ state: 'detached' });
  await batch();
  await select(0).tap();
  await select(2).tap();
  assert.ok(await select(5).isEnabled());
  await page.getByText('2件を選択').waitFor();
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-batch-quality.png' });
  for (const width of [320, 375, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 640 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await page.locator('.batch-header button,.batch-bar button,.todo-select').evaluateAll(els =>
      els.filter(el => el.offsetHeight < 44 || el.offsetWidth < 44).map(el => el.textContent)), []);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button('今日に追加').tap();
  await button('元に戻す').waitFor();
  const item = n => page.evaluate(n => store.getState().items['demo' + n], n);
  assert.ok((await item(0)).assignedDate);
  assert.ok((await item(2)).assignedDate);
  assert.ok((await item(1)).assignedDate, 'existing schedule is preserved');
  await button('元に戻す').tap();
  assert.ok(!(await item(2)).assignedDate);
  await batch();
  await select(3).tap();
  await button('削除').tap();
  await page.getByText(/子タスク1件/).waitFor();
  await button('キャンセル').tap();
  assert.ok(!(await item(3)).deletedAt);
  await button('削除').tap();
  await button('2件を削除').tap();
  assert.ok((await item(3)).deletedAt && (await item(4)).deletedAt);
  await button('元に戻す').tap();
  assert.ok(!(await item(4)).deletedAt);
  await batch();
  await button('すべて選択').tap();
  await page.getByText('250件を選択').waitFor();
  await button('選択解除').tap();
  await select(0).tap();
  await select(1).tap();
  await button('完了').tap();
  assert.ok((await item(0)).done && (await item(1)).done && !(await item(2)).done);
  await button('元に戻す').tap();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await batch();
  await select(1).tap();
  assert.equal(await page.locator('.todo').evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  await page.keyboard.press('Escape');
  await check.waitFor();
  await page.evaluate(() => {
    window.setDot({ id: 'dot', name: 'ChatGPT Dots', viaMcp: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.setupPrompt = text; } } });
  });
  await task.tap();
  await button('Botに依頼').tap();
  await button('依頼を保存して設定へ').tap();
  await agent.getByText(/この依頼と設定中/).waitFor();
  await page.screenshot({ path: '/private/tmp/terminal-dot-setup.png' });
  await button('自動受取を設定してコピー').tap();
  await agent.getByText(/未送信の1件/).waitFor();
  const first = await page.evaluate(() => JSON.parse(localStorage.drafts)[0]);
  assert.deepEqual(await page.evaluate(() => window.dotAutoArgs.includeRequestIds), [first.requestId]);
  assert.match(await page.evaluate(() => window.setupPrompt), /terminal.job.queued/);
  await page.keyboard.press('Escape');
  await agent.waitFor({ state: 'detached' });
  const touch = await page.context().newCDPSession(page);
  const swipe = async (n, left = false) => {
    const row = page.locator('[data-row-id="demo' + n + '"] .todo-text');
    await row.scrollIntoViewIfNeeded();
    const box = await row.boundingBox();
    for (let i = 0; i <= 7; i++) {
      await touch.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: box.x + (left ? box.width - 16 - 20 * i : 12 + 20 * i), y: box.y + 19 }] });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return row;
  };
  const pending = await swipe(2);
  await pending.getByText('設定後に自動送信').waitFor();
  assert.equal(await agent.count(), 0);
  await page.evaluate(() => {
    window.setDot({ ...window.dot, autoPendingUntil: undefined, autoRequestIds: undefined, autoUntil: Date.now() + 86400000 });
    window.updateDrafts(JSON.parse(localStorage.drafts).map(run => ({ ...run, delivery: 'sent' })));
    window.setupPrompt = null;
  });
  await task.getByText('通知済み・受取待ち').waitFor();
  const sent = await swipe(5);
  await sent.getByText('通知中', { exact: true }).waitFor();
  assert.equal(await agent.count(), 0);
  assert.equal(await page.evaluate(() => window.setupPrompt), null);
  assert.deepEqual(await page.evaluate(() => window.draftActions.map(a => [a.taskId, a.command.botId])),
    [['demo1', 'dot'], ['demo2', 'dot'], ['demo5', 'dot']]);
  await swipe(5, true);
  await page.getByText(/Botに依頼中のタスク/).waitFor();
  await button('キャンセル').tap();
  assert.ok(!(await item(5)).deletedAt);
  await button('撮影の準備のサブタスクを収納').tap();
  await swipe(3, true);
  await page.getByText(/子タスク1件/).waitFor();
  await button('キャンセル').tap();
  assert.ok(!(await item(3)).deletedAt && !(await item(4)).deletedAt);
  await swipe(3, true);
  await button('2件を削除').tap();
  assert.ok((await item(3)).deletedAt && (await item(4)).deletedAt);
  await button('元に戻す').tap();
  assert.ok((await item(3)).collapsed && !(await item(4)).deletedAt);
  await swipe(0, true);
  await button('元に戻す').waitFor();
  assert.equal(await page.locator('.todo').evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  await button('元に戻す').tap();
  await swipe(5);
  await agent.waitFor();
  assert.equal(await page.evaluate(() => window.draftActions.length), 3);
  await page.keyboard.press('Escape');
  await page.reload();
  await all.tap();
  await page.evaluate(() => window.setDot({ id: 'dot', name: 'ChatGPT Dots', viaMcp: true, autoUntil: Date.now() + 86400000 }));
  await check.waitFor();
  const reloaded = await swipe(0);
  await reloaded.getByText('通知中', { exact: true }).waitFor();
  assert.equal(await agent.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.draftActions.map(a => a.command.botId)), ['dot']);
  // Each deletion is a separate undo, even after another edit.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Screenshot and animation time must not count against the six-second undo window.
  const now = Date.now();
  await page.clock.install({ time: new Date(now) });
  await page.clock.pauseAt(new Date(now + 1000));
  const stack = page.getByRole('region', { name: '削除の取り消し' });
  const undo = n => stack.getByRole('button', { name: '元に戻す', description: new RegExp('確認事項 ' + n + ' ') });
  await page.evaluate(() => scrollTo(0, 360));
  for (const n of [6, 7, 8]) await swipe(n, true);
  await undo(8).waitFor();
  const settleStack = () => stack.evaluate(el => Promise.all(el.getAnimations({ subtree: true })
    .filter(a => a.effect.getTiming().duration < 1000).map(a => a.finished.catch(() => {}))));
  await settleStack();
  const position = async n => (await undo(n).boundingBox()).y;
  const thumbY = await position(8);
  const checkStack = async () => {
    const rect = await stack.boundingBox();
    const composerBox = await composer.boundingBox();
    const dock = await page.locator('.todo-views').boundingBox();
    assert.ok(composerBox.y + composerBox.height <= rect.y && rect.y + rect.height <= dock.y);
  };
  await checkStack();
  assert.equal(await stack.getByRole('button', { name: '元に戻す' }).count(), 1);
  assert.ok((await stack.boundingBox()).height < 100, 'older cards peek out behind the newest task');
  await page.screenshot({ path: '/private/tmp/terminal-delete-front.png' });
  await stack.getByRole('button', { name: 'ほか2件' }).tap();
  await settleStack();
  await checkStack();
  assert.ok(await position(8) > await position(7) && await position(7) > await position(6));
  await page.screenshot({ path: '/private/tmp/terminal-delete-stack.png' });
  await page.evaluate(() => store.setText('demo12', '打ち合わせは火曜'));
  await undo(7).tap();
  await settleStack();
  assert.ok((await item(6)).deletedAt && !(await item(7)).deletedAt && (await item(8)).deletedAt);
  assert.equal((await item(12)).text, '打ち合わせは火曜');
  await stack.getByRole('button', { name: '閉じる' }).tap();
  await settleStack();
  const frontY = await position(8);
  assert.ok(Math.abs(frontY - thumbY) < 1);
  await page.clock.fastForward(2500);
  await undo(8).tap();
  await settleStack();
  assert.ok(Math.abs(await position(6) - frontY) < 1, 'previous card moves into the same thumb position');
  await page.clock.fastForward(3800);
  await undo(6).tap();
  assert.ok(!(await item(6)).deletedAt, 'promoted card gets a fresh undo window');
  await page.clock.fastForward(300);
  await stack.waitFor({ state: 'detached' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await swipe(6, true);
  await page.clock.fastForward(2000);
  await swipe(7, true);
  await page.clock.fastForward(4200);
  await undo(6).waitFor({ state: 'detached' });
  await undo(7).tap();
  assert.ok((await item(6)).deletedAt && !(await item(7)).deletedAt);
  await page.locator('[data-row-id="demo8"] .todo-text').tap();
  await detail.locator('summary').filter({ hasText: 'その他' }).tap();
  await button('タスクを削除').tap();
  await button('削除する').tap();
  assert.ok((await item(8)).deletedAt);
  await undo(8).tap();
  assert.equal((await item(8)).deletedAt, undefined);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => scrollTo(0, 360));
  for (const n of [7, 8, 9, 10]) await swipe(n, true);
  assert.equal(await stack.getByRole('button', { name: '元に戻す' }).count(), 1);
  await stack.getByRole('button', { name: 'ほか3件' }).tap();
  assert.deepEqual(await stack.evaluate(el => [el.scrollHeight > el.clientHeight, el.scrollWidth <= el.clientWidth]), [true, true]);
  await undo(7).tap();
  assert.ok(!(await item(7)).deletedAt && (await item(10)).deletedAt);
  await page.clock.fastForward(6100);
  await stack.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Passed task details, gesture dismissal, 250 rows, bulk actions, independent undo, timer renewal, 5 widths, reduced motion, one-swipe Dot delivery and zero page errors.');
} finally { await browser.close(); }
