import { useMutation, useQuery } from 'convex/react';
import { ArrowUp, Check, ChevronRight, PencilLine, Send, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../../convex/_generated/api';
import { t } from '../../lib/i18n';
import type { Item } from '../../lib/taskModel';
import { useAutoGrow } from '../../lib/useAutoGrow';
import type { Run, TerminalAgent } from './useTerminalAgent';

interface Props {
  agent: TerminalAgent;
  item: Item;
  run: Run;
  open: () => void;
}

export function MeActions({ agent, item, run, open }: Props) {
  const region = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  // Avoid subscribing to every full reply when opening a long list.
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '320px' });
    observer.observe(region.current!);
    return () => observer.disconnect();
  }, []);

  const { account } = agent;
  const detail = useQuery(api.agent.detail, visible && account ? { expectedUserId: account, taskId: item.id } : 'skip');
  const receive = useMutation(api.agent.receive);
  const [accepting, setAccepting] = useState(false);
  const receiving = useRef(false);
  const [error, setError] = useState('');
  const [text, setText] = useState(() => agent.answerFor(run) ?? '');
  const question = run.state === 'question';
  const [editing, setEditing] = useState(question || !!text);
  const ready = detail && detail.attempt === run.attempt && (question || (!!detail.draft && !detail.steps?.length));
  const context = detail?.context?.trim();
  const hasContext = (context && context !== run.headline.trim()) || detail?.resources?.length || detail?.draft;
  const input = useAutoGrow(text, !editing || !ready);
  const request = agent.requests.get(item.id);
  const busy = accepting || request?.pending;
  const canReply = agent.bots.some(bot => bot.id === run.botId && (!bot.viaMcp || agent.automatic));

  const accept = async () => {
    if (busy || receiving.current || !account || question || !ready || !run.viewedAt) return;
    receiving.current = true;
    setAccepting(true);
    setError('');
    try {
      const ok = await receive({ expectedUserId: account, taskId: item.id, attempt: run.attempt, action: 'continue' });
      if (ok) agent.saveAnswer(run, '');
      else setError(t('最新の成果を確認してください。', 'Reopen the latest result.'));
    } catch {
      setError(t('受け取れませんでした。接続を確認してください。', 'Couldn’t accept the result. Check your connection.'));
    } finally {
      receiving.current = false;
      setAccepting(false);
    }
  };
  const edit = (value: string) => {
    setText(value);
    agent.saveAnswer(run, value);
  };
  const send = (value: string) => {
    if (busy || receiving.current || !ready || !canReply || !value.trim()) return;
    setError('');
    edit(value);
    void agent.send(item, { kind: question ? 'answer' : 'revise', text: value.trim() });
  };

  return <div ref={region} className="me-actions" data-question={question || undefined} aria-busy={busy}>
    {ready && <>
      {question && hasContext
        ? <button className="me-context" type="button" onClick={open}>{t('背景を確認', 'Read context')}<ChevronRight size={15} /></button> : null}
      {editing && canReply ? <>
        {question && !!detail.choices?.length && <div className="me-choices" role="group" aria-label={t('選んで回答を送信', 'Tap to send an answer')}>
          {detail.choices.map(choice => <button type="button" key={choice} disabled={busy || !!text}
            aria-label={t(`「${choice}」と回答`, `Send answer: ${choice}`)} onClick={() => send(choice)}>
            <span>{choice}</span><Send size={14} aria-hidden />
          </button>)}
        </div>}
        <form onSubmit={event => { event.preventDefault(); send(text); }}>
          <textarea ref={input} rows={1} autoFocus={!question && !text} maxLength={2000} disabled={busy}
            value={text} onChange={event => edit(event.target.value)}
            aria-label={question ? t('回答を書く', 'Write an answer') : t('修正内容', 'Changes')}
            placeholder={question ? t(`${run.botName}に回答`, `Reply to ${run.botName}`) : t('修正内容を書く', 'Describe changes')} />
          {!question && !text && <button type="button" onClick={() => setEditing(false)} aria-label={t('戻る', 'Back')}><X size={17} /></button>}
          {(question || !!text) && <button type="submit" disabled={busy || !text.trim()}
            aria-label={question ? t('回答を送信', 'Send answer') : t('修正を送信', 'Send changes')}><ArrowUp size={19} /></button>}
        </form>
      </> : !question && <div className="me-result">
        {canReply && <button type="button" disabled={busy} onClick={() => setEditing(true)}>
          <PencilLine size={16} />{t('修正', 'Revise')}
        </button>}
        <button type="button" onClick={accept} disabled={busy} aria-label={t('受け取って続ける', 'Accept and continue')}>
          <Check size={17} />{t('受け取る', 'Accept')}
        </button>
      </div>}
    </>}
    {(error || request?.error) && <p role="alert">{error || request?.error}</p>}
  </div>;
}
