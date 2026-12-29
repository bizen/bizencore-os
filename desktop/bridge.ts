import { language, t } from '../src/lib/i18n';
import type { PaneAssignment } from '../src/lib/desktopHandoff';
import type { WorkReply, WorkRequest } from '../src/lib/taskTools';

export type AgentId = 'claude' | 'codex';
export type AgentEvent = { kind: 'data'; bytes: number[]; sequence?: number; streamId?: string } | { kind: 'exit'; code: number | null };
export type AgentInfo = { id: AgentId; name: string; path: string | null };
export type AgentDiagnostic = AgentInfo & { version: string | null; problem?: string };
export type Conversation = { id: string; title: string; updatedAt: number };
export type PaneNotification = { paneId: string; title: string; body: string };
export type AccessGrant = { userId: string; expiresAt: number };
export type ResumeEvent = { authorized: boolean; reauthorize: boolean };
export type OrchestrationHandoff = { taskId: string; reply: string };
export type StartArgs = { id: string; agent: AgentId; cwd: string; cols: number; rows: number; handoff?: PaneAssignment & { prompt: string }; resumeSessionId?: string; orchestration?: OrchestrationHandoff };
export type TaskStartRequest = { requestId: string; paneId: string; assignment: PaneAssignment; expiresAt: number };
export type DesktopBridge = {
  checkUpdate?: () => Promise<{ version: string; pageUrl: string; sha256: string; size: number } | null>;
  openUpdate?: () => Promise<void>;
  downloadUpdate?: () => Promise<{ version: string }>;
  installUpdate?: () => Promise<boolean>;
  onUpdateProgress?: (callback: (percent: number) => void) => () => void;
  updateReady?: () => Promise<void>;
  integratedTitlebar?: boolean;
  validation?: {
    state: () => Promise<{ pauseRefresh: boolean }>;
    sample: (value: { kind: string; surface: string; ms: number; start?: number }) => Promise<void>;
  };
  mcpSupported?: boolean;
  authorize: (token: string) => Promise<AccessGrant>;
  lock: () => Promise<void>;
  agents: () => Promise<AgentInfo[]>;
  agentDiagnostics?: () => Promise<AgentDiagnostic[]>;
  conversations?: (agent: AgentId, cwd: string) => Promise<Conversation[]>;
  openExternal?: (url: string) => Promise<void>;
  notify?: (value: PaneNotification) => Promise<void>;
  onTaskStart?: (callback: (request: TaskStartRequest) => void) => () => void;
  replyTaskStart?: (requestId: string, error: string | null) => Promise<void>;
  onFocusPane?: (callback: (paneId: string) => void) => () => void;
  folder: () => Promise<string | null>;
  taskRun?: (request: WorkRequest) => Promise<WorkReply>;
  taskStop?: (id: string) => Promise<void>;
  taskReview?: (id: string) => Promise<WorkReply>;
  start: (args: StartArgs) => Promise<number>;
  write: (id: string, data: string) => Promise<void>;
  resize: (id: string, cols: number, rows: number) => Promise<void>;
  acknowledgeOutput?: (id: string, streamId: string, sequence: number) => Promise<void>;
  stop: (id: string) => Promise<void>;
  onEvent: (callback: (id: string, event: AgentEvent) => void) => () => void;
  onExpired: (callback: () => void) => () => void;
  onResume?: (callback: (value: ResumeEvent) => void) => () => void;
};
declare global { interface Window { bizencoreDesktop?: DesktopBridge } }
const electron = window.bizencoreDesktop;
// Native builds report these IPC errors in Japanese. Keep unknown diagnostics verbatim.
const nativeMessages = new Map([
  ['未インストール', 'Not installed'],
  ['バージョン確認がタイムアウトしました', 'Version check timed out'],
  ['バージョン確認の応答が大きすぎます', 'Version check response too large'],
  ['バージョンを確認できません', 'Couldn’t check version'],
  ['起動できません', 'Couldn’t start'],
  ['確認できません', 'Couldn’t verify'],
  ['30分の実行上限に達しました', 'The 30-minute run limit was reached'],
  ['Claude Codeを更新してください', 'Update Claude Code'],
  ['MCPが利用できません', 'MCP is unavailable'],
  ['このタスクは既に完了しています', 'This task is already complete'],
  ['この実行では許可されていない操作です', 'This action isn’t allowed for this run'],
  ['エージェントが処理を完了できませんでした', 'The agent couldn’t finish the work'],
  ['エージェントが見つかりません', 'Agent not found'],
  ['エージェントの停止を確認できませんでした', 'Couldn’t confirm that the agent stopped'],
  ['エージェントの停止完了を確認してから起動してください', 'Wait for the agent to stop before starting another one'],
  ['エージェントの出力上限に達しました', 'The agent reached its output limit'],
  ['エージェントの起動をキャンセルしました', 'Agent launch canceled'],
  ['オーケストレーションの対象を確認できません', 'Couldn’t verify the orchestration target'],
  ['オーケストレーションは通常CLIペインから開始してください', 'Start orchestration from a standard CLI pane'],
  ['オーケストレーションを停止してから起動してください', 'Stop orchestration before starting an agent'],
  ['オーケストレーション・分解を停止してから起動してください', 'Stop orchestration or breakdown before starting an agent'],
  ['サインインを確認してください', 'Check that you’re signed in'],
  ['サブタスクが変更されました。実行範囲を再確認してください', 'Subtasks have changed. Review the scope of this run.'],
  ['タスクが変更されました。最新の内容で再提案してください', 'The task has changed. Create a new breakdown using the latest details.'],
  ['ログインを確認できませんでした', 'Couldn’t verify sign-in'],
  ['他のエージェントを停止してから実行してください', 'Stop other agents before starting'],
  ['作業フォルダを選択してください', 'Choose a working folder'],
  ['実行を停止しました', 'Run stopped'],
  ['実行を停止しました。変更済みの内容は取り消されません', 'Run stopped. Existing changes are preserved.'],
  ['実行対象が変更されました', 'The target of this run has changed'],
  ['専用のオーケストレーション・分解では担当を追加できません', 'Tasks can’t be assigned during orchestration or breakdown'],
  ['専用の作業フォルダを選択してください', 'Choose a dedicated working folder'],
  ['最新のタスクを取得できませんでした', 'Couldn’t load the latest task details'],
  ['未完了のサブタスクをまとめて完了にはできません', 'Open subtasks can’t be completed in bulk'],
  ['未完了のタスクを選択してください', 'Select an open task'],
  ['本番MCPを隔離できませんでした。エージェントの起動を中止しました', 'Agent launch canceled because the production MCP connection couldn’t be isolated'],
  ['範囲外の変更・サブタスク追加は許可されていません', 'Changes outside this run’s scope and new subtasks are not allowed'],
  ['結果が大きすぎます', 'The result is too large'],
  ['通常の実行中ターミナルでのみ担当を追加できます', 'Tasks can only be assigned in running standard terminals'],
  ['選択範囲外のタスクは操作できません', 'This task is outside the selection'],
]);

export function message(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const detail = raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  return language === 'en' ? nativeMessages.get(detail) ?? raw : raw;
}

function required(): DesktopBridge {
  if (!electron) throw new Error(t('Electronデスクトップ接続を利用できません', "Electron desktop connection unavailable"));
  return electron;
}
const unavailable = (name: string) => Promise.reject(new Error(t(`${name}を利用できません。デスクトップアプリを更新してください。`, `${name} unavailable. Update the desktop app.`)));
export const nativeDesktop = Boolean(electron);
export const taskHandoffSupported = Boolean(electron);
export const mcpSupported = electron?.mcpSupported === true;
export const conversationsSupported = Boolean(electron?.conversations);
export const notificationsSupported = Boolean(electron?.notify && electron?.onFocusPane);
export const authorize = (token: string) => required().authorize(token);
export const lock = () => required().lock();
export const onExpired = async (callback: () => void): Promise<() => void> => required().onExpired(callback);
export const onResume = (callback: (value: ResumeEvent) => void) => electron?.onResume?.(callback) ?? (() => {});
export const agents = () => required().agents();
export const agentDiagnostics = async (): Promise<AgentDiagnostic[]> => electron?.agentDiagnostics ? electron.agentDiagnostics() : (await agents()).map(agent => ({ ...agent, version: null }));
export const conversations = (agent: AgentId, cwd: string) => electron?.conversations?.(agent, cwd) ?? unavailable(t('会話履歴', "Conversation history"));
export const openExternal = (url: string) => {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error(t('Webリンクのみ開けます', "Only web links can be opened"));
    return electron?.openExternal?.(url) ?? unavailable(t('外部リンク', "External links"));
  } catch { return Promise.reject(new Error(t('Webリンクのみ開けます', "Only web links can be opened"))); }
};
export const notify = (value: PaneNotification) => electron?.notify?.({ ...value, title: value.title.slice(0, 160), body: value.body.slice(0, 500) }) ?? unavailable(t('通知', "Notifications"));
export const onFocusPane = (callback: (paneId: string) => void) => electron?.onFocusPane?.(callback) ?? (() => {});
export const folder = () => required().folder();
export const taskToolsSupported = Boolean(electron?.taskRun && electron?.taskStop);
export const taskRun = (request: WorkRequest) => electron?.taskRun?.(request) ?? unavailable(t('オーケストレーション', "Orchestration"));
export const taskStop = (id: string) => electron?.taskStop?.(id) ?? unavailable(t('オーケストレーションの停止', "Stopping orchestration"));
export const interactiveOrchestrationSupported = Boolean(electron?.taskReview);
export const taskReview = (id: string) => electron?.taskReview?.(id) ?? unavailable(t('オーケストレーションの完了確認', "Orchestration completion checks"));
export function start(id: string, agent: AgentId, cwd: string, cols: number, rows: number, onEvent: (event: AgentEvent) => void, handoff?: PaneAssignment & { prompt: string }, resumeSessionId?: string, orchestration?: OrchestrationHandoff) {
  if (orchestration && (handoff || resumeSessionId)) return Promise.reject(new Error(t('オーケストレーションでは新しい専用セッションを使用します', "Orchestration requires a new dedicated session")));
  if (resumeSessionId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resumeSessionId)) return Promise.reject(new Error(t('会話IDが無効です', "Invalid conversation ID")));
  const native = required();
  const unlisten = native.onEvent((eventId, event) => {
    if (eventId !== id) return;
    onEvent(event);
    if (event.kind === 'exit') unlisten();
  });
  // A resumed CLI session already contains its handoff.
  return native.start({ id, agent, cwd, cols, rows, ...(orchestration ? { orchestration } : resumeSessionId ? { resumeSessionId } : { handoff }) }).catch(error => { unlisten(); throw error; });
}
export const write = (id: string, data: string) => required().write(id, data);
export const resize = (id: string, cols: number, rows: number) => required().resize(id, cols, rows);
export const acknowledgeOutput = (id: string, streamId: string, sequence: number) => electron?.acknowledgeOutput?.(id, streamId, sequence) ?? Promise.resolve();
export const stop = (id: string) => required().stop(id);

export const onTaskStart = (callback: (request: TaskStartRequest) => void) => electron?.onTaskStart?.(callback) ?? (() => {});
export const replyTaskStart = (requestId: string, error: string | null) => electron?.replyTaskStart?.(requestId, error) ?? unavailable(t('担当タスクの反映', "Task assignment"));
