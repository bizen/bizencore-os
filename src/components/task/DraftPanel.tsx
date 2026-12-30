import { locale, t, translateError } from '../../lib/i18n';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { Check, ChevronRight, Copy, Send, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { liveAttachments, attachmentLabel } from '../../lib/attachments';
import { useAutoGrow } from '../../lib/useAutoGrow';
import { taskStore } from '../../lib/taskStore';
import { api } from '../../../convex/_generated/api';
import { childrenOf, depthOf, hasOpenSubtasks, MAX_DEPTH, type Item, type ItemMap } from '../../lib/taskModel';
import type { Plan } from './PlanReview';
import { ResultReader } from './ResultReader';
import { BotConnections, CopyDotPrompt, DotSetup } from './BotConnections';
import { RequestProgress } from './RequestProgress';
import { useBeforeExpiry, type Command, type Run, type TerminalAgent } from './useTerminalAgent';

function DotPickup({ run, account, agent }: { run: Run; account: string; agent: TerminalAgent }) {
  const renotify = useMutation(api.agent.renotify);
  const coolingDown = useBeforeExpiry(run.renotifyAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!run.requestId) return <p>{t('以前の形式の依頼です。一度取り消してから、もう一度依頼してください。', 'This request uses an older format. Cancel it and send it again.')}</p>;
  async function resend() {
    setBusy(true);
    setError('');
    try { await renotify({ expectedUserId: account, taskId: run.taskId, expectedAttempt: run.attempt }); }
    catch (error) {
      setError(error instanceof ConvexError && typeof error.data === 'string'
        ? translateError(error.data) : t('通知を送れませんでした。接続を確認してください。', 'Couldn’t send a notification. Check your connection.'));
    } finally { setBusy(false); }
  }
  return <>
    {!agent.automatic && <DotSetup agent={agent} requestId={run.requestId} />}
    {agent.automatic && run.delivery === 'failed' && <p role="alert">{t('通知を送れませんでした。もう一度通知してください。', 'Couldn’t send a notification. Try again.')}</p>}
    {agent.automatic && !coolingDown && run.delivery !== 'pending' && <button type="button" className="agent-primary" disabled={busy} onClick={resend}>
      {busy ? t('送信中…', 'Sending…') : run.delivery ? t('もう一度通知する', 'Notify again') : t('Dotに通知する', 'Notify Dot')}
    </button>}
    {error && <p role="alert">{error}</p>}
    <details className="bot-disclosure">
      <summary>{t('手動で渡す', 'Send manually')}<ChevronRight size={16} aria-hidden /></summary>
      <CopyDotPrompt requestId={run.requestId} />
    </details>
  </>;
}

type Source = { taskId: string; attempt: number; version: number; listId?: string };
function sameSource(a: Source, b: Source) {
  return a.taskId === b.taskId && a.attempt === b.attempt && a.version === b.version && a.listId === b.listId;
}

function SharedResult({ account, source }: { account: string; source: Source }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery(api.agent.detail, open ? { expectedUserId: account, taskId: source.taskId } : 'skip');
  return <details className="shared-result" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('共有内容を確認', 'Preview shared content')}</summary>
    {open && (detail === undefined ? t('読み込み中…', 'Loading…') : detail?.attempt === source.attempt
      ? <>
          {detail.answers.map(({ question, answer }, i) => <p key={i}>{question}<br />{answer}</p>)}
          {detail.draft && <p>{detail.draft}</p>}
          {detail.resources?.map(resource => <p key={resource.url}>{resource.title}<br />{resource.url}</p>)}
        </>
      : t('成果が更新されました。', 'This result has changed.'))}
  </details>;
}

export function DraftPanel({ agent, item, items, run, close, reader, todayDate, autoPlan, composing }: {
  items: ItemMap;
  autoPlan: boolean;
  composing: boolean;
  todayDate?: string;
  reader?: { inspect: (origin: HTMLElement) => void; complete: () => void; inspectNew: (id: string) => void };
  agent: TerminalAgent; item: Item; run?: Run; close: () => void;
}) {
  const detail = useQuery(api.agent.detail, run && agent.account ? { expectedUserId: agent.account, taskId: item.id } : 'skip');
  const [text, setText] = useState('');
  const [requestNote, setRequestNote] = useState('');
  const [showOptions, setShowOptions] = useState(!agent.quick || !!liveAttachments(item.attachments).length || !!item.stepOwner);
  const noteInput = useAutoGrow(requestNote, !composing);
  const [remember, setRemember] = useState(!!agent.quick);
  const preferred = agent.bots.find(bot => bot.viaMcp) ?? agent.bots[0];
  const [selected, setSelected] = useState(agent.quick ?? preferred?.id);
  const bot = agent.bots.find(bot => bot.id === selected) ?? preferred;
  const connected = agent.bots.find(bot => bot.id === run?.botId);
  const [copy, setCopy] = useState<'ready' | 'copied' | 'failed'>('ready');
  const request = agent.requests.get(item.id);
  const active = run?.state === 'queued' || run?.state === 'running';
  const changed = run && item.updatedAt !== run.taskVersion;
  const start = !run || run.state === 'cancelled' || ((changed || !connected) && !active);
  const needsSetup = (start ? bot : connected)?.viaMcp && !agent.automatic && !agent.pendingIds;
  const question = run?.state === 'question';
  const result = run?.state === 'result';
  const content = detail?.attempt === run?.attempt ? detail : null;
  const draft = content?.draft;
  const receive = useMutation(api.agent.receive);
  const [accepting, setAccepting] = useState(false);
  const [receiptError, setReceiptError] = useState('');
  const materials = liveAttachments(item.attachments);
  const account = agent.account;
  const canSplit = depthOf(items, item.id) < MAX_DEPTH;
  const subtasks = childrenOf(items, item.id).filter(child => child.type === 'task');
  const sources = useQuery(api.agent.handoffs, start && account && agent.bots.length > 0
    ? { expectedUserId: account, taskId: item.id } : 'skip');
  const related = sources?.filter(source => source.listId).length ?? 0;
  const scope = JSON.stringify([account, bot?.id, item.id, item.updatedAt]);
  const [selection, setSelection] = useState<{ scope: string; ids: string[]; sources: Source[] }>();
  const sharedIds = selection?.scope === scope ? selection.ids : [];
  const handoffs = selection?.scope === scope ? selection.sources.filter(source =>
    sources?.some(option => sameSource(option, source))) : [];
  const approvePlan = useMutation(api.agent.approvePlan);
  const [approving, setApproving] = useState(false);
  const applying = useRef(false);
  const unreadAttempt = content && !run?.viewedAt && (question || result || run?.state === 'failed')
    ? content.attempt : undefined;
  const viewed = useRef<string | null>(null);
  useEffect(() => {
    if (!account || unreadAttempt === undefined) return;
    const key = JSON.stringify([account, item.id, unreadAttempt]);
    function markRead() {
      if (document.visibilityState !== 'visible' || viewed.current === key) return;
      viewed.current = key;
      void receive({ expectedUserId: account!, taskId: item.id, attempt: unreadAttempt!, action: 'view' })
        .catch(() => { viewed.current = null; });
    }
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => document.removeEventListener('visibilitychange', markRead);
  }, [account, item.id, unreadAttempt, receive]);

  const accept = async (complete: boolean) => {
    if (!run || !reader || !account || accepting) return;
    setAccepting(true);
    setReceiptError('');
    try {
      const ok = await receive({ expectedUserId: account, taskId: item.id, attempt: run.attempt,
        action: complete ? 'complete' : 'continue' });
      const latest = taskStore.getState().items[item.id];
      if (!ok || !latest || latest.deletedAt || latest.updatedAt !== item.updatedAt) {
        setReceiptError(t('タスクが更新されました。開き直して確認してください。', 'This task has changed. Reopen it to see the latest version.'));
      } else {
        agent.saveAnswer(run, '');
        if (complete && !latest.done) reader.complete();
        else close();
      }
    } catch {
      setReceiptError(t('受け取れませんでした。接続を確認してもう一度お試しください。', 'Couldn’t accept the result. Check your connection and try again.'));
    } finally { setAccepting(false); }
  };
  const reuse = () => {
    if (!reader || !draft) return;
    const title = run?.headline.trim() || item.text;
    const id = taskStore.reuseReply(t('続き · ', 'Follow-up · ') + item.text, title, draft, content?.resources ?? [], todayDate);
    if (id) reader.inspectNew(id);
    else setReceiptError(t('資料を保存できませんでした。端末の空き容量を確認してください。', 'Couldn’t save the materials. Check the available storage on this device.'));
  };
  const send = async (command: Command) => {
    if (await agent.send(item, command)) {
      if (command.kind === 'start' && !needsSetup) agent.remember(remember ? command.botId : null);
      if (command.kind !== 'cancel' && needsSetup) return;
      close();
    }
  };
  const begin = () => bot && send({ kind: 'start', botId: bot.id,
    ...(composing ? { requestNote: requestNote.trim() } : {}),
    ...(sharedIds.length ? { sharedIds } : {}), ...(autoPlan ? { autoPlan } : {}),
    ...(handoffs.length ? { handoffs } : {}) });
  const times = content?.times?.attempt === run?.attempt ? content?.times : undefined;
  const progress = run && <RequestProgress run={run} times={times} dotAuto={agent.dotMode(run)} />;
  const history = <>
    {!!content?.handoffs?.length && <p>{t(`この依頼にほかのタスクから${content.handoffs.length}件引き継ぎました。`, `Included context from ${content.handoffs.length} other ${content.handoffs.length === 1 ? 'task' : 'tasks'}.`)}</p>}
    {!!content?.sharedIds?.length && <p>{t(`この依頼の続きにも選択済みの資料${content.sharedIds.length}件を共有します。`, `Follow-ups will include the selected materials (${content.sharedIds.length}).`)}</p>}
    {times && <details className="agent-timeline"><summary>{t('依頼の記録', 'Request history')}</summary>
      {content?.requestNote && <p>{t('依頼メモ', 'Request note')}<br />{content.requestNote}</p>}
      {([[t('依頼', 'Requested'), times.submittedAt], [t('自動再通知', 'Auto reminder'), run?.remindedAt], [t('最終通知', 'Last notified'), run?.delivery === 'sent' ? times.deliveredAt : undefined], [t('Botが受取', 'Picked up'), times.claimedAt],
        [run?.state === 'failed' ? t('失敗', 'Failed') : t('返信', 'Replied'), times.repliedAt], [t('閲覧', 'Viewed'), times.viewedAt], [t('受領', 'Accepted'), times.acceptedAt]] as const)
        .map(([label, at]) => !!at && <div key={label}>{label}<time>{new Date(at).toLocaleString(locale)}</time></div>)}
      <p>{t('タスクを削除すると、同期から24時間後に返信と記録が消去されます。', 'When you delete a task, replies and history are erased 24 hours after the deletion syncs.')}</p>
    </details>}
    {!!content?.answers.length && <details>
      <summary>{t('これまでの回答', 'Previous answers')}</summary>
      {content.answers.map(({ question, answer }, i) => <p key={i}>{question}<br />{answer}</p>)}
    </details>}
  </>;
  const preferences = bot && <>
    {agent.bots.length > 1 && <div className="bot-choices" role="group" aria-label={t('依頼先', 'Send to')}>{agent.bots.map(option => <button type="button" key={option.id}
      aria-pressed={option.id === bot.id} disabled={request?.pending} onClick={() => { setSelected(option.id); setSelection(undefined); }}>
      {option.id === bot.id && <Check size={16} />}{option.name}</button>)}</div>}
    <p>{t('タイトル、メモ、ゴールと依頼後のやりとりを共有します。', 'Shares the title, notes, goal and subsequent conversation.')}</p>
    {autoPlan && <p>{t('必要に応じてAIがサブタスクを作って進めます。判断や送信は「自分」に残ります。', 'The agent can create subtasks and start work as needed. Decisions and sending stay with you.')}</p>}
    {!!sources?.length && <fieldset className="agent-materials plan-handoffs">
      <legend>{t('回答・成果を引き継ぐ ·', 'Include answers and results ·')} {handoffs.length}{t('件', '')}</legend>
      <p>{t(`選んだタスクの名前、質問と回答、成果の本文と資料リンクを${bot.name}に共有します。最大5件です。`, `Share titles, questions and answers, full results and links from up to 5 tasks with ${bot.name}.`)}</p>
      {related > 0 && <p>{t('同じリストで受け取った成果を提案しています。選んだものだけを今回の依頼とその続きに使います。', 'Suggestions include accepted results from this list. Only checked items are used for this request and its follow-ups.')}</p>}
      {sources.some(source => source.decision) && <p>{t('「自分のメモ」を選ぶと、そのメモの全文も送ります。', 'Selecting “My notes” also shares the full text of those notes.')}</p>}
      {sources.map(source => {
        const checked = handoffs.some(value => sameSource(value, source));
        const { taskId, attempt, version, listId } = source;
        return <div key={taskId}><label>
          <input type="checkbox" checked={checked} disabled={request?.pending || (!checked && handoffs.length >= 5)}
            onChange={event => setSelection({ scope, ids: sharedIds, sources: event.target.checked
              ? [...handoffs, { taskId, attempt, version, ...(listId ? { listId } : {}) }] : handoffs.filter(value => !sameSource(value, source)) })} />
          <span>{source.title}<small>
            {[listId && t('同じリスト', 'Same list'), source.decision && t('自分のメモ · ', 'My notes · ') + source.headline, source.hasResult && (source.headline || t('成果', 'Result')), source.answerCount > 0 && t(`回答${source.answerCount}件`, `${source.answerCount} ${source.answerCount === 1 ? 'answer' : 'answers'}`)]
              .filter(Boolean).join(' · ')}
          </small></span>
        </label>
        {listId && account && <SharedResult account={account} source={source} />}
        </div>;
      })}
    </fieldset>}
    {materials.length > 0 && <fieldset className="agent-materials">
      <legend>{t('共有する参考資料 ·', 'Share materials ·')} {sharedIds.length}{t('件', '')}</legend>
      <p>{t(`${bot.name}に選んだ資料だけを共有します。回答・修正時も引き継ぎます。ファイルの取得用リンクは作業中のみ有効です。`, `Only selected materials are shared with ${bot.name}, including for follow-ups and revisions. Download links expire when work stops.`)}</p>
      {materials.map(att => <label key={att.id}>
        <input type="checkbox" checked={sharedIds.includes(att.id)} disabled={request?.pending || (!sharedIds.includes(att.id) && sharedIds.length >= 10)}
          onChange={event => setSelection({ scope, sources: handoffs, ids: event.target.checked
            ? [...sharedIds, att.id] : sharedIds.filter(id => id !== att.id) })} />
        <span>{attachmentLabel(att)}</span></label>)}
      {sharedIds.length >= 10 && <p>{t('一度に共有できるのは10件までです。', 'You can share up to 10 items at once.')}</p>}
    </fieldset>}
    {bot.viaMcp && !agent.automatic && <p>{needsSetup ? t('依頼を保存したら、Dotの自動受取を設定できます。', 'Save the request to set up automatic delivery to Dot.') : t('自動受取の設定が完了するとDotに通知します。', 'Dot will be notified when automatic delivery is ready.')}</p>}
    {!needsSetup && <label><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
      {t('次回から右スワイプだけで依頼', 'Swipe right to send future requests')}{materials.length > 0 && t('（資料があるときは毎回確認）', ' (confirm each time you attach materials)')}</label>}
  </>;
  const submit = bot && <button className="agent-primary" type="button" onClick={begin}
    disabled={request?.pending || (composing && !requestNote.trim())}>
    {composing && <Send size={17} aria-hidden />}
    {request?.pending ? t('依頼中…', 'Sending…') : needsSetup ? t('依頼を保存して設定へ', 'Save and set up') : t(bot.name + 'に依頼', `Send to ${bot.name}`)}
  </button>;
  const startOptions = !bot ? <BotConnections agent={agent} /> : !composing ? <>{preferences}{submit}</> : <>
    <textarea className="request-note" ref={noteInput} autoFocus rows={2} value={requestNote} maxLength={2000}
      aria-label={t('今回の依頼メモ', 'Request note')} placeholder={t('この依頼にだけ伝えたいこと', 'Add instructions just for this request')}
      readOnly={request?.pending} onChange={event => setRequestNote(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && !request?.pending) close();
      }} />
    {requestNote.length >= 1800 && <p className="request-length">{requestNote.length} / 2000</p>}
    <div className="request-controls">
      <button type="button" className="request-settings" aria-label={t('依頼先と共有設定', 'Agent and sharing options')}
        aria-expanded={showOptions} onClick={() => setShowOptions(!showOptions)}>
        <SlidersHorizontal size={19} aria-hidden />
        {!!(sharedIds.length + handoffs.length) && <span>{sharedIds.length + handoffs.length}</span>}
      </button>
      {submit}
    </div>
    {!showOptions && related > 0 && <button className="related-toggle" type="button" onClick={() => setShowOptions(true)}>
      {t(`同じリストの成果を選ぶ · ${related}件`, `Choose past results · ${related}`)}<ChevronRight size={16} />
    </button>}
    {showOptions && preferences}
  </>;
  if ((result || question) && reader) {
    const applied = run.planApplied || content?.planApplied;
    const blocked = changed || item.done ? t('タスクが更新されました。最新の内容で依頼してください。', 'This task has changed. Send the updated version.')
      : !canSplit ? t('これ以上深いサブタスクは作成できません。', 'This task is already at the deepest subtask level.')
      : !account ? t('サインインしてください。', 'Sign in to continue.') : undefined;
    const plan: Plan | undefined = result && content && (run.hasPlan || run.planOnly || content.steps?.length) ? {
      steps: content.steps ?? [], existing: subtasks.map(child => child.text), applied, blocked, approving, disconnected: !connected,
      approve: async steps => {
        if (!account || applying.current || blocked || applied || request?.pending) return;
        applying.current = true;
        setApproving(true);
        setReceiptError('');
        try {
          await approvePlan({ expectedUserId: account, taskId: item.id, attempt: run.attempt, steps });
          close();
        } catch (error) {
          setReceiptError(error instanceof ConvexError && typeof error.data === 'string'
            ? translateError(error.data) : t('確定できませんでした。接続を確認してもう一度お試しください。', 'Couldn’t confirm. Check your connection and try again.'));
        } finally {
          applying.current = false;
          setApproving(false);
        }
      },
    } : undefined;
    return <ResultReader item={item} run={run} loading={detail === undefined} draft={draft}
      plan={plan} unfinishedChildren={hasOpenSubtasks(items, item.id)}
      close={close} inspect={reader.inspect} accept={accept} reuse={reuse} history={<>{progress}{history}</>}
      resources={content?.resources} choices={content?.choices}
      initialAnswer={agent.answerFor(run)} saveAnswer={message => agent.saveAnswer(run, message)}
      changed={changed} pending={approving || accepting || request?.pending} error={receiptError || request?.error} needsSetup={needsSetup}
      restart={start ? startOptions : undefined}
      context={content?.context} cancel={() => send({ kind: 'cancel' })}
      reply={text => send({ kind: question ? 'answer' : 'revise', text })} />;
  }
  return <section className="agent-draft" aria-busy={request?.pending}>
    {run && run.state !== 'cancelled' && <>
      {progress}
      {run.state === 'failed' && run.headline && <p role="alert">{translateError(run.headline)}</p>}
      {run.state === 'queued' && (!connected
        ? <p role="alert">{t('依頼先の接続を確認してください。', 'Check your bot connection.')}</p>
        : connected.viaMcp && agent.account
        ? <DotPickup agent={agent} key={run.requestId} run={run} account={agent.account} />
        : <p>{t('Botが次に確認したときに受け取ります。画面は閉じて大丈夫です。', 'Your bot will pick this up at its next check. You can close this screen.')}</p>)}
      {run.state === 'queued' && run.stalledAt && <p>{t('再通知から15分以上、Dotが受け取っていません。Dotの接続を確認するか、手動で渡せます。', 'Dot hasn’t picked this up 15 minutes after the reminder. Check the connection or send manually.')}</p>}
      {run.state === 'queued' && run.delivery === 'sent' && run.reminderDueAt && agent.dotMode(run) === true && <p>
        {t('受取がなければ1回だけ自動で再通知します。', 'We’ll send one reminder if this stays unclaimed.')} {new Date(run.reminderDueAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
      </p>}
      {run.state === 'running' && run.stalledAt && <p>{t('15分以上、進捗の報告がありません。作業が続いている可能性があるため、再依頼はしていません。', 'No update for at least 15 minutes. Your agent may still be working, so this request hasn’t been restarted.')}</p>}
      {run.state === 'running' && !run.stalledAt && <p>{t('返信が届くと「自分」に表示されます。取り消してもBot側の作業が続く場合があります。', 'Replies appear in Me. Your bot may keep working if you cancel.')}</p>}
      {content?.context && <p>{content.context}</p>}
      {history}
      {draft && !result && <p>{t('前回の成果', 'Previous result')}</p>}
      {draft && <div className="agent-paper">
        <div>{draft}</div>
        <button type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(draft); setCopy('copied'); } catch { setCopy('failed'); }
        }}>{copy === 'copied' ? <Check size={16} /> : <Copy size={16} />}
          {copy === 'copied' ? t('コピーしました', 'Copied') : copy === 'failed' ? t('本文を選択してコピーしてください', 'Select and copy the text') : t('コピー', 'Copy')}</button>
      </div>}
      {changed && !item.done && <p>{t('依頼後にタスクが変更されています。', 'This task has changed since you sent the request.')}</p>}
    </>}
    {!item.done && <>
      {start && startOptions}
      {!start && (question || result) && connected && <form onSubmit={event => {
        event.preventDefault();
        void send({ kind: question ? 'answer' : 'revise', text });
      }}>
        {needsSetup && <p>{t('送信するにはDotの自動受取を設定してください。', 'Set up automatic delivery to send this to Dot.')}</p>}
        <textarea rows={2} value={text} maxLength={2000} aria-label={question ? t('回答', 'Answer') : t('修正内容', 'Changes')}
          placeholder={question ? t('回答を入力', 'Enter your answer') : t('修正したいところがあれば入力', 'Describe any changes you’d like')} onChange={event => setText(event.target.value)} />
        {(question || text.trim()) && <button className="agent-primary" disabled={!text.trim() || request?.pending}>
          {question ? t('回答して続ける', 'Answer and continue') : t('修正を依頼', 'Request changes')}</button>}
      </form>}
      {!start && run?.state === 'failed' && connected && <button type="button" className="agent-primary"
        disabled={request?.pending} onClick={() => send({ kind: 'retry' })}>{t('もう一度試す', 'Try again')}</button>}
      {(active || question || run?.state === 'failed') && <button type="button" disabled={request?.pending} onClick={() => send({ kind: 'cancel' })}>
        {run?.state === 'failed' ? t('依頼を終了する', 'End request') : t('依頼を取り消す', 'Cancel request')}</button>}
    </>}
    {request?.error && <p role="alert">{request.error}</p>}
  </section>;
}
