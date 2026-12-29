import { t } from '../src/lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, FolderOpen, ListChecks, Pause, Play, RefreshCw, Square, Workflow, X } from 'lucide-react';
import { taskStore, useTaskState } from '../src/lib/taskStore';
import { flattenAll, isLive } from '../src/lib/taskModel';
import { assignWork, labelForTask, matchesWorkSource, selectedRoots, workOutcome, type WorkAgent, type WorkEntry, type WorkRequest } from '../src/lib/taskTools';
import * as bridge from './bridge';
import { OrchestrationTerminal, type TerminalJob } from './OrchestrationTerminal';

export type ToolsIntent = { mode: WorkRequest['mode']; ids: string[]; serial: number };
const names = { codex: 'Codex', claude: 'Claude Code' };
const states: Record<WorkEntry['state'], string> = { queued: t('未着手', "Not started"), running: t('実行中', "Running"), completed: t('完了', "Done"), waiting: t('質問待ち', "Needs a reply"), partial: t('残作業あり', "Work remaining"), error: t('エラー', "Error"), skipped: t('対象外', "Skipped"), interrupted: t('中断', "Interrupted") };
function restoredSet(key: string): { mode: WorkRequest['mode']; entries: WorkEntry[] } {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (value?.version !== 1 || !['execute', 'decompose'].includes(value.mode) || !Array.isArray(value.entries) || value.entries.length > 100) throw Error('Invalid saved run');
    return { mode: value.mode, entries: value.entries.filter((entry: WorkEntry) => entry && typeof entry.taskId === 'string' && ['codex', 'claude'].includes(entry.agent) && Object.hasOwn(states, entry.state))
      .map((entry: WorkEntry) => ({ taskId: entry.taskId, agent: entry.agent, state: entry.state === 'running' || value.mode === 'decompose' ? 'interrupted' : entry.state,
        result: value.mode === 'execute' && entry.result && ['completed', 'waiting', 'partial'].includes(entry.result.status) && typeof entry.result.summary === 'string' && Array.isArray(entry.result.questions) && entry.result.questions.every(question => typeof question === 'string')
          ? { status: entry.result.status, summary: entry.result.summary.slice(0, 4000), questions: entry.result.questions.slice(0, 8).map(question => question.slice(0, 2000)), steps: [] } : undefined,
        error: entry.state === 'running' ? t('終了前の実行状態を確認してから再開してください', "Check the previous run before resuming") : value.mode === 'decompose' ? t('最新の内容でブレイクダウンを再作成してください', "Create a new breakdown from the latest task details") : undefined })) };
  } catch { return { mode: 'execute', entries: [] }; }
}

export function TaskTools({ storageKey, available, cwd: lastCwd, busy, intent, hidden, onClose, onCwd, onBusy, onOpenTask, fontSize = 13 }: {
  storageKey: string; available: bridge.AgentDiagnostic[]; cwd: string; busy: boolean; intent: ToolsIntent; hidden: boolean;
  onClose: () => void; onCwd: (cwd: string) => void; onBusy: (busy: boolean) => void; onOpenTask?: (id: string) => void;
  fontSize?: number;
}) {
  const { items } = useTaskState();
  const [restored] = useState(() => restoredSet(storageKey));
  const [mode, setMode] = useState(restored.mode);
  const modeRef = useRef(mode);
  const [selected, setSelected] = useState<string[]>(intent.ids);
  const [label, setLabel] = useState('');
  const [query, setQuery] = useState('');
  const [cwd, setCwd] = useState(lastCwd);
  const [overrides, setOverrides] = useState<Record<string, WorkAgent>>({});
  const [entries, setEntries] = useState<WorkEntry[]>(restored.entries);
  const entriesRef = useRef(entries);
  const [running, setRunning] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [terminalJob, setTerminalJob] = useState<TerminalJob | null>(null);
  const terminalJobRef = useRef<TerminalJob | null>(null);
  const active = useRef(false);
  const mounted = useRef(true);
  const halt = useRef<'pause' | 'stop' | null>(null);
  const requestId = useRef<string | null>(null);
  const sources = useRef(new Map<string, unknown>());
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const agents = available.filter(agent => agent.path && !agent.problem).map(agent => agent.id);
  const rows = flattenAll(items);
  const labels = rows.filter(row => row.item.type === 'section');
  const roots = selectedRoots(items, selected);
  const candidates = rows.filter(({ item }) => item.type === 'task' && !item.done && !item.filed && (!label || labelForTask(items, item) === label) && `${item.text}\n${item.note ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const commit = (next: WorkEntry[]) => { entriesRef.current = next; setEntries(next); };
  const update = (id: string, changes: Partial<WorkEntry>) => commit(entriesRef.current.map(entry => entry.taskId === id ? { ...entry, ...changes } : entry));
  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => {
    if (active.current || intent.serial === 0) return;
    if (modeRef.current !== intent.mode) { entriesRef.current = []; setEntries([]); }
    setMode(intent.mode); setSelected(intent.ids); setError('');
  }, [intent.serial, intent.mode, intent.ids]);
  useEffect(() => {
    let failed = false;
    try { localStorage.setItem(storageKey, JSON.stringify({ version: 1, mode, entries: entries.map(({ taskId, agent, state, result }) => ({ taskId, agent, state,
      result: mode === 'execute' && result ? { ...result, steps: [], summary: result.summary.slice(0, 4000), questions: result.questions.map(question => question.slice(0, 2000)) } : undefined,
    })) })); }
    catch { failed = true; }
    void Promise.resolve().then(() => { if (mounted.current) setStorageError(failed); });
  }, [entries, mode, storageKey]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; halt.current = 'stop'; terminalJobRef.current?.controller.abort(); if (requestId.current && !terminalJobRef.current) void bridge.taskStop(requestId.current).catch(() => {}); };
  }, []);
  const drive = async (next: WorkEntry[]) => {
    if (active.current || busy) return;
    active.current = true; halt.current = null; setRunning(true); onBusy(true); setError(''); commit(next);
    try {
      for (const entry of next) {
        if (halt.current || !mounted.current) break;
        if (entry.state !== 'queued') continue;
        const current = taskStore.getState().items[entry.taskId];
        if (!isLive(current) || current.done || current.filed || !agents.includes(entry.agent)) { update(entry.taskId, { state: 'skipped' }); continue; }
        const id = crypto.randomUUID(); requestId.current = id;
        update(entry.taskId, { state: 'running', error: undefined });
        try {
          const request: WorkRequest = { id, mode, taskId: entry.taskId, agent: entry.agent, cwd,
            reply: `${entry.result?.summary ? t(`以前の途中経過: ${entry.result.summary}\n既に行った変更を確認し、繰り返さないでください。\n`, `Previous progress: ${entry.result.summary}\nReview existing changes and avoid repeating them.\n`) : ''}${entry.reply ?? ''}` };
          const response = mode === 'decompose' ? await bridge.taskRun(request) : await new Promise<Awaited<ReturnType<typeof bridge.taskReview>>>((resolve, reject) => {
            if (!bridge.interactiveOrchestrationSupported) { reject(Error(t('通常CLIでのオーケストレーションにはデスクトップアプリの更新が必要です', "Update the desktop app to use orchestration with the standard CLI"))); return; }
            let settled = false;
            const job: TerminalJob = { request, title: current.text || t('（無題）', "(Untitled)"), automatic, controller: new AbortController(),
              settle: (reply, failure) => {
                if (settled) return;
                settled = true;
                terminalJobRef.current = null;
                if (mounted.current) setTerminalJob(null);
                if (failure || !reply) reject(failure ?? Error(t('実行結果を確認できませんでした', "Couldn’t verify the result"))); else resolve(reply);
              } };
            terminalJobRef.current = job; setTerminalJob(job);
          });
          if (!mounted.current) break;
          sources.current.set(entry.taskId, response.sourceTask);
          update(entry.taskId, { state: workOutcome(response, mode), result: response.result, updatedAt: current.updatedAt, reply: undefined });
        } catch (failure) {
          if (!mounted.current) break;
          update(entry.taskId, { state: halt.current === 'stop' ? 'interrupted' : 'error', error: bridge.message(failure) });
          // Infrastructure/permission errors do not silently launch another worker.
          halt.current = 'pause';
        } finally { requestId.current = null; }
      }
    } finally { active.current = false; if (mounted.current) { setRunning(false); onBusy(false); } }
  };
  const retry = (taskId?: string) => {
    if (!confirm(t('最新のタスクと変更済みの内容を確認してから再開します。続けますか？', "Review the latest task and existing changes before resuming. Continue?"))) return;
    void drive(entriesRef.current.map(entry => (!taskId && ['queued', 'interrupted'].includes(entry.state)) || entry.taskId === taskId ? { ...entry, state: 'queued' } : entry));
  };
  return <section className="task-tools" hidden={hidden} aria-label={t("タスク作業ツール", "Task tools")} onKeyDown={event => event.stopPropagation()}>
    <div className="task-tools-head"><h2>{t("作業ツール", "Task tools")}</h2><button type="button" className="icon-btn" title={t("閉じる", "Close")} aria-label={t("作業ツールを閉じる", "Close task tools")} onClick={onClose}><X size={16} /></button></div>
    <div className="inspector-handoff-mode" role="group" aria-label={t("作業ツールの種類", "Tool type")}>
      <button type="button" disabled={running} className={mode === 'execute' ? 'is-on' : ''} aria-pressed={mode === 'execute'} onClick={() => { setMode('execute'); commit([]); }}><Workflow size={15} />{t("オーケストレーション", "Orchestration")}</button>
      <button type="button" disabled={running} className={mode === 'decompose' ? 'is-on' : ''} aria-pressed={mode === 'decompose'} onClick={() => { setMode('decompose'); commit([]); }}><ListChecks size={15} />{t("ブレイクダウン", "Breakdown")}</button>
    </div>
    {mode === 'execute' ? <label className="orchestration-advance-setting">{t("次のタスクへ", "Next task")}<select aria-label={t("次のタスクへの移行", "Advance to next task")} disabled={running} value={automatic ? 'automatic' : 'manual'} onChange={event => setAutomatic(event.target.value === 'automatic')}><option value="manual">{t("確認して次へ", "Ask first")}</option><option value="automatic">{t("MCP完了後に自動移行", "Auto after MCP confirmation")}</option></select></label> : null}
    <button type="button" className="ghost-btn task-tools-folder" disabled={running} title={cwd || t('作業フォルダを選択', "Choose working folder")} onClick={() => void bridge.folder().then(value => { if (value) { setCwd(value); onCwd(value); } }).catch(failure => setError(bridge.message(failure)))}><FolderOpen size={15} /><span>{cwd.split('/').filter(Boolean).at(-1) || t('作業フォルダを選択', "Choose working folder")}</span></button>
    {!running ? <>
      <div className="task-tools-filters"><select aria-label={t("作業対象のラベル", "Filter by label")} value={label} onChange={event => setLabel(event.target.value)}><option value="">{t("すべてのラベル", "All labels")}</option>{labels.map(({ item }) => <option key={item.id} value={item.id}>{item.text}</option>)}</select><input type="search" aria-label={t("作業対象を検索", "Search tasks")} placeholder={t("検索", "Search")} value={query} onChange={event => setQuery(event.target.value)} /></div>
      <div className="task-tools-selection-actions"><button type="button" className="ghost-btn" onClick={() => { const ids = selectedRoots(items, [...selected, ...candidates.map(row => row.item.id)]); if (ids.length > 100) setError(t('一度に選択できるのは100件までです', "Select up to 100 tasks at a time")); else setSelected(ids); }}>{t("表示中を選択", "Select visible")}</button><button type="button" className="ghost-btn" onClick={() => setSelected([])}>{t("選択解除", "Deselect all")}</button><small>{roots.length}{t("件選択", " selected")}</small></div>
      <div className="task-tools-candidates">{candidates.map(({ item }) => <label key={item.id}><input type="checkbox" checked={roots.includes(item.id)} onChange={event => { const ids = event.target.checked ? selectedRoots(items, [...roots, item.id]) : roots.filter(id => id !== item.id); if (ids.length > 100) setError(t('一度に選択できるのは100件までです', "Select up to 100 tasks at a time")); else setSelected(ids); }} /><span>{item.text || t('（無題）', "(Untitled)")}<small>{items[labelForTask(items, item)]?.text || t('ラベルなし', "No label")}{item.parentId && items[item.parentId]?.type === 'task' ? ` › ${items[item.parentId].text}` : ''}</small></span></label>)}</div>
      {roots.length ? <ol className="task-tools-order">{roots.map((id, index) => <li key={id}><span>{items[id]?.text || t('（無題）', "(Untitled)")}</span><select aria-label={t(`${items[id]?.text}の担当`, `Assignee for ${items[id]?.text}`)} value={overrides[id] ?? ''} onChange={event => setOverrides(value => { const next = { ...value }; if (event.target.value) next[id] = event.target.value as WorkAgent; else delete next[id]; return next; })}><option value="">{t("交互配分", "Round robin")}</option>{agents.map(agent => <option key={agent} value={agent}>{names[agent]}</option>)}</select><button type="button" className="icon-btn" disabled={index === 0} aria-label={t(`${items[id]?.text}を前へ`, `Move ${items[id]?.text} up`)} title={t("前へ", "Move up")} onClick={() => { const next = [...roots]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; setSelected(next); }}><ArrowUp size={13} /></button><button type="button" className="icon-btn" disabled={index === roots.length - 1} aria-label={t(`${items[id]?.text}を後ろへ`, `Move ${items[id]?.text} down`)} title={t("後ろへ", "Move down")} onClick={() => { const next = [...roots]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; setSelected(next); }}><ArrowDown size={13} /></button></li>)}</ol> : null}
      <button type="button" className="ghost-btn" disabled={!bridge.taskToolsSupported || (mode === 'execute' && !bridge.interactiveOrchestrationSupported) || !roots.length || !cwd || !agents.length || busy} onClick={() => {
        try {
          const next = assignWork(roots, agents, overrides);
          const advance = automatic
            ? t('MCP完了後に現在のCLIを終了して次へ移ります。ターミナルに入力すると自動移行を保留します。', 'After MCP confirms completion, the current CLI will close and the next task will start. Typing in the terminal pauses automatic advancement.')
            : t('次へ進むには完了確認ボタンを押します。現在のCLIを終了する前に確認します。', 'Confirm completion to move on. You’ll be asked before the current CLI closes.');
          const summary = mode === 'execute'
            ? t('選択したタスクと配下の既存サブタスクを専用の通常CLIペインで順に実行します。公開・送信・削除は許可しません。', 'Run the selected tasks and their existing subtasks in order in a dedicated CLI pane. Publishing, sending and deleting are prohibited.') + '\n' + advance
            : t('ブレイクダウンを作成します。確認して反映するまでタスクは変更しません。', 'Create a breakdown? Tasks will stay unchanged until you review and apply it.');
          const queue = next.map((entry, index) => `${index + 1}. ${items[entry.taskId].text} → ${names[entry.agent]}`);
          if (!confirm([summary, `${t('作業フォルダ', 'Working folder')}: ${cwd}`, ...queue].join('\n'))) return;
          sources.current.clear(); void drive(next);
        } catch (failure) { setError(bridge.message(failure)); }
      }}><Play size={15} />{mode === 'execute' ? t('確認して開始', "Review and start") : t('ブレイクダウンを作成', "Create breakdown")}</button>
    </> : <div className="task-tools-running" role="status"><span>{entries.filter(entry => entry.state === 'completed').length}/{entries.length}{t('件', ' ')}{mode === 'execute' ? t('完了', "Done") : t('提案済み', "Ready for review")}</span><button type="button" className="icon-btn" title={t("このタスク後に一時停止", "Pause after this task")} aria-label={t("このタスク後に一時停止", "Pause after this task")} onClick={() => { halt.current = 'pause'; }}><Pause size={16} /></button><button type="button" className="icon-btn" title={t("実行を停止", "Stop run")} aria-label={t("実行を停止", "Stop run")} onClick={() => { halt.current = 'stop'; if (terminalJobRef.current) terminalJobRef.current.controller.abort(); else if (requestId.current) void bridge.taskStop(requestId.current).catch(failure => setError(bridge.message(failure))); }}><Square size={15} /></button></div>}
    {mode === 'execute' ? <OrchestrationTerminal job={terminalJob} fontSize={fontSize} /> : null}
    {entries.length ? <div className="task-tools-results">{entries.map(entry => <article key={entry.taskId}>
      <button type="button" className="agent-assignment-title" onClick={() => onOpenTask?.(entry.taskId)}>{items[entry.taskId]?.text || entry.taskId}</button><small>{names[entry.agent]} · {mode === 'decompose' && entry.state === 'completed' ? t('提案済み', "Ready for review") : states[entry.state]}</small>
      {entry.result ? <p>{entry.result.summary}</p> : null}{entry.error ? <p className="agent-error" role="alert">{entry.error}</p> : null}
      {entry.result?.questions.map((question, index) => <p key={index}>{question}</p>)}
      {mode === 'decompose' && entry.result?.steps.length ? <>
        {entry.result.steps.map((step, index) => <div className="task-tools-step" key={index}><input aria-label={t(`ブレイクダウン${index + 1}のタイトル`, `Breakdown step ${index + 1} title`)} disabled={running} value={step.text} onChange={event => update(entry.taskId, { result: { ...entry.result!, steps: entry.result!.steps.map((value, position) => position === index ? { ...value, text: event.target.value } : value) } })} /><select aria-label={t(`ブレイクダウン${index + 1}の担当`, `Breakdown step ${index + 1} assignee`)} disabled={running} value={step.owner} onChange={event => update(entry.taskId, { result: { ...entry.result!, steps: entry.result!.steps.map((value, position) => position === index ? { ...value, owner: event.target.value as typeof step.owner } : value) } })}><option value="ai">AI</option><option value="human">{t("人間", "Human")}</option><option value="joint">{t("共同", "Shared")}</option></select><small>{step.existingTaskId ? t('既存サブタスクを利用', "Use existing subtask") : t('新しいサブタスク', "New subtask")}</small><textarea aria-label={t(`ブレイクダウン${index + 1}のメモ`, `Breakdown step ${index + 1} notes`)} disabled={running} value={step.note} onChange={event => update(entry.taskId, { result: { ...entry.result!, steps: entry.result!.steps.map((value, position) => position === index ? { ...value, note: event.target.value } : value) } })} /><textarea aria-label={t(`ブレイクダウン${index + 1}の完了条件`, `Breakdown step ${index + 1} completion criteria`)} disabled={running} value={step.completionCriteria} onChange={event => update(entry.taskId, { result: { ...entry.result!, steps: entry.result!.steps.map((value, position) => position === index ? { ...value, completionCriteria: event.target.value } : value) } })} /></div>)}
        <button type="button" className="ghost-btn" disabled={running || entry.updatedAt === undefined || entry.result.status !== 'completed'} onClick={() => {
          try {
            if (!matchesWorkSource(taskStore.getState().items, entry.taskId, sources.current.get(entry.taskId))) throw Error(t('最新の内容の同期を待つか、ブレイクダウンを再作成してください', "Wait for the latest changes to sync or create a new breakdown"));
            if (!confirm(t('表示したブレイクダウンを反映します。既存サブタスクの変更と、新しいサブタスクの追加を行います。続けますか？', "Apply this breakdown? This will update existing subtasks and add new ones."))) return;
            taskStore.applyWorkPlan(entry.taskId, entry.updatedAt!, entry.result!, entry.agent);
            update(entry.taskId, { updatedAt: undefined });
          } catch (failure) { setError(bridge.message(failure)); }
        }}><Check size={15} />{entry.updatedAt === undefined ? t('反映済み', "Applied") : t('確認して反映', "Review and apply")}</button>
      </> : null}
      {!running && ['waiting', 'partial', 'error', 'interrupted'].includes(entry.state) ? <><textarea aria-label={t(`${items[entry.taskId]?.text}への回答`, `Reply to ${items[entry.taskId]?.text}`)} placeholder={t("回答・補足", "Reply or add context")} value={entry.reply ?? ''} onChange={event => update(entry.taskId, { reply: event.target.value })} /><button type="button" className="ghost-btn" disabled={!cwd || busy} onClick={() => retry(entry.taskId)}><RefreshCw size={14} />{t("再確認して続ける", "Review and resume")}</button></> : null}
    </article>)}{!running && entries.some(entry => ['queued', 'interrupted'].includes(entry.state)) ? <button type="button" className="ghost-btn" disabled={!cwd || busy} onClick={() => retry()}><Play size={15} />{t("未着手・中断を再開", "Resume pending and interrupted tasks")}</button> : null}</div> : null}
    {busy ? <p className="agent-error" role="status">{t("手動ペインを停止してから開始してください。", "Stop the manual panes before starting.")}</p> : null}
    {!bridge.taskToolsSupported ? <p className="agent-error" role="status">{t("この機能には更新済みのデスクトップアプリが必要です。", "Update the desktop app to use this feature.")}</p> : null}
    {mode === 'execute' && !bridge.interactiveOrchestrationSupported ? <p className="agent-error" role="status">{t("通常CLIでのオーケストレーションにはデスクトップアプリの更新が必要です。", "Update the desktop app to use orchestration with the standard CLI.")}</p> : null}
    {storageError ? <p className="agent-error" role="alert">{t("実行履歴を保存できませんでした。", "Couldn’t save run history.")}</p> : null}
    {error ? <p className="agent-error" role="alert">{error}</p> : null}
  </section>;
}
