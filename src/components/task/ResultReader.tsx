import { Bot, Check, ChevronRight, Copy, MessageCircleQuestion, NotebookPen, PencilLine, Send, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ReplyExtras } from '../../../shared/agentReply';
import type { Item } from '../../lib/taskModel';
import { PlanReview, type Plan } from './PlanReview';
import { DocumentBody } from './ContextDocument';
import type { Run } from './useTerminalAgent';

type Props = ReplyExtras & {
  item: Item;
  run: Run;
  draft?: string;
  plan?: Plan;
  unfinishedChildren?: boolean;
  initialAnswer?: string;
  saveAnswer?: (message: string) => void;
  history: ReactNode;
  restart?: ReactNode;
  loading: boolean;
  changed?: boolean;
  needsSetup?: boolean;
  pending?: boolean;
  error?: string;
  inspect: (origin: HTMLElement) => void;
  accept: (complete: boolean) => Promise<void>;
  reuse: () => void;
  context?: string;
  cancel: () => Promise<void>;
  reply: (text: string) => Promise<void>;
  close: () => void;
};

export function ResultReader({ item, run, draft, plan, unfinishedChildren, history, restart, loading, changed,
  needsSetup, pending, error, inspect, initialAnswer, saveAnswer, accept, reuse, choices, resources, context, cancel, reply, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copy, setCopy] = useState<'ready' | 'copied' | 'failed'>('ready');
  const [raw, setRaw] = useState(false);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState(initialAnswer ?? '');
  const editMessage = (text: string) => {
    setMessage(text);
    saveAnswer?.(text);
  };
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (copy !== 'copied') return;
    const timer = setTimeout(() => setCopy('ready'), 1800);
    return () => clearTimeout(timer);
  }, [copy]);
  const question = run.state === 'question';
  const accepted = run.acceptedAt !== undefined;
  const stale = changed && !accepted;
  const canRevise = !question && !restart && !stale && !accepted;
  const revising = canRevise && editing;
  const explanation = context?.trim() === run.headline.trim() ? '' : context?.trim() ?? '';
  const showActions = !item.done && (question ? !restart && !changed : !!draft);
  const headline = run.headline.trim() || item.text;
  const firstHeading = draft?.match(/^#{1,6}[ \t]+([^\n]+)\n+/);
  const body = firstHeading?.[1].trim() === headline ? draft?.slice(firstHeading[0].length) : draft;

  const intro = <>
    <button type="button" className="result-task" aria-label="タスクの詳細を開く" onClick={event => {
      const origin = event.currentTarget.closest('.todo-row')?.querySelector<HTMLElement>('.todo-text');
      inspect(origin ?? event.currentTarget);
    }}>
      <span>{item.text}</span><ChevronRight size={16} />
    </button>
    {accepted && <div className="result-accepted"><Check size={15} aria-hidden />受け取り済み</div>}
    <h2>{headline}</h2>
  </>;
  const replyForm = <form onSubmit={event => {
    event.preventDefault();
    if (message.trim() && !pending) void reply(message.trim());
  }}>
    {needsSetup && <p>送信にはDotの自動受取の設定が必要です。</p>}
    <textarea disabled={pending} autoFocus={revising} aria-label={question ? '回答' : '修正内容'} rows={2} maxLength={2000} value={message}
      placeholder={question ? choices?.length ? '候補を選ぶか、回答を書く' : '回答を書く' : '直してほしいところを書く'} onChange={event => editMessage(event.target.value)} />
    <div className="result-actions">
      {revising && <button type="button" disabled={pending} onClick={() => setEditing(false)}>戻る</button>}
      <button type="submit" disabled={!message.trim() || pending}>
        <Send size={17} />{pending ? '送信中…' : question ? '回答して続ける' : '修正を送信'}
      </button>
    </div>
  </form>;
  const manage = (question || (plan && !plan.applied)) && <details className="reply-management">
    <summary>依頼の管理</summary>
    <button type="button" disabled={pending} onClick={cancel}>{plan ? '分担案を取り消す' : '依頼を取り消す'}</button>
  </details>;
  const restartOptions = restart && !item.done && <details open={question}>
    <summary>新しく依頼する</summary>
    <div className="agent-draft">
      <p>{question ? 'タスクの変更やBotの接続状況により、この質問には回答できません。' : '新しく依頼すると、この成果は置き換わります。'}</p>
      {restart}
    </div>
  </details>;
  return <dialog ref={dialog} className="result-reader" data-question={question || undefined}
    aria-label={question ? '質問に回答' : plan ? '分担案の確認' : '成果の確認'}
    onCancel={event => { event.preventDefault(); if (revising) setEditing(false); else close(); }}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="result-shell">
      <header>
        {question ? <MessageCircleQuestion size={21} aria-hidden /> : <Bot size={20} aria-hidden />}
        <span>{question ? run.botName + 'からの質問' : plan ? run.botName + 'の分担案' : run.botName}</span>
        {!question && draft && <button type="button" aria-label="本文をコピー" onClick={async () => {
          try { await navigator.clipboard.writeText(draft); setCopy('copied'); }
          catch { setCopy('failed'); }
        }}>
          {copy === 'copied' ? <Check size={17} /> : <Copy size={17} />}
          <span role="status">{copy === 'copied' ? 'コピー済み' : 'コピー'}</span>
        </button>}
        <button className="result-close" type="button" aria-label="閉じる" onClick={close} autoFocus><X size={20} /></button>
      </header>
      {copy === 'failed' && <p role="alert">本文を長押ししてコピーしてください。</p>}
      {plan ? <PlanReview plan={plan} bot={run.botName} intro={intro} history={<>{history}{manage}{restartOptions}</>}
        summary={draft && <article className="context-document-content">
          <DocumentBody text={body || draft} resources={resources ?? true} /></article>}
        error={error} pending={pending} needsSetup={needsSetup}
        revision={revising && replyForm} edit={canRevise ? () => setEditing(true) : undefined} /> : <>
        <div className="result-scroll" tabIndex={0} aria-label={question ? '質問の内容' : '成果の本文'} role="region">
          {intro}
          {loading ? <p role="status">読み込んでいます…</p> : question ? <>
            {(explanation || !!resources?.length) && <article className="context-document-content">
              <DocumentBody text={explanation} resources={resources ?? true} />
            </article>}
            {showActions && !!choices?.length && <div className="result-choices" role="group" aria-label="回答の候補">
              {choices.map(choice => <button type="button" key={choice} disabled={pending}
                aria-pressed={choice === message} onClick={() => editMessage(choice)}>{choice}</button>)}
            </div>}
            {draft && <details>
              <summary>前回の成果</summary>
              <article className="context-document-content"><DocumentBody text={draft} resources /></article>
            </details>}
          </> : draft ? <>
            <article className="context-document-content">
              {raw ? <p className="context-document-loading">{draft}</p> : <DocumentBody text={body || ''} resources={resources ?? true} />}
            </article>
            <div className="result-tools">
              <button type="button" onClick={reuse} disabled={pending}>
                <NotebookPen size={16} aria-hidden />新しいタスクに再利用
              </button>
              <button type="button" aria-pressed={raw} onClick={event => {
                setRaw(!raw);
                event.currentTarget.closest('.result-scroll')?.scrollTo(0, 0);
              }}>{raw ? '読みやすい表示に戻す' : '原文を表示'}</button>
            </div>
          </> : <p role="alert">成果の本文を取得できませんでした。閉じてからもう一度開いてください。</p>}
          {history}
          {!item.done && manage}
          {restartOptions}
        </div>
        {!showActions && error && <p role="alert">{error}</p>}
        {showActions && <footer>
          {stale && <p>依頼後にタスクが更新されています。これは変更前の成果です。</p>}
          {error && <p role="alert">{error}</p>}
          {question || revising ? replyForm : <>
            {unfinishedChildren && <p>未完了のサブタスクがあります。</p>}
            <div className="result-actions">
              {!accepted && <button type="button" disabled={pending || stale} onClick={() => void accept(false)}>
                受け取って続ける
              </button>}
              <button type="button" disabled={pending || stale || unfinishedChildren} onClick={() => void accept(true)}>
                <Check size={18} aria-hidden />タスクを完了
              </button>
            </div>
            {canRevise && <button type="button" className="result-revise" disabled={pending} onClick={() => setEditing(true)}>
              <PencilLine size={16} aria-hidden />修正を依頼
            </button>}
          </>}
        </footer>}
      </>}
    </div>
  </dialog>;
}
