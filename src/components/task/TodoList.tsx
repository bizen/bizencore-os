import { useAuth } from '@clerk/clerk-react';
import { useConvexAuth, useQuery } from 'convex/react';
import { activitiesByTask, type AgentInbox, type TaskActivity } from '../../lib/taskActivity';
import { BotConnections, CopyBotTask } from './BotConnections';
import { DraftPanel } from './DraftPanel';
import { runStatus, useTerminalAgent, type Run, type TerminalAgent } from './useTerminalAgent';
import { WorkCard } from './TaskWork';
import { ArrowUp, CalendarDays, Check, ChevronLeft, ChevronRight, CircleDot, Ellipsis, Inbox as InboxIcon, ListChecks, LockKeyhole, Plus, Search, Settings2, Tag, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../convex/_generated/api';
import { taskProgressDocument } from '../../lib/attachments';
import { isCloudConfigured } from '../../lib/cloudConfig';
import type { ViewMode } from '../../pages/TasksPage';
import { formatEstimate } from '../../lib/taskEstimate';
import { isLive, type Item, type ItemMap, type Row } from '../../lib/taskModel';
import { taskStore } from '../../lib/taskStore';
import { useAutoGrow } from '../../lib/useAutoGrow';
import { AppHeaderAuth } from '../AppHeaderAuth';
import { AppUpdateButton } from '../AppUpdateButton';
import { TaskHandoff } from './TaskInspector';

type Props = {
  openSettings: () => void;
  editing: boolean;
  onEdit: () => void;
  view: ViewMode;
  labels: Item[];
  onView: (view: ViewMode) => void;
  items: ItemMap;
  rows: Row[];
  remaining: number;
  todayDate: string;
  blocked: ReadonlySet<string>;
  hiddenCounts: ReadonlyMap<string, number>;
  onCollapse: (id: string) => void;
  onSearch: () => void;
  onToggle: (id: string) => void;
  onInspect: (id: string, origin: HTMLElement) => void;
};

export function TodoList(props: Props) {
  return isCloudConfigured ? <ConnectedList {...props} /> : <List {...props} account={null} inbox={null} />;
}

function ConnectedList(props: Props) {
  const { userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const account = isAuthenticated ? userId ?? null : null;
  const inbox = useQuery(api.grokBot.inbox, account ? { expectedUserId: account } : 'skip');
  return <AccountList key={account || 'offline'} {...props} account={account} inbox={inbox ?? null} />;
}

function AccountList(props: Props & { account: string | null; inbox: AgentInbox }) {
  const agent = useTerminalAgent(props.account);
  return <List {...props} agent={agent} />;
}

function List({ openSettings, editing, onEdit, items, rows, remaining, view, labels, todayDate, blocked, hiddenCounts, onCollapse,
  onView, onSearch, onToggle, onInspect, account, inbox, agent }: Props & { account: string | null; inbox: AgentInbox; agent?: TerminalAgent }) {
  const [panel, setPanel] = useState<{ taskId: string; workId?: string } | null>(null);
  const closeAgent = useCallback(() => setPanel(current => current === panel ? null : current), [panel]);
  const agentId = panel?.taskId;
  const task = agentId ? items[agentId] : undefined;
  const menu = useRef<HTMLDetailsElement>(null);
  const connections = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLDialogElement>(null);
  const label = view.startsWith('label:') ? items[view.slice(6)] : undefined;
  const today = view === 'today';
  const heading = label ? label.text.trim() || '無題のラベル' : today ? 'Today' : 'To do';
  const activity = activitiesByTask(inbox);
  const selected = agentId ? activity.get(agentId) : undefined;
  const completions = new Map(inbox?.recentCompletions?.map(row => [row.taskId, row.headline || row.summary]));
  const tasks = rows.filter(row => row.item.type === 'task');

  useEffect(() => {
    const dismiss = (event: globalThis.PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  if (panel && (editing || !isLive(task) || (task.done && !agent?.runs.has(task.id)) || task.locked ||
    selected?.work.id !== panel.workId || !tasks.some(row => row.item.id === agentId))) setPanel(null);

  return <div className="todo" data-editing={editing || undefined}>
    <header className="todo-header">
      {editing ? <button className="todo-finish" type="button" onClick={onEdit}><Check size={18} />編集を終了</button> :
        <button type="button" className="todo-round" aria-label={view === 'all' ? 'リストを選択' : 'To do に戻る'}
          onClick={() => view === 'all' ? picker.current?.showModal() : onView('all')}>
          <ChevronLeft size={26} strokeWidth={2.3} />
        </button>}
      <AppUpdateButton />
      <details ref={menu} className="todo-options" onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}>
        <summary className="todo-round" aria-label="リストのメニュー"><Ellipsis size={25} strokeWidth={2.7} /></summary>
        <nav aria-label="リストの操作" onClick={event => {
          const action = (event.target as Element).closest('button, a');
          if (menu.current && action?.parentElement === event.currentTarget) menu.current.open = false;
        }}>
          {!editing && <>
            <button type="button" onClick={onSearch}><Search />検索</button>
            <button type="button" onClick={() => onView(today ? 'all' : 'today')}><CalendarDays />{today ? 'すべてのタスク' : '今日のタスク'}</button>
            <button type="button" onClick={onEdit}><ListChecks />一括編集</button>
          </>}
          {agent?.ready && <button type="button" onClick={() => connections.current?.showModal()}><CircleDot />自分のBot</button>}
          {agent?.quick && <button type="button" onClick={() => agent.remember(null)}>
            <CircleDot />スワイプ時に毎回確認する</button>}
          {inbox && <Link to="/inbox"><InboxIcon />受信箱（{inbox.pending.length}）</Link>}
          <button type="button" onClick={openSettings}><Settings2 />設定</button>
          {isCloudConfigured && <div className="todo-account"><AppHeaderAuth /></div>}
        </nav>
      </details>
    </header>
    {agent?.ready && <dialog className="todo-sheet" ref={connections} aria-label="自分のBot">
      <div>
        <header>自分のBot<button type="button" className="todo-round" aria-label="閉じる" onClick={() => connections.current?.close()}><X size={19} /></button></header>
        <BotConnections agent={agent} />
      </div>
    </dialog>}
    <dialog className="todo-sheet todo-picker" ref={picker} aria-label="リスト" onClick={event => {
      if (event.target === event.currentTarget) picker.current?.close();
    }}>
      <div>
        <header>リスト<button type="button" className="todo-round" aria-label="閉じる" onClick={() => picker.current?.close()}><X size={19} /></button></header>
        <form method="dialog">
          <button type="submit"><ListChecks />To do<Check /></button>
          <button type="submit" onClick={() => onView('today')}><CalendarDays />Today</button>
          {labels.map(item => <button key={item.id} type="submit" onClick={() => onView(`label:${item.id}`)}>
            <Tag />{item.text.trim() || '無題のラベル'}
          </button>)}
        </form>
      </div>
    </dialog>
    {!editing && <>
      <h1><b key={view}>{heading}</b><Remaining value={remaining} /></h1>
      {tasks.length > 0 && <ul key={view} className="todo-list">
        {tasks.map(({ item }, index) => {
          const parent = item.parentId ? items[item.parentId] : undefined;
          const context = isLive(parent) && parent.id !== label?.id ? parent.text : undefined;
          const hidden = hiddenCounts.get(item.id);
          const canCollapse = item.locked && (!!hidden || tasks[index + 1]?.item.parentId === item.id);
          const work = activity.get(item.id);
          const run = agent?.runs.get(item.id);
          const request = agent?.requests.get(item.id);
          const showDraft = !work && agent?.ready && (agent.bots.length > 0 || run);
          const open = () => setPanel({ taskId: item.id, workId: work?.work.id });
          const quickStart = showDraft && !run && !item.done && !request?.error && agent.quick;
          return <TodoRow key={item.id} run={showDraft ? run : undefined} submitting={!work && request?.pending}
            submitError={!work ? request?.error : undefined} onPull={quickStart ? () => {
              setPanel(null);
              void agent.send(item, { kind: 'start', botId: quickStart });
            } : open} item={item} context={context} todayDate={todayDate}
            blocked={blocked.has(item.id)} hidden={hidden} onCollapse={canCollapse ? () => onCollapse(item.id) : undefined}
            activity={work} result={completions.get(item.id)} onToggle={() => onToggle(item.id)}
            onInspect={origin => onInspect(item.id, origin)} onAgent={open}
            agent={task?.id === item.id && <AgentPanel item={task} onClose={closeAgent}>
              {selected && account && <WorkCard key={selected.work.id} row={selected.work} canReply userId={account}
                botMode={selected.state === 'waiting' ? selected.work.botMode : undefined} />}
              {agent && (showDraft || run) && <DraftPanel key={run?.attempt ?? 0} agent={agent} item={item} run={run} close={closeAgent}
                complete={selected || blocked.has(item.id) ? undefined : () => { closeAgent(); onToggle(item.id); }} />}
              {!selected && !showDraft && <div className="bot-connect-inline">
                {agent?.ready && <details><summary>自分のBotを接続</summary><BotConnections agent={agent} /></details>}
                <CopyBotTask item={item} />
              </div>}
              {!selected && !showDraft && <TaskHandoff item={item} items={items} />}
            </AgentPanel>} />;
        })}
      </ul>}
    </>}
    <Composer today={today} todayDate={todayDate} parentId={label?.id ?? null} hidden={editing} />
    {!editing && !tasks.length && <p className="todo-empty">タスクを右にスワイプすると、AIに依頼できます。</p>}
  </div>;
}

function Remaining({ value }: { value: number }) {
  const [count, setCount] = useState({ current: value, previous: value });
  if (count.current !== value) setCount({ current: value, previous: count.current });
  return <span aria-live="polite" aria-atomic="true">
    <span key={value} className="todo-digits" data-down={value < count.previous || undefined} aria-label={`残り${value}件`}>
      {value !== count.previous && <i aria-hidden="true" data-value={count.previous} />}
      {value}
    </span>
  </span>;
}

function Composer({ today, todayDate, parentId, hidden }: { today: boolean; todayDate: string; parentId: string | null; hidden: boolean }) {
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const input = useAutoGrow(title, hidden);

  return <form hidden={hidden} className="todo-composer" data-draft={!!(title || note) || undefined}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && event.target instanceof HTMLElement) event.target.blur();
      if (event.key === 'Enter' && !event.shiftKey && event.target === input.current) {
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }
    }}
    onSubmit={event => {
      event.preventDefault();
      if (!title.trim()) {
        input.current?.focus();
        return;
      }
      const id = taskStore.insertAfter(parentId, {
        asChild: !!parentId, text: title.trim(), note: note.trim(), assignedDate: today ? todayDate : undefined,
      });
      setTitle('');
      setNote('');
      input.current?.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        const row = document.querySelector(`[data-row-id="${CSS.escape(id)}"]`);
        if (!row) return;
        row.scrollIntoView({ block: 'nearest' });
        if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
          row.animate([{ clipPath: 'inset(0 0 80%)', opacity: 0 }, { clipPath: 'inset(0)', opacity: 1 }],
            { duration: 300, easing: 'cubic-bezier(.2,.85,.22,1)' });
        }
      });
    }}>
    <label className="todo-compose-title">
      <span className="todo-ring" aria-hidden><Plus size={17} strokeWidth={2.6} /></span>
      <textarea ref={input} rows={1} placeholder="新しいタスク" aria-label="新しいタスク" enterKeyHint="done"
        value={title} onChange={event => setTitle(event.target.value)} />
    </label>
    <input className="todo-compose-note" placeholder="メモを追加" aria-label="新しいタスクのメモ"
      enterKeyHint="done" value={note} onChange={event => setNote(event.target.value)} />
    <button type="submit" aria-label="タスクを追加" disabled={!title.trim()}
      onMouseDown={event => event.preventDefault()}>
      <ArrowUp size={21} strokeWidth={2.5} aria-hidden />
    </button>
  </form>;
}

function AgentPanel({ item, children, onClose }: { item: Item; children: React.ReactNode; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    const node = panel.current;
    if (!node || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return onClose();
    node.dataset.closing = 'true';
    const animation = node.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === 'todo-collapse');
    if (!animation) return onClose();
    void animation.finished.then(onClose, () => {});
  }, [onClose]);
  useEffect(() => {
    const node = panel.current!;
    const origin = document.activeElement;
    node.querySelector('button')?.focus({ preventScroll: true });
    const reveal = () => {
      if (node.isConnected && !node.dataset.closing) node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    const opening = node.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === 'todo-expand');
    if (opening) void opening.finished.then(reveal, () => {});
    else node.scrollIntoView({ block: 'nearest' });
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && !(event.target instanceof HTMLTextAreaElement) && !document.querySelector('dialog[open], .inspector, .task-search-panel, #app-settings-panel')) close();
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      if (origin instanceof HTMLElement && document.activeElement === document.body) origin.focus({ preventScroll: true });
    };
  }, [close]);
  return <div ref={panel} role="dialog" className="todo-panel" aria-label="Agent">
    <div>
      <header><CircleDot size={21} />Agent<button type="button" className="todo-round" aria-label="閉じる" onClick={close}><X size={18} /></button></header>
      <span className="todo-sub">{item.text}</span>
      {children}
    </div>
  </div>;
}

type RowProps = {
  item: Item;
  context?: string;
  todayDate: string;
  blocked: boolean;
  hidden?: number;
  onCollapse?: () => void;
  activity?: TaskActivity;
  run?: Run;
  submitting?: boolean;
  submitError?: string;
  onPull: () => void;
  result?: string;
  onToggle: () => void;
  onInspect: (origin: HTMLElement) => void;
  onAgent: () => void;
  agent: React.ReactNode;
};

function subtitle({ item, todayDate, context, hidden }: RowProps) {
  const due = item.dueDate;
  const date = due && (due === todayDate ? '今日'
    : (due.slice(0, 4) === todayDate.slice(0, 4) ? due.slice(5) : due).replaceAll('-', '/'));
  const deadline = date && [date, item.dueTime].filter(Boolean).join(' ');
  const note = item.note?.trim().split('\n')[0];
  return [hidden && `${hidden}件`, deadline, context, note || (item.estimate && formatEstimate(item.estimate))].filter(Boolean).join(' · ');
}

const pullThreshold = 88;
type Pull = { id: number; x: number; y: number; distance: number; limit: number };

function TodoRow(props: RowProps) {
  const { item, blocked, onToggle, onAgent, onInspect, onCollapse, activity, result, run, submitting, submitError } = props;
  const pull = useRef<Pull | null>(null);
  const dragged = useRef(false);
  const [offset, setOffset] = useState(0);
  const title = item.text.trim() || '無題';
  const progress = !item.done && !activity && item.attachments ? taskProgressDocument(item.attachments)?.text : undefined;
  const native = run && run.state !== 'cancelled' ? runStatus(run) : undefined;
  const status = submitting ? { state: 'queued', label: '依頼中' }
    : submitError ? { state: 'failed', label: '要確認' } : activity ?? native;
  const state = item.done ? 'done' : status?.state ?? (progress ? 'agent' : 'idle');
  const completion = item.completedBy === 'ai' ? 'AIが完了' : '完了';
  const label = item.done ? completion : status?.label;
  const report = activity ? activity.work.headline || activity.work.text : native ? run?.headline || run?.botName : progress;
  const detail = (item.done ? result || (run?.state === 'result' && run.headline) : submitError || report) || subtitle(props);
  const canPull = !item.locked && (!item.done || run?.state === 'result');
  const agentAction = activity ? `${title}のBotとのやりとり` : native ? `${title}の依頼を開く` : `${title}をAgentに依頼`;
  const needsInput = canPull && (state === 'waiting' || (state === 'failed' && !!(run || activity)) || state === 'result' || (state === 'queued' && !!run));
  const toggleLabel = onCollapse ? (props.hidden ? 'サブタスクを展開' : 'サブタスクを収納')
    : state === 'result' ? '成果を開く' : needsInput ? `${label}の内容を開く` : blocked ? 'ロック中・完了不可' : item.done ? '未完了に戻す' : '完了にする';
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const start = pull.current;
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dragged.current) {
      if (Math.hypot(dx, dy) < 7) return;
      dragged.current = true;
      if (dx < 0 || Math.abs(dy) > dx) { pull.current = null; return; }
    }
    start.distance = Math.max(0, dx);
    const limit = start.limit;
    setOffset(Math.min(start.distance, limit + Math.max(0, dx - limit) * 0.18));
  };
  const cancel = () => { pull.current = null; setOffset(0); };

  return <li className="todo-row" data-compact={!label && !detail || undefined} data-row-id={item.id} data-state={state}
    style={{ '--pull': `${offset}px` } as CSSProperties} data-pulling={offset > 0 || undefined}>
    <div className="todo-track">
      {canPull && <div className="todo-reveal" aria-hidden="true" data-ready={offset >= pullThreshold}>
        <CircleDot size={24} strokeWidth={2.2} /><span>Agent</span>
      </div>}
      <div className="todo-front">
        <button type="button" className="todo-check" disabled={blocked && !onCollapse && !needsInput}
          aria-label={toggleLabel}
          aria-haspopup={needsInput ? 'dialog' : undefined} aria-pressed={blocked || needsInput ? undefined : item.done}
          aria-expanded={onCollapse ? !props.hidden : undefined}
          onClick={onCollapse ?? (needsInput ? onAgent : onToggle)}>
          {blocked ? onCollapse ? <ChevronRight className="todo-fold" size={22} /> : <LockKeyhole size={18} />
            : <span className="todo-ring">{item.done && <Check size={16} strokeWidth={3.2} />}</span>}
        </button>
        <button type="button" className="todo-text" aria-haspopup="dialog" onClick={event => {
          if (dragged.current && event.detail !== 0) return;
          if (run?.state === 'result' && item.done) onAgent();
          else onInspect(event.currentTarget);
        }} onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          dragged.current = false;
          if (canPull) {
            event.currentTarget.setPointerCapture(event.pointerId);
            pull.current = { id: event.pointerId, x: event.clientX, y: event.clientY, distance: 0, limit: event.currentTarget.parentElement!.clientWidth / 2 };
          }
        }} onPointerMove={move} onPointerUp={event => {
          if (event.pointerId !== pull.current?.id) return;
          const trigger = canPull && pull.current.distance >= pullThreshold;
          cancel();
          if (trigger) props.onPull();
        }} onPointerCancel={cancel} onLostPointerCapture={cancel}
          onKeyDown={event => { if (event.key === 'Escape') cancel(); }}>
          <span className="todo-title">{title}</span>
          {(label || detail) && <span className="todo-sub" key={state + detail} aria-live="polite">{label && <strong>{label}</strong>}{label && detail && ' · '}{detail}</span>}
        </button>
        {canPull && <button type="button" className="todo-agent" aria-label={agentAction} aria-haspopup="dialog" title={agentAction} onClick={onAgent}>
          <CircleDot size={21} />
        </button>}
      </div>
    </div>
    {props.agent}
  </li>;
}
