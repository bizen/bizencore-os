import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { TasksPage } from './src/pages/TasksPage';
    import { taskStore } from './src/lib/taskStore';
    import { setUserTimeZone } from './src/lib/userTimeZone';
    import { applyTheme } from './src/lib/theme';
    const date = '2026-10-14'; Date.now = () => Date.parse(date + 'T12:00:00Z');
    applyTheme('black'); setUserTimeZone('UTC');
    const items = [
      { id: 'label', text: 'ビルド', type: 'section', parentId: null, order: 0 },
      { id: 'parent', text: 'プロジェクト', parentId: 'label', order: 0, locked: true, assignedDate: date },
      { id: 'nested', text: 'サブフォルダ', parentId: 'parent', order: 0 },
      { id: 'grandchild', text: '通常の孫', parentId: 'nested', order: 0 },
      { id: 'child', text: '直接タスク', parentId: 'parent', order: 1 },
      ...Array.from({ length: 9 }, (_, i) => ({ id: 'extra-' + i, text: '作業 ' + i, parentId: 'parent', order: i + 2 })),
      { id: 'next', text: '次のタスク', parentId: 'label', order: 1, assignedDate: date },
      { id: 'locked-leaf', text: '子なしの見出し', parentId: 'label', order: 2, locked: true },
    ];
    taskStore.mergeRemote(items.map(item => ({ itemId: item.id, updatedAt: 1, payload: JSON.stringify({ type: 'task', done: false, createdAt: 1, updatedAt: 1, ...item }) })));
    globalThis.fixtureData = () => JSON.parse(JSON.stringify({ tasks: taskStore.getState().items }, (key, value) => ['collapsed', 'stamps', 'updatedAt'].includes(key) ? undefined : value));
    createRoot(document.getElementById('root')).render(<div className="app-shell"><main className="app-main"><TasksPage /></main></div>);
  ` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
});
const css = await readFile('src/index.css', 'utf8');
const browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROME_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL } : {}) });
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1280, height: 960 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://task-collapse.test/'
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<style>${css}</style><div id="root"></div><script>${outputFiles[0].text}</script>` }) : route.abort());
  await page.goto('https://task-collapse.test/');
  const row = id => page.locator(`[data-row-id="${id}"]`);
  const parent = row('parent'), nested = row('nested'), grandchild = row('grandchild');
  const before = await page.evaluate(() => globalThis.fixtureData());
  const remaining = await page.locator('.tasks-count').textContent();
  await nested.getByRole('button', { name: 'サブフォルダのサブタスクを収納', exact: true }).click();
  await grandchild.waitFor({ state: 'hidden' });
  assert.equal(await nested.locator('.task-fold span').textContent(), '1');
  await parent.getByRole('button', { name: 'プロジェクトのサブタスクを収納', exact: true }).click();
  await nested.waitFor({ state: 'hidden' });
  assert.equal(await parent.locator('.task-fold span').textContent(), '12', 'count includes nested containers and their descendants');
  assert.equal(await parent.locator('.check').isEnabled(), true, 'a folded parent can still be completed');
  assert.equal(await parent.locator('.task-fold').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('.tasks-count').textContent(), remaining, 'hidden work is still counted');
  assert.deepEqual(await page.evaluate(() => globalThis.fixtureData()), before, 'folding never changes tasks, checks or ordering');
  await parent.locator('.row-title').press('ArrowDown');
  assert.equal(await row('next').locator('.row-title').evaluate(el => el === document.activeElement), true, 'arrow navigation skips folded descendants');
  await parent.locator('.task-fold').press('Space');
  await nested.waitFor(); assert.equal(await grandchild.count(), 0, 'inner collapse is retained after expanding the parent');
  await nested.locator('.task-fold').press('Enter'); await grandchild.waitFor();
  await parent.locator('.task-fold').press('Enter');
  assert.equal(await row('locked-leaf').locator('.check').isEnabled(), true);
  assert.equal(await row('locked-leaf').locator('.task-fold').count(), 0, 'a leaf has no fake collapse control');
  await page.getByRole('tab', { name: 'board', exact: true }).click();
  const foldedBoardCount = await page.locator('.board-col-count').textContent();
  await parent.locator('.task-fold').click();
  assert.equal(await page.locator('.board-col-count').textContent(), foldedBoardCount, 'board counts do not shrink on collapse');
  await parent.locator('.task-fold').click();
  await page.getByRole('tab', { name: /today/ }).click();
  assert.equal(await parent.locator('.task-fold span').textContent(), '12', 'Today retains the same folding state');
  assert.equal(await grandchild.count(), 0);
  await page.getByRole('tab', { name: 'all', exact: true }).click();
  await row('label').getByRole('button', { name: 'フォーカスに追加', exact: true }).click();
  await page.getByRole('tab', { name: 'ビルド', exact: true }).click();
  assert.equal(await parent.locator('.task-fold span').textContent(), '12', 'focus view shares the collapse state');
  await page.getByRole('tab', { name: 'all', exact: true }).click();
  await page.getByRole('button', { name: '検索', exact: true }).click();
  const search = page.getByRole('textbox', { name: 'タスクを検索', exact: true });
  await search.fill('通常の孫');
  await grandchild.waitFor();
  await search.press('Enter');
  assert.equal(await grandchild.locator('.row-title').evaluate(el => el === document.activeElement), true, 'choosing a search hit expands its ancestors');
  await parent.locator('.task-fold').click();
  await parent.getByRole('button', { name: '詳細を開く', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'タスクの詳細', exact: true });
  assert.equal(await panel.getByRole('switch', { name: 'タスクロック' }).count(), 0);
  await panel.getByRole('button', { name: '閉じる（Esc）', exact: true }).click();
  await parent.locator('.task-fold span').waitFor();
  await page.reload();
  await parent.locator('.task-fold span').waitFor();
  assert.equal(await grandchild.count(), 0, 'task collapse survives reload');
  await parent.locator('.task-fold').click(); await grandchild.waitFor();
  await page.reload();
  await grandchild.waitFor();
  assert.equal(await parent.locator('.task-fold').getAttribute('aria-expanded'), 'true', 'task expansion survives reload');
  await parent.locator('.task-fold').click();
  for (const theme of ['black', 'white', 'original']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 960 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme}/${width}: no horizontal overflow`);
      const bounds = await parent.evaluate(el => {
        const fold = el.querySelector('.task-fold').getBoundingClientRect();
        const title = el.querySelector('.row-title').getBoundingClientRect();
        const inspect = el.querySelector('.meta-inspect').getBoundingClientRect();
        return { fits: fold.left >= title.right && fold.right <= inspect.left, width: fold.width, height: fold.height };
      });
      assert.ok(bounds.fits, `${theme}/${width}: fold button fits between title and inspector`);
      if (width <= 390) assert.ok(bounds.width >= 44 && bounds.height >= 44, 'mobile fold target');
      await page.screenshot({ path: `/private/tmp/bizencore-task-collapse-${theme}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
  }
  const next = row('next').locator('.row-title');
  await next.press('Tab');
  assert.ok(await next.isVisible(), 'indenting into a folded parent keeps the new child visible');
  assert.equal(await parent.locator('.task-fold').getAttribute('aria-expanded'), 'true');
  await next.press('Meta+z');
  assert.ok(await next.isVisible());
  assert.equal(await parent.locator('.task-fold').getAttribute('aria-expanded'), 'false', 'undo restores hierarchy and fold together');
  assert.deepEqual(errors, []);
  console.log('Passed: subtrees, nested/12-item badges, migrated legacy rows, leaf marks, Enter/Space, arrow navigation, All/Board/Today/focus, board counts, search-to-child expansion, independent controls and 3 themes/desktop/mobile. No accounts or external network.');
} finally { await browser.close(); }
