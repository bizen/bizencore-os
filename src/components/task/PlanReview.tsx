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
    <textarea aria-label={`サブタスク${position}`} disabled={disabled} rows={1} ref={input}
      placeholder="サブタスクの名前" value={step.text} maxLength={300} aria-invalid={invalid}
      onChange={event => update({ ...step, text: event.target.value })} />
    <button type="button" disabled={disabled} aria-label={`サブタスク${position}を外す`}
      onClick={remove}><X size={17} aria-hidden /></button>
    <div className="plan-assignment">
      <div role="group" aria-label={`サブタスク${position}の担当`}>
        {(['human', 'ai'] as const).map(owner => <button key={owner} disabled={disabled} type="button"
          aria-pressed={step.owner === owner} onClick={() => {
            if (owner !== step.owner) update({ ...step, owner, ready: false });
          }}>{owner === 'human' ? '自分' : 'AI'}</button>)}
      </div>
      {step.owner === 'ai' && <label>
        <input type="checkbox" checked={step.ready} disabled={disabled}
          onChange={event => update({ ...step, ready: event.target.checked })} />
        <span aria-hidden>{step.ready && <Check size={14} />}</span>今すぐ依頼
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
  const invalid = count && plan.disconnected ? '依頼先が未接続です。「今すぐ依頼」を外すと保存できます。'
    : duplicates.some(Boolean) ? '同じ名前のサブタスクがあります。'
    : !steps.length || steps.some(step => !step.text) ? 'サブタスクの名前を入力してください。' : '';
  const disabled = pending || !!revision || !!plan.blocked || plan.applied;
  return <>
    <div className="result-scroll plan-review" role="region" aria-label="分担案">
      {intro}
      {plan.applied ? <p>サブタスクを作成しました。</p> : <>
        {summary && <details open={!plan.steps.length}>
          <summary>{bot}の提案内容</summary>
          {summary}
        </details>}
        {!plan.steps.length && <p>提案をもとにサブタスクを入力できます。</p>}
        <p>「自分」には上から順に次の作業が出ます。AIは「今すぐ依頼」を選んだ作業から始めます。</p>
        <ol ref={list}>
          {rows.map(({ step, id }, i) => <StepRow key={id} step={step} position={i + 1} invalid={duplicates[i]}
            disabled={!!disabled} update={value => setRows(rows.map(row => row.id === id ? { id, step: value } : row))}
            remove={() => setRows(rows.filter(row => row.id !== id))} />)}
        </ol>
        {rows.length < 10 && !plan.blocked && <button className="plan-add" type="button" disabled={disabled}
          onClick={() => {
            setRows([...rows, { id: nextId.current++, step: blank }]);
            requestAnimationFrame(() => list.current?.querySelector<HTMLTextAreaElement>('li:last-child textarea')?.focus());
          }}><Plus size={18} aria-hidden />サブタスクを追加</button>}
        {rows.length === 10 && <p>分担案に追加できるのは10件までです。</p>}
        {steps.some(step => step.owner === 'ai' && !step.ready) &&
          <p>今すぐ依頼しない作業は、後から右スワイプで依頼できます。</p>}
      </>}
      {history}
    </div>
    {!plan.applied && <footer className="plan-confirm">
      {error && <p role="alert">{error}</p>}
      {revision || (plan.blocked ? <p role="status">{plan.blocked}</p> : <>
        {invalid ? <p role="status">{invalid}</p> : count > 0 && <p>
          {bot}に親タスク名と依頼する作業名だけを共有します。{needsSetup && '通知には自動受取の設定が必要です。'}
        </p>}
        <div className="result-actions">
          <button type="button" disabled={pending || !!invalid} onClick={() => void plan.approve(steps)}>
            {plan.approving ? <><LoaderCircle size={17} aria-hidden />確定中…</> :
              count ? `確定して${count}件を依頼` : 'サブタスクを作成'}
          </button>
        </div>
        {edit && <button type="button" className="result-revise" disabled={pending} onClick={edit}>修正を依頼</button>}
      </>)}
    </footer>}
  </>;
}
