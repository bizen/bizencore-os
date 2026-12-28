import { CalendarDays, CalendarClock, ChevronRight, CircleDot, Flag, SlidersHorizontal, AppWindow, Check, Copy, ExternalLink, FileText, Globe, Link2, ListChecks, LockKeyhole, Paperclip, Settings, TerminalSquare, Trash2, Workflow, X } from 'lucide-react';
import { SignedIn, SignedOut } from '@clerk/clerk-react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { AI_TARGETS, aiConversationLink, buildTaskHandoff, readHandoffPreferences, saveHandoffPreferences, type HandoffPreferences } from '../../lib/aiHandoff';
import type { HandoffIntent } from '../../lib/taskWorkPrompt';
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_TEXT, attachmentLabel, isUrl, liveAttachments } from '../../lib/attachments';
import { isCloudConfigured } from '../../lib/cloudConfig';
import { showDatePicker } from '../../lib/nativeDatePicker';
import { QUEST_IMG, QUEST_KINDS, QUEST_LABEL } from '../../lib/quests';
import { estimateInputValue, parseEstimate } from '../../lib/taskEstimate';
import { isTodayItem, todayCarryDays, type Item, type ItemMap, type TaskKind } from '../../lib/taskModel';
import { TaskFileInput, TaskFileLink } from './TaskFileContext';
import { HandoffIntentControl } from './HandoffIntentControl';
import { ContextDocument } from './ContextDocument';
import { InspectorDialog } from './InspectorDialog';
import { TaskWorkSection } from './TaskWork';
import { useDesktopHandoff } from '../../lib/desktopHandoff';
import { useAutoGrow } from '../../lib/useAutoGrow';
import { DesktopInspectorContext } from '../../lib/desktopInspector';

export interface TaskInspectorProps {
  intent?: { blocked: boolean; complete: () => void; delegate?: () => void };
  item: Item;
  items: ItemMap;
  initialFocus: 'title' | 'estimate';
  todayDate: string;
  timeZone?: string | null;
  onClose: () => void;
  onTextChange: (id: string, text: string) => void;
  onNoteChange: (id: string, note: string) => void;
  onCompletionCriteriaChange: (id: string, value: string) => void;
  onSetDeadline: (id: string, dueDate: string | undefined, dueTime: string | undefined) => void;
  onToggleToday: (id: string) => void;
  onSetLocked: (id: string, locked: boolean) => void;
  onSetEstimate: (id: string, estimate: number | undefined) => void;
  onSetKind: (id: string, kind: TaskKind | undefined) => void;
  onRemove: (id: string) => void;
  onAddAttachment: (id: string, input: { id?: string; text?: string; storageId?: string; title?: string; mimeType?: string; size?: number }) => boolean;
  onRemoveAttachment: (id: string, attachmentId: string) => void;
}

function actorLabel(actor: Item['createdBy'], client?: string): string {
  if (actor === 'user') return 'by user';
  if (actor === 'ai') return `by agent${client ? ` · ${client}` : ''}`;
  return '不明';
}

export function TaskHandoff({ item, items }: Pick<TaskInspectorProps, 'item' | 'items'>) {
  if (!isCloudConfigured) return <TaskAiHandoff key={item.id} item={item} items={items} canUseMcp={false} />;
  return <>
    <SignedIn><TaskAiHandoff key={item.id} item={item} items={items} canUseMcp /></SignedIn>
    <SignedOut><TaskAiHandoff key={item.id} item={item} items={items} canUseMcp={false} /></SignedOut>
  </>;
}

function TaskAiHandoff({ item, items, canUseMcp }: { item: Item; items: ItemMap; canUseMcp: boolean }) {
  const desktop = useDesktopHandoff();
  const [paneId, setPaneId] = useState('new');
  const [assignmentError, setAssignmentError] = useState('');
  const [preferences, setPreferences] = useState(readHandoffPreferences);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsId = useId();
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const mcpEnabled = canUseMcp && desktop?.mcpAvailable !== false;
  const mode = mcpEnabled ? preferences.mode : 'text';
  const destination = preferences.destination;
  const [intent, setIntent] = useState<HandoffIntent>('consult');
  const [copied, setCopied] = useState<string | null>(null);
  const prompt = buildTaskHandoff(item, items, mode, intent);

  const changePreferences = (changes: Partial<HandoffPreferences>) => {
    const next = { ...preferences, ...changes };
    setPreferences(next);
    saveHandoffPreferences(next);
    setCopied(null);
  };

  const copy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(id);
      setTimeout(() => setCopied((current) => (current === id ? null : current)), 1600);
    } catch {
      window.prompt('コピーしてください', value);
    }
  };

  return (
    <section className="inspector-section inspector-handoff" onKeyDown={(event) => {
      if (settingsOpen && event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        setSettingsOpen(false);
        settingsButtonRef.current?.focus();
      }
    }}>
      <div className="handoff-heading">
        <h3 className="inspector-label">エージェントハンドオフ</h3>
        <button ref={settingsButtonRef} type="button" className="icon-btn handoff-settings-toggle" aria-label="エージェントハンドオフの接続設定" title="接続設定" aria-expanded={settingsOpen} aria-controls={settingsId} onClick={() => setSettingsOpen(!settingsOpen)}>
          <Settings size={15} aria-hidden />
        </button>
      </div>
      {settingsOpen ? (
        <div className="handoff-settings" id={settingsId} role="region" aria-label="エージェントハンドオフの接続設定">
          <div className="handoff-option">
            <span className="handoff-option-label">渡し方</span>
            <div className="inspector-handoff-mode" role="group" aria-label="AIへの渡し方">
              <button type="button" className={mode === 'mcp' ? 'is-on' : ''} aria-pressed={mode === 'mcp'} disabled={!mcpEnabled} onClick={() => changePreferences({ mode: 'mcp' })} title={desktop?.mcpAvailable === false ? '開発環境のタスクを本番MCPへ渡すことはできません' : canUseMcp ? '選んだAIにも同じアカウントのbizencore MCP接続が必要です' : 'MCP連携にはサインインが必要です'}>MCPで進める</button>
              <button type="button" className={mode === 'text' ? 'is-on' : ''} aria-pressed={mode === 'text'} onClick={() => changePreferences({ mode: 'text' })} title="現在の内容のコピーを渡す。進捗の自動反映と添付ファイルの転送はできません">内容だけ渡す</button>
            </div>
          </div>
          <div className="handoff-option">
            <span className="handoff-option-label">開く先</span>
            <div className="inspector-handoff-mode" role="group" aria-label="Claude・ChatGPTの開く先">
              <button type="button" className={destination === 'web' ? 'is-on' : ''} aria-pressed={destination === 'web'} onClick={() => changePreferences({ destination: 'web' })} title="Claude・ChatGPTをWebで開く"><Globe size={14} aria-hidden />Web</button>
              <button type="button" className={destination === 'desktop' ? 'is-on' : ''} aria-pressed={destination === 'desktop'} onClick={() => changePreferences({ destination: 'desktop' })} title="Claude・ChatGPTをインストール済みのデスクトップアプリで開く"><AppWindow size={14} aria-hidden />アプリ</button>
            </div>
          </div>
          {!canUseMcp ? <p className="inspector-hint" role="status">MCP連携にはサインインが必要です。</p> : null}
        </div>
      ) : null}
      <HandoffIntentControl intent={intent} onChange={(value) => { setIntent(value); setCopied(null); }} />
      {desktop?.openTools && !item.done ? <div className="desktop-inspector-handoff">
        <button type="button" className="inspector-ai-btn" onClick={() => desktop.openTools?.('decompose', [item.id])}><ListChecks size={14} />タスクベース分解</button>
        {Object.values(items).some(child => !child.deletedAt && child.type === 'task' && child.parentId === item.id && !child.done) ? <button type="button" className="inspector-ai-btn" onClick={() => desktop.openTools?.('execute', [item.id])}><Workflow size={14} />配下をオーケストレーション</button> : null}
      </div> : null}
      {desktop ? <div className="desktop-inspector-handoff">
        <select aria-label="ハンドオフ先のペイン" value={paneId} onChange={event => setPaneId(event.target.value)}>
          <option value="new" disabled={desktop.panes.length >= 8}>新しいペイン</option>
          {desktop.panes.map(pane => <option key={pane.id} value={pane.id}>{pane.name}{pane.busy ? ' · 起動中' : ''}</option>)}
        </select>
        <button type="button" className="inspector-ai-btn" disabled={item.done || (paneId === 'new' && desktop.panes.length >= 8)} onClick={() => {
          const error = desktop.assign(paneId === 'new' ? null : paneId, { taskId: item.id, intent, mode });
          setAssignmentError(error ?? '');
          if (!error) setCopied('pane');
        }}><TerminalSquare size={14} aria-hidden />{paneId === 'new' ? copied === 'pane' ? '起動設定を開きました' : '起動を設定' : copied === 'pane' ? '割り当てました' : 'ペインに割り当て'}</button>
        {assignmentError ? <p role="alert" className="inspector-hint">{assignmentError}</p> : null}
      </div> : null}
      <div className="inspector-ai">
        {AI_TARGETS.map((target) => {
          if (target.kind === 'open') {
            const link = aiConversationLink(target, prompt, destination, mode);
            if (destination === 'desktop' || !link.copyPrompt) return (
              <a
                key={target.id}
                className="inspector-ai-btn"
                href={link.url}
                target={destination === 'web' ? '_blank' : undefined}
                rel="noopener noreferrer"
                onClick={link.copyPrompt ? () => { void copy(target.id, prompt); } : undefined}
                title={link.copyPrompt ? '指示文を全文コピーしてアプリを開く。開いた会話に貼り付けてください' : destination === 'desktop' ? '指示文を入力した新しい会話をアプリで開く（送信はしません）' : 'Webで新しい会話を開く'}
              >
                {target.name}
                {copied === target.id ? <Check size={13} aria-hidden /> : destination === 'desktop' ? <AppWindow size={13} aria-hidden /> : <ExternalLink size={13} aria-hidden />}
                {copied === target.id ? <span className="inspector-copied">会話に貼り付けてください</span> : null}
              </a>
            );
            return (
              <button
                key={target.id}
                type="button"
                className="inspector-ai-btn"
                onClick={() => {
                  void copy(target.id, prompt);
                  window.open(link.url, '_blank', 'noopener,noreferrer');
                }}
                title="指示文をコピーして会話を開く"
              >
                {target.name}
                {copied === target.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                {copied === target.id ? <span className="inspector-copied">会話に貼り付けてください</span> : null}
              </button>
            );
          }
          return (
            <button
              key={target.id}
              type="button"
              className="inspector-ai-btn"
              onClick={() => void copy(target.id, target.command(prompt))}
              title="起動コマンドをコピー"
            >
              {target.name}
              {copied === target.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
              {copied === target.id ? <span className="inspector-copied">コピーしました</span> : null}
            </button>
          );
        })}
      </div>
      <p className="handoff-summary" aria-label="現在のハンドオフ設定">
        <span title={mode === 'mcp' ? '引き継ぎ先のAIでbizencore MCP接続が必要です' : '進捗の自動反映と添付ファイルの転送はできません'}>{mode === 'mcp' ? 'MCPで引き継ぎ' : '内容のみ'}</span>
        <span aria-hidden>·</span>
        <span title="Claude・ChatGPTの開く先。Claude Code・CodexはCLIコマンドをコピーします">{destination === 'desktop' ? <AppWindow size={12} aria-hidden /> : <Globe size={12} aria-hidden />}{destination === 'desktop' ? 'アプリ' : 'Web'}</span>
      </p>
    </section>
  );
}

/**
 * タスクの詳細パネル。行に載せきれない項目と操作をここに集める。
 * 作業想定時間など、行に置かない項目もここで編集する。
 */
export function TaskInspector(props: TaskInspectorProps) {
  const { intent } = props;
  const inspectorReady = useContext(DesktopInspectorContext)?.open ?? true;
  const {
    item,
    items,
    initialFocus,
    todayDate,
    onClose,
    onTextChange,
    onNoteChange,
    onCompletionCriteriaChange,
    onSetDeadline,
    onToggleToday,
    onSetLocked,
    onSetEstimate,
    onSetKind,
    onRemove,
    onAddAttachment,
    onRemoveAttachment,
  } = props;
  const [showGoal, setShowGoal] = useState(!!item.completionCriteria);
  const [showFiles, setShowFiles] = useState(false);
  const [showDate, setShowDate] = useState(false);
  const [deleting, setDeleting] = useState<ItemMap | null>(null);
  const titleRef = useAutoGrow(item.text);
  const noteRef = useAutoGrow(item.note ?? '');
  const criteriaRef = useAutoGrow(item.completionCriteria ?? '', !!intent && !showGoal);
  const estimateRef = useRef<HTMLInputElement | null>(null);
  const [estimateDraft, setEstimateDraft] = useState<string | null>(null);
  const [contextDraft, setContextDraft] = useState('');
  const [contextError, setContextError] = useState('');
  const contextRef = useAutoGrow(contextDraft, !!intent && !showFiles);
  const attachments = liveAttachments(item.attachments);
  const isToday = isTodayItem(item, todayDate, props.timeZone);
  const carryDays = todayCarryDays(item, todayDate);

  // 通常は本文へ。⌥E から開いたときは想定時間へ直行する
  useEffect(() => {
    if (!inspectorReady || intent) return;
    if (initialFocus === 'estimate') {
      estimateRef.current?.focus();
      estimateRef.current?.select();
      return;
    }
    const el = titleRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [item.id, initialFocus, titleRef, inspectorReady, intent]);

  const commitEstimate = () => {
    if (estimateDraft === null) return;
    const parsed = parseEstimate(estimateDraft);
    if (parsed === null) {
      setEstimateDraft(null);
      return;
    }
    onSetEstimate(item.id, parsed);
    setEstimateDraft(null);
  };

  /** 入力欄の中身を添える。添えられたら欄を空にする */
  const addContext = (value: string) => {
    if (!value.trim()) return;
    if (value.trim().length > MAX_ATTACHMENT_TEXT) { setContextError('文章は 100,000 文字以下にしてください。内容は保存されていません。'); return; }
    if (onAddAttachment(item.id, { text: value })) { setContextDraft(''); setContextError(''); }
    else setContextError('追加できませんでした。資料の数・合計容量、または端末の保存容量を確認してください。');
  };

  const creator = (actor: Item['createdBy'], client?: string) => actor === 'user' ? '自分' : actor === 'ai' ? client || 'Bot' : '不明';
  const title = (
    <textarea
      ref={titleRef}
      rows={1}
      className="inspector-title"
      value={item.text}
      placeholder="タスク"
      spellCheck={false}
      onChange={(e) => onTextChange(item.id, e.target.value)}
      aria-label="タスク"
    />
  );
  const attribution = (
    <dl className="inspector-attribution">
      <div>
        <dt>作成</dt>
        <dd>{intent ? creator(item.createdBy, item.createdByClient) : actorLabel(item.createdBy, item.createdByClient)}</dd>
      </div>
      {item.done ? (
        <div>
          <dt>完了</dt>
          <dd>{intent ? creator(item.completedBy, item.completedByClient) : actorLabel(item.completedBy, item.completedByClient)}</dd>
        </div>
      ) : null}
    </dl>
  );
  const lock = (
    <div className="inspector-prop">
      <span className="inspector-label">タスクロック</span>
      <button
        type="button"
        role="switch"
        className="task-lock-toggle"
        aria-label="タスクロック"
        aria-checked={!!item.locked}
        disabled={item.done && !item.locked}
        title={item.done && !item.locked ? '未完了に戻してからロックできます' : item.locked ? 'ロックを解除する' : 'タスクをロックする'}
        onClick={() => onSetLocked(item.id, !item.locked)}
      >
        <LockKeyhole size={14} aria-hidden />
        <span className="task-lock-track" aria-hidden><span /></span>
      </button>
    </div>
  );
  const note = (
    <textarea
      ref={noteRef}
      rows={intent ? 1 : 2}
      className="inspector-note"
      value={item.note ?? ''}
      placeholder={intent ? 'メモを追加' : '補足や、渡したい文脈'}
      spellCheck={false}
      onChange={(e) => onNoteChange(item.id, e.target.value)}
      aria-label="メモ"
    />
  );
  const goal = (
    <textarea
      ref={criteriaRef}
      rows={2}
      className="inspector-note"
      value={item.completionCriteria ?? ''}
      placeholder={intent ? '例：応募フォームに貼れる200字の自己紹介' : '何ができたら完了か'}
      onChange={(e) => onCompletionCriteriaChange(item.id, e.target.value)}
      aria-label={intent ? 'ゴール' : '完了条件'}
    />
  );
  const materials = (
    <section className="inspector-section inspector-context">
      <div className="inspector-context-head">
        <h3 className="inspector-label">{intent ? '参考資料' : 'コンテキスト'}</h3>
        {attachments.length > 0 ? <span className="inspector-count">{attachments.length}</span> : null}
      </div>

      {attachments.length > 0 ? (
        <ul className="context-list">
          {attachments.map((att) => (
            <li key={att.id} className={`context-item context-item--${att.kind}`}>
              <span className="context-icon" aria-hidden>
                {att.kind === 'link' ? <Link2 size={14} /> : att.kind === 'file' ? <Paperclip size={14} /> : <FileText size={14} />}
              </span>
              <div className="context-body">
                {att.kind === 'text' && att.text ? (
                  <ContextDocument document={{ id: att.id, title: attachmentLabel(att), text: att.text, revision: att.revision }} />
                ) : att.kind === 'link' ? (
                  <a className="context-title" href={att.url} target="_blank" rel="noopener noreferrer">
                    {attachmentLabel(att)}
                  </a>
                ) : att.kind === 'file' && isCloudConfigured ? (
                  <TaskFileLink taskId={item.id} attachmentId={att.id} title={attachmentLabel(att)} />
                ) : (
                  <span className="context-title">{attachmentLabel(att)}</span>
                )}
                {att.kind === 'link' && att.title ? <span className="context-sub">{att.url}</span> : null}
              </div>
              {att.by === 'ai' ? (
                <span className="context-by" title="AI が添えた">
                  AI
                </span>
              ) : null}
              <button
                type="button"
                className="icon-btn context-remove"
                onClick={() => onRemoveAttachment(item.id, att.id)}
                aria-label="外す"
                title="外す"
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <textarea
        ref={contextRef}
        rows={1}
        className="inspector-note context-input"
        value={contextDraft}
        placeholder={intent ? 'リンクや文章を貼り付ける' : 'リンクか文章を貼って Enter'}
        spellCheck={false}
        onChange={(e) => setContextDraft(e.target.value)}
        onPaste={(e) => {
          // 空の欄に URL だけを貼ったら、その場で添える
          const pasted = e.clipboardData.getData('text');
          if (!contextDraft.trim() && isUrl(pasted)) {
            e.preventDefault();
            addContext(pasted);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            addContext(contextDraft);
          }
        }}
        aria-label={intent ? '資料を添える' : 'コンテキストを添える'}
      />
      {intent && contextDraft.trim() && <button type="button" className="intent-add" onClick={() => addContext(contextDraft)}>資料を追加</button>}
      {contextError ? <p className="context-error" role="alert">{contextError}</p> : null}
      {isCloudConfigured ? (
        <TaskFileInput
          key={item.id}
          taskId={item.id}
          disabled={attachments.length >= MAX_ATTACHMENTS}
          attachmentIds={attachments.map(attachment => attachment.id)}
          onUploaded={(input) => onAddAttachment(item.id, input)}
        />
      ) : null}
    </section>
  );
  const deadline = (
    <div className="inspector-deadline">
      <input
        type="date"
        className="inspector-input"
        value={item.dueDate ?? ''}
        onChange={(e) => onSetDeadline(item.id, e.target.value || undefined, item.dueTime)}
        onClick={(e) => showDatePicker(e.currentTarget)}
        aria-label="期限の日付"
      />
      {item.dueDate ? (
        <input
          type="time"
          className="inspector-input"
          value={item.dueTime ?? ''}
          onChange={(e) => onSetDeadline(item.id, item.dueDate, e.target.value || undefined)}
          aria-label="期限の時刻（任意）"
        />
      ) : null}
    </div>
  );
  const preferences = (<>
    <div className="inspector-prop">
      <label className="inspector-label" htmlFor={`estimate-${item.id}`}>
        想定時間
      </label>
      <input
        ref={estimateRef}
        id={`estimate-${item.id}`}
        className="inspector-input"
        value={estimateDraft ?? estimateInputValue(item.estimate)}
        placeholder="例: 45m"
        onChange={(e) => setEstimateDraft(e.target.value)}
        onBlur={commitEstimate}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitEstimate();
          }
        }}
      />
    </div>

    <div className="inspector-prop">
      <span className="inspector-label">種別</span>
      <div className="inspector-kinds" role="radiogroup" aria-label="クエスト種別">
        <button
          type="button"
          role="radio"
          aria-checked={!item.kind}
          className={`inspector-kind${!item.kind ? ' is-on' : ''}`}
          onClick={() => onSetKind(item.id, undefined)}
        >
          なし
        </button>
        {QUEST_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={item.kind === kind}
            className={`inspector-kind${item.kind === kind ? ' is-on' : ''}`}
            onClick={() => onSetKind(item.id, kind)}
          >
            <img src={QUEST_IMG[kind]} alt="" />
            {QUEST_LABEL[kind]}
          </button>
        ))}
      </div>
    </div>
  </>);

  if (intent) {
    const parent = item.parentId ? items[item.parentId]?.text.trim() : '';
    return <InspectorDialog label="タスクの詳細" heading={parent || 'To do'} onClose={onClose}>
      <div className="intent-main">
        <div className="intent-heading">
          <button type="button" className="intent-complete" aria-pressed={item.done} disabled={intent.blocked || item.locked}
            aria-label={item.locked ? 'ロック中' : intent.blocked ? '子タスクがロック中' : item.done ? '未完了に戻す' : '完了にする'}
            onClick={intent.complete}>
            {intent.blocked || item.locked ? <LockKeyhole size={19} /> : <span>{item.done && <Check size={17} />}</span>}
          </button>
          {title}
        </div>
        {note}
      </div>
      <div className="intent-plan">
        <button type="button" aria-pressed={isToday} onClick={() => onToggleToday(item.id)}>
          {isToday ? <Check /> : <CalendarDays />}今日
        </button>
        <button type="button" aria-expanded={showDate} onClick={() => setShowDate(!showDate)}>
          <CalendarClock />{item.dueDate ? item.dueDate.replaceAll('-', '/') + (item.dueTime ? ' ' + item.dueTime : '') : '期限'}
        </button>
      </div>
      {showDate && <div className="intent-date">{deadline}
        {item.dueDate && <button type="button" onClick={() => { onSetDeadline(item.id, undefined, undefined); setShowDate(false); }}>期限を外す</button>}
      </div>}
      <div className="intent-tools">
        <button type="button" aria-expanded={showGoal} onClick={() => setShowGoal(!showGoal)}>
          <Flag />ゴール<span>{item.completionCriteria ? '' : '任意'}</span><ChevronRight />
        </button>
        {showGoal && <div className="intent-goal">
          <p>どうなったら終わりか、Botに何を返してほしいかを残せます。</p>
          {goal}
        </div>}
        <button type="button" aria-expanded={showFiles} onClick={() => setShowFiles(!showFiles)}>
          <Paperclip />参考資料<span>{attachments.length > 0 ? attachments.length + '件' : 'リンク・ファイル'}</span><ChevronRight />
        </button>
        {showFiles && materials}
        <details>
          <summary><SlidersHorizontal />その他<span>{item.locked ? 'ロック中' : ''}</span><ChevronRight /></summary>
          <div className="intent-more">
            {lock}
            {preferences}
            {attribution}
            <TaskWorkSection taskId={item.id} />
            <details className="intent-external"><summary>ほかのAIに渡す</summary><TaskHandoff item={item} items={items} /></details>
            {!item.locked && deleting !== items && <button type="button" className="intent-delete" onClick={() => setDeleting(items)}>
              <Trash2 />タスクを削除
            </button>}
            {deleting === items && !item.locked && <div className="intent-delete-confirm">
              <p>このタスクと子タスクを削除しますか？</p>
              <button type="button" onClick={() => setDeleting(null)}>キャンセル</button>
              <button type="button" className="intent-delete" onClick={() => onRemove(item.id)}>削除する</button>
            </div>}
          </div>
        </details>
      </div>
      {intent.delegate && <div className="intent-foot">
        <button type="button" onClick={intent.delegate}><CircleDot />Botに依頼</button>
      </div>}
    </InspectorDialog>;
  }

  return (
    <InspectorDialog label="タスクの詳細" onClose={onClose}>
      <div className="inspector-identity">{title}{attribution}</div>
      {lock}
      <section className="inspector-section">
        <h3 className="inspector-label">メモ</h3>
        {note}
      </section>
      <section className="inspector-section">
        <h3 className="inspector-label">完了条件</h3>
        {goal}
      </section>
      <TaskWorkSection taskId={item.id} />
      {materials}
      <section className="inspector-section inspector-props">
        <div className="inspector-prop"><span className="inspector-label">期限</span>{deadline}</div>
        <div className="inspector-prop">
          <span className="inspector-label">today</span>
          <button
            type="button"
            className={`meta-today${isToday ? ' is-on' : ''}`}
            onClick={() => onToggleToday(item.id)}
            aria-pressed={isToday}
            title={carryDays > 0 ? `Todayから${carryDays}日持ち越し（⌥T）` : '⌥T'}
          >
            today{carryDays > 0 ? <span className="today-carry">+{carryDays}</span> : null}
          </button>
        </div>
        {preferences}
      </section>
      <TaskHandoff item={item} items={items} />
      <div className="inspector-foot">
        <button type="button" className="ghost-btn is-danger-on-hover inspector-remove" onClick={() => onRemove(item.id)}>
          <Trash2 size={14} aria-hidden />
          削除
        </button>
      </div>
    </InspectorDialog>
  );
}
