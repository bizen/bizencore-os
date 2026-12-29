import { t } from './i18n';
import { childrenOf, depthOf, isLive, MAX_DEPTH, newId, type Item, type ItemMap } from './taskModel';
import { attachmentFrom, contextStorageError, liveAttachments, MAX_ATTACHMENTS, updateDocument } from './attachments';

export type WorkAgent = 'codex' | 'claude';
export type WorkStep = { text: string; owner: 'ai' | 'human' | 'joint'; existingTaskId: string; note: string; completionCriteria: string };
export type WorkResult = { status: 'completed' | 'waiting' | 'partial'; summary: string; questions: string[]; steps: WorkStep[] };
export type WorkRequest = { id: string; taskId: string; agent: WorkAgent; cwd: string; mode: 'execute' | 'decompose'; reply: string };
export type WorkReply = { result: WorkResult; taskDone: boolean; sourceTask?: unknown };
export type WorkEntry = { taskId: string; agent: WorkAgent; state: 'queued' | 'running' | 'completed' | 'waiting' | 'partial' | 'error' | 'skipped' | 'interrupted'; result?: WorkResult; updatedAt?: number; reply?: string; error?: string };

export function labelForTask(items: ItemMap, item: Item): string {
  const seen = new Set<string>();
  let parent = item.parentId ? items[item.parentId] : undefined;
  while (isLive(parent) && !seen.has(parent.id)) {
    if (parent.type === 'section') return parent.id;
    seen.add(parent.id);
    parent = parent.parentId ? items[parent.parentId] : undefined;
  }
  return '';
}

export function selectedRoots(items: ItemMap, ids: string[]): string[] {
  const selected = new Set(ids);
  return [...selected].filter(id => {
    const item = items[id];
    if (!isLive(item) || item.type !== 'task' || item.done || item.filed) return false;
    const seen = new Set<string>([id]);
    let parent = item.parentId ? items[item.parentId] : undefined;
    while (isLive(parent)) {
      if (seen.has(parent.id)) return false;
      if (selected.has(parent.id)) return false;
      seen.add(parent.id);
      parent = parent.parentId ? items[parent.parentId] : undefined;
    }
    return true;
  });
}

export function assignWork(ids: string[], available: WorkAgent[], overrides: Record<string, WorkAgent> = {}): WorkEntry[] {
  if (!available.length || available.some(agent => !['codex', 'claude'].includes(agent))) throw Error(t('利用できるエージェントを選択してください', "Choose an available agent"));
  let index = 0;
  return ids.map(taskId => {
    const agent = overrides[taskId] ?? available[index++ % available.length];
    if (!available.includes(agent)) throw Error(t('指定したエージェントを利用できません', "This agent is unavailable"));
    return { taskId, agent, state: 'queued' };
  });
}

// A model's success message alone is not a verified task completion.
export function workOutcome(reply: WorkReply, mode: WorkRequest['mode']): WorkEntry['state'] {
  if (mode === 'decompose') return reply.result.status === 'completed' ? 'completed' : 'waiting';
  if (reply.taskDone) return 'completed';
  return reply.result.status === 'waiting' ? 'waiting' : 'partial';
}

export function matchesWorkSource(items: ItemMap, id: string, source: unknown): boolean {
  const item = items[id];
  if (!isLive(item) || !source || typeof source !== 'object') return false;
  const task = source as Record<string, unknown>;
  if (task.id !== id || task.text !== item.text || Boolean(task.done) !== item.done ||
      (task.note ?? '') !== (item.note ?? '') || (task.completion_criteria ?? '') !== (item.completionCriteria ?? '') ||
      (task.due_date ?? '') !== (item.dueDate ?? '') || (task.due_time ?? '') !== (item.dueTime ?? '')) return false;
  const sourceAttachments = task.attachments as { id: string; text?: string; title?: string; revision?: number }[] | undefined;
  const attachments = liveAttachments(item.attachments);
  if ((sourceAttachments?.length ?? 0) !== attachments.length || attachments.some(attachment => {
    const remote = sourceAttachments?.find(value => value.id === attachment.id);
    return !remote || (attachment.text ?? '') !== (remote.text ?? '') || (attachment.revision ?? 0) !== (remote.revision ?? 0);
  })) return false;
  const children = childrenOf(items, id).filter(child => child.type === 'task');
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks as { id: string }[] : [];
  return children.length === subtasks.length && children.every(child => matchesWorkSource(items, child.id, subtasks.find(value => value.id === child.id)));
}

export function applyWorkPlan(items: ItemMap, taskId: string, expectedUpdatedAt: number, result: WorkResult, agent: WorkAgent, now: number): ItemMap {
  const parent = items[taskId];
  if (!isLive(parent) || parent.type !== 'task' || parent.done || parent.filed || parent.updatedAt !== expectedUpdatedAt) throw Error(t('タスクが更新されました。最新の内容で再提案してください', "The task has changed. Create a new breakdown using the latest details."));
  if (result.status !== 'completed' || !result.steps.length || result.steps.length > 12) throw Error(t('反映できるブレイクダウンがありません', "No breakdown to apply"));
  const children = childrenOf(items, taskId).filter(item => item.type === 'task');
  const steps = result.steps.map(step => {
    if (!step.text.trim() || step.text.length > 500 || !['ai', 'human', 'joint'].includes(step.owner) || step.note.length > 4000 || step.completionCriteria.length > 2000) throw Error(t('ブレイクダウンの内容を確認してください', "Check the breakdown details"));
    if (step.existingTaskId && !children.some(child => child.id === step.existingTaskId)) throw Error(t('既存サブタスクを確認してください', "Check the existing subtask"));
    return { ...step, text: step.text.trim() };
  });
  const next = { ...items };
  const owners = { ai: 'AI', human: t('人間', "Human"), joint: t('共同', "Shared") };
  const assignee = t('担当', 'Assignee');
  let order = children.length ? Math.max(...children.map(child => child.order)) + 1 : 0;
  const updatedIds = new Set<string>();
  for (const step of steps) {
    const stepOwner = step.owner === 'joint' ? undefined : step.owner;
    const existing = step.existingTaskId ? next[step.existingTaskId] : children.find(child => child.text.trim() === step.text);
    if (existing) {
      if (existing.done || updatedIds.has(existing.id)) throw Error(t('完了済み・重複したサブタスクのブレイクダウンを確認してください', "Check the breakdown for completed or duplicate subtasks"));
      updatedIds.add(existing.id);
      next[existing.id] = { ...existing, stepOwner, text: step.text, note: `${assignee}: ${owners[step.owner]}${step.note ? `\n${step.note}` : ''}`, completionCriteria: step.completionCriteria || undefined, updatedAt: now };
      continue;
    }
    if (Object.values(next).some(child => isLive(child) && child.parentId === taskId && child.text.trim() === step.text)) throw Error(t('ブレイクダウンのタスク名が重複しています', "The breakdown contains duplicate task names"));
    if (depthOf(items, taskId) + 1 > MAX_DEPTH) throw Error(t('これ以上深いサブタスクは作成できません', "You’ve reached the maximum subtask depth"));
    const id = newId();
    next[id] = { id, type: 'task', parentId: taskId, stepOwner, order: order++, text: step.text,
      note: `${assignee}: ${owners[step.owner]}${step.note ? `\n${step.note}` : ''}`, completionCriteria: step.completionCriteria || undefined,
      done: false, createdBy: 'ai', createdByClient: agent === 'claude' ? 'Claude Code' : 'Codex', createdAt: now, updatedAt: now };
  }
  const text = `${result.summary}\n\n${steps.map(step => `### ${step.text}\n${assignee}: ${owners[step.owner]}${step.existingTaskId ? t(`\n既存タスク: ${step.existingTaskId}`, `\nExisting task: ${step.existingTaskId}`) : ''}\n${step.note}\n${t('完了条件', 'Completion criteria')}: ${step.completionCriteria || t('未設定', 'Not set')}`).join('\n\n')}`;
  // Reuse generated documents across language changes, including the original Japanese title.
  const existing = liveAttachments(parent.attachments).find(attachment =>
    attachment.kind === 'text' && attachment.by === 'ai' &&
    ['タスクベース分担', 'ブレイクダウン', 'Breakdown'].includes(attachment.title ?? ''));
  let attachments;
  if (existing) {
    const updated = updateDocument(existing, { text, mode: 'replace', expectedRevision: existing.revision ?? 0 }, now);
    attachments = parent.attachments!.map(attachment => attachment.id === existing.id ? updated : attachment);
  } else {
    if (liveAttachments(parent.attachments).length >= MAX_ATTACHMENTS) throw Error(t('コンテキストの上限に達しています', "Context limit reached"));
    const document = attachmentFrom({ text, title: t('ブレイクダウン', 'Breakdown') }, 'ai', newId(), now);
    if (!document) throw Error(t('ブレイクダウンを保存できません', "Couldn’t save the breakdown"));
    attachments = [...(parent.attachments ?? []), document];
  }
  const error = contextStorageError(attachments);
  if (error) throw Error(error);
  next[taskId] = { ...parent, attachments, updatedAt: now };
  return next;
}
