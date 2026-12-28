import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../convex/_generated/api';
import type { Item } from '../../lib/taskModel';
import { BotConnections, CopyDotPrompt } from './BotConnections';
import { runStatus, useBeforeExpiry, type Command, type Run, type TerminalAgent } from './useTerminalAgent';

function DotPickup({ run, account, automatic, openSettings }: { run: Run; account: string; automatic: boolean; openSettings: () => void }) {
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
        ? error.data : '通知を送れませんでした。実行文をDotに送ってください。');
    } finally { setBusy(false); }
  }
  return <>
    <p role="status">{!automatic ? 'まだDotに届いていません。実行文をコピーしてDotのチャットに貼り付けてください。'
      : run.delivery === 'pending' ? 'Dotに通知しています。画面は閉じて大丈夫です。'
      : run.delivery === 'sent' ? '通知を送りました。Dotが受け取ると「作業中」に変わります。'
      : run.delivery === 'failed' ? '通知を送れませんでした。もう一度通知するか、実行文をDotに送ってください。'
      : 'この依頼はまだDotに通知していません。'}</p>
    {automatic && !coolingDown && <button type="button" className="agent-primary" disabled={busy} onClick={resend}>
      {busy ? '送信中…' : run.delivery ? 'もう一度通知する' : 'Dotに通知する'}
    </button>}
    {error && <p role="alert">{error}</p>}
    <CopyDotPrompt requestId={run.requestId} automatic={automatic} />
    {!automatic && <button type="button" onClick={openSettings}>自動受取の設定を開く</button>}
  </>;
}

export function DraftPanel({ agent, item, run, close, complete, openSettings }: {
  openSettings: () => void; agent: TerminalAgent; item: Item; run?: Run; close: () => void; complete?: () => void;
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
  const automatic = useBeforeExpiry((start ? bot : connected)?.autoUntil);
  const question = run?.state === 'question';
  const result = run?.state === 'result';
  const content = detail?.attempt === run?.attempt ? detail : null;
  const draft = content?.draft;
  const send = async (command: Command) => {
    if (await agent.send(item, command)) {
      if (command.kind === 'start') agent.remember(remember ? command.botId : null);
      if (command.kind !== 'cancel' && (start ? bot : connected)?.viaMcp && !automatic) return;
      close();
    }
  };
  return <section className="agent-draft" aria-busy={request?.pending}>
    {run && run.state !== 'cancelled' && <>
      <h3>{run.botName} · {run.headline || runStatus(run, connected?.viaMcp ? automatic : undefined).label}</h3>
      {run.state === 'queued' && (connected?.viaMcp && agent.account
        ? <DotPickup openSettings={openSettings} key={run.requestId} run={run} account={agent.account} automatic={automatic} />
        : <p>Botが次に確認したときに受け取ります。画面は閉じて大丈夫です。</p>)}
      {run.state === 'running' && <p>Botが受け取りました。取り消してもBot側の作業が続く場合があります。</p>}
      {content?.context && <p>{content.context}</p>}
      {!!content?.answers.length && <details>
        <summary>これまでの回答</summary>
        {content.answers.map(({ question, answer }, i) => <p key={i}>{question}<br />{answer}</p>)}
      </details>}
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
      {start && !bot && <BotConnections agent={agent} />}
      {start && bot && <>
        {agent.bots.length > 1 && <div className="bot-choices" role="group" aria-label="依頼先">{agent.bots.map(option => <button type="button" key={option.id}
          aria-pressed={option.id === bot.id} onClick={() => setSelected(option.id)}>
          {option.id === bot.id && <Check size={16} />}{option.name}</button>)}</div>}
        <p>タイトル、メモ、ゴールと依頼後のやりとりを共有します。添付やほかのタスクは含みません。</p>
        {bot.viaMcp && <p>{automatic ? '依頼するとDotに通知します。' : '依頼後に表示される実行文をDotに送ってください。'}</p>}
        <label><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
          {bot.viaMcp && !automatic ? '次回からスワイプで実行文を表示' : '次回から右スワイプだけで依頼'}</label>
        <button className="agent-primary" type="button" disabled={request?.pending} onClick={() => send({ kind: 'start', botId: bot.id })}>
          {request?.pending ? '依頼中…' : bot.viaMcp && !automatic ? 'Dotへの実行文を作る' : bot.name + 'に依頼'}</button>
      </>}
      {!start && (question || result) && connected && <form onSubmit={event => {
        event.preventDefault();
        void send({ kind: question ? 'answer' : 'revise', text });
      }}>
        {connected.viaMcp && !automatic && <p>送信後に表示される実行文をDotに貼り付けてください。</p>}
        <textarea rows={2} value={text} maxLength={2000} aria-label={question ? '回答' : '修正内容'}
          placeholder={question ? '回答を入力' : '修正したいところがあれば入力'} onChange={event => setText(event.target.value)} />
        {(question || text.trim()) && <button className="agent-primary" disabled={!text.trim() || request?.pending}>
          {question ? '回答して続ける' : '修正を依頼'}</button>}
      </form>}
      {result && draft && !changed && complete && !text.trim() && <button className="agent-primary" type="button" onClick={complete}>
        <Check size={18} />確認してタスクを完了</button>}
      {!start && run?.state === 'failed' && connected && <button type="button" className="agent-primary"
        disabled={request?.pending} onClick={() => send({ kind: 'retry' })}>もう一度試す</button>}
      {changed && result && complete && <button type="button" onClick={complete}>自分でタスクを完了にする</button>}
      {(active || question || run?.state === 'failed') && <button type="button" disabled={request?.pending} onClick={() => send({ kind: 'cancel' })}>
        {run?.state === 'failed' ? '依頼を終了する' : '依頼を取り消す'}</button>}
    </>}
    {request?.error && <p role="alert">{request.error}</p>}
  </section>;
}
