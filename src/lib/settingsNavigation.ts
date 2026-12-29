import { t } from './i18n';

export const SETTINGS_PAGES = [
  {
    id: 'general', label: t('一般', 'General'),
    summary: t('言語・タイムゾーン', 'Language and time zone'),
    description: t('言語、日付、時刻の設定。', 'Language, date and time.'),
    keywords: 'today タイムゾーン 日付 時刻 自動 同期 timezone general 言語 日本語 英語 language english japanese',
  },
  {
    id: 'appearance', label: t('外観', 'Appearance'),
    summary: t('テーマ・チルノ', 'Theme and Cirno'),
    description: t('画面のテーマと、チルノのスタイル。', 'Theme and Cirno’s style.'),
    keywords: 'テーマ ブラック ネイビー ホワイト チルノ マット フラット 色 appearance theme matte flat black navy white',
  },
  {
    id: 'notifications', label: t('通知', 'Notifications'),
    summary: t('期限・エージェントの返信', 'Deadlines and agent replies'),
    description: t('この端末で受け取る通知を選びます。', 'Choose which notifications to receive on this device.'),
    keywords: '期限 朝 Today エージェント 完了 プッシュ 時刻 notifications push deadline morning time agent',
  },
  {
    id: 'partner', label: t('パートナー', 'Partner'),
    summary: t('共有するラベル', 'Shared labels'),
    description: t('パートナーとの接続と、ラベルの公開設定。', 'Connect with a partner and manage shared labels.'),
    keywords: '招待 リンク コード 共有 公開 ラベル 接続 partner invite link sharing',
  },
  {
    id: 'connections', label: t('接続', 'Connections'),
    summary: t('Bot・MCP', 'Bots and MCP'),
    description: t('VPとメインBotの巡回、Botの規範、このアカウントで利用されたMCP接続元。', 'VP and main bot schedules, bot guidelines and MCP activity.'),
    keywords: 'VP Grok Bot メインBot 提案 巡回 スケジュール 時刻 規範 ルール ボツ基準 判断基準 MCP 履歴 最終利用 Codex Claude ChatGPT Antigravity connections',
  },
  {
    id: 'account', label: t('アカウント', 'Account'),
    summary: t('データの管理', 'Manage your data'),
    description: t('アカウントと保存データの管理。', 'Manage your account and saved data.'),
    keywords: '削除 データ 消去 account delete',
  },
] as const;

export type SettingsPage = typeof SETTINGS_PAGES[number]['id'];

export function findSettingsPages(query: string) {
  const words = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/);
  return SETTINGS_PAGES.filter(page => {
    const text = `${page.label} ${page.summary} ${page.description} ${page.keywords}`.normalize('NFKC').toLocaleLowerCase();
    return words.every(word => text.includes(word));
  });
}
