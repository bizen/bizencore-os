import { Check, ChevronRight, CircleDot, FileText, ListTree, MessageCircleQuestion, Trash2 } from 'lucide-react';
import { memo, useLayoutEffect, useRef, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { taskProgressDocument } from '../../lib/attachments';
import type { TaskActivity } from '../../lib/taskActivity';
import { formatEstimate } from '../../lib/taskEstimate';
import { isTodayItem, type Item } from '../../lib/taskModel';
import { TaskFold } from './TaskFold';
import { runStatus, type Run } from './useTerminalAgent';

type RowActions = {
  onSelect?: (id: string) => void;
  onCollapse?: () => void;
  onPull: (origin: HTMLElement) => void;
  onDelete: () => boolean;
  onToggle: () => void;
  onInspect: (origin: HTMLElement) => void;
  onAgent: (origin: HTMLElement) => void;
};

type RowContent = {
  selected?: boolean;
  dotAuto?: boolean | 'setup';
  item: Item;
  context?: string;
  depth: number;
  progress?: string;
  unfinished: boolean;
  chooseStep: boolean;
  todayDate: string;
  hidden?: number;
  activity?: TaskActivity;
  run?: Run;
  showReplyPreview: boolean;
  submitting?: boolean;
  submitError?: string;
  result?: string;
  agent: React.ReactNode;
};

export function TodoRow(props: RowContent & RowActions) {
  const { item, context, todayDate, hidden, activity, run, submitting, submitError, result, agent } = props;
  // Inline actions capture the current list and Bot settings. Keep the latest committed handlers even on skipped paints.
  const actions = useRef<RowActions>(props);
  useLayoutEffect(() => { actions.current = props; });
  return <Row item={item} context={context} todayDate={todayDate} hidden={hidden}
    depth={props.depth} progress={props.progress} unfinished={props.unfinished} chooseStep={props.chooseStep}
    dotAuto={props.dotAuto} activity={activity} run={run} showReplyPreview={props.showReplyPreview}
    submitting={submitting} submitError={submitError} result={result}
    agent={agent} selected={props.selected} selecting={!!props.onSelect} actions={actions} collapsible={!!props.onCollapse} />;
}

function subtitle({ item, todayDate, context, hidden, selected }: RowContent) {
  const due = item.dueDate;
  const date = due && (due === todayDate ? '今日'
    : (due.slice(0, 4) === todayDate.slice(0, 4) ? due.slice(5) : due).replaceAll('-', '/'));
  const deadline = date && [date, item.dueTime].filter(Boolean).join(' ');
  const note = item.note?.trim().split('\n')[0];
  const plan = !item.done && due !== todayDate && isTodayItem(item, todayDate) ? '今日' : undefined;
  return [selected !== undefined && hidden ? `${hidden}件` : undefined, plan, deadline, context,
    note || (item.estimate && formatEstimate(item.estimate))].filter(Boolean).join(' · ');
}

const touchThresholds = { agent: 60, delete: 72 };
const thresholds = { agent: 88, delete: 108 };
type Pull = { id: number; x: number; y: number; action?: keyof typeof thresholds; ready: boolean };
const rest = { '--pull': '0px' } as CSSProperties;

const Row = memo(function Row(props: RowContent & { actions: RefObject<RowActions>; collapsible: boolean; selecting: boolean }) {
  const { item, actions, collapsible, activity, result, run, submitting, submitError } = props;
  const row = useRef<HTMLLIElement>(null);
  const pull = useRef<Pull | null>(null);
  const dragged = useRef(false);
  const title = item.text.trim() || '無題';
  const accepted = run?.state === 'result' && !!run.acceptedAt;
  const hasResult = run?.state === 'result' && !accepted;
  const question = run?.state === 'question' && !item.done;
  const reply = hasResult || question;
  const canPull = !props.selecting && (!item.done || hasResult);
  const cancel = () => {
    const gesture = pull.current;
    pull.current = null;
    if (!gesture?.action || !row.current) return;
    delete row.current.dataset.pulling;
    delete row.current.dataset.ready;
    row.current.style.setProperty('--pull', '0px');
  };
  useLayoutEffect(() => {
    cancel();
  }, [item.updatedAt, props.selecting]);
  useLayoutEffect(() => {
    const node = row.current;
    if (!node || props.selecting) return;
    // WebKit can cancel a horizontal pointer stream on a few pixels of vertical drift.
    // React's passive touch handlers cannot prevent that native scroll takeover.
    const keepSwipe = (event: TouchEvent) => {
      if (pull.current?.action && event.touches.length === 1 && event.cancelable) event.preventDefault();
    };
    node.addEventListener('touchmove', keepSwipe, { passive: false });
    return () => node.removeEventListener('touchmove', keepSwipe);
  }, [props.selecting]);
  const track = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = pull.current;
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x;
    const dy = Math.abs(event.clientY - gesture.y);
    if (!gesture.action) {
      if (Math.hypot(dx, dy) < 7) return;
      dragged.current = true;
      if (dy > Math.abs(dx) * 1.25) return cancel();
      if (Math.abs(dx) <= dy * 1.25) return;
      if (dx > 0 && !canPull) return cancel();
      gesture.action = dx < 0 ? 'delete' : 'agent';
      row.current!.dataset.pulling = gesture.action;
    }
    // A reversal cancels the gesture instead of switching to the opposite action.
    const sign = gesture.action === 'delete' ? -1 : 1;
    const distance = sign * dx;
    if (distance < 0 || dy > Math.max(24, distance)) return cancel();
    const touch = event.pointerType === 'touch';
    const threshold = (touch ? touchThresholds : thresholds)[gesture.action];
    // A slight drift back while lifting the thumb should not undo an armed swipe.
    const slack = touch && gesture.ready ? 10 : 0;
    gesture.ready = distance >= threshold - slack && distance > dy * 1.25;
    if (event.type === 'pointerup') return gesture.ready ? gesture.action : undefined;

    const resistance = thresholds[gesture.action];
    const overshoot = Math.max(0, distance - resistance);
    const offset = Math.min(distance, resistance) + overshoot / (1 + overshoot / resistance);
    row.current!.style.setProperty('--pull', sign * offset + 'px');
    const ready = String(gesture.ready);
    if (row.current!.dataset.ready !== ready) row.current!.dataset.ready = ready;
  };
  const interrupted = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerId === pull.current?.id) cancel();
  };
  if (props.selecting) {
    const meta = subtitle(props);
    const selected = !!props.selected;
    return <li className="todo-row" data-row-id={item.id} data-compact={!meta || undefined}
      data-selecting data-selected={selected || undefined} ref={row} style={rest}>
      <div className="todo-track">
        <button type="button" className="todo-select" role="checkbox" aria-checked={selected} aria-label={title}
          onClick={() => actions.current.onSelect?.(item.id)}>
          <span className="todo-ring">{selected && <Check size={16} strokeWidth={3.2} />}</span>
          <span className="todo-selection-copy">
            <span className="todo-title">{title}</span>
            {meta && <span className="todo-sub">{meta}</span>}
          </span>
        </button>
      </div>
    </li>;
  }

  const progress = !item.done && !activity && item.attachments ? taskProgressDocument(item.attachments)?.text : undefined;
  const native = run && !accepted && run.state !== 'cancelled' ? runStatus(run, props.dotAuto) : undefined;
  const status = submitting ? { state: 'queued', label: '依頼中' }
    : submitError ? { state: 'failed', label: '要確認' } : activity ?? native;
  const state = item.done ? 'done' : status?.state ?? (progress ? 'agent' : 'idle');
  const completion = item.completedBy === 'ai' ? 'AIが完了' : '完了';
  const preview = reply && props.showReplyPreview && !submitError && !submitting;
  const PreviewIcon = question ? MessageCircleQuestion : FileText;
  const planned = !item.done && item.stepOwner === 'ai' && !status && !accepted && !props.progress;
  const label = item.done ? completion : hasResult && state === 'result' ? undefined
    : planned ? 'AIに依頼する' : status?.label ?? (item.stepOwner === 'human' ? '自分' : undefined);
  const report = activity ? activity.work.headline || activity.work.text : native ? run?.headline || run?.botName : progress;
  const detail = submitError || (reply ? undefined : item.done ? result : report) || subtitle(props);
  const documentName = run?.hasPlan ? '分担案' : '成果';
  const replyLabel = question ? `${title}の質問に回答する、${run.headline}` : hasResult ? `${title}の${documentName}を見る` : undefined;
  const agentAction = props.chooseStep ? `${title}のサブタスクを開く` : activity ? `${title}のBotとのやりとり` : native ? `${title}の依頼を開く` : `${title}をAgentに依頼`;
  const needsInput = canPull && (state === 'waiting' || (state === 'failed' && !!(run || activity)) || state === 'result' || ((state === 'queued' || state === 'sent') && !!run));
  const blocked = props.unfinished && !item.done && !needsInput;
  const toggleLabel = blocked ? '残りのサブタスクを確認' : state === 'result' ? `${documentName}を開く` : needsInput ? `${label}の内容を開く` : item.done ? '未完了に戻す' : '完了にする';
  const origin = () => row.current!.querySelector<HTMLButtonElement>('.todo-text')!;
  const open = () => actions.current.onAgent(origin());

  return <li className="todo-row" data-compact={!preview && !label && !detail || undefined} data-row-id={item.id} data-state={state} data-level={props.depth || undefined}
    ref={row} style={rest}>
    <div className="todo-track"
      onClickCapture={event => {
        if (dragged.current && event.detail !== 0) event.stopPropagation();
      }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        cancel();
        dragged.current = false;
        // The track stays put while the previous swipe springs back underneath the next touch.
        const button = (event.target as Element).closest('button');
        (button ?? event.currentTarget).setPointerCapture(event.pointerId);
        pull.current = { id: event.pointerId, x: event.clientX, y: event.clientY, ready: false };
      }}
      onPointerMove={track}
      onPointerUp={event => {
        const gesture = pull.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        const action = gesture.action && track(event);
        cancel();
        if (!action) return;
        if (action === 'agent') {
          if (canPull) actions.current.onPull(origin());
          return;
        }
        const node = row.current!;
        const next = node.nextElementSibling;
        const list = node.parentElement!;
        const height = node.offsetHeight;
        if (actions.current.onDelete() && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
          // Commit immediately. Animate only the gap left by the removed row.
          const timing = { duration: 190, easing: 'cubic-bezier(.2,.8,.24,1)' };
          if (next) next.animate({ marginTop: [height + 'px', '0px'] }, timing);
          else list.animate({ paddingBottom: [height + 'px', '0px'] }, timing);
        }
      }}
      onPointerCancel={interrupted} onLostPointerCapture={interrupted}
      onKeyDown={event => { if (event.key === 'Escape') cancel(); }}>
      {canPull && <div className="todo-reveal" aria-hidden="true">
        {props.chooseStep ? <><ListTree size={24} /><span>分担</span></> : <><CircleDot size={24} strokeWidth={2.2} /><span>Agent</span></>}
      </div>}
      <div className="todo-delete" aria-hidden="true">
        <Trash2 size={22} strokeWidth={2.1} /><span>削除</span>
      </div>
      <div className="todo-front">
        <button type="button" className="todo-check" aria-label={toggleLabel}
          aria-haspopup={needsInput || blocked ? 'dialog' : undefined} aria-pressed={needsInput || blocked ? undefined : item.done}
          onClick={needsInput ? open : blocked ? () => actions.current.onInspect(origin()) : () => actions.current.onToggle()}>
          <span className="todo-ring">{item.done && <Check size={16} strokeWidth={3.2} />}</span>
        </button>
        <button type="button" className="todo-text" aria-haspopup="dialog" aria-label={replyLabel} onClick={event => {
          if (reply || planned || (item.done && accepted) || (run?.state === 'queued' && props.dotAuto !== undefined)) open();
          else actions.current.onInspect(event.currentTarget);
        }}>
          {props.progress ? <span className="step-heading">
            <span className="todo-title">{title}</span>
            <span className="step-progress" aria-label={`サブタスク ${props.progress}件完了`}>{props.progress}</span>
          </span> : <span className="todo-title">{title}</span>}
          {preview && props.context && <span className="todo-sub">{props.context}</span>}
          {preview ? <span className="todo-result-preview" aria-live="polite" data-unread={!item.done && !run.viewedAt || undefined}>
            <PreviewIcon size={19} strokeWidth={1.7} aria-hidden />
            <span>{run.headline.trim() && run.headline.trim() !== title ? run.headline : `${run.botName}の${question ? '質問' : documentName}`}</span>
            <ChevronRight size={16} aria-hidden />
          </span> : (label || detail) && <span className="todo-sub" key={state + detail} aria-live="polite">
            {label && <strong>{label}</strong>}{label && detail && ' · '}{detail}
          </span>}
        </button>
        {collapsible && <TaskFold text={title} hidden={props.hidden} onToggle={() => actions.current.onCollapse?.()} />}
        {accepted && <button type="button" className="todo-accepted" aria-label={`${title}の成果を見る`} aria-haspopup="dialog"
          title="受け取った成果" onClick={open}><FileText size={19} aria-hidden /></button>}
        {canPull && !reply && !accepted && !props.chooseStep && <button type="button" className="todo-agent" aria-label={agentAction} aria-haspopup="dialog" title={agentAction} onClick={open}>
          <CircleDot size={21} />
        </button>}
      </div>
    </div>
    {props.agent}
  </li>;
});
