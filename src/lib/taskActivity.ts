import type { FunctionReturnType } from 'convex/server';
import { isTodayItem, type Item } from './taskModel';
import type { api } from '../../convex/_generated/api';

export type AgentInbox = FunctionReturnType<typeof api.grokBot.inbox>;
type Inbox = NonNullable<AgentInbox>;
export type TaskActivity =
  | { state: 'waiting'; label: string; work: Inbox['pending'][number] }
  | { state: 'failed' | 'queued' | 'sent'; label: string; work: Inbox['answered'][number] };

// Preserve the inbox's ordering within each priority. A webhook receipt alone
// cannot tell us that a bot started work or met the task's completion criteria.
export function activitiesByTask(inbox: AgentInbox) {
  const byTask = new Map<string, TaskActivity>();
  if (!inbox) return byTask;
  for (const work of inbox.pending) {
    if (byTask.has(work.taskId)) continue;
    byTask.set(work.taskId, { work, state: 'waiting', label: work.status === 'review' ? '確認待ち' : '回答待ち' });
  }
  for (const work of inbox.answered) {
    const previous = byTask.get(work.taskId);
    if (previous?.state === 'waiting' || previous?.state === 'failed') continue;
    if (previous && work.wakeStatus !== 'failed') continue;
    const label = work.status === 'merging' ? 'マージ待ち' : work.status === 'returned' ? '差し戻し済み' : '回答済み';
    if (work.wakeStatus === 'failed') byTask.set(work.taskId, { work, state: 'failed', label: '再開通知に失敗' });
    else if (work.wakeStatus === 'queued') byTask.set(work.taskId, { work, state: 'queued', label: 'Botに通知中' });
    else byTask.set(work.taskId, { work, state: 'sent', label });
  }
  return byTask;
}

export function taskTurn(item: Item, today: string, status?: TaskActivity['state'] | 'result' | 'idle') {
  if (status === 'queued' || status === 'sent') return 'delegated';
  if (status === 'waiting' || status === 'failed' || status === 'result') return 'mine';
  if (isTodayItem(item, today) || (item.dueDate && item.dueDate <= today)) return 'mine';
  return null;
}
