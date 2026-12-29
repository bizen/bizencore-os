export type Language = 'ja' | 'en';
export type LanguagePreference = Language | 'system';

const key = 'terminal.language.v1';
export const BEFORE_LANGUAGE_CHANGE = 'terminal:before-language-change';

export function readLanguagePreference(): LanguagePreference {
  try {
    const value = typeof window !== 'undefined' && window.localStorage.getItem(key);
    if (value === 'ja' || value === 'en') return value;
  } catch {
    // Private browsing can restrict storage.
  }
  return 'system';
}

export function setLanguage(value: LanguagePreference): boolean {
  try {
    if (value === 'system') window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export const preference = readLanguagePreference();
export const language: Language = preference === 'system'
  ? typeof window !== 'undefined' && /^en(?:-|$)/i.test(window.navigator?.language ?? '') ? 'en' : 'ja'
  : preference;
export const locale = language === 'en' ? 'en-US' : 'ja-JP';
if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = language;

export function t(ja: string, en: string): string {
  return language === 'en' ? en : ja;
}

const errors: Record<string, string> = {
  'アカウントを確認してください。': 'Check your account.',
  'サインインしてください。': 'Sign in to continue.',
  'タスクが変更されました。最新の内容で依頼してください。': 'The task changed. Send a new request with the latest details.',
  '未完了のサブタスクがあります。': 'Complete the remaining subtasks first.',
  '別の画面で依頼が更新されました。': 'The request changed on another screen.',
  'すでに依頼中です。': 'This request is already in progress.',
  'Botの接続を確認してください。': 'Check the bot connection.',
  'このタスクは長すぎます。メモを短くしてください。': 'This task is too long. Shorten the notes.',
  '依頼が見つかりません。': 'Request not found.',
  'すでにブレイクダウンを確定しています。': 'This breakdown has already been approved.',
  'すでに依頼があります。': 'A request already exists.',
  '再試行できません。': 'This request cannot be retried.',
  '引き継ぐ成果や回答が更新されました。もう一度選んでください。': 'The selected results or answers changed. Select them again.',
  '共有資料を確認してください。1回に10件まで送れます。': 'Check the shared materials. Send up to 10 at a time.',
  '1〜2000文字で入力してください。': 'Enter between 1 and 2,000 characters.',
  'この依頼にはこれ以上回答できません。': 'This request cannot accept any more answers.',
  '修正する下書きがありません。': 'There is no draft to revise.',
  '作業名は重複なしで1〜300文字、サブタスクは1〜10件にしてください。': 'Use 1–10 subtasks with unique titles of 1–300 characters.',
  '別の画面でブレイクダウンが確定しました。': 'This breakdown was approved on another screen.',
  'これ以上深いサブタスクは作成できません。': 'This subtask cannot be nested any deeper.',
  '同じ名前のサブタスクがあります。重複を外してください。': 'A subtask with this title already exists. Remove the duplicate.',
  '依頼先の接続を確認するか、今すぐ依頼する作業を外してください。': 'Check the agent connection or uncheck Send now.',
  '接続コードが無効です。': 'Invalid connection code.',
  'このBotは接続済みです。': 'This bot is already connected.',
  'ChatGPT Dotsの接続はプラグインで行ってください。': 'Use the plugin to connect ChatGPT Dots.',
  '別の接続コードを発行してください。': 'Generate a new connection code.',
  'ChatGPT Dotsを接続してください。': 'Connect ChatGPT Dots first.',
  'この依頼は再通知できません。': 'This notification cannot be resent.',
  '自動受取の設定を確認してください。': 'Check automatic delivery settings.',
  '再通知は前回の通知から30秒後にできます。': 'Wait 30 seconds between notifications.',
  '先に設定でタイムゾーンを保存してください。': 'Save your time zone in Settings first.',
  'このブラウザーの通知を一度解除してから設定してください。': 'Disable notifications in this browser before setting them up again.',
  '通知端末の上限に達しました。': 'You have reached the notification device limit.',
  'アカウントが変わりました。サインインを確認してください。': 'Your account changed. Check that you are signed in.',
  '削除を開始できませんでした。サーバーの認証設定または通信を確認してください。データは削除していません。': 'Could not start deletion. Check your connection and sign-in. Nothing was deleted.',
  'この招待は無効、期限切れ、または自分宛てです。': 'This invitation is invalid, expired or your own.',
  'どちらかがすでにパートナーと接続しています。': 'One of you already has a partner.',
  'パートナーと接続してください。': 'Connect with a partner first.',
  'Routineの「POST to」に表示されるURLを入力してください。': 'Enter the URL shown in the routine’s POST to field.',
  'Routineの「key」に表示されるキーを入力してください。': 'Enter the key shown in the routine’s key field.',
  'Bot名は80文字まで入力できます。': 'Enter a bot name of up to 80 characters.',
  '接続画面を開き直してください。': 'Reopen connection settings.',
  '接続設定が更新されました。接続画面を開き直してください。': 'Connection settings changed. Reopen them to continue.',
};

export function translateError(message: string): string {
  if (language !== 'en' || !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(message)) return message;
  return errors[message] ?? 'Something went wrong. Please try again.';
}
