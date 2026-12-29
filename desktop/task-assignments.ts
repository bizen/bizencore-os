import { t } from '../src/lib/i18n';
import type { PaneAssignment } from '../src/lib/desktopHandoff';

export function addAssignment<T extends { id: string; assignments?: PaneAssignment[] }>(panes: T[], id: string, assignment: PaneAssignment): T[] {
  const target = panes.find(pane => pane.id === id);
  if (!target) throw new Error(t('対象のペインは閉じられています', "This pane is closed"));
  if (panes.some(pane => pane.id !== id && pane.assignments?.some(value => value.taskId === assignment.taskId))) throw new Error(t('このタスクは別のペインに割り当て済みです', "This task is already assigned to another pane"));
  const values = target.assignments ?? [];
  const existing = values.some(value => value.taskId === assignment.taskId);
  if (!existing && values.length >= 3) throw new Error(t('担当タスクは3件までです。既存の担当を外すか、別ターミナルで開始してください', "A pane can have up to 3 assigned tasks. Unassign a task or use another terminal."));
  return panes.map(pane => pane.id !== id ? pane : { ...pane, assignments: existing
    ? values.map(value => value.taskId === assignment.taskId ? { ...value, ...assignment } : value)
    : [...values, assignment] });
}
