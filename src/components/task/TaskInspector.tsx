import { language, t } from '../../lib/i18n';
import { taskDeadlineLabel } from '../../lib/taskDates';
import { CalendarDays, CalendarClock, ChevronRight, CircleDot, Flag, SlidersHorizontal, AppWindow, Check, Copy, ExternalLink, FileText, Globe, Link2, ListChecks, Paperclip, Settings, Tag, TerminalSquare, Trash2, Workflow, X } from 'lucide-react';
import { SignedIn, SignedOut } from '@clerk/clerk-react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { AI_TARGETS, aiConversationLink, buildTaskHandoff, readHandoffPreferences, saveHandoffPreferences, type HandoffPreferences } from '../../lib/aiHandoff';
import type { HandoffIntent } from '../../lib/taskWorkPrompt';
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_TEXT, attachmentLabel, isUrl, liveAttachments } from '../../lib/attachments';
import { isCloudConfigured } from '../../lib/cloudConfig';
import { showDatePicker } from '../../lib/nativeDatePicker';
import { QUEST_IMG, QUEST_KINDS, QUEST_LABEL } from '../../lib/quests';
import { estimateInputValue, parseEstimate } from '../../lib/taskEstimate';
import { childrenOf, hasOpenSubtasks, isTodayItem, todayCarryDays, type Item, type ItemMap, type TaskKind } from '../../lib/taskModel';
import { UNCLASSIFIED, type smartLists } from '../../lib/smartLists';
import { taskStore } from '../../lib/taskStore';
import { TaskFileInput, TaskFileLink } from './TaskFileContext';
import { HandoffIntentControl } from './HandoffIntentControl';
import { ContextDocument } from './ContextDocument';
import { StepEditor, type StepActions } from './StepEditor';
import { InspectorDialog } from './InspectorDialog';
import { TaskWorkSection } from './TaskWork';
import { useDesktopHandoff } from '../../lib/desktopHandoff';
import { useAutoGrow } from '../../lib/useAutoGrow';
import { DesktopInspectorContext } from '../../lib/desktopInspector';

export interface TaskInspectorProps {
  personal?: ReturnType<typeof smartLists>;
  intent?: StepActions & { complete: () => void; delegate?: () => void };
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
  onSetEstimate: (id: string, estimate: number | undefined) => void;
  onSetKind: (id: string, kind: TaskKind | undefined) => void;
  onRemove: (id: string) => void;
  onAddAttachment: (id: string, input: { id?: string; text?: string; storageId?: string; title?: string; mimeType?: string; size?: number }) => boolean;
  onRemoveAttachment: (id: string, attachmentId: string) => void;
}

function actorLabel(actor: Item['createdBy'], client?: string): string {
  if (actor === 'user') return 'by user';
  if (actor === 'ai') return `by agent${client ? ` · ${client}` : ''}`;
  return t('不明', 'Unknown');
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
      window.prompt(t('コピーしてください', 'Copy this text'), value);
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
        <h3 className="inspector-label">{t('エージェントハンドオフ', 'Agent handoff')}</h3>
        <button ref={settingsButtonRef} type="button" className="icon-btn handoff-settings-toggle" aria-label={t('エージェントハンドオフの接続設定', 'Agent connection settings')} title={t('接続設定', 'Connection settings')} aria-expanded={settingsOpen} aria-controls={settingsId} onClick={() => setSettingsOpen(!settingsOpen)}>
          <Settings size={15} aria-hidden />
        </button>
      </div>
      {settingsOpen ? (
        <div className="handoff-settings" id={settingsId} role="region" aria-label={t('エージェントハンドオフの接続設定', 'Agent connection settings')}>
          <div className="handoff-option">
            <span className="handoff-option-label">{t('渡し方', 'Send via')}</span>
            <div className="inspector-handoff-mode" role="group" aria-label={t('AIへの渡し方', 'How to send to AI')}>
              <button type="button" className={mode === 'mcp' ? 'is-on' : ''} aria-pressed={mode === 'mcp'} disabled={!mcpEnabled} onClick={() => changePreferences({ mode: 'mcp' })} title={desktop?.mcpAvailable === false ? t('開発環境のタスクを本番MCPへ渡すことはできません', 'Development tasks cannot be sent to production MCP.') : canUseMcp ? t('選んだAIにも同じアカウントのbizencore MCP接続が必要です', 'Connect the selected AI to bizencore MCP with the same account.') : t('MCP連携にはサインインが必要です', 'Sign in to use MCP')}>{t('MCPで進める', 'Use MCP')}</button>
              <button type="button" className={mode === 'text' ? 'is-on' : ''} aria-pressed={mode === 'text'} onClick={() => changePreferences({ mode: 'text' })} title={t('現在の内容のコピーを渡す。進捗の自動反映と添付ファイルの転送はできません', 'Send a snapshot without automatic progress updates or file transfers.')}>{t('内容だけ渡す', 'Text only')}</button>
            </div>
          </div>
          <div className="handoff-option">
            <span className="handoff-option-label">{t('開く先', 'Open in')}</span>
            <div className="inspector-handoff-mode" role="group" aria-label={t('Claude・ChatGPTの開く先', 'Where to open Claude and ChatGPT')}>
              <button type="button" className={destination === 'web' ? 'is-on' : ''} aria-pressed={destination === 'web'} onClick={() => changePreferences({ destination: 'web' })} title={t('Claude・ChatGPTをWebで開く', 'Open Claude and ChatGPT on the web')}><Globe size={14} aria-hidden />Web</button>
              <button type="button" className={destination === 'desktop' ? 'is-on' : ''} aria-pressed={destination === 'desktop'} onClick={() => changePreferences({ destination: 'desktop' })} title={t('Claude・ChatGPTをインストール済みのデスクトップアプリで開く', 'Open Claude and ChatGPT in their desktop apps')}><AppWindow size={14} aria-hidden />{t('アプリ', 'App')}</button>
            </div>
          </div>
          {!canUseMcp ? <p className="inspector-hint" role="status">{t('MCP連携にはサインインが必要です。', 'Sign in to use MCP.')}</p> : null}
        </div>
      ) : null}
      <HandoffIntentControl intent={intent} onChange={(value) => { setIntent(value); setCopied(null); }} />
      {desktop?.openTools && !item.done ? <div className="desktop-inspector-handoff">
        <button type="button" className="inspector-ai-btn" onClick={() => desktop.openTools?.('decompose', [item.id])}><ListChecks size={14} />{t('タスクベース分解', 'Break down task')}</button>
        {Object.values(items).some(child => !child.deletedAt && child.type === 'task' && child.parentId === item.id && !child.done) ? <button type="button" className="inspector-ai-btn" onClick={() => desktop.openTools?.('execute', [item.id])}><Workflow size={14} />{t('配下をオーケストレーション', 'Run subtasks')}</button> : null}
      </div> : null}
      {desktop ? <div className="desktop-inspector-handoff">
        <select aria-label={t('ハンドオフ先のペイン', 'Target pane')} value={paneId} onChange={event => setPaneId(event.target.value)}>
          <option value="new" disabled={desktop.panes.length >= 8}>{t('新しいペイン', 'New pane')}</option>
          {desktop.panes.map(pane => <option key={pane.id} value={pane.id}>{pane.name}{pane.busy ? t(' · 起動中', ' · Starting') : ''}</option>)}
        </select>
        <button type="button" className="inspector-ai-btn" disabled={item.done || (paneId === 'new' && desktop.panes.length >= 8)} onClick={() => {
          const error = desktop.assign(paneId === 'new' ? null : paneId, { taskId: item.id, intent, mode });
          setAssignmentError(error ?? '');
          if (!error) setCopied('pane');
        }}><TerminalSquare size={14} aria-hidden />{paneId === 'new' ? copied === 'pane' ? t('起動設定を開きました', 'Launch settings open') : t('起動を設定', 'Set up launch') : copied === 'pane' ? t('割り当てました', 'Assigned') : t('ペインに割り当て', 'Assign to pane')}</button>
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
                title={link.copyPrompt ? t('指示文を全文コピーしてアプリを開く。開いた会話に貼り付けてください', 'Copy the full prompt and open the app. Paste it into the chat.') : destination === 'desktop' ? t('指示文を入力した新しい会話をアプリで開く（送信はしません）', 'Open a new chat in the app with the prompt ready to send.') : t('Webで新しい会話を開く', 'Open a new chat on the web')}
              >
                {target.name}
                {copied === target.id ? <Check size={13} aria-hidden /> : destination === 'desktop' ? <AppWindow size={13} aria-hidden /> : <ExternalLink size={13} aria-hidden />}
                {copied === target.id ? <span className="inspector-copied">{t('会話に貼り付けてください', 'Paste into the chat')}</span> : null}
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
                title={t('指示文をコピーして会話を開く', 'Copy prompt and open chat')}
              >
                {target.name}
                {copied === target.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                {copied === target.id ? <span className="inspector-copied">{t('会話に貼り付けてください', 'Paste into the chat')}</span> : null}
              </button>
            );
          }
          return (
            <button
              key={target.id}
              type="button"
              className="inspector-ai-btn"
              onClick={() => void copy(target.id, target.command(prompt))}
              title={t('起動コマンドをコピー', 'Copy launch command')}
            >
              {target.name}
              {copied === target.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
              {copied === target.id ? <span className="inspector-copied">{t('コピーしました', 'Copied')}</span> : null}
            </button>
          );
        })}
      </div>
      <p className="handoff-summary" aria-label={t('現在のハンドオフ設定', 'Current handoff settings')}>
        <span title={mode === 'mcp' ? t('引き継ぎ先のAIでbizencore MCP接続が必要です', 'Connect the receiving AI to bizencore MCP.') : t('進捗の自動反映と添付ファイルの転送はできません', 'Automatic progress updates and file transfers are unavailable.')}>{mode === 'mcp' ? t('MCPで引き継ぎ', 'Via MCP') : t('内容のみ', 'Text only')}</span>
        <span aria-hidden>·</span>
        <span title={t('Claude・ChatGPTの開く先。Claude Code・CodexはCLIコマンドをコピーします', 'Where to open Claude and ChatGPT. For Claude Code and Codex, copy the CLI command.')}>{destination === 'desktop' ? <AppWindow size={12} aria-hidden /> : <Globe size={12} aria-hidden />}{destination === 'desktop' ? t('アプリ', 'App') : 'Web'}</span>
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
    if (value.trim().length > MAX_ATTACHMENT_TEXT) { setContextError(t('文章は 100,000 文字以下にしてください。内容は保存されていません。', 'Text exceeds 100,000 characters. Nothing was saved.')); return; }
    if (onAddAttachment(item.id, { text: value })) { setContextDraft(''); setContextError(''); }
    else setContextError(t('追加できませんでした。資料の数・合計容量、または端末の保存容量を確認してください。', 'Couldn’t add this item. Check attachment limits and available device storage.'));
  };

  const creator = (actor: Item['createdBy'], client?: string) => actor === 'user' ? t('自分', 'Me') : actor === 'ai' ? client || 'Bot' : t('不明', 'Unknown');
  const title = (
    <textarea
      ref={titleRef}
      rows={1}
      className="inspector-title"
      value={item.text}
      placeholder={t('タスク', 'Task')}
      spellCheck={false}
      onChange={(e) => onTextChange(item.id, e.target.value)}
      aria-label={t('タスク', 'Task')}
    />
  );
  const attribution = (
    <dl className="inspector-attribution">
      <div>
        <dt>{t('作成', 'Created')}</dt>
        <dd>{intent ? creator(item.createdBy, item.createdByClient) : actorLabel(item.createdBy, item.createdByClient)}</dd>
      </div>
      {item.done ? (
        <div>
          <dt>{t('完了', 'Completed')}</dt>
          <dd>{intent ? creator(item.completedBy, item.completedByClient) : actorLabel(item.completedBy, item.completedByClient)}</dd>
        </div>
      ) : null}
    </dl>
  );
  const note = (
    <textarea
      ref={noteRef}
      rows={intent ? 1 : 2}
      className="inspector-note"
      value={item.note ?? ''}
      placeholder={intent ? item.stepOwner === 'human' ? t('決めたことをメモ。完了後、次の依頼に引き継げます', 'Note your decisions to share with the next agent when you finish.') : t('メモを追加', 'Add a note') : t('補足や、渡したい文脈', 'Add details or context')}
      spellCheck={false}
      onChange={(e) => onNoteChange(item.id, e.target.value)}
      aria-label={t('メモ', 'Notes')}
    />
  );
  const goal = (
    <textarea
      ref={criteriaRef}
      rows={2}
      className="inspector-note"
      value={item.completionCriteria ?? ''}
      placeholder={intent ? t('例：応募フォームに貼れる200字の自己紹介', 'e.g. A short bio ready to paste into the application') : t('何ができたら完了か', 'What needs to happen to finish this task?')}
      onChange={(e) => onCompletionCriteriaChange(item.id, e.target.value)}
      aria-label={intent ? t('ゴール', 'Goal') : t('完了条件', 'Completion criteria')}
    />
  );
  const materials = (
    <section className="inspector-section inspector-context">
      <div className="inspector-context-head">
        <h3 className="inspector-label">{intent ? t('参考資料', 'References') : t('コンテキスト', 'Context')}</h3>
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
                <span className="context-by" title={t('AI が添えた', 'Added by AI')}>
                  AI
                </span>
              ) : null}
              <button
                type="button"
                className="icon-btn context-remove"
                onClick={() => onRemoveAttachment(item.id, att.id)}
                aria-label={t('外す', 'Remove')}
                title={t('外す', 'Remove')}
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
        placeholder={intent ? t('リンクや文章を貼り付ける', 'Paste a link or text') : t('リンクか文章を貼って Enter', 'Paste a link or text and press Enter')}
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
        aria-label={intent ? t('資料を添える', 'Add a reference') : t('コンテキストを添える', 'Add context')}
      />
      {intent && contextDraft.trim() && <button type="button" className="intent-add" onClick={() => addContext(contextDraft)}>{t('資料を追加', 'Add reference')}</button>}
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
        aria-label={t('期限の日付', 'Due date')}
      />
      {item.dueDate ? (
        <input
          type="time"
          className="inspector-input"
          value={item.dueTime ?? ''}
          onChange={(e) => onSetDeadline(item.id, item.dueDate, e.target.value || undefined)}
          aria-label={t('期限の時刻（任意）', 'Due time (optional)')}
        />
      ) : null}
    </div>
  );
  const preferences = (<>
    <div className="inspector-prop">
      <label className="inspector-label" htmlFor={`estimate-${item.id}`}>
        {t('想定時間', 'Estimate')}
      </label>
      <input
        ref={estimateRef}
        id={`estimate-${item.id}`}
        className="inspector-input"
        value={estimateDraft ?? estimateInputValue(item.estimate)}
        placeholder={t('例: 45m', 'e.g. 45m')}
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
      <span className="inspector-label">{t('種別', 'Type')}</span>
      <div className="inspector-kinds" role="radiogroup" aria-label={t('クエスト種別', 'Quest type')}>
        <button
          type="button"
          role="radio"
          aria-checked={!item.kind}
          className={`inspector-kind${!item.kind ? ' is-on' : ''}`}
          onClick={() => onSetKind(item.id, undefined)}
        >
          {t('なし', 'None')}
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
    const steps = childrenOf(items, item.id).filter(child => child.type === 'task');
    const blocked = !item.done && steps.length > 0 && hasOpenSubtasks(items, item.id);
    const { personal } = props;
    const list = personal?.lists.find(entry => entry.id === personal.byTask.get(item.id));
    const unclassified = t('未分類', 'Unclassified');
    const parent = item.parentId ? items[item.parentId]?.text.trim() : '';
    return <InspectorDialog label={t('タスクの詳細', 'Task details')} heading={parent || t('タスク', 'Task')} onClose={onClose}>
      <div className="intent-main">
        <div className="intent-heading">
          <button type="button" className="intent-complete" aria-pressed={item.done}
            disabled={blocked} aria-label={blocked ? t('サブタスク完了後に完了できます', 'Finish the subtasks first') : item.done ? t('未完了に戻す', 'Mark incomplete') : t('完了にする', 'Mark complete')}
            onClick={intent.complete}>
            <span>{item.done && <Check size={17} />}</span>
          </button>
          {title}
        </div>
        {note}
      </div>
      <div className="intent-plan">
        <button type="button" aria-pressed={isToday} onClick={() => onToggleToday(item.id)}>
          {isToday ? <Check /> : <CalendarDays />}{t('今日', 'Today')}
        </button>
        <button type="button" aria-expanded={showDate} onClick={() => setShowDate(!showDate)}>
          <CalendarClock />{item.dueDate ? taskDeadlineLabel(item.dueDate, item.dueTime, language) : t('期限', 'Due date')}
        </button>
      </div>
      {showDate && <div className="intent-date">{deadline}
        {item.dueDate && <button type="button" onClick={() => { onSetDeadline(item.id, undefined, undefined); setShowDate(false); }}>{t('期限を外す', 'Clear due date')}</button>}
      </div>}
      <StepEditor item={item} items={items} steps={steps} actions={intent} />
      <div className="intent-tools">
        {personal && (!item.parentId || items[item.parentId]?.type === 'section') && <details className="intent-list">
          <summary><Tag />{t('リスト', 'List')}<span>{list?.name ?? unclassified}</span><ChevronRight /></summary>
          <div className="intent-more">
            <select aria-label={t('リストの指定', 'List assignment')} value={item.listChoice ? list?.id ?? UNCLASSIFIED : ''}
              onChange={event => taskStore.setListChoice(item.id, event.target.value || undefined)}>
              <option value="">{t('自動', 'Automatic')}</option>
              {personal.lists.filter(entry => entry.id !== UNCLASSIFIED).map(entry =>
                <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              <option value={UNCLASSIFIED}>{unclassified}</option>
            </select>
            <p>{t('サブタスクも一緒に分類します。共有先や階層は変わりません。', 'Subtasks follow this choice. Sharing and hierarchy stay the same.')}</p>
          </div>
        </details>}
        <button type="button" aria-expanded={showGoal} onClick={() => setShowGoal(!showGoal)}>
          <Flag />{t('ゴール', 'Goal')}<span>{item.completionCriteria ? '' : t('任意', 'Optional')}</span><ChevronRight />
        </button>
        {showGoal && <div className="intent-goal">
          <p>{t('どうなったら終わりか、Botに何を返してほしいかを残せます。', 'Describe what success looks like or what you want the bot to return.')}</p>
          {goal}
        </div>}
        <button type="button" aria-expanded={showFiles} onClick={() => setShowFiles(!showFiles)}>
          <Paperclip />{t('参考資料', 'References')}<span>{attachments.length > 0 ? t(`${attachments.length}件`, String(attachments.length)) : t('リンク・ファイル', 'Links & files')}</span><ChevronRight />
        </button>
        {showFiles && materials}
        <details>
          <summary><SlidersHorizontal />{t('その他', 'More')}<ChevronRight /></summary>
          <div className="intent-more">
            {preferences}
            {attribution}
            <TaskWorkSection taskId={item.id} />
            <details className="intent-external"><summary>{t('ほかのAIに渡す', 'Send to another AI')}</summary><TaskHandoff item={item} items={items} /></details>
            {deleting !== items && <button type="button" className="intent-delete" onClick={() => setDeleting(items)}>
              <Trash2 />{t('タスクを削除', 'Delete task')}
            </button>}
            {deleting === items && <div className="intent-delete-confirm">
              <p>{t('このタスクと子タスクを削除しますか？ Botの返信は削除の同期から24時間後に消去されます。', 'Delete this task and its subtasks? Bot replies will be erased 24 hours after deletion syncs.')}</p>
              <button type="button" onClick={() => setDeleting(null)}>{t('キャンセル', 'Cancel')}</button>
              <button type="button" className="intent-delete" onClick={() => onRemove(item.id)}>{t('削除する', 'Delete')}</button>
            </div>}
          </div>
        </details>
      </div>
      {!steps.length && intent.delegate && <div className="intent-foot">
        <button type="button" onClick={intent.delegate}><CircleDot />{t('Botに依頼', 'Ask a bot')}</button>
      </div>}
    </InspectorDialog>;
  }

  return (
    <InspectorDialog label={t('タスクの詳細', 'Task details')} onClose={onClose}>
      <div className="inspector-identity">{title}{attribution}</div>
      <section className="inspector-section">
        <h3 className="inspector-label">{t('メモ', 'Notes')}</h3>
        {note}
      </section>
      <section className="inspector-section">
        <h3 className="inspector-label">{t('完了条件', 'Completion criteria')}</h3>
        {goal}
      </section>
      <TaskWorkSection taskId={item.id} />
      {materials}
      <section className="inspector-section inspector-props">
        <div className="inspector-prop"><span className="inspector-label">{t('期限', 'Due date')}</span>{deadline}</div>
        <div className="inspector-prop">
          <span className="inspector-label">today</span>
          <button
            type="button"
            className={`meta-today${isToday ? ' is-on' : ''}`}
            onClick={() => onToggleToday(item.id)}
            aria-pressed={isToday}
            title={carryDays > 0 ? t(`Todayから${carryDays}日持ち越し（⌥T）`, `Carried over for ${carryDays} ${carryDays === 1 ? 'day' : 'days'} (⌥T)`) : '⌥T'}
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
          {t('削除', 'Delete')}
        </button>
      </div>
    </InspectorDialog>
  );
}
