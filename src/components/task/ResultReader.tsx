import { t } from '../../lib/i18n';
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
  const [editing, setEditing] = useState(run.state === 'result' && !!initialAnswer);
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
    <button type="button" className="result-task" aria-label={t('タスクの詳細を開く', 'Open task details')} onClick={event => {
      const origin = event.currentTarget.closest('.todo-row')?.querySelector<HTMLElement>('.todo-text');
      inspect(origin ?? event.currentTarget);
    }}>
      <span>{item.text}</span><ChevronRight size={16} />
    </button>
    {accepted && <div className="result-accepted"><Check size={15} aria-hidden />{t('受け取り済み', 'Accepted')}</div>}
    <h2>{headline}</h2>
  </>;
  const replyForm = <form onSubmit={event => {
    event.preventDefault();
    if (message.trim() && !pending) void reply(message.trim());
  }}>
    {needsSetup && <p>{t('送信にはDotの自動受取の設定が必要です。', 'Set up automatic delivery to send this to Dot.')}</p>}
    <textarea disabled={pending} autoFocus={revising} aria-label={question ? t('回答', 'Answer') : t('修正内容', 'Changes')} rows={2} maxLength={2000} value={message}
      placeholder={question ? choices?.length ? t('候補を選ぶか、回答を書く', 'Choose an option or write your answer') : t('回答を書く', 'Write your answer') : t('直してほしいところを書く', 'Describe the changes you’d like')} onChange={event => editMessage(event.target.value)} />
    <div className="result-actions">
      {revising && <button type="button" disabled={pending} onClick={() => setEditing(false)}>{t('戻る', 'Back')}</button>}
      <button type="submit" disabled={!message.trim() || pending}>
        <Send size={17} />{pending ? t('送信中…', 'Sending…') : question ? t('回答して続ける', 'Answer and continue') : t('修正を送信', 'Send changes')}
      </button>
    </div>
  </form>;
  const manage = (question || (plan && !plan.applied)) && <details className="reply-management">
    <summary>{t('依頼の管理', 'Manage request')}</summary>
    <button type="button" disabled={pending} onClick={cancel}>{plan ? t('ブレイクダウンを取り消す', 'Discard breakdown') : t('依頼を取り消す', 'Cancel request')}</button>
  </details>;
  const restartOptions = restart && !item.done && <details open={question}>
    <summary>{t('新しく依頼する', 'Send a new request')}</summary>
    <div className="agent-draft">
      <p>{question ? t('タスクの変更やBotの接続状況により、この質問には回答できません。', 'You can’t answer this question because the task or bot connection has changed.') : t('新しく依頼すると、この成果は置き換わります。', 'Sending a new request will replace this result.')}</p>
      {restart}
    </div>
  </details>;
  return <dialog ref={dialog} className="result-reader" data-question={question || undefined}
    aria-label={question ? t('質問に回答', 'Answer question') : plan ? t('ブレイクダウンの確認', 'Review breakdown') : t('成果の確認', 'Review result')}
    onCancel={event => { event.preventDefault(); if (revising) setEditing(false); else close(); }}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="result-shell">
      <header>
        {question ? <MessageCircleQuestion size={21} aria-hidden /> : <Bot size={20} aria-hidden />}
        <span>{question ? t(run.botName + 'からの質問', `Question from ${run.botName}`) : plan ? t(run.botName + 'のブレイクダウン', `Breakdown from ${run.botName}`) : run.botName}</span>
        {!question && draft && <button type="button" aria-label={t('本文をコピー', 'Copy text')} onClick={async () => {
          try { await navigator.clipboard.writeText(draft); setCopy('copied'); }
          catch { setCopy('failed'); }
        }}>
          {copy === 'copied' ? <Check size={17} /> : <Copy size={17} />}
          <span role="status">{copy === 'copied' ? t('コピー済み', 'Copied') : t('コピー', 'Copy')}</span>
        </button>}
        <button className="result-close" type="button" aria-label={t('閉じる', 'Close')} onClick={close} autoFocus><X size={20} /></button>
      </header>
      {copy === 'failed' && <p role="alert">{t('本文を長押ししてコピーしてください。', 'Touch and hold the text to copy it.')}</p>}
      {plan ? <PlanReview plan={plan} bot={run.botName} intro={intro} history={<>{history}{manage}{restartOptions}</>}
        summary={draft && <article className="context-document-content">
          <DocumentBody text={body || draft} resources={resources ?? true} /></article>}
        error={error} pending={pending} needsSetup={needsSetup}
        revision={revising && replyForm} edit={canRevise ? () => setEditing(true) : undefined} /> : <>
        <div className="result-scroll" tabIndex={0} aria-label={question ? t('質問の内容', 'Question') : t('成果の本文', 'Result')} role="region">
          {intro}
          {loading ? <p role="status">{t('読み込んでいます…', 'Loading…')}</p> : question ? <>
            {(explanation || !!resources?.length) && <article className="context-document-content">
              <DocumentBody text={explanation} resources={resources ?? true} />
            </article>}
            {showActions && !!choices?.length && <div className="result-choices" role="group" aria-label={t('回答の候補', 'Suggested answers')}>
              {choices.map(choice => <button type="button" key={choice} disabled={pending}
                aria-pressed={choice === message} onClick={() => editMessage(choice)}>{choice}</button>)}
            </div>}
            {draft && <details>
              <summary>{t('前回の成果', 'Previous result')}</summary>
              <article className="context-document-content"><DocumentBody text={draft} resources /></article>
            </details>}
          </> : draft ? <>
            <article className="context-document-content">
              {raw ? <p className="context-document-loading">{draft}</p> : <DocumentBody text={body || ''} resources={resources ?? true} />}
            </article>
            <div className="result-tools">
              <button type="button" onClick={reuse} disabled={pending}>
                <NotebookPen size={16} aria-hidden />{t('新しいタスクに再利用', 'Reuse in a new task')}
              </button>
              <button type="button" aria-pressed={raw} onClick={event => {
                setRaw(!raw);
                event.currentTarget.closest('.result-scroll')?.scrollTo(0, 0);
              }}>{raw ? t('読みやすい表示に戻す', 'Show formatted text') : t('原文を表示', 'Show original')}</button>
            </div>
          </> : <p role="alert">{t('成果の本文を取得できませんでした。閉じてからもう一度開いてください。', 'Couldn’t load the result. Close and reopen it.')}</p>}
          {history}
          {!item.done && manage}
          {restartOptions}
        </div>
        {!showActions && error && <p role="alert">{error}</p>}
        {showActions && <footer>
          {stale && <p>{t('依頼後にタスクが更新されています。これは変更前の成果です。', 'This task has changed since you sent the request. This result is for the previous version.')}</p>}
          {error && <p role="alert">{error}</p>}
          {question || revising ? replyForm : <>
            {unfinishedChildren && <p>{t('未完了のサブタスクがあります。', 'Some subtasks are still open.')}</p>}
            <div className="result-actions">
              {!accepted && <button type="button" disabled={pending || stale} onClick={() => void accept(false)}>
                {t('受け取って続ける', 'Accept and continue')}
              </button>}
              <button type="button" disabled={pending || stale || unfinishedChildren} onClick={() => void accept(true)}>
                <Check size={18} aria-hidden />{t('タスクを完了', 'Complete task')}
              </button>
            </div>
            {canRevise && <button type="button" className="result-revise" disabled={pending} onClick={() => setEditing(true)}>
              <PencilLine size={16} aria-hidden />{t('修正を依頼', 'Request changes')}
            </button>}
          </>}
        </footer>}
      </>}
    </div>
  </dialog>;
}
