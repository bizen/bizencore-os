import { Bot, Check, ChevronRight, Copy, PencilLine, Send, X } from 'lucide-react';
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
  revise: (text: string) => Promise<void>;
  close: () => void;
};

export function ResultReader({ item, run, draft, history, restart, loading, changed,
  needsSetup, pending, error, inspect, complete, revise, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copy, setCopy] = useState<'ready' | 'copied' | 'failed'>('ready');
  const [raw, setRaw] = useState(false);
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState('');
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
  const revising = editing && !restart;
  const headline = run.headline.trim() || item.text;
  const firstHeading = draft?.match(/^#{1,6}[ \t]+([^\n]+)\n+/);
  const body = firstHeading?.[1].trim() === headline ? draft?.slice(firstHeading[0].length) : draft;

  return <dialog ref={dialog} className="result-reader" aria-label="成果の確認"
    onCancel={event => { event.preventDefault(); if (revising) setEditing(false); else close(); }}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="result-shell">
      <header>
        <Bot size={20} aria-hidden /><span>{run.botName}</span>
        {draft && <button type="button" aria-label="本文をコピー" onClick={async () => {
          try { await navigator.clipboard.writeText(draft); setCopy('copied'); }
          catch { setCopy('failed'); }
        }}>
          {copy === 'copied' ? <Check size={17} /> : <Copy size={17} />}
          <span role="status">{copy === 'copied' ? 'コピー済み' : 'コピー'}</span>
        </button>}
        <button className="result-close" type="button" aria-label="閉じる" onClick={close} autoFocus><X size={20} /></button>
      </header>
      {copy === 'failed' && <p role="alert">本文を長押ししてコピーしてください。</p>}
      <div className="result-scroll" tabIndex={0} aria-label="成果の本文" role="region">
        <button type="button" className="result-task" aria-label="タスクの詳細を開く" onClick={event => {
          const origin = event.currentTarget.closest('.todo-row')?.querySelector<HTMLElement>('.todo-text');
          inspect(origin ?? event.currentTarget);
        }}>
          <span>{item.text}</span><ChevronRight size={16} />
        </button>
        <h2>{headline}</h2>
        {loading ? <p role="status">成果を読み込んでいます…</p> : draft ? <>
          <article className="context-document-content">
            {raw ? <p className="context-document-loading">{draft}</p> : <DocumentBody text={body || ''} />}
          </article>
          <button type="button" className="result-source" aria-pressed={raw}
            onClick={event => {
              setRaw(!raw);
              event.currentTarget.closest('.result-scroll')?.scrollTo(0, 0);
            }}>{raw ? '読みやすい表示に戻す' : '原文を表示'}</button>
        </> : <p role="alert">成果の本文を取得できませんでした。閉じてからもう一度開いてください。</p>}
        {history}
        {restart && !item.done && <details>
          <summary>新しく依頼する</summary>
          <div className="agent-draft">
            <p>新しく依頼すると、この成果は置き換わります。</p>
            {restart}
          </div>
        </details>}
      </div>
      {!item.done && draft && <footer>
        {changed && <p>依頼後にタスクが更新されています。これは変更前の成果です。</p>}
        {error && <p role="alert">{error}</p>}
        {revising ? <form onSubmit={event => {
          event.preventDefault();
          if (revision.trim() && !pending) void revise(revision.trim());
        }}>
          {needsSetup && <p>送信にはDotの自動受取の設定が必要です。</p>}
          <textarea autoFocus aria-label="修正内容" rows={2} maxLength={2000} value={revision}
            placeholder="直してほしいところを書く" onChange={event => setRevision(event.target.value)} />
          <div className="result-actions">
            <button type="button" disabled={pending} onClick={() => setEditing(false)}>戻る</button>
            <button type="submit" disabled={!revision.trim() || pending}><Send size={17} />{pending ? '送信中…' : '修正を送信'}</button>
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
