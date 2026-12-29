import assert from 'node:assert/strict';
import { html } from './terminalFixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://todo.test/'
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('https://todo.test/');
  const tabs = page.getByRole('navigation', { name: 'タスクの表示' });
  await tabs.getByRole('button', { name: '自分' }).tap();
  const title = '京都でゆっくり朝ごはんを食べられるお店を調べる';
  const headline = '京都駅から歩ける朝ごはんの候補';
  const draft = [
    '# ' + headline, '朝の予定に合わせて、**駅からの距離**と開店時間で選ぶとよさそうです。',
    '## 炊きたてのごはんを楽しむ', '静かな席を選ぶなら開店直後がおすすめです。\n予約の可否も確認しておきましょう。',
    '- 朝定食は午前8時から\n- 駅の北口から徒歩10分', '[お店の案内](https://example.com/menu)',
    '## 予定に合わせて選ぶ', '| 店名 | 開店 |\n| --- | --- |\n| 朝の食堂 | 8時 |',
    '![画像](https://example.com/track) [無効](javascript:alert(1))',
    '駅からの道順を確認する。'.repeat(140), '最後の段落',
  ].join('\n\n');
  await page.evaluate(({ title, headline, draft }) => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
    const taskId = store.insertAfter(null, { text: title });
    window.updateDrafts([{ taskId, state: 'result', botId: 'orca', botName: 'OrcaBot', attempt: 1,
      taskVersion: store.getState().items[taskId].updatedAt, headline, draft, answers: [] }]);
  }, { title, headline, draft });
  const settle = () => page.waitForFunction(() => document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity));
  const reader = page.getByRole('dialog', { name: '成果の確認' });
  const button = name => reader.getByRole('button', { name, exact: true });
  const body = reader.getByRole('region', { name: '成果の本文' });
  const entry = page.getByRole('button', { name: title + 'の成果を見る' });
  await entry.waitFor();
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-result-entry.png' });
  const preview = entry.getByText(headline, { exact: true });
  assert.ok((await preview.boundingBox()).height > 0);
  await tabs.getByRole('button', { name: 'ぜんぶ' }).tap();
  await entry.waitFor();
  assert.equal(await entry.innerText(), title);
  await entry.tap();
  await reader.getByRole('heading', { name: headline }).waitFor();
  await button('閉じる').tap();
  await tabs.getByRole('button', { name: '自分' }).tap();
  await preview.tap();
  await body.getByRole('heading', { name: '炊きたてのごはんを楽しむ' }).waitFor();
  assert.equal(await body.getByRole('heading', { name: headline }).count(), 1);
  assert.equal(await body.getByRole('link', { name: /お店の案内/ }).getAttribute('href'), 'https://example.com/menu');
  assert.equal(await body.getByRole('link', { name: '無効' }).count(), 0);
  assert.equal(await body.locator('img').count(), 0);
  await settle();
  await page.screenshot({ path: '/private/tmp/terminal-result-reader.png' });
  await button('本文をコピー').tap();
  assert.equal(await page.evaluate(() => window.copied), draft);
  for (const width of [320, 390, 900]) {
    await page.setViewportSize({ width, height: 630 });
    await settle();
    const done = button('タスクを完了');
    const y = (await done.boundingBox()).y;
    await body.evaluate(el => el.scrollTop = el.scrollHeight);
    assert.ok(await body.evaluate(el => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth));
    assert.equal((await done.boundingBox()).y, y);
    assert.ok(y + 48 <= 630);
  }
  await button('原文を表示').tap();
  assert.equal(await body.locator('article').textContent(), draft);
  await page.keyboard.press('Escape');
  await reader.waitFor({ state: 'detached' });
  await entry.getByText(title).tap();
  await button('タスクの詳細を開く').tap();
  const detail = page.getByRole('dialog', { name: 'タスクの詳細' });
  await detail.getByRole('button', { name: '閉じる（Esc）' }).tap();
  await detail.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 620 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await entry.tap();
  await button('修正を依頼').tap();
  const revision = reader.getByRole('textbox', { name: '修正内容' });
  await revision.fill('予算も追加して');
  await button('戻る').tap();
  assert.deepEqual(await page.evaluate(() => window.draftActions), []);
  await button('修正を依頼').tap();
  assert.equal(await revision.inputValue(), '予算も追加して');
  await page.screenshot({ path: '/private/tmp/terminal-result-revise.png' });
  await button('修正を送信').tap();
  await reader.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.draftActions.map(a => a.command)), [{ kind: 'revise', text: '予算も追加して' }]);
  const sheet = 'https://docs.google.com/spreadsheets/d/example/edit#gid=9';
  const pdf = 'https://example.com/plan.pdf?version=2';
  const links = [sheet, '[旅のしおり](' + pdf + ')', '[地図](https://example.org/map)'].join('\n');
  await page.evaluate(links => {
    const latest = JSON.parse(localStorage.drafts)[0];
    window.updateDrafts([{ ...latest, state: 'result', headline: '京都の旅程と予算', draft: links }]);
  }, links);
  await entry.tap();
  await body.getByRole('link', { name: /Google スプレッドシート/ }).waitFor();
  assert.deepEqual(await body.getByRole('link').evaluateAll(links => links.map(a => a.href)), [sheet, pdf, 'https://example.org/map']);
  assert.ok(await body.getByText(/docs.google.com/).isVisible());
  assert.ok(await body.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: '/private/tmp/terminal-resources.png' });
  await button('原文を表示').tap();
  assert.equal(await body.locator('article').textContent(), links);
  await page.evaluate(url => window.updateDrafts([{ ...JSON.parse(localStorage.drafts)[0],
    resourceTitles: ['費用の内訳'], resources: [{ title: '費用の内訳', url }] }]), sheet);
  await button('受け取って続ける').tap();
  await reader.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => receipts.map(r => r.action)), ['view', 'view', 'continue']);
  assert.equal(await page.evaluate(() => !!Object.values(store.getState().items)[0].done), false);
  await page.locator('summary[aria-label="リストのメニュー"]').tap();
  await page.getByRole('button', { name: '検索', exact: true }).tap();
  await page.getByRole('textbox', { name: 'タスクを検索' }).fill('費用の内訳');
  await page.getByText('成果 · 費用の内訳').tap();
  await reader.getByText('受け取り済み').waitFor();
  await button('新しいタスクに再利用').tap();
  await detail.waitFor();
  const next = await page.evaluate(() => Object.values(store.getState().items).find(i => i.text.startsWith('続き')));
  assert.deepEqual(next.attachments.map(a => a.text || a.url), [links, sheet]);
  assert.equal(await page.evaluate(() => draftActions.length), 1);
  await detail.getByRole('button', { name: 'Botに依頼' }).tap();
  const materials = page.locator('.agent-materials');
  await materials.waitFor();
  assert.equal(await materials.locator(':checked').count(), 0);
  await materials.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: 'OrcaBot', exact: true }).tap();
  assert.equal(await materials.locator(':checked').count(), 0);
  await materials.getByRole('checkbox').last().check();
  await page.getByRole('button', { name: 'OrcaBotに依頼' }).tap();
  assert.deepEqual(await page.evaluate(() => draftActions.at(-1).command.sharedIds), [next.attachments[1].id]);
  assert.deepEqual(errors, []);
  console.log('Passed result preview, reading, original, copy, task details and revision.');
} finally { await browser.close(); }
