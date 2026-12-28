import { ChevronRight } from 'lucide-react';

export function TaskFold({ text, hidden = 0, onToggle }: { text: string; hidden?: number; onToggle: () => void }) {
  const label = `${text.trim() || 'タスク'}のサブタスクを${hidden ? '展開' : '収納'}`;
  return <button type="button" className="task-fold" aria-label={label} aria-expanded={!hidden}
    title={hidden ? `${label}（${hidden}件）` : label} onClick={onToggle}>
    {hidden > 0 && <span>{hidden}</span>}
    <ChevronRight size={18} aria-hidden />
  </button>;
}
