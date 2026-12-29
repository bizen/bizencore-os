import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { ResultReader } from './src/components/task/ResultReader';
    import './src/index.css';
    const root = createRoot(document.getElementById('root'));
    window.actions = [];
    let count = 0;
    window.show = ({question, done, accepted, changed} = {}) => {
      const run = { state: question ? 'question' : 'result', botName: 'Dot',
        headline: question ? 'どちらのプランにしますか？' : '見積もりの比較', acceptedAt: accepted ? 1 : undefined };
      root.render(<ResultReader key={++count} item={{text: '旅行の計画', done}} run={run} changed={changed}
        context="見積もりをご確認ください。" choices={['プランA', 'プランB']}
        resources={[
          {title: '見積もり', url: 'https://docs.google.com/spreadsheets/d/abc'},
          {title: '行程表', url: 'https://example.com/plan.pdf'},
          {title: '重複', url: 'https://EXAMPLE.com/plan.pdf'},
          {title: '無効', url: 'https://example.org@evil.test/file'},
        ]}
        draft={question ? undefined : '朝早い出発がおすすめです。\\n\\n[行程表](https://example.com/plan.pdf)'}
        reply={text => window.actions.push(text)} accept={complete => window.actions.push(complete)}
        reuse={() => window.actions.push('reuse')} />);
    };
  ` },
  bundle: true, write: false, outdir: 'out', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 320, height: 645 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root" class="app-shell--todo todo"></div>');
  await page.addStyleTag({ content: outputFiles.find(f => f.path.endsWith('.css')).text });
  await page.addScriptTag({ content: outputFiles.find(f => f.path.endsWith('.js')).text });
  const show = props => page.evaluate(async props => {
    window.show(props);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, props);
  const button = name => page.getByRole('button', { name, exact: true });
  const actions = () => page.evaluate(() => window.actions);
  const complete = button('タスクを完了');
  const receive = button('受け取って続ける');
  const reuse = button('新しいタスクに再利用');
  await show({ question: true });
  await page.getByRole('link', { name: /見積もり.*docs.google.com/ }).waitFor();
  assert.equal(await page.getByRole('link').count(), 2);
  assert.ok(await button('回答して続ける').isDisabled());
  await button('プランB').tap();
  const input = page.getByRole('textbox');
  assert.equal(await input.inputValue(), 'プランB');
  await input.fill('プランBで、午後に出発');
  assert.deepEqual(await actions(), []);
  await button('回答して続ける').tap();
  assert.deepEqual(await actions(), ['プランBで、午後に出発']);
  await show({ changed: true });
  assert.ok(await complete.isDisabled() && await receive.isDisabled());
  assert.equal(await page.getByRole('link').count(), 2);
  await show({});
  assert.ok(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await receive.tap();
  await show({ accepted: true, changed: true });
  assert.equal(await receive.count(), 0);
  await complete.tap();
  await show({ done: true, accepted: true });
  assert.equal(await complete.count(), 0);
  await reuse.tap();
  assert.deepEqual(await actions(), ['プランBで、午後に出発', false, true, 'reuse']);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
