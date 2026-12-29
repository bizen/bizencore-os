import { useAuth } from '@clerk/clerk-react';
import { useConvexAuth, useQuery } from 'convex/react';
import { activitiesByTask, taskTurn, type AgentInbox } from '../../lib/taskActivity';
import { BotConnections, CopyBotTask } from './BotConnections';
import { DraftPanel } from './DraftPanel';
import { runStatus, useTerminalAgent, type TerminalAgent } from './useTerminalAgent';
import { WorkCard } from './TaskWork';
import { ArrowUp, CalendarDays, Check, ChevronLeft, ListFilter, ListTree, CircleDot, Ellipsis, Inbox as InboxIcon, ListChecks, Search, Send, Settings2, Tag, UserRound, X } from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../convex/_generated/api';
import { useBatchEdit } from './BatchEdit';
import { isCloudConfigured } from '../../lib/cloudConfig';
import type { ViewMode } from '../../pages/TasksPage';
import { TodoRow } from './TodoRow';
import { isLive, type Item, type ItemMap, type Row } from '../../lib/taskModel';
import { taskStore } from '../../lib/taskStore';
import { useAutoGrow } from '../../lib/useAutoGrow';
import { AppHeaderAuth } from '../AppHeaderAuth';
import { AppUpdateButton } from '../AppUpdateButton';
import { TaskHandoff } from './TaskInspector';

export type ListActions = {
  openAgent: (taskId: string) => void;
  deleteConfirmed: (taskId: string) => void;
};

const views = [
  { id: 'mine', name: '自分の番', icon: UserRound },
  { id: 'all', name: 'すべて', icon: ListChecks },
  { id: 'delegated', name: '任せてる', icon: Send },
] as const;
type Lens = typeof views[number]['id'];

type Props = {
  listRef: Ref<ListActions>;
  openSettings: () => void;
  editing: boolean;
  onEdit: () => void;
  view: ViewMode;
  labels: Item[];
  onView: (view: ViewMode) => void;
  items: ItemMap;
  rows: Row[];
  allRows: Row[];
  completing: ReadonlyMap<string, number>;
  remaining: number;
  todayDate: string;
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

function List({ listRef, openSettings, editing, onEdit, items, rows, allRows, completing, remaining, view, labels, todayDate, hiddenCounts, onCollapse,
  onView, onSearch, onToggle, onInspect, account, inbox, agent }: Props & { account: string | null; inbox: AgentInbox; agent?: TerminalAgent }) {
  const [lens, setLens] = useState<Lens>('mine');
  const [panel, setPanel] = useState<{ taskId: string; workId?: string } | null>(null);
  const closeAgent = useCallback(() => setPanel(current => current === panel ? null : current), [panel]);
  const agentId = panel?.taskId;
  const task = agentId ? items[agentId] : undefined;
  const menu = useRef<HTMLDetailsElement>(null);
  const connections = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLDialogElement>(null);
  const label = view.startsWith('label:') ? items[view.slice(6)] : undefined;
  const today = view === 'today';
  const current = view === 'all' ? lens : view;
  const filtered = current === 'mine' || current === 'delegated';
  const switchTo = (next: Lens) => {
    setPanel(null);
    setLens(next);
    onView('all');
    window.scrollTo(0, 0);
  };
  const activity = activitiesByTask(inbox);
  const selected = agentId ? activity.get(agentId) : undefined;
  const completions = new Map(inbox?.recentCompletions?.map(row => [row.taskId, row.headline || row.summary]));
  const counts = { mine: 0, all: 0, delegated: 0 };
  const tasks = filtered ? [] : rows.filter(row => row.item.type === 'task');
  for (const row of allRows) {
    const { item } = row;
    if (item.type !== 'task' || (item.done && !completing.has(item.id))) continue;
    const run = agent?.runs.get(item.id);
    const request = agent?.requests.get(item.id);
    const status = activity.get(item.id)?.state ?? (request?.error ? 'failed' :
      run && run.state !== 'cancelled' ? runStatus(run, agent?.dotMode(run)).state : undefined);
    const turn = taskTurn(item, todayDate, status);
    if (!item.done) {
      counts.all++;
      if (turn) counts[turn]++;
    }
    if (filtered && turn === current) tasks.push(row);
  }
  const batch = useBatchEdit(tasks, items, todayDate, id => {
    const state = agent?.runs.get(id)?.state;
    return activity.has(id) || !!agent?.requests.get(id)?.pending ||
      state === 'queued' || state === 'running' || state === 'question';
  });

  useImperativeHandle(listRef, () => ({
    openAgent: taskId => {
      if (filtered && !tasks.some(row => row.item.id === taskId)) switchTo('all');
      setPanel({ taskId, workId: activity.get(taskId)?.work.id });
    },
    deleteConfirmed: batch.deleteConfirmed,
  }));

  useEffect(() => {
    const dismiss = (event: globalThis.PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  if (panel && (editing || !isLive(task) || (task.done && !agent?.runs.has(task.id)) ||
    selected?.work.id !== panel.workId || !tasks.some(row => row.item.id === agentId))) setPanel(null);

  return <div className="todo" data-editing={editing || undefined} data-batch={batch.active || undefined}>
    {batch.active ? batch.header : <header className="todo-header">
      {editing ? <button className="todo-finish" type="button" onClick={onEdit}><Check size={18} />編集を終了</button> :
        <button type="button" className="todo-round" aria-label={view === 'all' ? 'リストを選択' : '一覧に戻る'}
          onClick={() => view === 'all' ? picker.current?.showModal() : onView('all')}>
          {view === 'all' ? <ListFilter size={23} /> : <ChevronLeft size={26} strokeWidth={2.3} />}
        </button>}
      {editing && <button className="edit-lists" aria-label="リストを選択" type="button" onClick={() => picker.current?.showModal()}>
        <Tag size={18} /><span>{label?.text.trim() || 'リスト'}</span>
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
            <button type="button" onClick={() => today ? switchTo('all') : onView('today')}><CalendarDays />{today ? 'すべてのタスク' : '今日のタスク'}</button>
            <button type="button" onClick={() => { setPanel(null); batch.start(); }}><ListChecks />一括編集</button>
            <button type="button" onClick={onEdit}><ListTree />階層・ボード編集</button>
          </>}
          {agent?.ready && <button type="button" onClick={() => connections.current?.showModal()}><CircleDot />自分のBot</button>}
          {agent?.quick && <button type="button" onClick={() => agent.remember(null)}>
            <CircleDot />スワイプ時に毎回確認する</button>}
          {inbox && <Link to="/inbox"><InboxIcon />受信箱（{inbox.pending.length}）</Link>}
          <button type="button" onClick={openSettings}><Settings2 />設定</button>
          {isCloudConfigured && <div className="todo-account"><AppHeaderAuth /></div>}
        </nav>
      </details>
    </header>}
    {agent?.ready && <dialog className="todo-sheet" ref={connections} aria-label="自分のBot"
      onClick={event => { if (event.target === event.currentTarget) connections.current?.close(); }}>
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
          <button type="submit" onClick={() => switchTo('all')}><ListChecks />すべて{current === 'all' && <Check />}</button>
          <button type="submit" onClick={() => onView('today')}><CalendarDays />今日{today && <Check />}</button>
          {labels.map(item => <button key={item.id} type="submit" onClick={() => onView(`label:${item.id}`)}>
            <Tag />{item.text.trim() || '無題のラベル'}{label?.id === item.id && <Check />}
          </button>)}
        </form>
      </div>
    </dialog>
    {!editing && <>
      {!batch.active && <ViewBar current={view === 'all' ? lens : null} counts={counts} onChange={switchTo} />}
      {(batch.active || view !== 'all') && <h1><b key={view}>
        {label ? label.text.trim() || '無題のラベル' : today ? '今日' : views.find(v => v.id === lens)?.name}
      </b>{!batch.active && <Remaining value={remaining} />}</h1>}
      {batch.active && !tasks.length && <p className="todo-empty">選択できるタスクがありません。</p>}
      {tasks.length > 0 && <ul key={current} className="todo-list">
        {tasks.map(({ item }, index) => {
          const parent = item.parentId ? items[item.parentId] : undefined;
          const context = isLive(parent) && parent.id !== label?.id ? parent.text : undefined;
          const hidden = filtered ? undefined : hiddenCounts.get(item.id);
          const canCollapse = !filtered && (!!hidden || tasks[index + 1]?.item.parentId === item.id);
          const work = activity.get(item.id);
          const run = agent?.runs.get(item.id);
          const request = agent?.requests.get(item.id);
          const showDraft = !work && agent?.ready && (agent.bots.length > 0 || run);
          const open = () => setPanel({ taskId: item.id, workId: work?.work.id });
          const quickStart = showDraft && (!run || run.state === 'cancelled') && !item.done && !request?.error && agent.quick;
          const reader = !work && (run?.state === 'result' || run?.state === 'question');
          const draft = task?.id === item.id && agent && (showDraft || run) &&
            <DraftPanel key={run?.attempt ?? 0} agent={agent} item={item} run={run} close={closeAgent}
              reader={reader ? {
                inspect: origin => { closeAgent(); onInspect(item.id, origin); },
                complete: () => { closeAgent(); onToggle(item.id); },
              } : undefined} />;
          return <TodoRow key={item.id} selected={batch.selection?.has(item.id)} onSelect={batch.active ? batch.toggle : undefined}
            run={showDraft ? run : undefined} showReplyPreview={current === 'mine'}
            onDelete={() => batch.swipeDelete(item.id)} dotAuto={agent?.dotMode(run)} submitting={!work && request?.pending}
            submitError={!work ? request?.error : undefined} onPull={quickStart ? () => {
              if (agent.dot?.id === quickStart && !agent.automatic && !agent.pendingIds) open();
              else setPanel(null);
              void agent.send(item, { kind: 'start', botId: quickStart });
            } : open} item={item} context={context} todayDate={todayDate}
            hidden={hidden} onCollapse={canCollapse ? () => onCollapse(item.id) : undefined}
            activity={work} result={completions.get(item.id)} onToggle={() => onToggle(item.id)}
            onInspect={origin => onInspect(item.id, origin)} onAgent={open}
            agent={reader ? draft : task?.id === item.id && <AgentPanel item={task} onClose={closeAgent}>
              {selected && account && <WorkCard key={selected.work.id} row={selected.work} canReply userId={account}
                botMode={selected.state === 'waiting' ? selected.work.botMode : undefined} />}
              {draft}
              {!selected && !showDraft && <div className="bot-connect-inline">
                {agent?.ready && <details><summary>自分のBotを接続</summary><BotConnections agent={agent} /></details>}
                <CopyBotTask item={item} />
              </div>}
              {!selected && !showDraft && <TaskHandoff item={item} items={items} />}
            </AgentPanel>} />;
        })}
      </ul>}
    </>}
    <Composer today={today || current === 'mine'} todayDate={todayDate} parentId={label?.id ?? null} hidden={editing || batch.active || current === 'delegated'} />
    {batch.controls}
    {!editing && !batch.active && !tasks.length && <p className="todo-empty">
      {current === 'mine' ? 'ここに書くか、「すべて」からタスクを開いて「今日」を選べます。'
        : current === 'delegated' ? 'タスクを右にスワイプしてBotに任せると、ここに表示されます。質問や成果は「自分の番」に届きます。'
        : '右スワイプでBotに依頼、左スワイプで削除できます。'}
    </p>}
  </div>;
}

function ViewBar({ current, counts, onChange }: {
  current: Lens | null; counts: Record<Lens, number>; onChange: (view: Lens) => void;
}) {
  const drag = useRef<{ pointer: number; start: number; left: number; step: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);

  return <nav className="todo-views" aria-label="タスクの表示" data-view={current}
    onPointerMove={event => {
      const gesture = drag.current;
      if (!gesture || gesture.pointer !== event.pointerId) return;
      if (!gesture.moved && Math.abs(event.clientX - gesture.start) < 5) return;
      gesture.moved = true;
      const index = (event.clientX - gesture.left) / gesture.step - .5;
      event.currentTarget.style.setProperty('--drag', Math.max(0, Math.min(2, index)) * 100 + '%');
    }}
    onPointerUp={event => {
      const gesture = drag.current;
      if (!gesture || gesture.pointer !== event.pointerId || !gesture.moved) return;
      skipClick.current = true;
      const index = Math.floor((event.clientX - gesture.left) / gesture.step);
      const rect = event.currentTarget.getBoundingClientRect();
      if (views[index] && event.clientY >= rect.top - 18 && event.clientY <= rect.bottom + 18) onChange(views[index].id);
    }}
    onLostPointerCapture={event => {
      if (drag.current?.pointer !== event.pointerId) return;
      event.currentTarget.style.removeProperty('--drag');
      drag.current = null;
    }}>
    {views.map(({ id, name, icon: Icon }, index) => <button type="button" key={id} aria-pressed={current === id}
      aria-label={name} aria-description={`残り${counts[id]}件`}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const button = event.currentTarget;
        button.setPointerCapture(event.pointerId);
        const { left, width } = button.getBoundingClientRect();
        skipClick.current = false;
        drag.current = { pointer: event.pointerId, start: event.clientX, left: left - index * width, step: width, moved: false };
      }}
      onClick={event => { if (!event.detail || !skipClick.current) onChange(id); }}>
      <Icon size={22} aria-hidden />
      <span className="todo-view-name">{name}<Remaining value={counts[id]} /></span>
    </button>)}
  </nav>;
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
      <span className="todo-ring" aria-hidden />
      <textarea ref={input} rows={1} placeholder={today ? '今日やること' : '新しいタスク'} aria-label="新しいタスク" enterKeyHint="done"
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
