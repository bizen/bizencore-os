import { t } from '../../lib/i18n';
import { ArrowUp, Check, ChevronRight, CircleDot, CornerLeftUp, ListTree } from 'lucide-react';
import { useRef, useState } from 'react';
import { depthOf, isLive, MAX_DEPTH, type Item, type ItemMap } from '../../lib/taskModel';
import { taskStore } from '../../lib/taskStore';

export type StepActions = {
  inspect: (id: string) => void;
  step: (id: string, action: 'open' | 'complete' | 'delegate') => void;
};

export function StepEditor({ item, items, steps, actions }: {
  item: Item; items: ItemMap; steps: Item[]; actions: StepActions;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const parent = item.parentId ? items[item.parentId] : undefined;
  const canAdd = !item.done && depthOf(items, item.id) < MAX_DEPTH;
  const finished = steps.filter(step => step.done).length;
  return <section className="step-editor" aria-label={t('サブタスク', 'Subtasks')}>
    {isLive(parent) && parent.type === 'task' && <button type="button" className="step-parent"
      onClick={() => actions.inspect(parent.id)}><CornerLeftUp size={16} />{t('親タスクを開く', 'Open parent task')}</button>}
    {!!steps.length && <>
      <header>{t('サブタスク', 'Subtasks')}<span aria-live="polite">{finished} / {steps.length} {t('完了', 'done')}</span></header>
      <ul>
        {steps.map(step => <li key={step.id}>
          <button type="button" className="step-check" aria-pressed={step.done}
            aria-label={t(`${step.text}を${step.done ? '未完了に戻す' : '完了にする'}`, `Mark ${step.text} ${step.done ? 'incomplete' : 'complete'}`)}
            onClick={() => actions.step(step.id, 'complete')}>
            <span>{step.done && <Check size={14} />}</span>
          </button>
          <button type="button" className="step-name" onClick={() => actions.step(step.id, 'open')}>
            <span>{step.text || t('無題', 'Untitled')}
              {step.stepOwner && <small>{step.stepOwner === 'ai' ? 'AI' : t('自分', 'Me')}</small>}
            </span><ChevronRight size={15} />
          </button>
          {!step.done && <button type="button" className="step-delegate" aria-label={t(`${step.text}の依頼を開く`, `Open request for ${step.text}`)}
            onClick={() => actions.step(step.id, 'delegate')}><CircleDot size={20} /></button>}
        </li>)}
      </ul>
    </>}
    {canAdd && (adding ? <form onSubmit={event => {
      event.preventDefault();
      const title = text.trim();
      if (!title) return;
      taskStore.insertAfter(item.id, { asChild: true, appendChild: true, text: title });
      setText('');
      input.current?.focus();
    }}>
      <span className="step-circle" />
      <input ref={input} autoFocus aria-label={t('新しいサブタスク', 'New subtask')} placeholder={t('新しいサブタスク', 'New subtask')} value={text}
        onChange={event => setText(event.target.value)} enterKeyHint="done"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) {
            if (event.key === 'Enter') event.preventDefault();
          } else if (event.key === 'Escape' || (event.key === 'Enter' && !text.trim())) {
            event.preventDefault();
            setAdding(false);
          }
        }} />
      <button disabled={!text.trim()} aria-label={t('追加', 'Add')}><ArrowUp size={19} /></button>
    </form> : <button type="button" className="step-add" onClick={() => setAdding(true)}>
      {steps.length ? <span className="step-circle" /> : <ListTree size={19} />}{t('サブタスクを追加', 'Add subtask')}
    </button>)}
  </section>;
}
