import { Bot, Check, ChevronRight, Copy, MessageCircleQuestion, PencilLine, Send, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Item } from '../../lib/taskModel';
import { DocumentBody } from './ContextDocument';
import type { Run } from './useTerminalAgent';

type Props = {
  item: Item;
  run: Run;
  draft?: string;
  history: ReactNode;
  restart?: ReactNode;
  loading: boolean;
  changed?: boolean;
  needsSetup?: boolean;
  pending?: boolean;
  error?: string;
  inspect: (origin: HTMLElement) => void;
  complete: () => void;
  context?: string;
  cancel: () => Promise<void>;
  reply: (text: string) => Promise<void>;
  close: () => void;
};

export function ResultReader({ item, run, draft, history, restart, loading, changed,
  needsSetup, pending, error, inspect, complete, context, cancel, reply, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copy, setCopy] = useState<'ready' | 'copied' | 'failed'>('ready');
  const [raw, setRaw] = useState(false);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');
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
  const revising = !question && editing && !restart;
  const showActions = !item.done && (question ? !restart : !!draft);
  const headline = run.headline.trim() || item.text;
  const firstHeading = draft?.match(/^#{1,6}[ \t]+([^\n]+)\n+/);
  const body = firstHeading?.[1].trim() === headline ? draft?.slice(firstHeading[0].length) : draft;

  return <dialog ref={dialog} className="result-reader" data-question={question || undefined}
    aria-label={question ? '質問に回答' : '成果の確認'}
    onCancel={event => { event.preventDefault(); if (revising) setEditing(false); else close(); }}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="result-shell">
      <header>
        {question ? <MessageCircleQuestion size={21} aria-hidden /> : <Bot size={20} aria-hidden />}
        <span>{question ? run.botName + 'からの質問' : run.botName}</span>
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
      <div className="result-scroll" tabIndex={0} aria-label={question ? '質問の内容' : '成果の本文'} role="region">
        <button type="button" className="result-task" aria-label="タスクの詳細を開く" onClick={event => {
          const origin = event.currentTarget.closest('.todo-row')?.querySelector<HTMLElement>('.todo-text');
          inspect(origin ?? event.currentTarget);
        }}>
          <span>{item.text}</span><ChevronRight size={16} />
        </button>
        <h2>{headline}</h2>
        {loading ? <p role="status">読み込んでいます…</p> : question ? <>
          {context && context.trim() !== headline && <article className="context-document-content">
            <DocumentBody text={context} resources />
          </article>}
          {draft && <details>
            <summary>前回の成果</summary>
            <article className="context-document-content"><DocumentBody text={draft} resources /></article>
          </details>}
        </> : draft ? <>
          <article className="context-document-content">
            {raw ? <p className="context-document-loading">{draft}</p> : <DocumentBody text={body || ''} resources />}
          </article>
          <button type="button" className="result-source" aria-pressed={raw}
            onClick={event => {
              setRaw(!raw);
              event.currentTarget.closest('.result-scroll')?.scrollTo(0, 0);
            }}>{raw ? '読みやすい表示に戻す' : '原文を表示'}</button>
        </> : <p role="alert">成果の本文を取得できませんでした。閉じてからもう一度開いてください。</p>}
        {history}
        {question && !item.done && <details>
          <summary>依頼の管理</summary>
          <button type="button" disabled={pending} onClick={cancel}>依頼を取り消す</button>
        </details>}
        {restart && !item.done && <details open={question}>
          <summary>新しく依頼する</summary>
          <div className="agent-draft">
            <p>{question ? 'タスクの変更やBotの接続状況により、この質問には回答できません。' : '新しく依頼すると、この成果は置き換わります。'}</p>
            {restart}
          </div>
        </details>}
      </div>
      {question && restart && error && <p role="alert">{error}</p>}
      {showActions && <footer>
        {changed && <p>依頼後にタスクが更新されています。これは変更前の成果です。</p>}
        {error && <p role="alert">{error}</p>}
        {question || revising ? <form onSubmit={event => {
          event.preventDefault();
          if (message.trim() && !pending) void reply(message.trim());
        }}>
          {needsSetup && <p>送信にはDotの自動受取の設定が必要です。</p>}
          <textarea autoFocus={revising} aria-label={question ? '回答' : '修正内容'} rows={2} maxLength={2000} value={message}
            placeholder={question ? '回答を書く' : '直してほしいところを書く'} onChange={event => setMessage(event.target.value)} />
          <div className="result-actions">
            {revising && <button type="button" disabled={pending} onClick={() => setEditing(false)}>戻る</button>}
            <button type="submit" disabled={!message.trim() || pending}>
              <Send size={17} />{pending ? '送信中…' : question ? '回答して続ける' : '修正を送信'}
            </button>
          </div>
        </form> : <div className="result-actions">
          {!restart && <button type="button" disabled={pending} onClick={() => setEditing(true)}>
            <PencilLine size={17} />修正を依頼
          </button>}
          <button type="button" disabled={pending} onClick={complete}><Check size={19} />タスクを完了</button>
        </div>}
      </footer>}
    </div>
  </dialog>;
}
