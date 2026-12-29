import { t } from '../../lib/i18n';
import { ChevronRight } from 'lucide-react';

export function TaskFold({ text, hidden = 0, onToggle }: { text: string; hidden?: number; onToggle: () => void }) {
  const label = t(`${text.trim() || 'タスク'}のサブタスクを${hidden ? '展開' : '収納'}`,
    `${hidden ? 'Expand' : 'Collapse'} subtasks for ${text.trim() || 'task'}`);
  return <button type="button" className="task-fold" aria-label={label} aria-expanded={!hidden}
    title={hidden ? t(`${label}（${hidden}件）`, `${label} (${hidden})`) : label} onClick={onToggle}>
    {hidden > 0 && <span>{hidden}</span>}
    <ChevronRight size={18} aria-hidden />
  </button>;
}
