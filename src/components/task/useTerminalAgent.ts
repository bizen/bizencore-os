import { BEFORE_LANGUAGE_CHANGE, language, t, translateError } from '../../lib/i18n';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { ConvexError } from 'convex/values';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from '../../../convex/_generated/api';
import type { Item } from '../../lib/taskModel';
import { taskStore } from '../../lib/taskStore';

export type Run = NonNullable<FunctionReturnType<typeof api.agent.list>>['runs'][number];
export type Command = FunctionArgs<typeof api.agent.submit>['command'];
type Submission = { pending: boolean; error?: string };
export type TerminalAgent = ReturnType<typeof useTerminalAgent>;
export type ConnectedBot = TerminalAgent['bots'][number];

// Convex doesn't re-run a query when a deadline passes. Recheck on return from iOS backgrounding too.
export function useBeforeExpiry(until?: number) {
  return useSyncExternalStore(notify => {
    if (!until || until <= Date.now()) return () => {};
    let timer: number;
    function check() {
      window.clearTimeout(timer);
      const remaining = (until ?? 0) - Date.now();
      if (remaining <= 0) notify();
      else timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
    }
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, () => !!until && until > Date.now());
}

const presentation = {
  queued: { state: 'queued', label: t('受取待ち', 'Awaiting pickup') },
  running: { state: 'running', label: t('作業中', 'Working') },
  question: { state: 'waiting', label: t('回答待ち', 'Awaiting answer') },
  result: { state: 'result', label: t('成果が届きました', 'Result ready') },
  failed: { state: 'failed', label: t('要確認', 'Needs review') },
  cancelled: { state: 'idle', label: undefined },
} as const;

export function runStatus(run: Run, dotAuto?: boolean | 'setup') {
  if (run.state === 'running' && run.stalledAt) {
    return { state: 'waiting', label: t('進捗の更新なし', 'No recent update') } as const;
  }
  if (run.state === 'queued' && dotAuto !== undefined) {
    if (run.stalledAt) return { state: 'waiting', label: t('再通知後も未受取', 'Still unclaimed') } as const;
    if (!run.requestId) return { state: 'failed', label: t('再依頼が必要', 'Resend required') } as const;
    if (dotAuto === 'setup') return { state: 'waiting', label: t('設定後に自動送信', 'Sends after setup') } as const;
    if (!dotAuto) return { state: 'waiting', label: t('Dotの自動受取を設定', 'Set up Dot delivery') } as const;
    if (!run.delivery) return { state: 'waiting', label: t('Dotに通知する', 'Notify Dot') } as const;
    if (run.delivery === 'failed') return { state: 'failed', label: t('通知失敗', 'Notification failed') } as const;
    if (run.delivery === 'pending') return { state: 'queued', label: t('通知中', 'Notifying') } as const;
    return { state: 'sent', label: run.remindedAt ? t('再通知済み・受取待ち', 'Reminded · Awaiting pickup') : t('通知済み・受取待ち', 'Notified · Awaiting pickup') } as const;
  }
  return presentation[run.state];
}

export function useTerminalAgent(account: string | null) {
  const feed = useQuery(api.agent.list, account ? { expectedUserId: account } : 'skip');
  const mutate = useMutation(api.agent.submit);
  const [requests, setRequests] = useState(new Map<string, Submission>());
  const inflight = useRef(new Set<string>());
  // Unsent answers stay in this session, scoped to one account, task and question.
  const answers = useRef(new Map<string, string>());
  useEffect(() => {
    const checkDrafts = (event: Event) => {
      if (answers.current.size) event.preventDefault();
    };
    window.addEventListener(BEFORE_LANGUAGE_CHANGE, checkDrafts);
    return () => window.removeEventListener(BEFORE_LANGUAGE_CHANGE, checkDrafts);
  }, []);
  const answerKey = (run: Run) => JSON.stringify([account, run.taskId, run.botId, run.attempt, run.state, run.headline]);
  const answerFor = (run: Run) => run.state === 'question' || run.state === 'result' ? answers.current.get(answerKey(run)) : undefined;
  function saveAnswer(run: Run, text: string) {
    if (run.state !== 'question' && run.state !== 'result') return;
    if (text) answers.current.set(answerKey(run), text);
    else answers.current.delete(answerKey(run));
  }
  const bots = feed?.bots ?? [];
  const dot = bots.find(bot => bot.viaMcp);
  const automatic = useBeforeExpiry(dot?.autoUntil);
  const settingUp = useBeforeExpiry(dot?.autoPendingUntil);
  const pendingIds = settingUp && dot?.autoRequestIds ? new Set(dot.autoRequestIds) : undefined;
  function dotMode(run?: Run) {
    if (!dot || run?.botId !== dot.id) return undefined;
    if (run.requestId && pendingIds?.has(run.requestId)) return 'setup' as const;
    return automatic;
  }
  const key = 'terminal.swipeBot.v1.' + account;
  const [saved, setQuick] = useState(() => {
    try { return localStorage.getItem(key); } catch { return null; }
  });
  const quick = bots.find(bot => bot.id === saved)?.id;
  function remember(value: string | null) {
    setQuick(value);
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch { /* Private sessions can keep the choice in memory. */ }
  }
  const runs = new Map(feed?.runs.map(run => [run.taskId, run]));
  async function send(item: Item, command: Command) {
    const id = item.id;
    if (!account || inflight.current.has(id)) return false;
    inflight.current.add(id);
    const update = (value: Submission) => setRequests(previous => new Map(previous).set(id, value));
    update({ pending: true });
    const args = { expectedUserId: account, taskId: id, taskVersion: item.updatedAt,
      ...(language === 'en' ? { language: 'en' as const } : {}),
      expectedAttempt: runs.get(id)?.attempt ?? 0, command };
    try {
      // A new row may still be in SyncBridge's typing debounce. Only retry a confirmed non-submission.
      let result = await mutate(args);
      if (result === 'sync') {
        await new Promise(resolve => setTimeout(resolve, 950));
        if (taskStore.getState().items[id]?.updatedAt === item.updatedAt) result = await mutate(args);
      }
      if (result === 'sync') {
        update({ pending: false, error: t('同期が終わってからもう一度お試しください。', 'Wait for syncing to finish and try again.') });
        return false;
      }
      const previous = runs.get(id);
      if (previous) saveAnswer(previous, '');
      update({ pending: false });
      return true;
    } catch (error) {
      update({ pending: false, error: error instanceof ConvexError && typeof error.data === 'string'
        ? translateError(error.data) : t('依頼状況を確認できません。接続を確認してください。', 'Couldn’t check request status. Check your connection.') });
      return false;
    } finally {
      inflight.current.delete(id);
    }
  }
  return { account, classification: feed?.classification, answerFor, saveAnswer, bots, dot, dotMode, automatic, settingUp, pendingIds, dotPending: feed?.dotPending, ready: !!feed, runs, quick, remember, send, requests };
}
