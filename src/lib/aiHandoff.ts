import { t } from './i18n';
import { attachmentLabel, liveAttachments } from './attachments';
import { childrenOf, isLive, type Item, type ItemMap } from './taskModel';
import { buildMcpHandoffPrompt, handoffRequest, taskStartInstructions, type HandoffIntent } from './taskWorkPrompt';

/**
 * タスクを AI に渡すための指示文。本文・ラベル・親タスク・メモ・サブタスクを
 * ひとまとめにする。MCP を使わないときのテキスト版。
 */
export function buildTaskPrompt(item: Item, items: ItemMap, intent?: HandoffIntent): string {
  const lines = [t('次のタスク', '') + handoffRequest(intent), '', `${t('タスク', 'Task')}: ${item.text.trim() || t('（無題）', '(Untitled)')}`];

  const parents: string[] = [];
  let label: string | undefined;
  let parent = item.parentId ? items[item.parentId] : undefined;
  while (isLive(parent)) {
    if (parent.type === 'section') {
      label = parent.text.trim() || undefined;
      break;
    }
    parents.unshift(parent.text.trim() || t('（無題）', '(Untitled)'));
    parent = parent.parentId ? items[parent.parentId] : undefined;
  }
  if (label) lines.push(`${t('ラベル', 'Label')}: ${label}`);
  if (parents.length > 0) lines.push(`${t('親タスク', 'Parent tasks')}: ${parents.join(' › ')}`);

  if (item.note?.trim()) lines.push('', t('メモ:', 'Notes:'), item.note.trim());
  if (item.dueDate) lines.push(`${t('期限', 'Due')}: ${item.dueDate}${item.dueTime ? ` ${item.dueTime}` : ''}`);
  if (item.completionCriteria?.trim()) lines.push('', t('完了条件:', 'Completion criteria:'), item.completionCriteria.trim());

  const subtasks = childrenOf(items, item.id).filter((child) => child.type === 'task');
  if (subtasks.length > 0) {
    lines.push('', t('サブタスク:', 'Subtasks:'));
    for (const sub of subtasks) lines.push(`- [${sub.done ? 'x' : ' '}] ${sub.text.trim() || t('（無題）', '(Untitled)')}`);
  }

  const attachments = liveAttachments(item.attachments);
  if (attachments.length > 0) {
    lines.push('', t('コンテキスト:', 'Context:'));
    for (const att of attachments) {
      if (att.kind === 'link') {
        lines.push(`- ${attachmentLabel(att)}: ${att.url}`);
      } else if (att.kind === 'file') {
        lines.push(`- ${t('ファイル', 'File')}: ${attachmentLabel(att)}${t('（この方法ではファイルの実体を渡せません）', ' (file content unavailable in text mode)')}`);
      } else if (att.title) {
        lines.push(`- ${att.title}`, ...(att.text ?? '').split('\n').map((line) => `  > ${line}`));
      } else {
        // タイトルがなければ名前は1行目と同じなので、本文だけを載せる
        const [first, ...rest] = (att.text ?? '').split('\n');
        lines.push(`- ${first}`, ...rest.map((line) => `  ${line}`));
      }
    }
  }

  lines.push('', taskStartInstructions(intent), '', t('完了できたことと残作業を分けて報告してください。これは現在の内容のコピーであり、bizencore への進捗の自動反映はできません。', 'Report completed work and remaining work separately. This is a snapshot. Progress cannot sync to bizencore automatically.'));
  return lines.join('\n');
}

export function buildTaskHandoff(item: Item, items: ItemMap, mode: 'mcp' | 'text', intent?: HandoffIntent): string {
  return mode === 'mcp' ? buildMcpHandoffPrompt(item.id, item.text, intent) : buildTaskPrompt(item, items, intent);
}

/** シェルにそのまま貼れるよう、単一引用符で囲む */
function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export type HandoffDestination = 'web' | 'desktop';

export type HandoffPreferences = { mode: 'mcp' | 'text'; destination: HandoffDestination };
const HANDOFF_STORAGE_KEY = 'bizencore.aiHandoff';

export function readHandoffPreferences(): HandoffPreferences {
  const defaults: HandoffPreferences = { mode: 'mcp', destination: 'web' };
  try {
    const saved = JSON.parse(localStorage.getItem(HANDOFF_STORAGE_KEY) ?? 'null');
    return {
      mode: saved?.mode === 'text' ? 'text' : defaults.mode,
      destination: saved?.destination === 'desktop' ? 'desktop' : defaults.destination,
    };
  } catch {
    return defaults;
  }
}

export function saveHandoffPreferences(preferences: HandoffPreferences): void {
  try {
    localStorage.setItem(HANDOFF_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Storage can be unavailable; the current panel's selection still works.
  }
}

export type AiTarget =
  | { id: string; name: string; kind: 'open'; url: (prompt: string) => string; desktopUrl: (prompt: string) => string; desktopPromptLimit?: number }
  | { id: string; name: string; kind: 'copy'; command: (prompt: string) => string };

export function aiConversationLink(target: Extract<AiTarget, { kind: 'open' }>, prompt: string, destination: HandoffDestination, mode: 'mcp' | 'text') {
  if (destination === 'web') {
    return { url: target.url(mode === 'mcp' ? prompt : ''), copyPrompt: mode === 'text' };
  }
  const url = target.desktopUrl(prompt);
  // Large snapshots should stay intact in the clipboard, not be truncated by an app or OS URL handler.
  const copyPrompt = prompt.length > (target.desktopPromptLimit ?? Infinity) || url.length > 32_000;
  return { url: copyPrompt ? target.desktopUrl('') : url, copyPrompt };
}

/** Web / アプリは新しい会話を開き、CLI は起動コマンドをコピーする */
export const AI_TARGETS: AiTarget[] = [
  { id: 'claude', name: 'Claude', kind: 'open', url: (p) => `https://claude.ai/new?q=${encodeURIComponent(p)}`, desktopUrl: (p) => `claude://claude.ai/new?q=${encodeURIComponent(p)}`, desktopPromptLimit: 14_000 },
  { id: 'chatgpt', name: 'ChatGPT', kind: 'open', url: (p) => `https://chatgpt.com/?q=${encodeURIComponent(p)}`, desktopUrl: (p) => `codex://new?prompt=${encodeURIComponent(p)}` },
  { id: 'claude-code', name: 'Claude Code', kind: 'copy', command: (p) => `claude ${shellQuote(p)}` },
  { id: 'codex', name: 'Codex', kind: 'copy', command: (p) => `codex ${shellQuote(p)}` },
];
