import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['src/lib/smartLists.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { smartLists, UNCLASSIFIED } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const task = (id, text, props = {}) => ({
  id, text, parentId: null, done: false, order: 0, type: 'task', createdAt: 1, updatedAt: 1, ...props,
});
const map = (...items) => Object.fromEntries(items.map(item => [item.id, item]));

test('mixed-language topics keep their identity when the UI language or input order changes', () => {
  const items = map(
    task('a', 'Antifund応募する'), task('b', 'Sequoiaへ連絡'), task('c', 'ＶＣ探し'),
    task('d', 'Terminalの修正'), task('e', 'Product launch'),
    task('f', '大學へ行く'), task('g', 'Final exam prep'),
    task('h', '歯医者の予約'), task('i', 'Buy groceries'),
    task('j', 'VCと大学の合同企画'),
  );
  const ja = smartLists(items, 'ja');
  const en = smartLists(map(...Object.values(items).reverse()), 'en');
  assert.deepEqual(ja.byTask, en.byTask);
  assert.deepEqual(ja.lists.map(l => [l.name, l.count]), [
    ['資金調達', 3], ['プロダクト開発', 2], ['大学', 2], ['プライベート', 2], ['未分類', 1],
  ]);
  assert.deepEqual(en.lists.map(l => l.name), ['Fundraising', 'Product development', 'University', 'Personal', 'Unclassified']);
  assert.equal(ja.byTask.get('j'), UNCLASSIFIED);
});

test('real labels keep tree order and learn from manually assigned titles without moving anything', () => {
  const items = map(
    task('uni', '🎓 大學', { type: 'section', order: 2 }),
    task('empty', 'Empty', { type: 'section', order: 1 }),
    task('gone', 'Old', { type: 'section', deletedAt: 1 }),
    task('a', 'Apollo research', { parentId: 'uni', done: true }),
    task('b', 'apolloの資料'),
    task('c', '大学の手続き'),
    task('d', 'Lecture notes'),
    task('e', 'Confirm', { parentId: 'uni', listChoice: 'empty' }),
  );
  const before = structuredClone(items);
  const { lists, byTask } = smartLists(items, 'ja');
  assert.deepEqual(items, before);
  assert.deepEqual(lists, [
    { id: 'empty', name: 'Empty', count: 1, automatic: false },
    { id: 'uni', name: '🎓 大學', count: 3, automatic: false },
  ]);
  for (const id of ['a', 'b', 'c', 'd']) assert.equal(byTask.get(id), 'uni');
  assert.equal(byTask.get('e'), 'empty');
});

test('subtasks inherit even when collapsed, overriding stale child choices and counting only open tasks', () => {
  const items = map(
    task('a', 'Antifund', { collapsed: true, done: true }),
    task('b', 'VC', { done: true, filed: true }),
    task('c', '大学', { parentId: 'a', listChoice: UNCLASSIFIED }),
    task('d', 'Terminal', { parentId: 'c' }),
    task('e', 'Deleted', { parentId: 'a', deletedAt: 1 }),
  );
  const { lists, byTask } = smartLists(items, 'en');
  assert.deepEqual(lists, [{ id: 'smart:funding', name: 'Fundraising', automatic: true, count: 2 }]);
  assert.deepEqual([...byTask.values()], Array(4).fill('smart:funding'));
});

test('one completed or deliberately unclassified sibling still supports a project, and closed groups retire', () => {
  const items = map(task('a', 'Apolloの資料'), task('b', 'Review APOLLO'));
  const [project] = smartLists(items, 'ja').lists;
  assert.deepEqual(project, { id: 'smart:topic:apollo', name: 'Apollo', count: 2, automatic: true });
  items.a.listChoice = UNCLASSIFIED;
  assert.deepEqual(smartLists(items, 'ja').lists.map(l => [l.id, l.count]), [[project.id, 1], [UNCLASSIFIED, 1]]);
  delete items.a.listChoice;
  items.a.done = true;
  assert.equal(smartLists(items, 'ja').lists[0].count, 1);
  items.b.done = true;
  assert.deepEqual(smartLists(items, 'ja').lists, []);
  items.b.done = false;
  items.a.deletedAt = 1;
  assert.equal(smartLists(items, 'ja').byTask.get('b'), UNCLASSIFIED);
  items.b.listChoice = project.id;
  assert.equal(smartLists(items, 'ja').lists[0].id, project.id);
});

test('common wording, private context, URLs and conflicting examples do not form groups', () => {
  const items = map(
    task('x', 'First', { type: 'section' }), task('y', 'Second', { type: 'section' }),
    task('a', 'Review the Atlas launch', { parentId: 'x' }), task('b', 'Atlas', { parentId: 'y' }),
    task('c', 'Atlasの確認'), task('d', 'Confirm the order today', { note: 'Atlas' }),
    task('e', 'Confirm tomorrow', { attachments: [{ text: 'Atlas' }] }),
    task('f', '確認する https://atlas.org'), task('g', '確認する https://atlas.org/docs'),
  );
  const { lists, byTask } = smartLists(items, 'ja');
  assert.equal(lists.length, 3);
  for (const id of ['c', 'd', 'e', 'f', 'g']) assert.equal(byTask.get(id), UNCLASSIFIED);
});

test('suggestions are fallback only, scoped to the exact current title and an existing list', () => {
  const suggest = (id, title, listId, props) => task(id, title, { listSuggestion: { title, listId }, ...props });
  const items = map(
    task('x', 'University', { type: 'section' }), task('y', 'Other', { type: 'section' }),
    suggest('a', 'Unclear', 'x'), suggest('b', 'Earlier', 'x', { text: 'Changed' }),
    suggest('c', 'Nope', 'removed'), suggest('d', 'Something', 'x', { listChoice: UNCLASSIFIED }),
    suggest('e', '大学', 'y'), suggest('f', 'Manual', 'x', { listChoice: 'y' }),
  );
  const { byTask } = smartLists(items, 'ja');
  assert.deepEqual(Object.fromEntries(byTask), { a: 'x', b: UNCLASSIFIED, c: UNCLASSIFIED, d: UNCLASSIFIED, e: 'x', f: 'y' });
});
