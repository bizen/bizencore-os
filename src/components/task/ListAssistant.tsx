import { useMutation } from 'convex/react';
import { ChevronRight, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../convex/_generated/api';
import { language, t } from '../../lib/i18n';
import { UNCLASSIFIED, type smartLists } from '../../lib/smartLists';
import type { Row } from '../../lib/taskModel';
import type { TerminalAgent } from './useTerminalAgent';

type Props = { agent: TerminalAgent; personal: ReturnType<typeof smartLists>; rows: Row[] };

export function ListAssistant({ agent, personal, rows }: Props) {
  const send = useMutation(api.agent.classifyLists);
  const cancel = useMutation(api.agent.cancelClassification);
  const { account, classification } = agent;
  const bots = agent.bots.filter(bot => !bot.viaMcp || agent.automatic);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<{
    botId: string;
    tasks: { id: string; title: string; selected: boolean }[];
    lists: { id: string; name: string }[];
  }>();
  if (!account) return null;

  const waiting = classification?.state === 'queued' || classification?.state === 'running';
  const tasks = rows.filter(({ item }) => {
    const run = agent.runs.get(item.id);
    return !item.parentId && !item.done && !item.filed && !item.listChoice
      && (!run || run.state === 'cancelled') && personal.byTask.get(item.id) === UNCLASSIFIED
      && item.text.trim() && item.text.trim().length <= 300;
  }).slice(0, 20).map(({ item }) => ({ id: item.id, title: item.text.trim(), selected: true }));
  const lists = personal.lists.filter(list => list.id !== UNCLASSIFIED && list.name.length <= 120)
    .slice(0, 30).map(({ id, name }) => ({ id, name }));
  const bot = bots.find(b => b.id === preview?.botId);
  const selected = preview?.tasks.filter(task => task.selected) ?? [];
  const canAsk = tasks.length > 0 && lists.length > 0 && bots.length > 0;

  async function submit() {
    if (!account || busy) return;
    setBusy(true);
    setError(false);
    try {
      if (waiting) await cancel({ expectedUserId: account });
      else if (bot && preview && selected.length) {
        await send({ expectedUserId: account, botId: bot.id, lists: preview.lists,
          taskIds: selected.map(task => task.id), titles: selected.map(task => task.title),
          ...(language === 'en' ? { language: 'en' as const } : {}) });
      }
      setPreview(undefined);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (!canAsk && !preview && !waiting && (!classification || classification.state === 'cancelled')) return null;
  return <section className="list-assistant">
    {waiting ? <div className="list-status" role="status">
      <span>{classification.botName} · {classification.state === 'queued' ? t('受取待ち', 'Awaiting pickup') : t('分類中', 'Sorting')}</span>
      <button type="button" disabled={busy} onClick={submit}>{t('キャンセル', 'Cancel')}</button>
    </div> : <>
      {classification?.state === 'result' && <p role="status">{classification.botName} · {t(`${classification.count}件を分類しました`, `Sorted ${classification.count}`)}</p>}
      {classification?.state === 'failed' && <p role="alert">{t('分類できませんでした。Botの接続を確認してください。', 'Couldn’t sort tasks. Check the bot connection.')}</p>}
      {(canAsk || preview) && <button type="button" className="list-action" aria-expanded={!!preview} disabled={busy} onClick={() => {
        setError(false);
        setPreview(preview ? undefined : { botId: agent.quick && bots.some(b => b.id === agent.quick) ? agent.quick : bots[0].id, tasks, lists });
      }}><Sparkles />{t('未分類をBotに相談', 'Ask a bot to sort')}<ChevronRight /></button>}
      {preview && <div className="list-preview">
        <select aria-label={t('送信先', 'Send to')} value={bot?.id ?? ''} disabled={busy}
          onChange={event => setPreview({ ...preview, botId: event.target.value })}>
          {!bot && <option value="" disabled>{t('Botを選択', 'Select bot')}</option>}
          {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <p>{t('選んだタスク名と下のリスト名だけを送ります。メモや添付は含みません。', 'Only selected titles and the list names below are sent. Notes and attachments stay private.')}</p>
        <div>{preview.tasks.map(task => <label key={task.id}>
          <input type="checkbox" checked={task.selected} disabled={busy}
            onChange={() => setPreview({ ...preview, tasks: preview.tasks.map(row => row === task ? { ...row, selected: !row.selected } : row) })} />
          {task.title}
        </label>)}</div>
        <p>{t('候補', 'Lists')} · {preview.lists.map(list => list.name).join(t('、', ', '))}</p>
        <button type="button" disabled={busy || !bot || !selected.length} onClick={submit}>
          {t(`${selected.length}件の分類を依頼`, `Send ${selected.length} to sort`)}
        </button>
      </div>}
    </>}
    {error && <p role="alert">{t('同期と接続を確認して、リストを開き直してください。', 'Check sync and connection, then reopen Lists.')}</p>}
  </section>;
}
