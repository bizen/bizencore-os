import { t } from './i18n';
/**
 * キーボードの一覧。ヘルプ（⌘/）とフッターの手引きで同じ定義を使う。
 *
 * footer を持つものだけがフッターに並ぶ。画面に手がかりが無くて
 * 気づきにくいキーを選び、幅が限られるので短い言い方にしてある。
 */
export interface Shortcut {
  keys: string;
  label: string;
  /** フッターに出すときの表記。無ければ出さない */
  footer?: { keys?: string; label: string };
}

export const FOCUS_SHORTCUT_CODES = ['Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'];

export function focusShortcut(index: number): string | null {
  const code = FOCUS_SHORTCUT_CODES[index];
  return code ? `⌥${code.slice(-1)}` : null;
}

export const SHORTCUTS: Shortcut[] = [
  { keys: 'Enter', label: t('下に新しい行', 'Insert a row below'), footer: { label: t('新しい行', 'New row') } },
  { keys: '↑ / ↓', label: t('行を移動', 'Move between rows') },
  { keys: '→', label: t('行末から右へ抜けてメタ欄へ', 'Go to metadata from the end of a row'), footer: { label: t('メタ欄へ', 'Go to metadata') } },
  { keys: '← / →', label: t('メタ欄を歩く（← で本文へ戻る）', 'Navigate metadata (← to return to the title)') },
  { keys: 'Tab / ⌘→', label: t('サブタスクにする', 'Make a subtask'), footer: { keys: 'Tab', label: t('サブタスク', 'Subtask') } },
  { keys: '⇧Tab / ⌘←', label: t('1段上げる', 'Outdent') },
  { keys: '⌘↑ / ⌘↓', label: t('行ごと並べ替え（子も一緒）', 'Reorder a task with its subtasks') },
  { keys: '⌘Enter', label: t('完了 / 未完了', 'Toggle completion'), footer: { label: t('完了', 'Done') } },
  { keys: '⇧Enter', label: t('メモを開く', 'Open notes'), footer: { label: t('メモ', 'Notes') } },
  { keys: '⌘I', label: t('タスクの詳細を開く', 'Open task details') },
  { keys: t('詳細内 Tab / ⇧Tab・↑ / ↓', 'Tab / ⇧Tab or ↑ / ↓ in details'), label: t('詳細パネル内を移動（入力欄の上下キーは行の端で移動）', 'Move between fields (arrow keys move at the edges of a field)') },
  { keys: '⌥T', label: t('today に入れる / 外す', 'Add to or remove from Today'), footer: { label: 'today' } },
  { keys: '⌥E', label: t('右パネルの作業想定時間へ移動（30 / 45m / 1.5h / 1h30）', 'Go to estimated time in the side panel (30 / 45m / 1.5h / 1h30)'), footer: { label: t('想定時間', 'Estimate') } },
  { keys: '⌥M', label: t('クエスト種別（なし→橙→青）/ ラベルの色', 'Cycle quest type (none → orange → blue) or label color'), footer: { label: t('種別 / 色', 'Type / color') } },
  { keys: '⌥S', label: t('ラベルを追加（today 以外）', 'Add a label (outside Today)') },
  { keys: '⌥C', label: t('完了を整理（完了済みへ移す）', 'Move finished tasks to Completed') },
  { keys: '⌥⇧C', label: t('完了を削除', 'Delete completed tasks') },
  { keys: t('⌘⌫ / 空行で ⌫', '⌘⌫ or ⌫ on an empty row'), label: t('行を削除', 'Delete row'), footer: { keys: '⌘⌫', label: t('削除', 'DELETE') } },
  { keys: '⌘Z', label: t('取り消し', 'Undo'), footer: { label: t('取り消し', 'Undo') } },
  { keys: '⌥1 / ⌥2 / ⌥3', label: 'all / board / today' },
  { keys: '⌥4〜⌥9', label: t('フォーカスを追加した順に切り替える（先頭6件）', 'Switch focus in order added (first six)') },
  { keys: '⌘F', label: t('検索を開く', 'Open search') },
  { keys: '⌘/', label: t('ヘルプを開く / 閉じる', 'Toggle help'), footer: { label: t('ヘルプ', 'Help') } },
  { keys: 'Esc', label: t('編集をやめる / 検索を閉じる', 'Stop editing or close search') },
];

export const FOOTER_SHORTCUTS = SHORTCUTS.filter((s) => s.footer).map((s) => ({
  keys: s.footer!.keys ?? s.keys,
  label: s.footer!.label,
}));
