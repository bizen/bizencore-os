import { t } from '../src/lib/i18n';
import { useCallback, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bot, Columns2, ExternalLink, FolderOpen, Link2, ListTodo, Maximize2, Minimize2, Minus, PanelsTopLeft, Play, Plus, RotateCcw, Search, Settings2, Square, Tag, X } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { useLocation } from 'react-router-dom';
import '@xterm/xterm/css/xterm.css';
import * as bridge from './bridge';
import { DesktopHandoffContext, type PaneAssignment } from '../src/lib/desktopHandoff';
import { DesktopInspectorContext } from '../src/lib/desktopInspector';
import { DesktopHeaderContext } from '../src/lib/desktopHeader';
import { useTaskState } from '../src/lib/taskStore';
import { buildTaskHandoff } from '../src/lib/aiHandoff';
import { compareItems, isLive, type Item, type ItemMap } from '../src/lib/taskModel';
import { HandoffIntentControl } from '../src/components/task/HandoffIntentControl';
import { DesktopWorkspaceAccount } from './workspace-account';
import { readWorkspace, workspaceKey, writeWorkspace, type WorkspaceState } from './workspace-state';
import { BEFORE_APP_RELOAD_EVENT } from '../src/lib/prepareAppReload';
import { validateTerminalInput } from './validation';
import { readTerminalTheme } from './terminal-theme';
import { TaskScrollRail } from '../src/components/TaskScrollRail';
import { defaultUiPrefs, readUiPrefs, uiPrefsKey, writeUiPrefs, type UiPrefs } from './ui-prefs';
import { completedAssignments } from './task-notifications';
import { addAssignment } from './task-assignments';
import { TaskTools, type ToolsIntent } from './TaskTools';

type Pane = { id: string; agent: bridge.AgentId; cwd: string; assignments?: PaneAssignment[]; labelId?: string; resumeSessionId?: string; busy?: boolean; launchRequested?: boolean };
const newPane = (cwd = ''): Pane => ({ id: crypto.randomUUID(), agent: 'claude', cwd });

function labelOf(item: Item, items: ItemMap): string {
  const visited = new Set<string>();
  let parent = item.parentId ? items[item.parentId] : undefined;
  while (isLive(parent) && !visited.has(parent.id)) {
    if (parent.type === 'section') return parent.id;
    visited.add(parent.id);
    parent = parent.parentId ? items[parent.parentId] : undefined;
  }
  return '';
}

const mcpAvailable = bridge.mcpSupported;
function AgentSetup({ diagnostic }: { diagnostic: bridge.AgentDiagnostic }) {
  const [error, setError] = useState('');
  const claude = diagnostic.id === 'claude';
  const link = (title: string, url: string) => <a href={url} onClick={event => {
    event.preventDefault(); void bridge.openExternal(url).catch(failure => setError(bridge.message(failure)));
  }}>{title}<ExternalLink size={12} aria-hidden /></a>;
  return <div className="agent-setup-diagnostic">
    <strong>{diagnostic.name}</strong><small title={diagnostic.path ?? ''}>{diagnostic.path ?? t('見つかりません', "Not found")}{diagnostic.version ? ` · ${diagnostic.version}` : ''}</small>
    {diagnostic.problem ? <p role="alert">{bridge.message(diagnostic.problem)}</p> : null}
    <div>{link(t('インストール', "Install"), claude ? 'https://code.claude.com/docs/en/setup' : 'https://developers.openai.com/codex/cli')}{link(t('認証', "Sign in"), claude ? 'https://code.claude.com/docs/en/authentication' : 'https://developers.openai.com/codex/auth')}</div>
    <code>{claude ? 'curl -fsSL https://claude.ai/install.sh | bash' : 'npm install -g @openai/codex'}</code>
    {claude ? <div className="agent-auth-commands"><code>claude</code><code>/login</code></div> : <code>codex login</code>}
    {error ? <p className="agent-error" role="alert">{error}</p> : null}
  </div>;
}

function ResumePicker({ pane, update, onReady }: { pane: Pane; update: (pane: Pane) => void; onReady: (ready: boolean) => void }) {
  const [sessions, setSessions] = useState<bridge.Conversation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current) return;
      setSessions([]); setError(''); setLoading(false); onReady(false);
      if (!pane.cwd || !bridge.conversationsSupported) return;
      setLoading(true);
      const values = await bridge.conversations(pane.agent, pane.cwd);
      if (!current) return;
      const valid = values.filter(value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id));
      setSessions(valid); onReady(valid.some(value => value.id === pane.resumeSessionId));
    }).catch(failure => { if (current) setError(bridge.message(failure)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [pane.agent, pane.cwd, pane.resumeSessionId, refresh, onReady]);
  return <div className="agent-resume-picker">
    <select aria-label={t("CLIセッション", "CLI session")} value={pane.resumeSessionId ?? ''} onChange={event => update({ ...pane, resumeSessionId: event.target.value || undefined })}>
      <option value="">{t("新しいセッション", "New session")}</option>
      {pane.resumeSessionId && !sessions.some(value => value.id === pane.resumeSessionId) ? <option value={pane.resumeSessionId} disabled>{loading ? t('会話を確認中…', "Checking conversations…") : t('会話を利用できません', "Conversations unavailable")}</option> : null}
      {sessions.map(value => <option key={value.id} value={value.id}>{value.title || value.id}{Number.isFinite(value.updatedAt) ? ` · ${new Date(value.updatedAt).toLocaleDateString()}` : ''}</option>)}
    </select>
    <button type="button" className="icon-btn" title={t("会話履歴を更新", "Refresh conversation history")} aria-label={t("会話履歴を更新", "Refresh conversation history")} disabled={loading || !pane.cwd || !bridge.conversationsSupported} onClick={() => setRefresh(value => value + 1)}><RotateCcw size={14} /></button>
    {error ? <p role="alert" className="agent-error">{error}</p> : null}
  </div>;
}
function AgentLauncher({ draft, items, available, onLaunch, onClose, onAgentChange }: {
  draft: Pane; items: ItemMap; available: bridge.AgentDiagnostic[]; onLaunch: (pane: Pane) => string | null; onClose: () => void; onAgentChange: (agent: bridge.AgentId) => void;
}) {
  const agent = draft.agent;
  const [cwd, setCwd] = useState(draft.cwd);
  const [label, setLabel] = useState(draft.assignments?.[0] && items[draft.assignments[0].taskId] ? labelOf(items[draft.assignments[0].taskId], items) : draft.labelId ?? '');
  const [taskId, setTaskId] = useState(draft.assignments?.[0]?.taskId ?? '');
  const [intent, setIntent] = useState<PaneAssignment['intent']>(draft.assignments?.[0]?.intent ?? 'consult');
  const [error, setError] = useState('');
  const [choosingFolder, setChoosingFolder] = useState(false);
  const labels = Object.values(items).filter(item => isLive(item) && item.type === 'section').sort(compareItems);
  const tasks = Object.values(items).filter(item => isLive(item) && item.type === 'task' && !item.done && !item.filed && labelOf(item, items) === label).sort(compareItems);
  return <form className="agent-launcher" aria-label={t("エージェントを起動する", "Start an agent")} onSubmit={event => {
    event.preventDefault();
    const assignment = taskId ? { taskId, intent, mode: draft.assignments?.[0]?.mode ?? (mcpAvailable ? 'mcp' : 'text') } as PaneAssignment : undefined;
    const failure = onLaunch({ ...draft, agent, cwd, labelId: label || undefined, assignments: assignment ? [assignment] : [], resumeSessionId: undefined, launchRequested: true });
    if (failure) setError(failure);
  }} onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) { if (event.key === 'Enter') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
  }}>
    <div className="agent-launcher-head"><h2>{t("エージェントを起動", "Start agent")}</h2><button type="button" className="icon-btn" title={t("閉じる", "Close")} aria-label={t("起動設定を閉じる", "Close launch settings")} onClick={onClose}><X size={15} /></button></div>
    <div className="agent-launcher-grid">
    <label className="agent-launcher-field" title={agent === 'claude' ? 'Claude Code' : 'Codex'}>
      <Bot size={20} aria-hidden /><span className="agent-launcher-field-name">{t("エージェント", "Agent")}</span>
      <small>{agent === 'claude' ? 'Claude Code' : 'Codex'}</small>
      <select autoFocus aria-label={t("起動するエージェント", "Agent to start")} value={agent} onChange={event => onAgentChange(event.target.value as bridge.AgentId)}>
      <option value="claude">Claude Code</option><option value="codex">Codex</option>
    </select></label>
    <button type="button" className="agent-launcher-field agent-launcher-folder agent-folder-select" aria-label={t("作業フォルダを選択", "Choose working folder")} title={cwd || t('フォルダを選択', "Choose folder")} disabled={choosingFolder} onClick={async () => {
      setChoosingFolder(true);
      try { const value = await bridge.folder(); if (value) { setCwd(value); setError(''); } }
      catch (failure) { setError(bridge.message(failure)); }
      finally { setChoosingFolder(false); }
    }}><FolderOpen size={20} aria-hidden /><span className="agent-launcher-field-name">{t("作業フォルダ", "Working folder")}</span><small>{choosingFolder ? t('選択中…', "Choosing…") : cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd || t('未選択', "None selected")}</small></button>
    {bridge.taskHandoffSupported ? <>
      <label className="agent-launcher-field" title={items[label]?.text || t('ラベルなし', "No label")}>
        <Tag size={20} aria-hidden /><span className="agent-launcher-field-name">{t("ラベル", "Label")}<span className="agent-launcher-optional">{t("（任意）", "(optional)")}</span></span>
        <small>{items[label]?.text || t('ラベルなし', "No label")}</small>
        <select aria-label={t("ラベル", "Label")} value={label} onChange={event => { setLabel(event.target.value); setTaskId(''); }}>
        <option value="">{t("ラベルなし", "No label")}</option>{labels.map(item => <option key={item.id} value={item.id}>{item.text || t('（無題）', "(Untitled)")}</option>)}
      </select></label>
      <label className="agent-launcher-field" title={items[taskId]?.text || t('担当なし', "Unassigned")}>
        <ListTodo size={20} aria-hidden /><span className="agent-launcher-field-name">{t("タスク", "Task")}<span className="agent-launcher-optional">{t("（任意）", "(optional)")}</span></span>
        <small>{items[taskId]?.text || t('担当なし', "Unassigned")}</small>
        <select aria-label={t("担当タスク", "Assigned task")} value={taskId} onChange={event => setTaskId(event.target.value)}>
        <option value="">{t("担当なし", "Unassigned")}</option>{tasks.map(item => <option key={item.id} value={item.id}>{item.parentId && items[item.parentId]?.type === 'task' ? `${items[item.parentId].text} › ` : ''}{item.text || t('（無題）', "(Untitled)")}</option>)}
      </select></label>
    </> : null}
    </div>
    {taskId && bridge.taskHandoffSupported ? <HandoffIntentControl intent={intent} onChange={setIntent} /> : null}
    {available.find(value => value.id === agent && (!value.path || value.problem)) ? <AgentSetup diagnostic={available.find(value => value.id === agent)!} /> : null}
    {error ? <p className="agent-error" role="alert">{error}</p> : null}
    <button type="submit" className="ghost-btn agent-launch-submit" disabled={!cwd || choosingFolder || !available.find(value => value.id === agent)?.path || Boolean(taskId && !tasks.some(task => task.id === taskId))}><Play size={15} />{t("起動する", "Start")}</button>
  </form>;
}
function TaskAssignmentPicker({ pane, items, onAssign, onClose }: { pane: Pane; items: ItemMap; onAssign: (value: PaneAssignment) => string | null; onClose: () => void }) {
  const [label, setLabel] = useState(pane.assignments?.[0] && items[pane.assignments[0].taskId] ? labelOf(items[pane.assignments[0].taskId], items) : pane.labelId ?? '');
  const [taskId, setTaskId] = useState(pane.assignments?.[0]?.taskId ?? '');
  const [intent, setIntent] = useState<PaneAssignment['intent']>(pane.assignments?.[0]?.intent ?? 'consult');
  const [error, setError] = useState('');
  const labels = Object.values(items).filter(item => isLive(item) && item.type === 'section').sort(compareItems);
  const tasks = Object.values(items).filter(item => isLive(item) && item.type === 'task' && !item.done && !item.filed && labelOf(item, items) === label).sort(compareItems);
  return <div className="agent-task-picker" role="region" aria-label={t("担当タスクを選択", "Select a task to assign")}>
    <select autoFocus aria-label={t("ラベル", "Label")} value={label} onChange={event => { setLabel(event.target.value); setTaskId(''); setError(''); }}>
      <option value="">{t("ラベルなし", "No label")}</option>{labels.map(item => <option key={item.id} value={item.id}>{item.text || t('（無題）', "(Untitled)")}</option>)}
    </select>
    <select aria-label={t("担当タスク", "Assigned task")} value={taskId} onChange={event => { setTaskId(event.target.value); setError(''); }}>
      <option value="">{t("タスクを選択", "Select task")}</option>{tasks.map(item => <option key={item.id} value={item.id}>{item.parentId && items[item.parentId]?.type === 'task' ? `${items[item.parentId].text} › ` : ''}{item.text || t('（無題）', "(Untitled)")}</option>)}
    </select>
    <HandoffIntentControl intent={intent} onChange={setIntent} />
    <div className="agent-assignment-actions"><button type="button" className="ghost-btn" disabled={!tasks.some(item => item.id === taskId)} onClick={() => {
      const failure = onAssign({ taskId, intent, mode: pane.assignments?.[0]?.mode ?? (mcpAvailable ? 'mcp' : 'text') });
      if (failure) setError(failure); else onClose();
    }}><Link2 size={14} />{t("割り当て", "Assign")}</button><button type="button" className="icon-btn" title={t("閉じる", "Close")} aria-label={t("タスク選択を閉じる", "Close task picker")} onClick={onClose}><X size={14} /></button></div>
    {error ? <p role="alert" className="agent-error">{error}</p> : null}
  </div>;
}

function AgentPane({ pane, items, available, update, reportBusy, assign, close, hidden, zoomed, onZoom, onSelect, onStarted, fontSize }: {
  pane: Pane; items: ItemMap; available: bridge.AgentDiagnostic[]; update: (next: Pane | ((current: Pane) => Pane)) => void;
  reportBusy: (id: string, busy: boolean) => void; assign: (id: string | null, assignment: PaneAssignment) => string | null; close: () => void;
  hidden: boolean; zoomed: boolean; onZoom: () => void; onSelect: () => void; onStarted: (cwd: string) => void; fontSize: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const search = useRef<SearchAddon | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const gpu = useRef<{ addon: WebglAddon; contextLoss: { dispose: () => void } } | null>(null);
  const alive = useRef(false);
  const mounted = useRef(true);
  const autoLaunched = useRef(false);
  const inspector = useContext(DesktopInspectorContext);
  const [status, setStatus] = useState<'idle' | 'starting' | 'running' | 'stopping' | 'exited'>('idle');
  const [error, setError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [resumeReady, setResumeReady] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResult, setSearchResult] = useState<{ resultIndex: number; resultCount: number } | null>(null);
  const busy = status === 'starting' || status === 'running' || status === 'stopping';
  const executable = available.find(agent => agent.id === pane.agent);
  const assignments = pane.assignments ?? [];
  const launchAssignments = assignments.filter(value => {
    const task = items[value.taskId];
    return isLive(task) && task.type === 'task' && !task.done && !task.filed;
  });
  const canLaunch = pane.resumeSessionId ? resumeReady : !assignments.length || launchAssignments.length > 0;
  const releaseGpu = () => {
    const renderer = gpu.current;
    gpu.current = null;
    if (renderer) { renderer.contextLoss.dispose(); renderer.addon.dispose(); }
  };
  const enableGpu = () => {
    releaseGpu();
    try {
      const addon = new WebglAddon();
      gpu.current = { addon, contextLoss: addon.onContextLoss(releaseGpu) };
      terminal.current!.loadAddon(addon);
    } catch { releaseGpu(); } // Keep DOM rendering when GPU rendering is unavailable.
  };
  useEffect(() => { reportBusy(pane.id, busy); }, [pane.id, busy, reportBusy]);

  useEffect(() => {
    mounted.current = true;
    const term = new Terminal({
      fontFamily: 'Menlo, monospace', fontSize: 13, scrollback: 3000, cursorBlink: false,
      theme: readTerminalTheme(), minimumContrastRatio: 4.5, allowProposedApi: true,
    });
    const addon = new FitAddon();
    const searchAddon = new SearchAddon();
    term.loadAddon(addon);
    term.loadAddon(searchAddon);
    term.loadAddon(new WebLinksAddon((_event, uri) => {
      void bridge.openExternal(uri).catch(failure => { if (mounted.current) setError(bridge.message(failure)); });
    }));
    term.open(host.current!);
    terminal.current = term;
    fit.current = addon;
    search.current = searchAddon;
    const results = searchAddon.onDidChangeResults(result => { if (mounted.current) setSearchResult(result); });
    term.attachCustomKeyEventHandler(event => {
      if (!event.isComposing && event.key.toLowerCase() === 'f' && (event.metaKey || event.ctrlKey) && !event.altKey) {
        if (event.type === 'keydown') { event.preventDefault(); setSearchOpen(true); }
        return false;
      }
      return true;
    });
    // Update the renderer palette without replacing the terminal or its PTY.
    const themeObserver = new MutationObserver(() => { term.options.theme = readTerminalTheme(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    let frame = 0;
    const resize = term.onResize(({ cols, rows }) => {
      if (alive.current) void bridge.resize(pane.id, cols, rows).catch(e => {
        if (mounted.current && alive.current) setError(bridge.message(e));
      });
    });
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        addon.fit();
      });
    });
    observer.observe(host.current!);
    const validation = validateTerminalInput(term, host.current!);
    const input = term.onData(data => {
      if (alive.current) validation.input(data);
      if (alive.current) void bridge.write(pane.id, data).catch(e => {
        if (mounted.current && alive.current) setError(bridge.message(e));
      });
    });
    return () => {
      mounted.current = false;
      alive.current = false;
      void bridge.stop(pane.id).catch(() => {});
      themeObserver.disconnect(); observer.disconnect(); cancelAnimationFrame(frame); resize.dispose(); input.dispose(); results.dispose(); validation.dispose(); releaseGpu(); term.dispose();
      terminal.current = null; fit.current = null; search.current = null;
    };
  }, [pane.id]);

  useEffect(() => {
    if (!terminal.current) return;
    terminal.current.options.fontSize = fontSize;
    if (!hidden) fit.current?.fit();
  }, [fontSize, hidden]);
  useEffect(() => { if (searchOpen) searchInput.current?.focus(); }, [searchOpen]);
  const find = (value: string, previous = false) => {
    if (!value) { search.current?.clearDecorations(); terminal.current?.clearSelection(); setSearchResult(null); return; }
    const options = { decorations: { matchBackground: '#ffe07a', matchOverviewRuler: '#d99c00', activeMatchBackground: '#ffad66', activeMatchColorOverviewRuler: '#d96600' } };
    if (previous) search.current?.findPrevious(value, options);
    else search.current?.findNext(value, options);
  };
  const closeSearch = () => { setSearchOpen(false); search.current?.clearDecorations(); terminal.current?.focus(); };

  const launch = async () => {
    if (busy || !canLaunch || !pane.cwd || !executable?.path) return;
    const handoff = !pane.resumeSessionId && launchAssignments.length ? {
      ...launchAssignments[0],
      prompt: launchAssignments.map(value => buildTaskHandoff(items[value.taskId], items, value.mode, value.intent)).join('\n\n---\n\n'),
    } : undefined;
    if (handoff) {
      const summary = launchAssignments.map(value => {
        const title = items[value.taskId].text || t('（無題）', '(Untitled)');
        const action = value.intent === 'consult' ? t('検討', 'Discuss') : t('実行', 'Run');
        return t(`「${title}」を${action}`, `${action} “${title}”`);
      }).join('\n');
      if (!confirm(`${summary}\n${t(`${executable.name}へ渡して開始しますか？`, `Send to ${executable.name} and start?`)}`)) return;
    }
    setError(''); setStatus('starting');
    fit.current?.fit();
    const term = terminal.current!;
    term.reset();
    enableGpu();
    let exited = false;
    try {
      await bridge.start(pane.id, pane.agent, pane.cwd, term.cols, term.rows, event => {
        if (!mounted.current) return;
        if (event.kind === 'data') term.write(new Uint8Array(event.bytes), () => {
          if (mounted.current && event.sequence !== undefined && event.streamId) {
            void bridge.acknowledgeOutput(pane.id, event.streamId, event.sequence).catch(e => {
              if (mounted.current && alive.current) setError(bridge.message(e));
            });
          }
        });
        else {
          exited = true;
          alive.current = false;
          setStatus('exited');
          releaseGpu();
          term.writeln(`\r\n[${t('終了', 'Exited')}: ${event.code ?? t('停止', 'Stopped')}]`);
        }
      }, handoff, pane.resumeSessionId);
      if (!mounted.current) { await bridge.stop(pane.id); return; }
      onStarted(pane.cwd);
      if (handoff) update(current => ({ ...current, busy: !exited, assignments: current.assignments?.map(value => launchAssignments.some(sent => sent.taskId === value.taskId) ? { ...value, sentAt: Date.now() } : value) }));
      if (!exited) { alive.current = true; setStatus('running'); term.focus(); }
    } catch (e) {
      if (mounted.current) { releaseGpu(); setError(bridge.message(e)); setStatus('idle'); }
    }
  };
  const halt = async () => {
    if (!confirm(t('このエージェントを停止しますか？実行中の処理も終了します。', "Stop this agent? This will end any work in progress."))) return;
    setStatus('stopping');
    try { await bridge.stop(pane.id); }
    catch (e) { setError(bridge.message(e)); setStatus('running'); }
  };

  const autoLaunch = useEffectEvent(launch);
  useEffect(() => {
    if (pane.launchRequested && !autoLaunched.current) { autoLaunched.current = true; void autoLaunch(); }
  }, [pane.launchRequested]);

  return <section id={`pane-${pane.id}`} tabIndex={-1} className={`agent-pane${status === 'idle' ? ' is-idle' : ''}`} hidden={hidden} onFocusCapture={onSelect} onPointerDown={onSelect} aria-label={t(`${executable?.name ?? pane.agent}ペイン`, `${executable?.name ?? pane.agent} pane`)}>
    <header className="agent-pane-head">
      <select aria-label={t("エージェント", "Agent")} value={pane.agent} disabled={busy} onChange={e => { setResumeReady(false); update({ ...pane, agent: e.target.value as bridge.AgentId, resumeSessionId: undefined }); }}>
        <option value="claude">Claude Code</option><option value="codex">Codex</option>
      </select>
      <span className={`agent-status agent-status-${status}`} title={{ idle: t('未起動', "Idle"), starting: t('起動中', "Starting"), running: t('実行中', "Running"), stopping: t('停止中', "Stopping"), exited: t('終了', "Exited") }[status]} />
      <button type="button" className="icon-btn" disabled={busy} title={pane.cwd || t('作業フォルダを選択', "Choose working folder")} aria-label={t("作業フォルダを選択", "Choose working folder")} onClick={async () => {
        try { const cwd = await bridge.folder(); if (cwd && typeof cwd === 'string' && cwd !== pane.cwd) { setResumeReady(false); update({ ...pane, cwd, resumeSessionId: undefined }); } }
        catch (e) { setError(bridge.message(e)); }
      }}><FolderOpen size={15} /></button>
      <span className="agent-cwd" title={pane.cwd}>{pane.cwd.split('/').filter(Boolean).at(-1) || t('フォルダ未選択', "No folder selected")}</span>
      {bridge.taskHandoffSupported ? <button type="button" className="icon-btn" title={t("担当タスクを選択", "Select a task to assign")} aria-label={t("担当タスクを選択", "Select a task to assign")} aria-expanded={pickerOpen} onClick={() => setPickerOpen(value => !value)}><Link2 size={14} /></button> : null}
      <button type="button" className="icon-btn" disabled={busy ? status !== 'running' : !canLaunch || !pane.cwd || !executable?.path} title={busy ? t('停止', "Stopped") : pane.resumeSessionId ? t('会話を再開', "Resume conversation") : pane.assignments?.length ? t('タスクを渡して起動', "Assign task and start") : t('新しいセッションを起動', "Start a new session")} aria-label={busy ? t('エージェントを停止', "Stop agent") : t('エージェントを起動', "Start agent")} onClick={() => void (busy ? halt() : launch())}>
        {busy ? <Square size={14} /> : status === 'exited' ? <RotateCcw size={15} /> : <Play size={15} />}
      </button>
      <button type="button" className="icon-btn" title={zoomed ? t('全ペインを表示', "Show all panes") : t('このペインを拡大', "Expand this pane")} aria-label={t("ペインを拡大・縮小", "Toggle pane size")} aria-pressed={zoomed} onClick={onZoom}>{zoomed ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
      <button type="button" className="icon-btn" disabled={status === 'starting' || status === 'stopping'} title={t("ペインを閉じる", "Close pane")} aria-label={t("ペインを閉じる", "Close pane")} onClick={() => {
        if (!alive.current || confirm(t('実行中のエージェントを停止してペインを閉じますか？', "Stop the running agent and close this pane?"))) close();
      }}><X size={15} /></button>
    </header>
    {!busy ? <ResumePicker pane={pane} update={update} onReady={setResumeReady} /> : null}
    {pickerOpen ? <TaskAssignmentPicker pane={pane} items={items} onAssign={value => assign(pane.id, value)} onClose={() => setPickerOpen(false)} /> : null}
    {assignments.map(assignment => {
      const assigned = items[assignment.taskId];
      const task = isLive(assigned) && assigned.type === 'task' ? assigned : undefined;
      const children = task ? Object.values(items).filter(item => isLive(item) && item.type === 'task' && item.parentId === task.id) : [];
      return <div className="agent-assignment" key={assignment.taskId}>
        <div><button type="button" className="agent-assignment-title" disabled={!task || !inspector?.openTask} title={t("担当タスクの詳細を開く", "View assigned task details")} aria-label={t("担当タスクの詳細を開く", "View assigned task details")} onClick={() => task && inspector?.openTask?.(task.id)}>{task?.text || t('タスクが見つかりません', "Task not found")}</button><button type="button" className="icon-btn" title={t("担当タスクを外す（実行中の作業は停止しません）", "Unassign task (running work will continue)")} aria-label={t("担当タスクを外す", "Unassign task")} onClick={() => update({ ...pane, assignments: assignments.filter(value => value.taskId !== assignment.taskId) })}><X size={13} /></button></div>
        <small>{task ? items[labelOf(task, items)]?.text || t('ラベルなし', "No label") : t('ラベル不明', "Unknown label")} · {assignment.intent === 'consult' ? t('検討', "Discuss") : t('実行', "Run")} · {assignment.mode === 'mcp' ? 'MCP' : t('内容のみ', "Content only")} · {task?.done ? t('完了', "Done") : assignment.sentAt ? t('送信済み', "Sent") : t('未送信', "Unsent")}{children.length ? t(` · サブタスク ${children.filter(item => item.done).length}/${children.length}`, `· Subtasks ${children.filter(item => item.done).length}/${children.length}`) : ''}</small>
      </div>;
    })}
    {executable && (!executable.path || executable.problem) ? <AgentSetup diagnostic={executable} /> : null}
    {error ? <p role="alert" className="agent-error">{error}</p> : null}
    {status !== 'idle' ? <div className="agent-terminal-tools"><button type="button" className="icon-btn" title={t("ターミナルを検索", "Search terminal")} aria-label={t("ターミナルを検索", "Search terminal")} aria-expanded={searchOpen} onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}><Search size={14} /></button></div> : null}
    {searchOpen ? <form className="agent-terminal-search" role="search" onSubmit={event => { event.preventDefault(); find(query); }} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
      if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); find(query, true); }
    }}>
      <input ref={searchInput} aria-label={t("ターミナル出力を検索", "Search terminal output")} value={query} onChange={event => { setQuery(event.target.value); find(event.target.value); }} />
      <small role="status">{searchResult ? `${Math.max(0, searchResult.resultIndex + 1)}/${searchResult.resultCount}` : ''}</small>
      <button type="button" className="icon-btn" title={t("前の一致", "Previous match")} aria-label={t("前の一致", "Previous match")} disabled={!query} onClick={() => find(query, true)}><ArrowUp size={14} /></button>
      <button type="submit" className="icon-btn" title={t("次の一致", "Next match")} aria-label={t("次の一致", "Next match")} disabled={!query}><ArrowDown size={14} /></button>
      <button type="button" className="icon-btn" title={t("検索を閉じる", "Close search")} aria-label={t("検索を閉じる", "Close search")} onClick={closeSearch}><X size={14} /></button>
    </form> : null}
    <div className="agent-terminal" ref={host} />
  </section>;
}

export function AgentWorkspace({ children }: { children: ReactNode }) {
  const location = useLocation();
  const taskScroll = location.pathname === '/';
  const { items } = useTaskState();
  const account = useContext(DesktopWorkspaceAccount);
  const storageKey = account ? workspaceKey(account, import.meta.env.VITE_CONVEX_URL ?? 'unconfigured') : null;
  const preferenceKey = account ? uiPrefsKey(account, import.meta.env.VITE_CONVEX_URL ?? 'unconfigured') : null;
  const [prefs, setPrefs] = useState<UiPrefs>(() => preferenceKey ? readUiPrefs(preferenceKey) : { ...defaultUiPrefs });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prefsError, setPrefsError] = useState(false);
  const changePrefs = (next: UiPrefs) => {
    setPrefs(next);
    if (preferenceKey) setPrefsError(!writeUiPrefs(preferenceKey, next));
  };
  const [restored] = useState(() => storageKey ? readWorkspace(storageKey) : null);
  const [lastCwd, setLastCwd] = useState(restored?.lastCwd ?? '');
  const [panes, setPanes] = useState<Pane[]>(() => restored?.panes ?? []);
  const [draft, setDraft] = useState<Pane | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsBusy, setToolsBusy] = useState(false);
  const [toolsIntent, setToolsIntent] = useState<ToolsIntent>({ mode: 'execute', ids: [], serial: 0 });
  const openTools = (mode: ToolsIntent['mode'], ids: string[]) => {
    if (!toolsBusy) setToolsIntent(value => ({ mode, ids, serial: value.serial + 1 }));
    setToolsOpen(true); setDraft(null); setExpanded(false);
  };
  const [layout, setLayout] = useState<'grid' | 'tabs'>(restored?.layout ?? 'grid');
  const [activeId, setActiveId] = useState<string | null>(restored?.panes[0]?.id ?? null);
  const [focusRequest, setFocusRequest] = useState<string | null>(null);
  const [zoomId, setZoomId] = useState<string | null>(null);
  const selectedId = panes.some(pane => pane.id === activeId) ? activeId : panes[0]?.id ?? null;
  const collapsed = panes.length === 0 && !draft && !toolsOpen;
  const [available, setAvailable] = useState<bridge.AgentDiagnostic[]>([]);
  const [checkingAgents, setCheckingAgents] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(restored?.expanded ?? false);
  const showTasks = useCallback(() => setExpanded(false), []);
  const [width, setWidth] = useState(restored?.width ?? 46);
  const [setupWidth, setSetupWidth] = useState(400);
  const [inspectorHost, setInspectorHost] = useState<HTMLDivElement | null>(null);
  const [headerHost, setHeaderHost] = useState<HTMLDivElement | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorWidth, setInspectorWidth] = useState(restored?.inspectorWidth ?? 340);
  const [storageError, setStorageError] = useState(false);
  const snapshot = useRef<WorkspaceState>({ version: 1, panes, width, inspectorWidth, expanded, layout, lastCwd });
  useEffect(() => { snapshot.current = { version: 1, panes, width, inspectorWidth, expanded, layout, lastCwd }; }, [panes, width, inspectorWidth, expanded, layout, lastCwd]);
  useEffect(() => {
    if (!storageKey) return;
    const timer = setTimeout(() => setStorageError(!writeWorkspace(storageKey, snapshot.current)), 150);
    return () => clearTimeout(timer);
  }, [storageKey, panes, width, inspectorWidth, expanded, layout, lastCwd]);
  useEffect(() => {
    if (!storageKey) return;
    const flush = (event?: Event) => { if (!writeWorkspace(storageKey, snapshot.current)) event?.preventDefault(); };
    window.addEventListener('pagehide', flush);
    window.addEventListener(BEFORE_APP_RELOAD_EVENT, flush);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener(BEFORE_APP_RELOAD_EVENT, flush); flush(); };
  }, [storageKey]);
  const [workspaceWidth, setWorkspaceWidth] = useState(window.innerWidth);
  const [compactTasks, setCompactTasks] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const taskContainer = useRef<HTMLDivElement>(null);
  const taskScroller = useRef<HTMLDivElement>(null);
  const maxInspectorWidth = Math.min(460, Math.max(280, workspaceWidth - (collapsed ? 326 : 556)));
  const visibleInspectorWidth = Math.min(inspectorWidth, maxInspectorWidth);
  const resizingSetup = Boolean(draft && !panes.length && !inspectorOpen);
  const maxSetupWidth = Math.max(280, workspaceWidth - 356);
  const visibleSetupWidth = Math.min(setupWidth, maxSetupWidth);
  const showInspector = useCallback((open: boolean) => {
    setInspectorOpen(open);
    if (open) setExpanded(false);
  }, []);
  const [taskOpener, setTaskOpener] = useState<((id: string) => void) | null>(null);
  const registerTaskOpener = useCallback((opener: ((id: string) => void) | null) => setTaskOpener(() => opener), []);
  const panesRef = useRef(panes);
  useEffect(() => { panesRef.current = panes; }, [panes]);
  const [managedCompletion, setManagedCompletion] = useState(false);
  useEffect(() => {
    const changed = (event: Event) => setManagedCompletion((event as CustomEvent).detail === true);
    window.addEventListener('bizencore:managed-completion', changed);
    return () => window.removeEventListener('bizencore:managed-completion', changed);
  }, []);
  const previousAssigned = useRef<Parameters<typeof completedAssignments>[0]>([]);
  useEffect(() => {
    const current = panes.flatMap(pane => (pane.assignments ?? []).flatMap(assignment => {
      const task = items[assignment.taskId];
      return isLive(task) && task.type === 'task' ? [{ paneId: pane.id, taskId: task.id, title: task.text || t('（無題）', "(Untitled)"), done: task.done === true, completedBy: task.completedBy }] : [];
    }));
    const completed = completedAssignments(previousAssigned.current, current);
    previousAssigned.current = current;
    if (!account || managedCompletion || !prefs.completionNotifications || !bridge.notificationsSupported) return;
    for (const task of completed) void bridge.notify({ paneId: task.paneId, title: t('タスク完了', "Task complete"), body: task.title }).catch(failure => setError(bridge.message(failure)));
  }, [items, panes, account, prefs.completionNotifications, managedCompletion]);
  useEffect(() => bridge.onFocusPane(id => {
    if (!panesRef.current.some(pane => pane.id === id)) return;
    setDraft(null); setActiveId(id); setZoomId(value => value ? id : null);
    setFocusRequest(id);
  }), []);
  useEffect(() => {
    if (!focusRequest) return;
    const frame = requestAnimationFrame(() => {
      const pane = document.getElementById(`pane-${focusRequest}`);
      (pane?.classList.contains('is-idle') ? pane : pane?.querySelector<HTMLElement>('.xterm-helper-textarea') ?? pane)?.focus();
      setFocusRequest(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest, selectedId]);
  const reportBusy = useCallback((id: string, busy: boolean) => setPanes(values => values.map(pane => pane.id === id && pane.busy !== busy ? { ...pane, busy } : pane)), []);
  const assign = (id: string | null, assignment: PaneAssignment, verified = false) => {
    if (toolsBusy) return t('オーケストレーション・ブレイクダウンを停止してから割り当ててください', "Stop orchestration or breakdown before assigning a task");
    const task = items[assignment.taskId];
    if (!verified && (!isLive(task) || task.type !== 'task' || task.done || task.filed)) return t('未完了のタスクを選択してください', "Select an open task");
    if (assignment.mode === 'mcp' && !mcpAvailable) return t('このデスクトップではMCP接続を利用できません', "MCP is unavailable in this desktop app");
    const current = panesRef.current;
    const target = id === null ? newPane(lastCwd) : current.find(pane => pane.id === id);
    if (!target || (id === null && current.length >= 8)) return t('利用可能なペインを選択してください', "Select an available pane");
    if (verified && !target.busy) return t('実行中のターミナルにのみ着手を反映できます', "You can only mark work as started in a running terminal");
    try {
      const values = addAssignment(id === null ? [...current, { ...target, labelId: task ? labelOf(task, items) || undefined : undefined }] : current, target.id, { ...assignment, sentAt: assignment.sentAt });
      if (id === null) { setDraft(values.at(-1)!); setExpanded(false); return null; }
      if (!target.busy) values[values.findIndex(value => value.id === target.id)].resumeSessionId = undefined;
      panesRef.current = values;
      snapshot.current = { ...snapshot.current, panes: values };
      setPanes(values); setActiveId(id); if (zoomId) setZoomId(id); setExpanded(false);
      return null;
    } catch (failure) { return bridge.message(failure); }
  };
  const taskStarted = useEffectEvent((request: bridge.TaskStartRequest) => {
    const failure = request.expiresAt < Date.now() ? t('着手通知の有効期限が切れました', "The start notification has expired") : assign(request.paneId, { ...request.assignment, sentAt: Date.now() }, true);
    void bridge.replyTaskStart(request.requestId, failure).catch(failure => setError(bridge.message(failure)));
  });
  useEffect(() => bridge.onTaskStart(taskStarted), []);
  const createAgent = (next: Pane) => {
    if (toolsBusy) return t('オーケストレーション・ブレイクダウンを停止してから起動してください', "Stop orchestration or breakdown before starting an agent");
    const current = panesRef.current;
    if (current.length >= 8) return t('エージェントは8件まで起動できます', "You can run up to 8 agents");
    if (!next.cwd || !available.find(agent => agent.id === next.agent)?.path) return t('エージェントと作業フォルダを選択してください', "Choose an agent and a working folder");
    for (const assignment of next.assignments ?? []) {
      const task = items[assignment.taskId];
      if (!isLive(task) || task.type !== 'task' || task.done || task.filed) return t('未完了のタスクを選択してください', "Select an open task");
      if (current.some(pane => pane.assignments?.some(value => value.taskId === task.id))) return t('このタスクは別のペインに割り当て済みです', "This task is already assigned to another pane");
    }
    panesRef.current = [...current, next];
    setPanes(panesRef.current); setActiveId(next.id); setZoomId(null); setDraft(null); setExpanded(false);
    return null;
  };
  const moveSelected = (direction: -1 | 1) => setPanes(values => {
    const index = values.findIndex(pane => pane.id === selectedId), target = index + direction;
    if (index < 0 || target < 0 || target >= values.length) return values;
    const next = [...values]; [next[index], next[target]] = [next[target], next[index]];
    return next;
  });
  const checkAgents = async () => {
    setCheckingAgents(true);
    try { setAvailable(await bridge.agentDiagnostics()); setError(''); }
    catch (failure) { setError(bridge.message(failure)); }
    finally { setCheckingAgents(false); }
  };
  useEffect(() => {
    if (bridge.nativeDesktop) void bridge.agentDiagnostics().then(setAvailable).catch(failure => setError(bridge.message(failure)));
  }, []);
  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target === container.current) setWorkspaceWidth(entry.contentRect.width);
        else setCompactTasks(entry.contentRect.width < 440);
      }
    });
    observer.observe(container.current!);
    observer.observe(taskContainer.current!);
    return () => observer.disconnect();
  }, []);

  return <DesktopHandoffContext.Provider value={bridge.taskHandoffSupported ? {
    mcpAvailable,
    agentName: draft?.agent === 'codex' ? 'Codex' : 'Claude Code',
    openTools: bridge.taskToolsSupported ? openTools : undefined,
    panes: panes.map((pane, index) => ({ id: pane.id, name: `${index + 1}: ${pane.agent === 'claude' ? 'Claude Code' : 'Codex'}${(pane.assignments ?? []).map(value => ` · ${items[value.taskId]?.text || t('（不明）', "(Unknown)")}`).join('')}`, busy: Boolean(pane.busy), taskIds: pane.assignments?.map(value => value.taskId) })), assign,
  } : null}><DesktopInspectorContext.Provider value={{ host: inspectorHost, open: inspectorOpen, setOpen: showInspector, registerTaskOpener, openTask: taskOpener ?? undefined }}><DesktopHeaderContext.Provider value={{ host: headerHost, showTasks }}>
  <div className="desktop-shell">
  <div className="desktop-header" ref={setHeaderHost} />
  <div ref={container} className={`desktop-workspace${expanded && (panes.length || toolsOpen) ? ' is-expanded' : ''}${inspectorOpen ? ' has-inspector' : ''}${collapsed ? ' agents-collapsed' : ''}${draft && !panes.length ? ' agents-setup' : ''}`} style={{
    '--task-fraction': `${width}fr`, '--agent-fraction': `${100 - width}fr`, '--inspector-width': `${visibleInspectorWidth}px`,
    '--setup-width': `${visibleSetupWidth}px`,
  } as React.CSSProperties}>
    <div ref={taskContainer} className={`desktop-task-column${taskScroll ? ' has-scroll-rail' : ''}`}>
      <div ref={taskScroller} id="desktop-task-scroll-content" className={`desktop-tasks${compactTasks ? ' is-compact' : ''}`}>{children}</div>
      {taskScroll ? <TaskScrollRail container={taskScroller} controls="desktop-task-scroll-content" /> : null}
    </div>
    <div role="separator" aria-label={resizingSetup ? t('エージェント選択画面の幅', "Agent selector width") : t('タスク画面の幅', "Task view width")} aria-orientation="vertical" aria-valuemin={resizingSetup ? 280 : 30} aria-valuemax={resizingSetup ? maxSetupWidth : 65} aria-valuenow={resizingSetup ? visibleSetupWidth : width} tabIndex={0}
      className="desktop-divider desktop-task-divider" onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          if (resizingSetup) setSetupWidth(Math.max(280, Math.min(maxSetupWidth, visibleSetupWidth + (e.key === 'ArrowLeft' ? 16 : -16))));
          else setWidth(value => Math.max(30, Math.min(65, value + (e.key === 'ArrowLeft' ? -2 : 2))));
        }
      }} onPointerDown={e => {
        e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
      }} onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const rect = container.current!.getBoundingClientRect();
        if (resizingSetup) {
          setSetupWidth(Math.max(280, Math.min(maxSetupWidth, rect.right - e.clientX - 6)));
          return;
        }
        const availableWidth = rect.width - (inspectorOpen ? visibleInspectorWidth + 12 : 6);
        setWidth(Math.max(30, Math.min(65, (e.clientX - rect.left) / availableWidth * 100)));
      }} onPointerUp={e => e.currentTarget.releasePointerCapture(e.pointerId)} />
    <div className="desktop-inspector" ref={setInspectorHost} hidden={!inspectorOpen} />
    <div role="separator" aria-label={t("詳細パネルの幅", "Details panel width")} aria-orientation="vertical" aria-valuemin={280} aria-valuemax={maxInspectorWidth} aria-valuenow={visibleInspectorWidth} tabIndex={0}
      hidden={!inspectorOpen} className="desktop-divider desktop-inspector-divider" onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault(); setInspectorWidth(Math.max(280, Math.min(maxInspectorWidth, visibleInspectorWidth + (e.key === 'ArrowLeft' ? -16 : 16))));
        }
      }} onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId) || !inspectorHost) return;
        setInspectorWidth(Math.max(280, Math.min(maxInspectorWidth, e.clientX - inspectorHost.getBoundingClientRect().left)));
      }} onPointerUp={e => e.currentTarget.releasePointerCapture(e.pointerId)} />
    <aside className="desktop-agents" aria-label={t("エージェント", "Agent")} onKeyDown={event => event.stopPropagation()}>
      <header className="agent-toolbar"><span className="agent-toolbar-name"><Bot size={16} /><span>agents <small>{toolsBusy ? 1 : panes.length}/8</small></span></span>
        <div>
          {bridge.taskToolsSupported ? <button type="button" className="icon-btn" title={t("オーケストレーション・ブレイクダウン", "Orchestration and Breakdown")} aria-label={t("作業ツールを開く", "Open task tools")} aria-expanded={toolsOpen} onClick={() => { setToolsOpen(value => !value); setDraft(null); setExpanded(false); }}><ListTodo size={16} /></button> : null}
          <button type="button" className="icon-btn" title={t("ターミナル設定", "Terminal settings")} aria-label={t("ターミナル設定", "Terminal settings")} aria-expanded={settingsOpen} onClick={() => setSettingsOpen(value => !value)}><Settings2 size={16} /></button>
          {panes.length || toolsOpen ? <button type="button" className="icon-btn" title={expanded ? t('タスク画面を表示', "Show task view") : t('エージェント画面を拡大', "Expand agent view")} aria-label={t("エージェント画面を拡大・縮小", "Toggle agent view size")} aria-pressed={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button> : null}
          <button type="button" className="icon-btn" title={t("エージェントを追加", "Add agent")} aria-label={t("エージェントを追加", "Add agent")} disabled={panes.length >= 8 || toolsBusy} onClick={() => { setToolsOpen(false); setDraft(newPane(lastCwd)); setExpanded(false); }}><Plus size={17} /></button>
        </div>
      </header>
      {storageKey ? <TaskTools key={storageKey} storageKey={`${storageKey}.task-tools.v1`} available={available} cwd={lastCwd} busy={panes.some(pane => pane.busy)} intent={toolsIntent} hidden={!toolsOpen} onClose={() => setToolsOpen(false)} onCwd={setLastCwd} onBusy={setToolsBusy} onOpenTask={taskOpener ?? undefined} fontSize={prefs.terminalFontSize} /> : null}
      {settingsOpen ? <div className="agent-settings" role="region" aria-label={t("ターミナル設定", "Terminal settings")} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); setSettingsOpen(false); }
      }}>
        <div className="agent-settings-font"><span>{t("ターミナルの文字サイズ", "Terminal font size")}</span><button type="button" className="icon-btn" title={t("ターミナルの文字を小さく", "Decrease terminal font size")} aria-label={t("文字を小さく", "Decrease font size")} disabled={prefs.terminalFontSize <= 10} onClick={() => changePrefs({ ...prefs, terminalFontSize: prefs.terminalFontSize - 1 })}><Minus size={14} /></button><output aria-label={t("ターミナル文字サイズ", "Terminal font size")}>{prefs.terminalFontSize} px</output><button type="button" className="icon-btn" title={t("ターミナルの文字を大きく", "Increase terminal font size")} aria-label={t("文字を大きく", "Increase font size")} disabled={prefs.terminalFontSize >= 24} onClick={() => changePrefs({ ...prefs, terminalFontSize: prefs.terminalFontSize + 1 })}><Plus size={14} /></button></div>
        <label><input type="checkbox" checked={prefs.completionNotifications} disabled={!account || !bridge.notificationsSupported} onChange={event => changePrefs({ ...prefs, completionNotifications: event.target.checked })} />{t("担当タスクの完了を通知", "Notify me when assigned tasks are complete")}</label>
        <details><summary>{t("エージェント診断", "Agent diagnostics")}</summary><button type="button" className="icon-btn" title={t("診断を更新", "Refresh diagnostics")} aria-label={t("診断を更新", "Refresh diagnostics")} disabled={checkingAgents} onClick={() => void checkAgents()}><RotateCcw size={14} /></button>{available.map(agent => <AgentSetup key={agent.id} diagnostic={agent} />)}</details>
        {prefsError ? <p className="agent-error" role="alert">{t("設定を保存できませんでした。", "Couldn’t save settings.")}</p> : null}
      </div> : null}
      {draft ? <div className="agent-launcher-stage"><AgentLauncher key={draft.id} draft={draft} items={items} available={available} onLaunch={createAgent} onAgentChange={agent => setDraft(current => current ? { ...current, agent } : null)} onClose={() => setDraft(null)} /></div> : null}
      {panes.length ? <div className="agent-navigation">
        <div role="group" aria-label={t("ペインの表示方法", "Pane layout")}><button type="button" className="icon-btn" title={t("並列表示", "Side by side")} aria-label={t("並列表示", "Side by side")} aria-pressed={layout === 'grid' && !zoomId} onClick={() => { setLayout('grid'); setZoomId(null); }}><Columns2 size={15} /></button><button type="button" className="icon-btn" title={t("タブ表示", "Tabs")} aria-label={t("タブ表示", "Tabs")} aria-pressed={layout === 'tabs' || Boolean(zoomId)} onClick={() => { setLayout('tabs'); setZoomId(null); }}><PanelsTopLeft size={15} /></button></div>
        <div role="tablist" aria-label={t("エージェントペイン", "Agent panes")}>{panes.map((pane, index) => <button key={pane.id} id={`pane-tab-${pane.id}`} type="button" role="tab" aria-selected={selectedId === pane.id} aria-controls={`pane-${pane.id}`} tabIndex={selectedId === pane.id ? 0 : -1} title={`${pane.agent === 'claude' ? 'Claude Code' : 'Codex'}${(pane.assignments ?? []).map(value => ` · ${items[value.taskId]?.text || t('（無題）', "(Untitled)")}`).join('')}`} onClick={() => { setActiveId(pane.id); if (zoomId) setZoomId(pane.id); }} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const target = event.key === 'Home' ? 0 : event.key === 'End' ? panes.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + panes.length) % panes.length;
          setActiveId(panes[target].id); if (zoomId) setZoomId(panes[target].id);
          document.getElementById(`pane-tab-${panes[target].id}`)?.focus();
        }}>{index + 1}<span className={pane.busy ? 'is-running' : ''} /></button>)}</div>
        <div role="group" aria-label={t("ペインの順序", "Pane order")}><button type="button" className="icon-btn" title={t("選択ペインを前へ", "Move selected pane earlier")} aria-label={t("選択ペインを前へ", "Move selected pane earlier")} disabled={selectedId === panes[0]?.id} onClick={() => moveSelected(-1)}><ArrowLeft size={14} /></button><button type="button" className="icon-btn" title={t("選択ペインを後ろへ", "Move selected pane later")} aria-label={t("選択ペインを後ろへ", "Move selected pane later")} disabled={selectedId === panes.at(-1)?.id} onClick={() => moveSelected(1)}><ArrowRight size={14} /></button></div>
      </div> : null}
      {!bridge.nativeDesktop ? <p className="agent-error" role="status">{t("エージェントの起動はデスクトップアプリで利用できます。", "Start agents in the desktop app.")}</p> : null}
      {error ? <p className="agent-error" role="alert">{error}</p> : null}
      {storageError ? <p className="agent-error" role="alert">{t("ペインの配置を保存できませんでした。", "Couldn’t save the pane layout.")}</p> : null}
      <div className={`agent-grid${layout === 'tabs' || zoomId ? ' is-single' : ''}`} data-count={panes.length}>
        {panes.map(pane => <AgentPane key={pane.id} pane={pane} items={items} available={available} reportBusy={reportBusy} assign={assign} onStarted={setLastCwd} fontSize={prefs.terminalFontSize}
          hidden={(layout === 'tabs' || Boolean(zoomId)) && pane.id !== selectedId} zoomed={zoomId === pane.id}
          onSelect={() => setActiveId(pane.id)} onZoom={() => { setActiveId(pane.id); setZoomId(value => value === pane.id ? null : pane.id); }}
          update={next => { const values = panesRef.current.map(value => value.id === pane.id ? (typeof next === 'function' ? next(value) : next) : value); panesRef.current = values; setPanes(values); }}
          close={() => { if (zoomId === pane.id) setZoomId(null); setPanes(values => values.filter(value => value.id !== pane.id)); }} />)}
      </div>
    </aside>
  </div></div></DesktopHeaderContext.Provider></DesktopInspectorContext.Provider></DesktopHandoffContext.Provider>;
}
