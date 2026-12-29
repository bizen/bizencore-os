import { enterTaskEditing } from './taskEditing.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { MemoryRouter } from 'react-router-dom';
    import App from './src/App';
    import { taskStore } from './src/lib/taskStore';
    import { applyTheme, readTheme } from './src/lib/theme';
    applyTheme(readTheme());
    const rows = Array.from({ length: 24 }, (_, index) => {
      const item = { id: 'fixture-' + index, text: 'Sample task ' + (index + 1), type: 'task', parentId: null,
        order: index, done: false, createdAt: 1, updatedAt: 1 };
      return { itemId: item.id, updatedAt: 1, payload: JSON.stringify(item) };
    });
    taskStore.mergeRemote(rows);
    createRoot(document.getElementById('root')).render(<MemoryRouter><App /></MemoryRouter>);
  ` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
});
const css = await readFile('src/index.css', 'utf8');
const source = await readFile('index.html', 'utf8');
const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = source.replace('<script type="module" src="/src/main.tsx"></script>', () => `<style>${css}</style><script>${script}</script>`);
const manifest = JSON.parse(await readFile('public/manifest.webmanifest', 'utf8'));
const assets = new Map();
for (const path of ['/manifest.webmanifest', '/apple-touch-icon.png', '/favicon.png', ...manifest.icons.map(icon => icon.src)]) {
  const pathname = new URL(path, 'http://home-screen.test').pathname;
  assets.set(pathname, await readFile(`public${pathname}`));
}
const browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROME_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL } : {}) });
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Test only synthetic tasks; fonts and all other external requests are blocked.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://home-screen.test') return route.abort();
    if (assets.has(url.pathname)) return route.fulfill({
      contentType: url.pathname.endsWith('.png') ? 'image/png' : 'application/manifest+json', body: assets.get(url.pathname),
    });
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  await page.goto('http://home-screen.test/');
  await page.locator('.splash-root').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'black', 'fresh sessions default to midnight black');
  assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'), '/manifest.webmanifest');
  assert.equal(await page.locator('link[rel="apple-touch-icon"]').getAttribute('sizes'), '180x180');
  assert.equal(await page.locator('meta[name="apple-mobile-web-app-title"]').getAttribute('content'), 'bizencore');
  assert.equal(await page.locator('meta[name="apple-mobile-web-app-capable"]').getAttribute('content'), 'yes');
  assert.equal(await page.locator('meta[name="apple-mobile-web-app-status-bar-style"]').getAttribute('content'), 'default');
  const loaded = await page.evaluate(async () => {
    const response = await fetch(document.querySelector('link[rel="manifest"]').href);
    return { type: response.headers.get('content-type'), manifest: await response.json() };
  });
  assert.equal(loaded.type, 'application/manifest+json');
  assert.deepEqual(loaded.manifest, manifest);
  const pixels = await page.evaluate(async paths => {
    const results = [];
    for (const path of paths) {
      const image = new Image();
      image.src = path;
      await image.decode();
      const size = image.naturalWidth;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, size, size);
      let transparent = 0, blue = 0;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const at = (y * size + x) * 4;
        if (data[at + 3] !== 255) transparent++;
        if (data[at + 2] > data[at] + 40) blue++;
      }
      const corners = [0, size - 1, size * (size - 1), size * size - 1]
        .map(index => Array.from(data.slice(index * 4, index * 4 + 3)));
      results.push({ path, size, transparent, blue, corners });
    }
    return results;
  }, ['/favicon.png', '/apple-touch-icon.png', ...manifest.icons.map(icon => icon.src)]);
  for (const icon of pixels) {
    assert.equal(icon.transparent, 0, `${icon.path}: solid background`);
    assert.ok(icon.corners.every(corner => Math.min(...corner) < 240), `${icon.path}: no white corner wedges`);
    assert.ok(icon.blue > icon.size ** 2 * 0.2, `${icon.path}: Cirno's blue hair and ribbon remain visible`);
  }
  for (const [name, color] of [['フロストホワイト', '#f6f8fa'], ['ディープネイビー', '#121620'], ['ミッドナイトブラック', '#000000']]) {
    await page.locator('summary[aria-label="リストのメニュー"]').click();
    await page.getByRole('button', { name: '設定', exact: true }).click();
    await page.getByRole('button', { name: '外観', exact: true }).click();
    assert.deepEqual(await page.getByRole('radio').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))),
      ['ミッドナイトブラック', 'ディープネイビー', 'フロストホワイト']);
    await page.getByRole('radio', { name, exact: true }).click();
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), color);
    if (name === 'ディープネイビー') {
      for (const width of [390, 320, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await page.locator('.theme-option-name').evaluateAll(names => names.every(el => el.scrollWidth <= el.clientWidth + 1)), 'theme names fit');
        await page.screenshot({ path: `/private/tmp/bizencore-theme-settings-${width}.png` });
      }
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.getByRole('dialog', { name: '設定', exact: true }).getByRole('button', { name: '閉じる', exact: true }).click();
  }
  await page.reload();
  await page.locator('.splash-root').waitFor({ state: 'detached' });
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#000000');
  await page.locator('.app-shell--todo').waitFor();
  assert.deepEqual(await page.evaluate(() => [document.body, document.querySelector('.app-shell--todo')]
    .map(element => getComputedStyle(element).backgroundColor)), ['rgb(0, 0, 0)', 'rgb(0, 0, 0)']);
  await enterTaskEditing(page);
  for (const width of [390, 320, 844, 1280]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
    await page.evaluate(() => scrollTo(0, 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow');
    await page.locator('.row--task').last().scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => scrollY > 0), 'task list still scrolls');
    assert.equal(await page.locator('.todo[data-editing]').evaluate(el => Math.round(el.getBoundingClientRect().top)), 0, 'header remains sticky');
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `/private/tmp/bizencore-home-screen-${width}.png` });
  }
  await page.setContent('<style>body{margin:0;background:#0a0b0c;display:flex;align-items:center;justify-content:center;gap:28px;height:100vh}img{border-radius:22%;width:120px;height:120px}.circle{border-radius:50%}</style><img src="http://home-screen.test/icons/icon-512.png" alt="Rounded icon"><img class="circle" src="http://home-screen.test/icons/icon-512.png" alt="Circular icon">');
  await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  await page.screenshot({ path: '/private/tmp/bizencore-app-icon-preview.png' });
  assert.deepEqual(errors, []);
  console.log('Passed: actual index metadata and manifest, opaque Cirno icons without white corners, theme-color switching, persistence and scrolling at 390/320/844/1280px. Native home-screen installation remains a device check.');
} finally { await browser.close(); }
