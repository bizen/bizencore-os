import { flattenAll, isLive, UNCLASSIFIED, type ItemMap } from './taskModel';

export { UNCLASSIFIED };
const projectPrefix = 'smart:topic:';

const topics = [
  { id: 'smart:funding', ja: '資金調達', en: 'Fundraising',
    test: /資金調達|投資家|ベンチャーキャピタル|ピッチデッキ|出資|\b(vc|vcs|antifund|sequoia|fundraising|investors?|pitch deck|venture capital)\b/i },
  { id: 'smart:product', ja: 'プロダクト開発', en: 'Product development',
    test: /プロダクト|アプリ開発|バグ修正|スワイプ|実装|\b(terminal|product|bugfix|frontend|backend|ui|ux)\b/i },
  { id: 'smart:university', ja: '大学', en: 'University',
    test: /大学|大學|授業|講義|試験|ゼミ|卒論|履修|レポート提出|\b(university|college|exams?|lectures?|assignments?|homework|psychology|thesis)\b/i },
  { id: 'smart:personal', ja: 'プライベート', en: 'Personal',
    test: /プライベート|私用|歯医者|歯科|通院|病院|美容院|買い物|家事|クリーニング|\b(personal|dentist|groceries|laundry|haircut|doctor)\b/i },
];

const common = new Set(`
  about after an and at before by for from in into it my of on or our that the this to with your
  first last new next now second today tomorrow week weekly
  add apply book bring build buy call check confirm contact create do draft email find finish fix follow get
  launch list make meeting notes order pay plan prepare project read report research review schedule send
  setup share submit task tasks test update work write
  タスク メール リスト チェック ミーティング スケジュール プロジェクト 予約 確認 更新 資料 作成 準備 連絡 調査
  修正 対応 検討 明日 今日 今週 来週 情報 送付 送信 整理 打合 提出 作業 内容 報告 案内 応募 申請
`.trim().split(/\s+/));

function titleSignals(title: string) {
  const text = title.normalize('NFKC').replace(/\S+/g, word => /https?:\/\/|www\.|@/i.test(word) ? ' ' : word);
  const terms = new Map<string, string>();
  for (const word of text.match(/[a-z][a-z\d_-]+|[\u4e00-\u9faf々]{2,}|[\u30a1-\u30f4ー]{3,}/gi) ?? []) {
    const key = word.toLowerCase();
    if (word.length <= 40 && !common.has(key)) terms.set(key, word);
  }
  return { terms, topics: topics.filter(topic => topic.test.test(text)).map(topic => topic.id) };
}

type Signals = ReturnType<typeof titleSignals>;
type Index = Map<string, string>;

function indexTitles(index: Index, signals: Signals, id: string) {
  for (const key of [...signals.terms.keys(), ...signals.topics]) {
    index.set(key, index.has(key) && index.get(key) !== id ? UNCLASSIFIED : id);
  }
}

function unique(keys: Iterable<string>, index: Index) {
  let match: string | undefined;
  for (const key of keys) {
    const id = index.get(key);
    if (!id) continue;
    if (match && match !== id) return UNCLASSIFIED;
    match = id;
  }
  return match;
}

type List = { id: string; name: string; automatic: boolean; count: number };

// Only filter membership is derived. No task moves into a shared section or changes its parent.
export function smartLists(items: ItemMap, language: 'ja' | 'en') {
  const rows = flattenAll(items);
  const lists = new Map<string, List>();
  const byTask = new Map<string, string>();
  const labels: Index = new Map();
  const examples: Index = new Map();
  const roots = new Map<string, Signals>();
  const pinned = new Set<string>();
  const names = new Map(topics.map(topic => [topic.id, topic[language]]));
  const projectCounts = new Map<string, number>();

  for (const { item, depth } of rows) {
    if (item.type !== 'section' || depth) continue;
    lists.set(item.id, { id: item.id, name: item.text.trim() || (language === 'ja' ? '無題のラベル' : 'Untitled label'), automatic: false, count: 0 });
    indexTitles(labels, titleSignals(item.text), item.id);
  }

  for (const { item } of rows) {
    if (item.type !== 'task') continue;
    const parent = item.parentId ? items[item.parentId] : undefined;
    if (isLive(parent) && parent.type === 'task') continue;
    const signals = titleSignals(item.text);
    const choice = item.listChoice ?? (isLive(parent) ? parent.id : undefined);
    if (choice) {
      if (choice.startsWith(projectPrefix) && !names.has(choice)) {
        const key = choice.slice(projectPrefix.length);
        if (key) names.set(choice, signals.terms.get(key) ?? key);
      }
      const id = lists.has(choice) || names.has(choice) ? choice : UNCLASSIFIED;
      byTask.set(item.id, id);
      if (id !== UNCLASSIFIED) {
        pinned.add(id);
        // A correction for Antifund can teach "Antifund", not every investor.
        indexTitles(examples, { terms: signals.terms, topics: [] }, id);
        continue;
      }
    }
    roots.set(item.id, signals);
    for (const [key, word] of signals.terms) {
      if (key.length < 4 && /^[a-z]/.test(key) && word !== word.toUpperCase()) continue;
      projectCounts.set(key, (projectCounts.get(key) ?? 0) + 1);
      if (!names.has(projectPrefix + key)) names.set(projectPrefix + key, word);
    }
  }

  const projects: Index = new Map();
  for (const [term, count] of projectCounts) if (count >= 2) projects.set(term, projectPrefix + term);
  const support = new Map<string, number>();
  for (const [taskId, signals] of roots) {
    const topic = signals.topics.length > 1 ? UNCLASSIFIED : signals.topics[0];
    const id = unique(signals.terms.keys(), labels) ?? unique(signals.terms.keys(), examples)
      ?? (topic ? labels.get(topic) ?? topic : unique(signals.terms.keys(), projects))
      ?? UNCLASSIFIED;
    if (!byTask.has(taskId)) byTask.set(taskId, id);
    support.set(id, (support.get(id) ?? 0) + 1);
  }

  const available = (id: string) => lists.has(id) || (names.has(id) && (pinned.has(id) || (support.get(id) ?? 0) >= 2));
  for (const taskId of roots.keys()) {
    if (available(byTask.get(taskId)!)) continue;
    const { listChoice, listSuggestion, text } = items[taskId];
    const suggested = !listChoice && listSuggestion?.title === text && available(listSuggestion.listId);
    byTask.set(taskId, suggested ? listSuggestion.listId : UNCLASSIFIED);
  }

  let unclassified = 0;
  for (const { item } of rows) {
    if (item.type !== 'task') continue;
    const id = byTask.get(item.id) ?? (item.parentId ? byTask.get(item.parentId) : undefined) ?? UNCLASSIFIED;
    byTask.set(item.id, id);
    if (item.done || item.filed) continue;
    if (id === UNCLASSIFIED) { unclassified++; continue; }
    if (!lists.has(id)) lists.set(id, { id, name: names.get(id)!, automatic: true, count: 0 });
    lists.get(id)!.count++;
  }
  if (unclassified) lists.set(UNCLASSIFIED, { id: UNCLASSIFIED, name: language === 'ja' ? '未分類' : 'Unclassified', automatic: false, count: unclassified });
  return { lists: [...lists.values()], byTask };
}
