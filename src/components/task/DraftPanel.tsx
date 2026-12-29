import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { Check, Copy, ListTree } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { liveAttachments, attachmentLabel } from '../../lib/attachments';
import { taskStore } from '../../lib/taskStore';
import { api } from '../../../convex/_generated/api';
import { childrenOf, depthOf, hasOpenSubtasks, MAX_DEPTH, type Item, type ItemMap } from '../../lib/taskModel';
import type { Plan } from './PlanReview';
import { ResultReader } from './ResultReader';
import { BotConnections, CopyDotPrompt, DotSetup } from './BotConnections';
import { runStatus, useBeforeExpiry, type Command, type Run, type TerminalAgent } from './useTerminalAgent';

function DotPickup({ run, account, agent }: { run: Run; account: string; agent: TerminalAgent }) {
  const renotify = useMutation(api.agent.renotify);
  const coolingDown = useBeforeExpiry(run.renotifyAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!run.requestId) return <p>以前の形式の依頼です。一度取り消してから、もう一度依頼してください。</p>;
  async function resend() {
    setBusy(true);
    setError('');
    try { await renotify({ expectedUserId: account, taskId: run.taskId, expectedAttempt: run.attempt }); }
    catch (error) {
      setError(error instanceof ConvexError && typeof error.data === 'string'
        ? error.data : '通知を送れませんでした。接続を確認してください。');
    } finally { setBusy(false); }
  }
  return <>
    {!agent.automatic ? <DotSetup agent={agent} requestId={run.requestId} /> :
    <p role="status">{run.delivery === 'pending' ? 'Dotに通知しています。画面は閉じて大丈夫です。'
      : run.delivery === 'sent' ? '通知を送りました。Dotが受け取ると「作業中」に変わります。'
      : run.delivery === 'failed' ? '通知を送れませんでした。もう一度通知してください。'
      : 'この依頼はまだDotに通知していません。'}</p>}
    {agent.automatic && !coolingDown && run.delivery !== 'pending' && <button type="button" className="agent-primary" disabled={busy} onClick={resend}>
      {busy ? '送信中…' : run.delivery ? 'もう一度通知する' : 'Dotに通知する'}
    </button>}
    {error && <p role="alert">{error}</p>}
    <details className="bot-disclosure">
      <summary>手動で渡す</summary>
      <CopyDotPrompt requestId={run.requestId} />
    </details>
  </>;
}

type Source = { taskId: string; attempt: number; version: number };
function sameSource(a: Source, b: Source) {
  return a.taskId === b.taskId && a.attempt === b.attempt && a.version === b.version;
}

export function DraftPanel({ agent, item, items, run, close, reader, todayDate }: {
  items: ItemMap;
  todayDate?: string;
  reader?: { inspect: (origin: HTMLElement) => void; complete: () => void; inspectNew: (id: string) => void };
  agent: TerminalAgent; item: Item; run?: Run; close: () => void;
}) {
  const detail = useQuery(api.agent.detail, run && agent.account ? { expectedUserId: agent.account, taskId: item.id } : 'skip');
  const [text, setText] = useState('');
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
  const sources = useQuery(api.agent.handoffs, start && account && item.parentId && items[item.parentId]?.type === 'task'
    ? { expectedUserId: account, taskId: item.id } : 'skip');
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
        setReceiptError('タスクが更新されました。開き直して確認してください。');
      } else if (complete && !latest.done) reader.complete();
      else close();
    } catch {
      setReceiptError('受け取れませんでした。接続を確認してもう一度お試しください。');
    } finally { setAccepting(false); }
  };
  const reuse = () => {
    if (!reader || !draft) return;
    const title = run?.headline.trim() || item.text;
    const id = taskStore.reuseReply('続き · ' + item.text, title, draft, content?.resources ?? [], todayDate);
    if (id) reader.inspectNew(id);
    else setReceiptError('資料を保存できませんでした。端末の空き容量を確認してください。');
  };
  const send = async (command: Command) => {
    if (await agent.send(item, command)) {
      if (command.kind === 'start' && !needsSetup) agent.remember(remember ? command.botId : null);
      if (command.kind !== 'cancel' && needsSetup) return;
      close();
    }
  };
  const begin = (planOnly = false) => bot && send({ kind: 'start', botId: bot.id,
    ...(sharedIds.length ? { sharedIds } : {}), ...(planOnly ? { planOnly } : {}),
    ...(handoffs.length ? { handoffs } : {}) });
  const times = content?.times;
  const history = <>
    {!!content?.handoffs?.length && <p>この依頼にほかのタスクから{content.handoffs.length}件引き継ぎました。</p>}
    {!!content?.sharedIds?.length && <p>この依頼の続きにも選択済みの資料{content.sharedIds.length}件を共有します。</p>}
    {times && <details className="agent-timeline"><summary>依頼の記録</summary>
      {([['依頼', times.submittedAt], ['通知送信', times.deliveredAt], ['Botが受取', times.claimedAt],
        ['返信', times.repliedAt], ['閲覧', times.viewedAt], ['受領', times.acceptedAt]] as const)
        .map(([label, at]) => !!at && <div key={label}>{label}<time>{new Date(at).toLocaleString('ja-JP')}</time></div>)}
      <p>タスクを削除すると、同期から24時間後に返信と記録が消去されます。</p>
    </details>}
    {!!content?.answers.length && <details>
      <summary>これまでの回答</summary>
      {content.answers.map(({ question, answer }, i) => <p key={i}>{question}<br />{answer}</p>)}
    </details>}
  </>;
  const startOptions = !bot ? <BotConnections agent={agent} /> : <>
    {agent.bots.length > 1 && <div className="bot-choices" role="group" aria-label="依頼先">{agent.bots.map(option => <button type="button" key={option.id}
      aria-pressed={option.id === bot.id} disabled={request?.pending} onClick={() => { setSelected(option.id); setSelection(undefined); }}>
      {option.id === bot.id && <Check size={16} />}{option.name}</button>)}</div>}
    <p>タイトル、メモ、ゴールと依頼後のやりとりを共有します。</p>
    {!!sources?.length && <fieldset className="agent-materials plan-handoffs">
      <legend>回答・成果を引き継ぐ · {handoffs.length}件</legend>
      <p>選んだタスクの名前、質問と回答、成果の本文と資料リンクを{bot.name}に共有します。最大5件です。</p>
      {sources.some(source => source.decision) && <p>「自分のメモ」を選ぶと、そのメモの全文も送ります。</p>}
      {sources.map(source => {
        const checked = handoffs.some(value => sameSource(value, source));
        const { taskId, attempt, version } = source;
        return <label key={taskId}>
          <input type="checkbox" checked={checked} disabled={request?.pending || (!checked && handoffs.length >= 5)}
            onChange={event => setSelection({ scope, ids: sharedIds, sources: event.target.checked
              ? [...handoffs, { taskId, attempt, version }] : handoffs.filter(value => !sameSource(value, source)) })} />
          <span>{source.title}<small>
            {[source.decision && '自分のメモ · ' + source.headline, source.hasResult && (source.headline || '成果'), source.answerCount > 0 && `回答${source.answerCount}件`]
              .filter(Boolean).join(' · ')}
          </small></span>
        </label>;
      })}
    </fieldset>}
    {materials.length > 0 && <fieldset className="agent-materials">
      <legend>共有する参考資料 · {sharedIds.length}件</legend>
      <p>{bot.name}に選んだ資料だけを共有します。回答・修正時も引き継ぎます。ファイルの取得用リンクは作業中のみ有効です。</p>
      {materials.map(att => <label key={att.id}>
        <input type="checkbox" checked={sharedIds.includes(att.id)} disabled={request?.pending || (!sharedIds.includes(att.id) && sharedIds.length >= 10)}
          onChange={event => setSelection({ scope, sources: handoffs, ids: event.target.checked
            ? [...sharedIds, att.id] : sharedIds.filter(id => id !== att.id) })} />
        <span>{attachmentLabel(att)}</span></label>)}
      {sharedIds.length >= 10 && <p>一度に共有できるのは10件までです。</p>}
    </fieldset>}
    {bot.viaMcp && !agent.automatic && <p>{needsSetup ? '依頼を保存したら、Dotの自動受取を設定できます。' : '自動受取の設定が完了するとDotに通知します。'}</p>}
    {!needsSetup && <label><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
      次回から右スワイプだけで依頼{materials.length > 0 && '（資料があるときは毎回確認）'}</label>}
    <button className="agent-primary" type="button" disabled={request?.pending} onClick={() => begin()}>
      {request?.pending ? '依頼中…' : needsSetup ? '依頼を保存して設定へ' : bot.name + 'に依頼'}</button>
    {canSplit && !subtasks.length && <button type="button" className="bot-secondary" disabled={request?.pending}
      onClick={() => begin(true)}><ListTree size={18} aria-hidden />分担案を依頼</button>}
  </>;
  if ((result || question) && reader) {
    const applied = run.planApplied || content?.planApplied;
    const blocked = changed || item.done ? 'タスクが更新されました。最新の内容で依頼してください。'
      : !canSplit ? 'これ以上深いサブタスクは作成できません。'
      : !account ? 'サインインしてください。' : undefined;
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
            ? error.data : '確定できませんでした。接続を確認してもう一度お試しください。');
        } finally {
          applying.current = false;
          setApproving(false);
        }
      },
    } : undefined;
    return <ResultReader item={item} run={run} loading={detail === undefined} draft={draft}
      plan={plan} unfinishedChildren={hasOpenSubtasks(items, item.id)}
      close={close} inspect={reader.inspect} accept={accept} reuse={reuse} history={history}
      resources={content?.resources} choices={content?.choices}
      initialAnswer={agent.answerFor(run)} saveAnswer={message => agent.saveAnswer(run, message)}
      changed={changed} pending={approving || accepting || request?.pending} error={receiptError || request?.error} needsSetup={needsSetup}
      restart={start ? startOptions : undefined}
      context={content?.context} cancel={() => send({ kind: 'cancel' })}
      reply={text => send({ kind: question ? 'answer' : 'revise', text })} />;
  }
  return <section className="agent-draft" aria-busy={request?.pending}>
    {run && run.state !== 'cancelled' && <>
      <h3>{run.botName} · {run.headline || runStatus(run, agent.dotMode(run)).label}</h3>
      {run.state === 'queued' && (connected?.viaMcp && agent.account
        ? <DotPickup agent={agent} key={run.requestId} run={run} account={agent.account} />
        : <p>Botが次に確認したときに受け取ります。画面は閉じて大丈夫です。</p>)}
      {run.state === 'running' && <p>Botが受け取りました。取り消してもBot側の作業が続く場合があります。</p>}
      {content?.context && <p>{content.context}</p>}
      {history}
      {draft && !result && <p>前回の成果</p>}
      {draft && <div className="agent-paper">
        <div>{draft}</div>
        <button type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(draft); setCopy('copied'); } catch { setCopy('failed'); }
        }}>{copy === 'copied' ? <Check size={16} /> : <Copy size={16} />}
          {copy === 'copied' ? 'コピーしました' : copy === 'failed' ? '本文を選択してコピーしてください' : 'コピー'}</button>
      </div>}
      {changed && !item.done && <p>依頼後にタスクが変更されています。</p>}
    </>}
    {!item.done && <>
      {start && startOptions}
      {!start && (question || result) && connected && <form onSubmit={event => {
        event.preventDefault();
        void send({ kind: question ? 'answer' : 'revise', text });
      }}>
        {needsSetup && <p>送信するにはDotの自動受取を設定してください。</p>}
        <textarea rows={2} value={text} maxLength={2000} aria-label={question ? '回答' : '修正内容'}
          placeholder={question ? '回答を入力' : '修正したいところがあれば入力'} onChange={event => setText(event.target.value)} />
        {(question || text.trim()) && <button className="agent-primary" disabled={!text.trim() || request?.pending}>
          {question ? '回答して続ける' : '修正を依頼'}</button>}
      </form>}
      {!start && run?.state === 'failed' && connected && <button type="button" className="agent-primary"
        disabled={request?.pending} onClick={() => send({ kind: 'retry' })}>もう一度試す</button>}
      {(active || question || run?.state === 'failed') && <button type="button" disabled={request?.pending} onClick={() => send({ kind: 'cancel' })}>
        {run?.state === 'failed' ? '依頼を終了する' : '依頼を取り消す'}</button>}
    </>}
    {request?.error && <p role="alert">{request.error}</p>}
  </section>;
}
