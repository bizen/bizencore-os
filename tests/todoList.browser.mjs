import { enterTaskEditing } from './taskEditing.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { StrictMode } from 'react';
    import { createRoot } from 'react-dom/client';
    import { MemoryRouter } from 'react-router-dom';
    import App from './src/App';
    import { applyTheme } from './src/lib/theme';
    import { taskStore } from './src/lib/taskStore';
    applyTheme('black');
    window.store = taskStore;
    createRoot(document.getElementById('root')).render(<StrictMode><MemoryRouter><App /></MemoryRouter></StrictMode>);
  ` },
  bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({
    VITE_CONVEX_URL: 'https://fixture.convex.cloud', VITE_CLERK_PUBLISHABLE_KEY: 'fixture',
  }) },
  plugins: [{ name: 'local-inbox', setup(builder) {
    builder.onResolve({ filter: /^(@clerk\/clerk-react|convex\/react)$/ }, args => ({ path: args.path, namespace: 'test' }));
    builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ resolveDir: process.cwd(), contents: `
      import { getFunctionName } from 'convex/server';
      import { useSyncExternalStore } from 'react';
      const subscribe = cb => {
        window.addEventListener('draftChanged', cb);
        return () => window.removeEventListener('draftChanged', cb);
      };
      const drafts = () => localStorage.getItem('drafts');
      window.updateDrafts = runs => {
        localStorage.setItem('drafts', JSON.stringify(runs));
        window.dispatchEvent(new Event('draftChanged'));
      };
      window.draftActions = [];
      const submit = async args => {
        window.draftActions.push(args);
        if (window.notSynced) { window.notSynced = false; return 'sync'; }
        const runs = JSON.parse(drafts()).filter(run => run.taskId !== args.taskId);
        window.updateDrafts([...runs, { botName: 'OrcaBot', botId: 'orca', taskId: args.taskId, taskVersion: args.taskVersion,
          state: args.command.kind === 'cancel' ? 'cancelled' : 'queued', attempt: args.expectedAttempt + 1, headline: '', answers: [] }]);
        return 'ok';
      };
      const mutate = async () => ({});
      mutate.withOptimisticUpdate = () => mutate;
      window.botActions = [];
      window.setDot = state => {
        window.dot = state;
        window.dispatchEvent(new Event('draftChanged'));
      };
      export const useMutation = ref => getFunctionName(ref) === 'agent:prepareDot' ? async args => {
        window.dotArgs = args;
        window.setDot({ id: 'dot', expiresAt: Date.now() + 600000 });
      } : getFunctionName(ref) === 'agent:setDotAuto' ? async args => {
        window.dotAutoArgs = args;
        window.setDot({ ...window.dot, autoUntil: undefined, autoPendingUntil: args.enabled ? Date.now() + 600000 : undefined });
      } : getFunctionName(ref) === 'agent:renotify' ? async args => {
        window.renotifyArgs = args;
        window.updateDrafts(JSON.parse(drafts()).map(run => run.taskId === args.taskId
          ? { ...run, delivery: 'pending', renotifyAt: Date.now() + 30000 } : run));
      } : getFunctionName(ref) === 'agent:disconnect' ? async () => window.setDot(null) : getFunctionName(ref) === 'agent:submit' ? submit : getFunctionName(ref).startsWith('grokBot:')
        ? async args => window.botActions.push([getFunctionName(ref), args]) : mutate;
      export const useAction = () => mutate;
      export const useAuth = () => ({ userId: 'alice', isSignedIn: true, isLoaded: true });
      export const useClerk = () => ({});
      export const useConvexAuth = () => ({ isAuthenticated: true, isLoading: false });
      export const SignedIn = ({ children }) => children, SignedOut = () => null;
      export const SignInButton = ({ children }) => children, UserButton = () => null;
      export function useQuery(query, args) {
        const data = useSyncExternalStore(subscribe, drafts);
        const dot = useSyncExternalStore(subscribe, () => window.dot);
        if (args === 'skip') return;
        switch (getFunctionName(query)) {
          case 'agent:list': return { dotPending: dot?.expiresAt ? dot : null,
            bots: data ? [dot ?? { id: 'dot', name: 'ChatGPT Dots' }, { id: 'orca', name: 'OrcaBot' }] : dot?.viaMcp ? [dot] : [], runs: JSON.parse(data || '[]') };
          case 'agent:detail': return JSON.parse(data).find(run => run.taskId === args.taskId);
          case 'accountDeletion:status': return { userId: 'alice', phase: 'active' };
          case 'grokBot:inbox': return {
            pending: [{ id: 'review-3', taskId: '3', status: 'review', headline: '署名と写真が必要です',
              text: '申請書の内容を確認してください', title: 'パスポートを更新する', label: '生活', createdAt: 100 },
              { id: 'second', taskId: '3', status: 'waiting', text: '次の確認事項', createdAt: 200 }],
            answered: [
              { id: 'older', taskId: '3', status: 'returned', wakeStatus: 'failed' },
              { id: 'sent', taskId: '4', status: 'answered', wakeStatus: 'accepted', text: '月曜' },
              { id: 'prior', taskId: '5', status: 'answered', wakeStatus: 'accepted' },
              { id: 'failed', taskId: '5', status: 'answered', wakeStatus: 'failed', text: '宿を再検索', createdAt: 1 },
            ], recentCompletions: [{ taskId: '0', headline: '土曜 19:30 · 6名' }],
          };
        }
      }
    ` }));
  } }],
});
const css = await readFile('src/index.css', 'utf8');
const html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style>
  <div id="root"></div><script>${outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.addInitScript(() => localStorage.setItem('bizencore.taskLayout', 'editor'));
  await page.goto('https://todo.test/');
  const input = page.getByRole('textbox', { name: '新しいタスク', exact: true });
  const note = page.getByRole('textbox', { name: '新しいタスクのメモ' });
  const add = page.getByRole('button', { name: 'タスクを追加', exact: true });
  const checkOutline = async (locator, pseudo = null) => {
    const style = await locator.evaluate((el, pseudo) => {
      const css = getComputedStyle(el, pseudo);
      return [css.backgroundColor, css.borderTopColor, parseFloat(css.borderTopWidth)];
    }, pseudo);
    assert.equal(style[0], 'rgba(0, 0, 0, 0)');
    assert.equal(style[1], 'rgb(120, 214, 255)');
    assert.ok(style[2] >= 1);
  };
  await input.waitFor();
  const composerRing = page.locator('.todo-compose-title .todo-ring');
  await checkOutline(composerRing);
  assert.equal(await composerRing.locator('svg').count(), 0);
  await page.keyboard.press('Control+k');
  assert.equal(await input.isVisible(), true);
  assert.equal(await page.locator('a[href="/count"]').count(), 0);
  assert.equal(await note.isVisible(), false);
  await composerRing.tap();
  await note.waitFor();
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  await input.fill('  ');
  assert.equal(await add.isDisabled(), true);
  await input.press('Enter');
  await input.fill('');
  await input.press('Escape');
  await note.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => Object.keys(store.getState().items).length), 0);
  await page.evaluate(() => {
    const tasks = [
      { text: '誕生日のディナーを予約する', done: true, completedBy: 'ai' },
      { text: 'ジムの体験プランを解約する', note: '金曜まで', attachments: [
        { id: 'progress', kind: 'text', title: '作業状況', by: 'ai', text: '解約条件を確認しました', createdAt: 2 },
      ] },
      { text: 'ランニングシューズを返品する', note: '木曜まで' },
      { text: 'パスポートを更新する', note: '3月に期限切れ' },
      { text: '歯医者に電話する', note: '月曜' },
      { text: '週末の宿を探す', note: '金沢駅の近く' },
    ];
    store.mergeRemote(tasks.map((item, order) => ({ itemId: String(order), updatedAt: 1,
      payload: JSON.stringify({ id: String(order), order, type: 'task', parentId: null, createdAt: 1, updatedAt: 1, ...item }) })));
  });
  const row = id => page.locator('[data-row-id="' + id + '"]');
  const count = async n => assert.equal(await page.locator('h1').innerText().then(text => text.replace(/\s/g, '')), 'Todo' + n);
  await row(0).waitFor();
  await count(5);
  assert.match(await row(0).innerText(), /土曜 19:30/);
  assert.match(await row(1).innerText(), /解約条件を確認しました/);
  assert.match(await row(3).innerText(), /確認待ち.*署名と写真/);
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.effect.getTiming().iterations === Infinity));
  await page.screenshot({ path: '/private/tmp/bizencore-todo.png' });
  await input.fill('新幹線のチケットを取る');
  await checkOutline(add);
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await count(5);
  await note.fill('東京から金沢まで');
  await note.press('Escape');
  assert.equal(await input.inputValue(), '新幹線のチケットを取る');
  assert.equal(await note.inputValue(), '東京から金沢まで');
  await note.focus();
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.effect.getTiming().iterations === Infinity));
  await page.screenshot({ path: '/private/tmp/bizencore-todo-typing.png' });
  await input.fill('');
  await note.fill('');
  await note.press('Escape');
  const touch = await page.context().newCDPSession(page);
  const drag = async (dx, dy, end = 'touchEnd') => {
    const box = await row(2).boundingBox();
    const send = (type, t) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: t === null ? [] :
      [{ x: box.x + 86 + dx * t, y: box.y + 30 + dy * t }] });
    await send('touchStart', 0);
    for (let step = 1; step <= 8; step++) await send('touchMove', step / 8);
    if (dx > 120 && end === 'touchEnd') {
      const reveal = row(2).locator('.todo-reveal');
      assert.ok((await reveal.boundingBox()).width > 100);
      await page.screenshot({ path: '/private/tmp/bizencore-todo-pull.png' });
    }
    await send(end, null);
  };
  const sheet = page.getByRole('dialog', { name: 'Agent' });
  await drag(44, 2);
  await drag(128, 0, 'touchCancel');
  await drag(4, -92);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.evaluate(() => {
    window.transitions = [];
    document.addEventListener('animationstart', event => window.transitions.push(event.animationName));
  });
  await drag(158, 2);
  await sheet.waitFor();
  await sheet.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  await page.screenshot({ path: '/private/tmp/bizencore-todo-agent.png' });
  assert.match(await sheet.innerText(), /ランニングシューズ/);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.promptText = text; } } }));
  await sheet.getByRole('button', { name: 'この一件の依頼文をコピー' }).tap();
  assert.ok(await page.evaluate(() => window.promptText.includes('ランニングシューズ') && !window.promptText.includes('パスポート')));
  const chat = sheet.getByRole('link', { name: 'ChatGPT' });
  assert.match(decodeURIComponent(await chat.getAttribute('href')), /タスクID: 2/);
  assert.equal(page.context().pages().length, 1, 'swiping alone never opens an external target');
  await sheet.getByRole('button', { name: '閉じる', exact: true }).tap();
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await row(4).getAttribute('data-state'), 'sent');
  assert.equal(await row(5).getAttribute('data-state'), 'failed');
  assert.match(await row(5).innerText(), /再開通知に失敗/);
  await row(3).getByRole('button', { name: '確認待ちの内容を開く' }).tap();
  await count(5);
  await sheet.getByText('申請書の内容を確認してください', { exact: true }).waitFor();
  assert.equal(await sheet.getByRole('link', { name: 'ChatGPT' }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.botActions), []);
  await sheet.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  await page.screenshot({ path: '/private/tmp/bizencore-todo-review.png' });
  await sheet.getByRole('button', { name: '承認して完了', exact: true }).tap();
  assert.deepEqual(await page.evaluate(() => window.botActions), [['grokBot:approveReview', { id: 'review-3', expectedUserId: 'alice' }]]);
  await sheet.getByRole('button', { name: '閉じる', exact: true }).tap();
  await sheet.waitFor({ state: 'detached' });
  await row(5).getByRole('button', { name: /Botとのやりとり/ }).press('Enter');
  await sheet.getByRole('button', { name: '担当Botに再通知' }).tap();
  assert.deepEqual(await page.evaluate(() => window.botActions.at(-1)), ['grokBot:retry', { id: 'failed', expectedUserId: 'alice' }]);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  await row(2).getByRole('button', { name: '完了にする' }).tap();
  await count(4);
  assert.match(await row(2).innerText(), /完了/);
  await page.waitForFunction(() => ['todo-expand', 'todo-collapse', 'todo-roll', 'todo-tick'].every(name => window.transitions.includes(name)));
  assert.equal(await page.locator('.todo-digits i').getAttribute('data-value'), '5');
  await row(2).getByRole('button', { name: '未完了に戻す' }).tap();
  await count(5);
  await row(2).getByText('ランニングシューズを返品する').tap();
  const inspector = page.getByRole('dialog', { name: 'タスクの詳細' });
  await inspector.getByRole('textbox', { name: 'タスク', exact: true }).fill('店舗で返品する');
  await inspector.getByRole('button', { name: '閉じる（Esc）' }).tap();
  const menu = page.locator('summary[aria-label="リストのメニュー"]');
  await menu.tap();
  await page.getByRole('button', { name: '今日のタスク' }).tap();
  await input.fill('ミーティングの資料を送る');
  await input.press('Enter');
  await page.getByText('ミーティングの資料を送る', { exact: true }).waitFor();
  const draft = '書きかけの長いタスク'.repeat(4);
  await input.fill(draft);
  const draftHeight = (await input.boundingBox()).height;
  await enterTaskEditing(page);
  assert.equal(await page.getByRole('tab', { name: /today/ }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.app-nav').count(), 0);
  await page.getByRole('button', { name: '編集を終了' }).tap();
  assert.equal(await input.inputValue(), draft);
  assert.equal((await input.boundingBox()).height, draftHeight);
  await input.fill('');
  await page.getByRole('button', { name: 'To do に戻る' }).tap();
  await count(6);
  await page.reload();
  await page.getByText('店舗で返品する', { exact: true }).waitFor();
  await count(6);
  await menu.tap();
  await page.getByRole('button', { name: '検索', exact: true }).tap();
  await page.getByRole('textbox', { name: 'タスクを検索' }).fill('店舗');
  await page.keyboard.press('Enter');
  await inspector.waitFor();
  await page.keyboard.press('Escape');
  await enterTaskEditing(page);
  await page.getByRole('tab', { name: 'board' }).click();
  await page.getByRole('button', { name: '編集を終了' }).click();
  await count(6);
  await page.evaluate(() => store.insertAfter(null, { type: 'section', text: '旅行' }));
  await page.getByRole('button', { name: 'リストを選択' }).tap();
  await page.getByRole('button', { name: '旅行', exact: true }).tap();
  await input.fill('航空券を検索');
  await input.press('Enter');
  await page.getByText('航空券を検索', { exact: true }).waitFor();
  assert.equal(await page.locator('.todo-row').count(), 1);
  await page.getByRole('button', { name: 'To do に戻る' }).tap();
  await count(7);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ['black', 'original', 'white']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await composerRing.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      assert.equal(await composerRing.evaluate(el => getComputedStyle(el).borderTopColor),
        theme === 'white' ? 'rgb(5, 118, 175)' : 'rgb(120, 214, 255)');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  await page.setViewportSize({ width: 390, height: 600 });
  await page.evaluate(() => {
    for (let n = 1; n <= 24; n++) store.insertAfter(null, { text: '明細を確認する ' + n });
    scrollTo(0, 0);
  });
  await drag(4, -148);
  await page.waitForFunction(() => scrollY > 40);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.evaluate(() => scrollTo(0, 0));
  await row(2).getByRole('button', { name: /Agentに依頼/ }).press('Enter');
  await sheet.waitFor();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 320, height: 500 });
  const longTitle = '週末の旅行の新幹線のチケットを手配する';
  await input.fill(longTitle);
  await note.fill('  東京から金沢まで  ');
  assert.ok((await input.boundingBox()).height > 24, 'a long draft wraps before submission');
  assert.equal((await input.boundingBox()).x, (await note.boundingBox()).x);
  await add.tap();
  await page.getByText(longTitle, { exact: true }).waitFor();
  assert.equal(await input.inputValue(), '');
  assert.equal(await note.inputValue(), '');
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  const last = page.getByText('東京から金沢まで', { exact: true });
  await last.waitFor();
  assert.ok((await last.boundingBox()).y < (await input.boundingBox()).y, 'new task appears above the composer');
  await input.fill('次のタスク');
  await note.fill('連続入力');
  await note.press('Enter');
  await page.getByText('次のタスク', { exact: true }).waitFor();
  await page.reload();
  await last.waitFor();
  await page.getByText('連続入力', { exact: true }).waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await row(2).getByRole('button', { name: /Agentに依頼/ }).press('Enter');
  await sheet.waitFor();
  assert.equal(await page.locator('.todo').evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  await enterTaskEditing(page);
  await page.reload();
  await input.waitFor();
  assert.equal(await page.locator('.tasks-toolbar').count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await menu.tap();
  await page.getByRole('button', { name: '自分のBot' }).tap();
  const bots = page.getByRole('dialog', { name: '自分のBot' });
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => {
    if (window.clipboardBlocked) throw new Error('Clipboard not available');
    window.promptText = text;
  } } }));
  await bots.getByRole('button', { name: 'ChatGPT Dotsの接続文をコピー' }).tap();
  await bots.getByText(/まで接続待ち/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.dotArgs), { expectedUserId: 'alice' });
  assert.ok(await page.evaluate(() => window.promptText.includes('connect_dot') && !/Bearer|claim_dot_job|https:|店舗で返品/.test(window.promptText)));
  await bots.getByRole('button', { name: '取り消す' }).tap();
  await bots.getByText(/まで接続待ち/).waitFor({ state: 'detached' });
  await bots.getByRole('button', { name: 'ChatGPT Dotsの接続文をコピー' }).tap();
  await page.evaluate(() => window.setDot({ id: 'dot', viaMcp: true, name: 'ChatGPT Dots' }));
  await bots.getByText(/接続済み/).waitFor();
  const enable = bots.getByRole('button', { name: /自動受取の設定を許可/ });
  const setup = bots.getByRole('button', { name: '設定文をコピー' });
  await checkOutline(enable);
  assert.equal(await bots.getByRole('button', { name: /設定文をコピー|実行文をコピー|定期実行/ }).count(), 0);
  await enable.tap();
  await bots.getByText(/設定待ち/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.dotAutoArgs), { expectedUserId: 'alice', enabled: true });
  await setup.tap();
  const subscription = await page.evaluate(() => window.promptText);
  for (const term of ['MCP Events', 'terminal.job.queued', 'data.request_id', 'claim_dot_job', 'report_dot_job']) assert.ok(subscription.includes(term));
  assert.doesNotMatch(subscription, /15分|店舗で返品|Bearer/);
  await bots.getByRole('button', { name: '許可を取り消す' }).tap();
  await enable.waitFor();
  assert.deepEqual(await page.evaluate(() => window.dotAutoArgs), { expectedUserId: 'alice', enabled: false });
  await enable.tap();
  await setup.waitFor();
  await page.evaluate(() => window.setDot({ ...window.dot, autoPendingUntil: Date.now() + 150 }));
  await enable.waitFor();
  await enable.tap();
  await setup.waitFor();
  const activate = () => page.evaluate(() => window.setDot({ ...window.dot, autoPendingUntil: undefined, autoUntil: Date.now() + 86400000 }));
  await activate();
  await bots.getByText(/自動受取中/).waitFor();
  assert.equal(await setup.count(), 0);
  await page.screenshot({ path: '/private/tmp/terminal-dot-connected.png' });
  await bots.getByRole('button', { name: '自動受取を停止' }).tap();
  await enable.waitFor();
  assert.deepEqual(await page.evaluate(() => window.dotAutoArgs), { expectedUserId: 'alice', enabled: false });
  await bots.getByRole('button', { name: 'OrcaBotの接続文をコピー' }).tap();
  await bots.getByText(/10分以内/).waitFor();
  assert.ok(await page.evaluate(() => window.promptText.includes('https://fixture.convex.site/agent') && !window.promptText.includes('店舗で返品')));
  await bots.getByRole('button', { name: '閉じる' }).tap();
  await page.evaluate(() => window.updateDrafts([{ taskId: '2', taskVersion: window.store.getState().items['2'].updatedAt, attempt: 3,
    botName: 'ChatGPT Dots', botId: 'dot', state: 'queued', answers: [] }]));
  await row(2).getByRole('button', { name: '受取待ちの内容を開く' }).tap();
  const manual = sheet.getByRole('button', { name: 'この依頼の実行文をコピー' });
  const resend = sheet.getByRole('button', { name: 'もう一度通知する' });
  const changeRun = patch => page.evaluate(patch => window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0], ...patch }]), patch);
  await sheet.getByText(/以前の形式/).waitFor();
  assert.equal(await manual.count(), 0);
  await changeRun({ requestId: 'only-this-attempt' });
  await page.evaluate(() => { window.clipboardBlocked = true; });
  await manual.tap();
  const fallback = await sheet.getByRole('textbox', { name: 'Dotへの指示' }).inputValue();
  await page.evaluate(() => { window.clipboardBlocked = false; });
  await manual.tap();
  const message = await page.evaluate(() => window.promptText);
  assert.equal(fallback, message);
  assert.match(message, /claim_dot_job.*"request_id":"only-this-attempt"/);
  assert.match(message, /report_dot_job/);
  assert.doesNotMatch(message, /店舗で返品|15分|terminal.job.queued/);
  assert.equal(await resend.count(), 0);
  await activate();
  await sheet.getByRole('button', { name: 'Dotに通知する' }).waitFor();
  await changeRun({ delivery: 'failed' });
  await sheet.getByText(/通知を送れませんでした/).waitFor();
  await resend.tap();
  await sheet.getByText(/通知しています/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.renotifyArgs), { expectedUserId: 'alice', taskId: '2', expectedAttempt: 3 });
  assert.equal(await resend.count(), 0);
  await changeRun({ delivery: 'sent', renotifyAt: Date.now() + 300 });
  await sheet.getByText(/通知を送りました/).waitFor();
  await row(2).getByText('受取待ち', { exact: true }).waitFor();
  await resend.waitFor();
  await manual.waitFor();
  await changeRun({ state: 'running' });
  await row(2).getByText('作業中', { exact: true }).waitFor();
  assert.equal(await manual.count(), 0);
  assert.equal(await resend.count(), 0);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  await page.evaluate(() => { window.updateDrafts([]); scrollTo(0, 0); });
  await row(2).scrollIntoViewIfNeeded();
  await drag(150, 0);
  await sheet.getByRole('button', { name: 'OrcaBot', exact: true }).tap();
  await sheet.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  await page.screenshot({ path: '/private/tmp/terminal-own-bot.png' });
  assert.deepEqual(await page.evaluate(() => window.draftActions), []);
  await checkOutline(sheet.locator('.agent-primary'));
  await sheet.getByRole('checkbox').check();
  await sheet.getByRole('button', { name: 'OrcaBotに依頼' }).tap();
  await row(2).getByText('受取待ち').waitFor();
  await sheet.waitFor({ state: 'detached' });
  const actions = await page.evaluate(() => window.draftActions);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].taskId, '2');
  assert.deepEqual(actions[0].command, { kind: 'start', botId: 'orca' });
  await page.evaluate(() => window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0], state: 'question',
    headline: '注文日はいつですか？', context: '返品の連絡に必要です。', answers: [] }]));
  await page.reload();
  await row(2).getByRole('button', { name: '回答待ちの内容を開く' }).tap();
  await sheet.getByRole('textbox', { name: '回答' }).fill('12月15日');
  await sheet.getByRole('button', { name: '回答して続ける' }).tap();
  await sheet.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.draftActions[0].command), { kind: 'answer', text: '12月15日' });
  await page.evaluate(() => window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0], state: 'result',
    headline: '返品の連絡文', draft: '12月15日注文分の返品をお願いします。', answers: [] }]));
  await row(2).getByRole('button', { name: '成果を開く' }).tap();
  await sheet.getByText('12月15日注文分の返品をお願いします。').waitFor();
  await sheet.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  await checkOutline(row(2).locator('.todo-check .todo-ring'), '::before');
  await checkOutline(sheet.locator('.agent-primary'));
  await page.screenshot({ path: '/private/tmp/terminal-draft.png' });
  await sheet.getByRole('button', { name: '確認してタスクを完了' }).tap();
  await sheet.waitFor({ state: 'detached' });
  await row(2).getByRole('button', { name: '未完了に戻す' }).tap();
  await page.evaluate(() => { window.updateDrafts([]); window.draftActions = []; window.notSynced = true; });
  await row(2).scrollIntoViewIfNeeded();
  await drag(126, 0, 'touchCancel');
  await drag(38, 0);
  assert.deepEqual(await page.evaluate(() => window.draftActions), []);
  await drag(152, 0);
  await row(2).getByText('受取待ち').waitFor();
  assert.equal(await sheet.count(), 0);
  const sent = await page.evaluate(() => window.draftActions);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  await drag(150, 0);
  await sheet.getByRole('button', { name: '依頼を取り消す' }).tap();
  assert.equal(await page.evaluate(() => window.draftActions.at(-1).command.kind), 'cancel');
  assert.deepEqual(errors, []);
  console.log('Passed: To do, real touch gestures, agent selection, progress, completion, editing, today, search, persistence, label filters, batch editing, motion and reduced motion.');
} finally { await browser.close(); }
