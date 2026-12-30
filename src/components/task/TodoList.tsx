import { t } from '../../lib/i18n';
import { useAuth } from '@clerk/clerk-react';
import { useConvexAuth, useQuery } from 'convex/react';
import { activitiesByTask, taskTurn, type AgentInbox } from '../../lib/taskActivity';
import { BotConnections, BotDemo, CopyBotTask } from './BotConnections';
import { DraftPanel } from './DraftPanel';
import { runStatus, useBeforeExpiry, useTerminalAgent, type TerminalAgent } from './useTerminalAgent';
import { WorkCard } from './TaskWork';
import { ArrowUp, CalendarDays, Check, ChevronLeft, ListFilter, ListTree, CircleDot, Ellipsis, Inbox as InboxIcon, ListChecks, Layers, PencilLine, Search, Send, Settings2, Tag, UserRound, X } from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';
import { api } from '../../../convex/_generated/api';
import { useBatchEdit } from './BatchEdit';
import { isCloudConfigured } from '../../lib/cloudConfig';
import type { ViewMode } from '../../pages/TasksPage';
import { liveAttachments } from '../../lib/attachments';
import { MeActions } from './MeActions';
import { ReplyList } from './ReplyList';
import { TodoRow } from './TodoRow';
import { isLive, MAX_DEPTH, type Item, type ItemMap, type Row } from '../../lib/taskModel';
import { taskStore } from '../../lib/taskStore';
import { useAutoGrow } from '../../lib/useAutoGrow';
import { AppHeaderAuth } from '../AppHeaderAuth';
import { AppUpdateButton } from '../AppUpdateButton';
import { UNCLASSIFIED, type smartLists } from '../../lib/smartLists';
import { ListAssistant } from './ListAssistant';
import { TaskHandoff } from './TaskInspector';

export type ListActions = {
  getReplies: () => Array<{ taskId: string; state: string; headline?: string; resourceTitles?: string[] }>;
  openAgent: (taskId: string) => boolean;
  resume: (taskId: string) => boolean;
  deleteConfirmed: (taskId: string) => void;
};

const views = [
  { id: 'all', name: t('ぜんぶ', 'All'), icon: ListChecks },
  { id: 'delegated', name: t('エージェント', 'Agents'), icon: Send },
  { id: 'mine', name: t('自分', 'Me'), icon: UserRound },
] as const;
type Lens = typeof views[number]['id'];

type Props = {
  listRef: Ref<ListActions>;
  openSettings: () => void;
  editing: boolean;
  onEdit: () => void;
  view: ViewMode;
  personal?: ReturnType<typeof smartLists>;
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
  return <AccountList key={account || 'offline'} {...props} account={account} inbox={inbox} />;
}

function AccountList(props: Props & { account: string | null; inbox: AgentInbox | undefined }) {
  const agent = useTerminalAgent(props.account);
  return <List {...props} agent={agent} />;
}

// Read the full tree before filtering. A reopened descendant keeps its branch unfinished.
function stepIndex(rows: Row[], items: ItemMap, agent?: TerminalAgent) {
  type Group = { total: number; finished: number; shareable: boolean; automatic: boolean; next?: Item; question?: Item; result?: Item };
  const groups = new Map<string, Group>();
  const depths = new Map<string, number>();
  const canShare = (id: string) => {
    const run = agent?.runs.get(id);
    return run?.canShare || (run?.state === 'result' && !run.hasPlan);
  };
  for (const { item } of rows) {
    if (item.type === 'task' && item.parentId && items[item.parentId]?.type === 'task') {
      depths.set(item.id, (depths.get(item.parentId) ?? 0) + 1);
    }
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const { item } = rows[i];
    if (!item.parentId || !depths.has(item.id)) continue;
    const parent = agent?.runs.get(item.parentId);
    const group: Group = groups.get(item.parentId) ?? {
      total: 0, finished: 0, shareable: false, automatic: !!(parent?.autoPlan && parent.planApplied),
    };
    group.total++;
    const branch = groups.get(item.id);
    if (item.done && (!branch || branch.finished === branch.total)) group.finished++;
    else if (item.stepOwner) {
      const run = agent?.runs.get(item.id);
      // A delivered result can unblock the next step without marking this one complete.
      if (group.automatic && item.stepOwner === 'ai' && run?.state === 'result' &&
        !run.hasPlan && run.taskVersion === item.updatedAt && run.botId === parent?.botId && !branch) {
        group.result ??= item;
      } else {
        group.next = item;
        if (run?.state === 'question') group.question = item;
      }
    }
    if (canShare(item.id) || (item.stepOwner === 'human' && item.done && item.note)) group.shareable = true;
    groups.set(item.parentId, group);
  }
  function turnFor(item: Item, today: string, status: Parameters<typeof taskTurn>[2]) {
    // A parent returns to the owner for final sign-off once the last step is done.
    const group = groups.get(item.id);
    if (!status && group) return group.total === group.finished ? 'mine' : null;
    const parent = item.parentId ? groups.get(item.parentId) : undefined;
    if (!status && parent?.automatic && item.stepOwner) {
      return parent.next?.id === item.id ? 'mine' : null;
    }
    const scheduled = taskTurn(item, today, status);
    if (scheduled || !depths.has(item.id) || item.assignedDate || item.dueDate) return scheduled;
    if (item.stepOwner && item.parentId && parent?.next?.id !== item.id) return null;
    return 'mine';
  }
  function stepHint(item: Item, folded: boolean) {
    const group = groups.get(item.id);
    if (folded && group?.automatic) {
      const next = group.question ?? group.next ?? group.result;
      if (!next) return;
      const run = agent?.runs.get(next.id);
      const status = run && runStatus(run, agent?.dotMode(run)).label;
      const label = status ?? (next.stepOwner === 'human' ? t('自分', 'Me') : t('AIに依頼する', 'Ask AI'));
      return label + ' · ' + (group.question ? run?.headline || next.text : next.text);
    }
    const parent = item.parentId ? groups.get(item.parentId) : undefined;
    if (parent?.automatic && item.stepOwner && parent.next?.id !== item.id && !agent?.runs.has(item.id)) {
      return item.stepOwner === 'ai' ? t('AI · 前の作業待ち', 'AI · Waiting on earlier steps') : t('自分 · 前の作業待ち', 'Me · Waiting on earlier steps');
    }
  }
  return { groups, depths, turnFor, canShare, stepHint };
}

function List({ listRef, openSettings, editing, onEdit, items, rows, allRows, completing, remaining, view, personal, todayDate, hiddenCounts, onCollapse,
  onView, onSearch, onToggle, onInspect, account, inbox, agent }: Props & { account: string | null; inbox: AgentInbox | undefined; agent?: TerminalAgent }) {
  const [lens, setLens] = useState<Lens>('all');
  const [panel, setPanel] = useState<{ taskId: string; workId?: string; note?: boolean } | null>(null);
  const closeAgent = useCallback(() => setPanel(current => current === panel ? null : current), [panel]);
  const agentId = panel?.taskId;
  const task = agentId ? items[agentId] : undefined;
  const menu = useRef<HTMLDetailsElement>(null);
  const connections = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLDialogElement>(null);
  const labels = personal?.lists ?? allRows.filter(row => row.item.type === 'section').map(({ item }) =>
    ({ id: item.id, name: item.text.trim() || t('無題のラベル', 'Untitled label'), count: 0, automatic: false }));
  const label = view.startsWith('label:') ? labels.find(list => list.id === view.slice(6)) : undefined;
  const virtual = label?.automatic || label?.id === UNCLASSIFIED;
  const [pickerOpen, setPickerOpen] = useState(false);
  const today = view === 'today';
  const current = view === 'all' ? lens : view;
  const filtered = current === 'mine' || current === 'delegated';
  const switchTo = (next: Lens) => {
    setPanel(null);
    setLens(next);
    onView('all');
    window.scrollTo(0, 0);
  };
  const activity = activitiesByTask(inbox ?? null);
  const selected = agentId ? activity.get(agentId) : undefined;
  const completions = new Map(inbox?.recentCompletions?.map(row => [row.taskId, row.headline || row.summary]));
  const counts = { mine: 0, all: 0, delegated: 0 };
  const priority = new Map<string, number>();
  const unread = new Map<string, number>();
  let working = false;
  const pairing = useBeforeExpiry(agent?.dotPending?.expiresAt);
  const { groups, depths, turnFor, canShare, stepHint } = stepIndex(allRows, items, agent);
  const activeRun = (id: string) => {
    const run = agent?.runs.get(id);
    return run?.planApplied ? undefined : run;
  };
  const tasks = filtered ? [] : rows.filter(row => row.item.type === 'task');
  for (const row of allRows) {
    const { item } = row;
    if (item.type !== 'task' || (item.done && !completing.has(item.id))) continue;
    const run = activeRun(item.id);
    const request = agent?.requests.get(item.id);
    const status = activity.get(item.id)?.state ?? (request?.error ? 'failed' :
      run && run.state !== 'cancelled' ? runStatus(run, agent?.dotMode(run)).state : undefined);
    const turn = turnFor(item, todayDate, status);
    if (!item.done) {
      if (run?.state === 'running') working = true;
      counts.all++;
      if (turn) counts[turn]++;
    }
    if (!item.done && !activity.has(item.id) && (run?.state === 'question' || (run?.state === 'result' && !run.acceptedAt)) && !run.viewedAt) {
      unread.set(item.id, run.attempt);
    }
    if (filtered && turn === current) {
      tasks.push(row);
      if (current === 'mine') {
        if (status === 'waiting' && (run?.state === 'question' || activity.has(item.id))) priority.set(item.id, 0);
        else if (status === 'result' && !run?.acceptedAt) priority.set(item.id, 1);
        else if (status === 'failed' || status === 'waiting') priority.set(item.id, 2);
      }
    }
  }
  // A stable sort only changes the Me tab. The task tree keeps its original order.
  if (priority.size) tasks.sort((a, b) => {
    const first = priority.get(a.item.id) ?? 3;
    const second = priority.get(b.item.id) ?? 3;
    if (first !== second || first >= 2) return first - second;
    return (agent?.runs.get(b.item.id)?.updatedAt ?? 0) - (agent?.runs.get(a.item.id)?.updatedAt ?? 0);
  });
  const batch = useBatchEdit(tasks, items, todayDate, id => {
    const state = agent?.runs.get(id)?.state;
    return activity.has(id) || !!agent?.requests.get(id)?.pending ||
      state === 'queued' || state === 'running' || state === 'question';
  });

  const openAgent = (taskId: string) => {
    if (!isLive(items[taskId]) || items[taskId].type !== 'task' || editing || batch.active) return false;
    if (!tasks.some(row => row.item.id === taskId)) switchTo('all');
    setPanel({ taskId, workId: activity.get(taskId)?.work.id });
    return true;
  };
  useImperativeHandle(listRef, () => ({
    getReplies: () => Array.from(agent?.runs.values() ?? []).filter(run => !run.planApplied),
    resume: id => {
      const run = activeRun(id);
      const needsAgent = activity.has(id) || (run && run.state !== 'cancelled' && !run.acceptedAt);
      return !!needsAgent && openAgent(id);
    },
    openAgent,
    deleteConfirmed: batch.deleteConfirmed,
  }));

  const incomingId = new URLSearchParams(window.location.search).get('reply');
  const incoming = incomingId && activeRun(incomingId);
  const target = incoming && account && agent?.ready && !editing && !batch.active &&
    !activity.has(incoming.taskId) && isLive(items[incoming.taskId]) && items[incoming.taskId].type === 'task' &&
    (incoming.state === 'result' || incoming.state === 'question' || incoming.state === 'failed' || incoming.stalledAt) ? incoming.taskId : null;
  const destination = target && items[target].done ? 'all' : 'mine';
  useEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const url = new URL(window.location.href);
      if (url.searchParams.get('reply') !== target) return;
      url.searchParams.delete('reply');
      history.replaceState(history.state, '', url);
      setLens(destination);
      onView('all');
      setPanel({ taskId: target });
    });
    return () => cancelAnimationFrame(frame);
  }, [target, destination, onView]);

  // Search can land on a child of a folded parent. Reveal just this row for the
  // lifetime of its panel, without changing the user's saved folds.
  if (current === 'all' && isLive(task) && !tasks.some(row => row.item.id === task.id)) {
    tasks.push({ item: task, depth: 0 });
  }

  useEffect(() => {
    const dismiss = (event: globalThis.PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  if (panel && (editing || !isLive(task) || (groups.get(task.id)?.automatic && !selected) ||
    (task.done && !agent?.runs.has(task.id)) ||
    selected?.work.id !== panel.workId || !tasks.some(row => row.item.id === agentId))) setPanel(null);

  return <div className="todo" data-editing={editing || undefined} data-batch={batch.active || undefined}>
    {batch.active ? batch.header : <header className="todo-header">
      {editing ? <button className="todo-finish" type="button" onClick={onEdit}><Check size={18} />{t('編集を終了', 'Done')}</button> :
        <button type="button" className="todo-round" aria-label={view === 'all' ? t('リストを選択', 'Choose list') : t('一覧に戻る', 'Back to all tasks')}
          onClick={() => {
            if (view !== 'all') return onView('all');
            setPickerOpen(true);
            picker.current?.showModal();
          }}>
          {view === 'all' ? <ListFilter size={23} /> : <ChevronLeft size={26} strokeWidth={2.3} />}
        </button>}
      {editing && <button className="edit-lists" aria-label={t('リストを選択', 'Choose list')} type="button" onClick={() => picker.current?.showModal()}>
        <Tag size={18} /><span>{label?.name || t('リスト', 'Lists')}</span>
      </button>}
      {!editing && (pairing || agent?.settingUp
        ? <button className="bot-resume" type="button" onClick={() => connections.current?.showModal()}>
            <CircleDot size={17} />{t('Dotの設定を続ける', 'Finish Dot setup')}
          </button>
        : <TerminalMark working={working} completing={completing} unread={unread} agent={agent} inbox={inbox} items={items} />)}
      <AppUpdateButton />
      <details ref={menu} className="todo-options" onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}>
        <summary className="todo-round" aria-label={t('リストのメニュー', 'List menu')}><Ellipsis size={25} strokeWidth={2.7} /></summary>
        <nav aria-label={t('リストの操作', 'List actions')} onClick={event => {
          const action = (event.target as Element).closest('button, a');
          if (menu.current && action?.parentElement === event.currentTarget) menu.current.open = false;
        }}>
          {!editing && <>
            <button type="button" onClick={onSearch}><Search />{t('検索', 'Search')}</button>
            <button type="button" onClick={() => today ? switchTo('all') : onView('today')}><CalendarDays />{today ? t('すべてのタスク', 'All tasks') : t('今日のタスク', 'Today’s tasks')}</button>
            <button type="button" onClick={() => { setPanel(null); batch.start(); }}><ListChecks />{t('一括編集', 'Edit tasks')}</button>
            <button type="button" onClick={onEdit}><ListTree />{t('階層・ボード編集', 'Edit outline & board')}</button>
          </>}
          {agent?.ready && <button type="button" aria-label={t('自分のBot', 'My bots')} onClick={() => connections.current?.showModal()}>
            <CircleDot />{t('自分のBot', 'My bots')}{agent.dot && !agent.automatic && <span className="bot-continue">{t('設定を続ける', 'Finish setup')}</span>}
          </button>}
          {agent?.quick && <button type="button" onClick={() => agent.remember(null)}>
            <CircleDot />{t('スワイプ時に毎回確認する', 'Confirm each swipe')}</button>}
          {inbox && <Link to="/inbox"><InboxIcon />{t(`受信箱（${inbox.pending.length}）`, `Inbox (${inbox.pending.length})`)}</Link>}
          <button type="button" onClick={openSettings}><Settings2 />{t('設定', 'Settings')}</button>
          {isCloudConfigured && <div className="todo-account"><AppHeaderAuth /></div>}
        </nav>
      </details>
    </header>}
    {agent?.ready && <dialog className="todo-sheet" ref={connections} aria-label={t('自分のBot', 'My bots')}
      onClick={event => { if (event.target === event.currentTarget) connections.current?.close(); }}>
      <div>
        <header>{t('自分のBot', 'My bots')}<button type="button" className="todo-round" aria-label={t('閉じる', 'Close')} onClick={() => connections.current?.close()}><X size={19} /></button></header>
        <BotConnections agent={agent} />
      </div>
    </dialog>}
    <dialog className="todo-sheet todo-picker" ref={picker} onClose={() => setPickerOpen(false)} aria-label={t('リスト', 'Lists')} onClick={event => {
      if (event.target === event.currentTarget) picker.current?.close();
    }}>
      <div>
        <header>{t('リスト', 'Lists')}<button type="button" className="todo-round" aria-label={t('閉じる', 'Close')} onClick={() => picker.current?.close()}><X size={19} /></button></header>
        <form method="dialog">
          <button type="submit" onClick={() => switchTo('all')}><ListChecks />{t('ぜんぶ', 'All')}{current === 'all' && <Check />}</button>
          <button type="submit" onClick={() => onView('today')}><CalendarDays />{t('今日', 'Today')}{today && <Check />}</button>
          {labels.map(list => <button key={list.id} type="submit" onClick={() => onView(`label:${list.id}`)}>
            {list.id === UNCLASSIFIED ? <InboxIcon /> : list.automatic ? <Layers /> : <Tag />}
            <span>{list.name}</span>
            {label?.id === list.id ? <Check /> : personal && <small aria-hidden>{list.count}</small>}
          </button>)}
        </form>
        {personal && pickerOpen && <form className="list-create" onSubmit={event => {
          event.preventDefault();
          const name = String(new FormData(event.currentTarget).get('name')).trim();
          if (!name) return;
          const existing = labels.find(entry => entry.name === name);
          const id = existing?.id ?? taskStore.insertAfter(null, { type: 'section', text: name });
          picker.current?.close();
          onView(`label:${id}`);
        }}>
          <Tag /><input type="text" name="name" maxLength={120} required aria-label={t('新しいリスト', 'New list')} placeholder={t('新しいリスト', 'New list')} />
          <button type="submit" aria-label={t('追加', 'Add')}><ArrowUp /></button>
        </form>}
        {personal && pickerOpen && agent?.account && <ListAssistant key={agent.account} agent={agent} personal={personal} rows={allRows} />}
      </div>
    </dialog>
    {!editing && <>
      {!batch.active && <ViewBar unread={unread.size} current={view === 'all' ? lens : null} counts={counts} onChange={switchTo} />}
      {(batch.active || view !== 'all') && <h1><b key={view}>
        {label ? label.name || t('無題のラベル', 'Untitled label') : today ? t('今日', 'Today') : views.find(v => v.id === lens)?.name}
      </b>{!batch.active && <Remaining value={remaining} />}</h1>}
      {batch.active && !tasks.length && <p className="todo-empty">{t('選択できるタスクがありません。', 'No tasks to select.')}</p>}
      {tasks.length > 0 && <ReplyList key={current} unread={current === 'mine' && !batch.active ? unread : undefined}>
        {tasks.map(({ item }, index) => {
          const parent = item.parentId ? items[item.parentId] : undefined;
          const depth = depths.get(item.id) ?? 0;
          const inTree = depth > 0 && !filtered && !today && !batch.active;
          const context = isLive(parent) && parent.id !== label?.id && !inTree && !(label && item.listChoice) ? parent.text : undefined;
          const group = groups.get(item.id);
          const handoff = depth && item.parentId && (groups.get(item.parentId)?.shareable || canShare(item.parentId));
          const hidden = filtered ? undefined : hiddenCounts.get(item.id);
          const canCollapse = !filtered && (!!hidden || tasks[index + 1]?.item.parentId === item.id);
          const question = hidden && group?.automatic ? group.question : undefined;
          const work = activity.get(item.id);
          const run = activeRun(item.id);
          const request = agent?.requests.get(item.id);
          const showDraft = !work && agent?.ready && (agent.bots.length > 0 || run);
          const inspect = (origin: HTMLElement) => onInspect(item.id, origin);
          const chooseStep = !!group && !work && (!run || run.state === 'cancelled');
          const autoPlan = !group && !item.stepOwner && depth < MAX_DEPTH;
          const canStart = !group && !item.done && showDraft && agent.bots.length > 0 && (!run || run.state === 'cancelled');
          const composing = canStart && panel?.taskId === item.id && !!panel.note;
          const openNote = canStart && !request?.pending ? () => {
            // Keep the keyboard focus inside the original touch event on mobile.
            flushSync(() => setPanel({ taskId: item.id, note: true }));
          } : undefined;
          const open = () => {
            if (composing) return;
            setPanel({ taskId: item.id, workId: work?.work.id });
          };
          const quickStart = canStart && !composing && !handoff && !item.stepOwner && !request?.error && !request?.pending &&
            !liveAttachments(item.attachments).length && agent.quick;
          const reader = !work && (run?.state === 'result' || run?.state === 'question');
          const inline = current === 'mine' && !batch.active && task?.id !== item.id && reader && agent && !item.done &&
            item.updatedAt === run.taskVersion && !run.acceptedAt && !run.hasPlan && !run.planOnly &&
            (run.state === 'result' ? run.viewedAt : agent.bots.some(bot => bot.id === run.botId && (!bot.viaMcp || agent.automatic))) &&
            <MeActions key={JSON.stringify([run.attempt, run.botId, run.state, run.headline])} agent={agent} item={item} run={run} open={open} />;
          const draft = task?.id === item.id && agent && (showDraft || run) &&
            <DraftPanel key={run?.attempt ?? 0} items={items} autoPlan={autoPlan} composing={!!composing} todayDate={todayDate} agent={agent} item={item} run={run} close={closeAgent}
              reader={reader ? {
                inspect: origin => { closeAgent(); onInspect(item.id, origin); },
                inspectNew: (id: string) => {
                  const origin = document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(item.id)}"] .todo-text`);
                  closeAgent();
                  onInspect(id, origin ?? document.body);
                },
                complete: () => { closeAgent(); onToggle(item.id); },
              } : undefined} />;
          return <TodoRow key={item.id} selected={batch.selection?.has(item.id)} onSelect={batch.active ? batch.toggle : undefined}
            depth={inTree ? depth : 0} progress={group && `${group.finished}/${group.total}`} stepHint={stepHint(item, !!hidden)}
            unfinished={!!group && group.finished !== group.total} chooseStep={chooseStep}
            run={showDraft ? run : undefined} showReplyPreview={current === 'mine'}
            onDelete={() => batch.swipeDelete(item.id)} dotAuto={agent?.dotMode(run)} submitting={!work && request?.pending}
            submitError={!work && !inline ? request?.error : undefined} onNote={openNote}
            onPull={chooseStep ? inspect : quickStart ? () => {
              if (agent.dot?.id === quickStart && !agent.automatic && !agent.pendingIds) open();
              else setPanel(null);
              void agent.send(item, { kind: 'start', botId: quickStart, ...(autoPlan ? { autoPlan } : {}) });
            } : open} item={item} context={context} todayDate={todayDate}
            hidden={hidden} onCollapse={canCollapse ? () => onCollapse(item.id) : undefined}
            activity={work} result={completions.get(item.id)} onToggle={() => onToggle(item.id)}
            onInspect={inspect} onAgent={chooseStep ? inspect : open}
            onQuestion={question ? () => openAgent(question.id) : undefined}
            agent={reader ? inline || draft : task?.id === item.id && <AgentPanel item={task} composing={!!composing} onNote={openNote} botName={!work && run?.state !== 'cancelled' ? run?.botName : undefined} onClose={closeAgent}>
              {selected && account && <WorkCard key={selected.work.id} row={selected.work} canReply userId={account}
                botMode={selected.state === 'waiting' ? selected.work.botMode : undefined} />}
              {draft}
              {!selected && !showDraft && <div className="bot-connect-inline">
                {agent?.ready && <details><summary>{t('自分のBotを接続', 'Connect a bot')}</summary><BotConnections agent={agent} /></details>}
                <CopyBotTask item={item} />
              </div>}
              {!selected && !showDraft && <TaskHandoff item={item} items={items} />}
            </AgentPanel>} />;
        })}
      </ReplyList>}
    </>}
    <Composer today={today || current === 'mine'} todayDate={todayDate} parentId={virtual ? null : label?.id ?? null} listChoice={virtual ? label?.id : undefined} hidden={editing || batch.active || current === 'delegated'} />
    {batch.controls}
    {!editing && !batch.active && !tasks.length && <p className="todo-empty">
      {current === 'mine' ? t('ここに書くか、「ぜんぶ」からタスクを開いて「今日」を選べます。', 'Add a task here or open a task in All and choose Today.')
        : current === 'delegated' ? t('右スワイプでエージェントに任せたタスクがここに並びます。質問や成果は「自分」に届きます。', 'Swipe right to send tasks to an agent. Find questions and results in Me.')
        : t('右スワイプでBotに依頼、左スワイプで削除できます。', 'Swipe right to send to a bot or left to delete.')}
    </p>}
    {!editing && !batch.active && !counts.all && !tasks.length && !agent?.bots.length && !pairing &&
      (current === 'mine' || current === 'delegated') &&
      <BotDemo connect={agent?.ready ? () => connections.current?.showModal() : undefined} />}
  </div>;
}

function TerminalMark({ working, completing, unread, agent, inbox, items }: Pick<Props, 'completing' | 'items'> & {
  working: boolean;
  unread: ReadonlyMap<string, number>;
  agent?: TerminalAgent;
  inbox: AgentInbox | undefined;
}) {
  const mark = useRef<HTMLSpanElement>(null);
  const ripple = useRef<HTMLSpanElement>(null);
  // Each feed hydrates independently. Compare deliveries, not the visible rows or unread count.
  const runs = agent?.ready ? agent.runs : undefined;
  const pending = inbox === undefined ? undefined : new Set(inbox?.pending.map(work => work.id));
  const previous = useRef({ runs, pending, completing });
  useEffect(() => {
    const earlier = previous.current;
    previous.current = { runs, pending, completing };
    if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
    if (completing.size && completing !== earlier.completing) {
      mark.current?.animate({ scale: [1, .83, 1.14, 1] }, { duration: 340, easing: 'ease-in-out' });
    }
    const reply = earlier.runs && Array.from(unread).some(([id, attempt]) => {
      const before = earlier.runs?.get(id);
      return before?.attempt !== attempt || before.state !== runs?.get(id)?.state;
    });
    const request = earlier.pending && inbox?.pending.some(work => {
      const item = items[work.taskId];
      return isLive(item) && !item.done && !earlier.pending?.has(work.id);
    });
    const wave = ripple.current;
    if (!wave || (!reply && !request)) return;
    for (const animation of wave.getAnimations()) animation.currentTime = 0;
    wave.classList.add('todo-mark-ripple');
  });
  return <span ref={mark} className="todo-mark" aria-hidden data-working={working || undefined}>
    <span ref={ripple} onAnimationEnd={event => event.currentTarget.classList.remove('todo-mark-ripple')} />
  </span>;
}

function ViewBar({ current, counts, unread, onChange }: {
  unread: number;
  current: Lens | null; counts: Record<Lens, number>; onChange: (view: Lens) => void;
}) {
  const drag = useRef<{ pointer: number; start: number; left: number; step: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);

  return <nav className="todo-views" aria-label={t('タスクの表示', 'Task views')} data-view={current}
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
      aria-label={name} aria-description={t(`残り${counts[id]}件`, `${counts[id]} remaining`) + (id === 'mine' && unread ? t(`、未読${unread}件`, `, ${unread} unread`) : '')}
      data-unread={id === 'mine' && unread > 0 && current !== 'mine' || undefined}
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
    <span key={value} className="todo-digits" data-down={value < count.previous || undefined} aria-label={t(`残り${value}件`, `${value} remaining`)}>
      {value !== count.previous && <i aria-hidden="true" data-value={count.previous} />}
      {value}
    </span>
  </span>;
}

function Composer({ today, todayDate, parentId, listChoice, hidden }: { today: boolean; todayDate: string; parentId: string | null; listChoice?: string; hidden: boolean }) {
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
        asChild: !!parentId, listChoice, text: title.trim(), note: note.trim(), assignedDate: today ? todayDate : undefined,
      });
      setTitle('');
      setNote('');
      input.current?.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        const row = document.querySelector(`[data-row-id="${CSS.escape(id)}"]`);
        if (!row) return;
        row.scrollIntoView({ block: 'nearest' });
        if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
          row.querySelector('.todo-track')?.animate([{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
            { duration: 220, easing: 'cubic-bezier(.2,.85,.22,1)' });
        }
      });
    }}>
    <label className="todo-compose-title">
      <textarea ref={input} rows={1} placeholder={today ? t('今日やること', 'What’s on for today?') : t('新しいタスク', 'New task')} aria-label={t('新しいタスク', 'New task')} enterKeyHint="done"
        value={title} onChange={event => setTitle(event.target.value)} />
    </label>
    <input className="todo-compose-note" placeholder={t('メモを追加', 'Add a note')} aria-label={t('新しいタスクのメモ', 'Note for new task')}
      enterKeyHint="done" value={note} onChange={event => setNote(event.target.value)} />
    <button type="submit" aria-label={t('タスクを追加', 'Add task')} disabled={!title.trim()}
      onMouseDown={event => event.preventDefault()}>
      <ArrowUp size={21} strokeWidth={2.5} aria-hidden />
    </button>
  </form>;
}

function AgentPanel({ item, botName, children, onClose, composing, onNote }: {
  item: Item; botName?: string; children: React.ReactNode; onClose: () => void; composing: boolean; onNote?: () => void;
}) {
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
    if (!node.contains(origin)) node.querySelector<HTMLButtonElement>('header button:last-child')?.focus({ preventScroll: true });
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
      <header>
        {composing ? <PencilLine size={20} /> : <CircleDot size={21} />}
        <span>{composing ? t('今回の依頼メモ', 'Request note') : botName || 'Agent'}</span>
        {!composing && onNote && <button type="button" className="todo-round" aria-label={t('メモを添える', 'Add a note')} onClick={onNote}><PencilLine size={18} /></button>}
        <button type="button" className="todo-round" aria-label={t('閉じる', 'Close')} onClick={close}><X size={18} /></button>
      </header>
      <span className="todo-sub">{item.text}</span>
      {children}
    </div>
  </div>;
}
