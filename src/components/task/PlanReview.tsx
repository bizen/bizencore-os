import { t } from '../../lib/i18n';
import { Check, LoaderCircle, Plus, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type { PlanStep as Step } from '../../../shared/agentReply';
import { useAutoGrow } from '../../lib/useAutoGrow';

export type Plan = {
  steps: Step[];
  existing: string[];
  blocked?: string;
  disconnected?: boolean;
  applied?: boolean;
  approving: boolean;
  approve: (steps: Step[]) => Promise<void>;
};

function StepRow({ step, position, invalid, disabled, update, remove }: {
  step: Step; position: number; invalid: boolean; disabled: boolean;
  update: (value: Step) => void; remove: () => void;
}) {
  const input = useAutoGrow(step.text);
  return <li>
    <textarea aria-label={t(`サブタスク${position}`, `Subtask ${position}`)} disabled={disabled} rows={1} ref={input}
      placeholder={t('サブタスクの名前', 'Subtask name')} value={step.text} maxLength={300} aria-invalid={invalid}
      onChange={event => update({ ...step, text: event.target.value })} />
    <button type="button" disabled={disabled} aria-label={t(`サブタスク${position}を外す`, `Remove subtask ${position}`)}
      onClick={remove}><X size={17} aria-hidden /></button>
    <div className="plan-assignment">
      <div role="group" aria-label={t(`サブタスク${position}の担当`, `Assignee for subtask ${position}`)}>
        {(['human', 'ai'] as const).map(owner => <button key={owner} disabled={disabled} type="button"
          aria-pressed={step.owner === owner} onClick={() => {
            if (owner !== step.owner) update({ ...step, owner, ready: false });
          }}>{owner === 'human' ? t('自分', 'Me') : 'AI'}</button>)}
      </div>
      {step.owner === 'ai' && <label>
        <input type="checkbox" checked={step.ready} disabled={disabled}
          onChange={event => update({ ...step, ready: event.target.checked })} />
        <span aria-hidden>{step.ready && <Check size={14} />}</span>{t('今すぐ依頼', 'Send now')}
      </label>}
    </div>
  </li>;
}

const blank: Step = { text: '', owner: 'human', ready: false };
export function PlanReview({ plan, bot, intro, summary, history, pending, error, revision, edit, needsSetup }: {
  plan: Plan; bot: string; intro: ReactNode; summary: ReactNode; history: ReactNode;
  pending?: boolean; error?: string; revision?: ReactNode; edit?: () => void; needsSetup?: boolean;
}) {
  const [rows, setRows] = useState(() => (plan.steps.length || plan.applied ? plan.steps : [blank])
    .map((step, id) => ({ id, step })));
  const nextId = useRef(rows.length);
  const list = useRef<HTMLOListElement>(null);
  const steps = rows.map(({ step }) => ({ ...step, text: step.text.trim(), ready: step.owner === 'ai' && step.ready }));
  const count = steps.filter(step => step.ready).length;
  const seen = new Set(plan.existing.map(text => text.trim()));
  const duplicates = steps.map(({ text }) => {
    const duplicate = !!text && seen.has(text);
    seen.add(text);
    return duplicate;
  });
  const invalid = count && plan.disconnected ? t('依頼先が未接続です。「今すぐ依頼」を外すと保存できます。', 'The agent isn’t connected. Turn off “Send now” to save.')
    : duplicates.some(Boolean) ? t('同じ名前のサブタスクがあります。', 'A subtask already has this name.')
    : !steps.length || steps.some(step => !step.text) ? t('サブタスクの名前を入力してください。', 'Enter a subtask name.') : '';
  const disabled = pending || !!revision || !!plan.blocked || plan.applied;
  return <>
    <div className="result-scroll plan-review" role="region" aria-label={t('ブレイクダウン', 'Breakdown')}>
      {intro}
      {plan.applied ? <p>{t('サブタスクを作成しました。', 'Subtasks created.')}</p> : <>
        {summary && <details open={!plan.steps.length}>
          <summary>{t(bot + 'の提案内容', `Suggestion from ${bot}`)}</summary>
          {summary}
        </details>}
        {!plan.steps.length && <p>{t('提案をもとにサブタスクを入力できます。', 'Use the suggestion to add subtasks.')}</p>}
        <p>{t('「自分」には上から順に次の作業が出ます。AIは「今すぐ依頼」を選んだ作業から始めます。', 'Your next step appears in Me, in the order shown. The agent starts with steps marked “Send now”.')}</p>
        <ol ref={list}>
          {rows.map(({ step, id }, i) => <StepRow key={id} step={step} position={i + 1} invalid={duplicates[i]}
            disabled={!!disabled} update={value => setRows(rows.map(row => row.id === id ? { id, step: value } : row))}
            remove={() => setRows(rows.filter(row => row.id !== id))} />)}
        </ol>
        {rows.length < 10 && !plan.blocked && <button className="plan-add" type="button" disabled={disabled}
          onClick={() => {
            setRows([...rows, { id: nextId.current++, step: blank }]);
            requestAnimationFrame(() => list.current?.querySelector<HTMLTextAreaElement>('li:last-child textarea')?.focus());
          }}><Plus size={18} aria-hidden />{t('サブタスクを追加', 'Add subtask')}</button>}
        {rows.length === 10 && <p>{t('ブレイクダウンに追加できるのは10件までです。', 'A breakdown can have up to 10 subtasks.')}</p>}
        {steps.some(step => step.owner === 'ai' && !step.ready) &&
          <p>{t('今すぐ依頼しない作業は、後から右スワイプで依頼できます。', 'Swipe right later to send any steps you leave unchecked.')}</p>}
      </>}
      {history}
    </div>
    {!plan.applied && <footer className="plan-confirm">
      {error && <p role="alert">{error}</p>}
      {revision || (plan.blocked ? <p role="status">{plan.blocked}</p> : <>
        {invalid ? <p role="status">{invalid}</p> : count > 0 && <p>
          {t(bot + 'に親タスク名と依頼する作業名だけを共有します。', `Only the parent task title and the names of delegated steps are shared with ${bot}. `)}{needsSetup && t('通知には自動受取の設定が必要です。', 'Set up automatic delivery to enable notifications.')}
        </p>}
        <div className="result-actions">
          <button type="button" disabled={pending || !!invalid} onClick={() => void plan.approve(steps)}>
            {plan.approving ? <><LoaderCircle size={17} aria-hidden />{t('確定中…', 'Confirming…')}</> :
              count ? t(`確定して${count}件を依頼`, `Confirm and send ${count}`) : t('サブタスクを作成', 'Create subtasks')}
          </button>
        </div>
        {edit && <button type="button" className="result-revise" disabled={pending} onClick={edit}>{t('修正を依頼', 'Request changes')}</button>}
      </>)}
    </footer>}
  </>;
}
