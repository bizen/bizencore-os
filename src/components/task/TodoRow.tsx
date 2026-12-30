import { language, t } from '../../lib/i18n';
import { taskDeadlineLabel } from '../../lib/taskDates';
import { Check, ChevronRight, CircleDot, FileText, ListTree, MessageCircleQuestion, Pencil, Send, Trash2 } from 'lucide-react';
import { memo, useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { taskProgressDocument } from '../../lib/attachments';
import type { TaskActivity } from '../../lib/taskActivity';
import { formatEstimate } from '../../lib/taskEstimate';
import { isTodayItem, type Item } from '../../lib/taskModel';
import { TaskFold } from './TaskFold';
import { runStatus, type Run } from './useTerminalAgent';

type RowActions = {
  onSelect?: (id: string) => void;
  onQuestion?: () => void;
  onCollapse?: () => void;
  onPull: (origin: HTMLElement) => void;
  onNote?: () => void;
  onDelete: () => void;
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
  stepHint?: string;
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
    depth={props.depth} progress={props.progress} stepHint={props.stepHint} unfinished={props.unfinished} chooseStep={props.chooseStep}
    dotAuto={props.dotAuto} activity={activity} run={run} showReplyPreview={props.showReplyPreview}
    submitting={submitting} submitError={submitError} result={result}
    agent={agent} selected={props.selected} selecting={!!props.onSelect} actions={actions} canNote={!!props.onNote} collapsible={!!props.onCollapse} />;
}

function subtitle({ item, todayDate, context, hidden, selected }: RowContent) {
  const due = item.dueDate;
  const deadline = due && taskDeadlineLabel(due, item.dueTime, language, todayDate);
  const note = item.note?.trim().split('\n')[0];
  const plan = !item.done && due !== todayDate && isTodayItem(item, todayDate) ? t('今日', 'Today') : undefined;
  return [selected !== undefined && hidden ? t(`${hidden}件`, `${hidden} hidden`) : undefined, plan, deadline, context,
    note || (item.estimate && formatEstimate(item.estimate))].filter(Boolean).join(' · ');
}

const touchThresholds = { agent: 60, delete: 72 };
const thresholds = { agent: 88, delete: 108 };
type Pull = {
  id: number; x: number; y: number;
  swipe?: {
    action: keyof typeof thresholds;
    front: HTMLElement;
    reveal: HTMLElement;
    noteAt?: number;
    armed?: keyof typeof thresholds | 'note';
  };
};

function pulse(duration: number) {
  if (navigator.vibrate && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    navigator.vibrate(duration);
  }
}

const Row = memo(function Row(props: RowContent & { actions: RefObject<RowActions>; canNote: boolean; collapsible: boolean; selecting: boolean }) {
  const { item, actions, collapsible, activity, result, run, submitting, submitError } = props;
  const row = useRef<HTMLLIElement>(null);
  const pull = useRef<Pull | null>(null);
  const dragged = useRef(false);
  const title = item.text.trim() || t('無題', 'Untitled');
  const accepted = run?.state === 'result' && !!run.acceptedAt;
  const hasResult = run?.state === 'result' && !accepted;
  const question = run?.state === 'question' && !item.done;
  const reply = hasResult || question;
  const canPull = !props.selecting && (!item.done || hasResult);
  const cancel = () => {
    const swipe = pull.current?.swipe;
    pull.current = null;
    if (!swipe || !row.current) return;
    delete row.current.dataset.pulling;
    delete row.current.dataset.ready;
    delete row.current.dataset.note;
    swipe.front.style.removeProperty('transform');
    swipe.reveal.style.removeProperty('transform');
  };
  useLayoutEffect(() => {
    cancel();
  }, [item.updatedAt, props.selecting, props.canNote]);
  useLayoutEffect(() => {
    const node = row.current;
    if (!node || props.selecting) return;
    // WebKit can cancel a horizontal pointer stream on a few pixels of vertical drift.
    // React's passive touch handlers cannot prevent that native scroll takeover.
    const keepSwipe = (event: TouchEvent) => {
      if (pull.current?.swipe && event.touches.length === 1 && event.cancelable) event.preventDefault();
    };
    node.addEventListener('touchmove', keepSwipe, { passive: false });
    return () => node.removeEventListener('touchmove', keepSwipe);
  }, [props.selecting]);
  const track = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = pull.current;
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x;
    const dy = Math.abs(event.clientY - gesture.y);
    if (!gesture.swipe) {
      if (Math.hypot(dx, dy) < 7) return;
      dragged.current = true;
      if (dy > Math.abs(dx) * 1.25) return cancel();
      if (Math.abs(dx) <= dy * 1.25) return;
      if (dx > 0 && !canPull) return cancel();
      const track = event.currentTarget;
      const action = dx < 0 ? 'delete' : 'agent';
      gesture.swipe = {
        action,
        front: track.querySelector<HTMLElement>('.todo-front')!,
        reveal: track.querySelector<HTMLElement>(dx < 0 ? '.todo-delete' : '.todo-reveal')!,
        noteAt: dx > 0 && props.canNote ? Math.min(198, Math.max(144, track.clientWidth * .53)) : undefined,
      };
      row.current!.dataset.pulling = action;
    }
    const swipe = gesture.swipe;
    const { action, noteAt } = swipe;
    // A reversal cancels the gesture instead of switching to the opposite action.
    const sign = action === 'delete' ? -1 : 1;
    const distance = sign * dx;
    if (distance < 0 || dy > Math.max(24, distance)) return cancel();
    const touch = event.pointerType === 'touch';
    const threshold = (touch ? touchThresholds : thresholds)[action];
    // A slight drift back while lifting the thumb should not undo an armed swipe.
    const slack = touch && swipe.armed ? 10 : 0;
    const ready = distance >= threshold - slack && distance > dy * 1.25;
    const deep = noteAt && distance >= noteAt - (swipe.armed === 'note' ? 24 : 0);
    const armed = !ready ? undefined : deep ? 'note' : action;
    if (event.type === 'pointerup') {
      // Never turn a visible note cue into a send on the final pointer sample.
      if (swipe.armed === 'note' && armed === 'agent') return;
      return armed;
    }

    const resistance = noteAt ?? thresholds[action];
    const overshoot = Math.max(0, distance - resistance);
    const offset = Math.min(distance, resistance) + overshoot / (1 + overshoot / resistance);
    // Keep per-sample writes local. An inherited custom property restyles the entire row.
    swipe.front.style.transform = `translateX(${sign * offset}px)`;
    swipe.reveal.style.transform = `translateX(calc(${-50 * sign}% + ${sign * offset / 2}px))`;
    const data = row.current!.dataset;
    if (data.ready !== String(ready)) data.ready = String(ready);
    if (armed !== swipe.armed) {
      swipe.armed = armed;
      if (armed === 'note') data.note = 'true';
      else delete data.note;
      if (touch && armed) pulse(armed === 'note' ? 12 : 7);
    }
  };
  const interrupted = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerId === pull.current?.id) cancel();
  };
  if (props.selecting) {
    const meta = subtitle(props);
    const selected = !!props.selected;
    return <li className="todo-row" data-row-id={item.id} data-compact={!meta || undefined}
      data-selecting data-selected={selected || undefined} ref={row}>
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
  const status = submitting ? { state: 'queued', label: t('依頼中', 'Sending') }
    : submitError ? { state: 'failed', label: t('要確認', 'Needs attention') } : activity ?? native;
  const state = item.done ? 'done' : status?.state ?? (progress ? 'agent' : 'idle');
  const completion = item.completedBy === 'ai' ? t('AIが完了', 'Completed by AI') : t('完了', 'Done');
  const preview = reply && props.showReplyPreview && !submitError && !submitting;
  const PreviewIcon = question ? MessageCircleQuestion : FileText;
  const planned = !item.done && item.stepOwner === 'ai' && !status && !accepted && !props.progress && !props.stepHint;
  const label = item.done ? completion : hasResult && state === 'result' ? undefined
    : planned ? t('AIに依頼する', 'Ask AI') : status?.label ?? props.stepHint ?? (item.stepOwner === 'human' ? t('自分', 'Me') : undefined);
  const report = activity ? activity.work.headline || activity.work.text : native ? run?.headline || run?.botName : progress;
  const detail = submitError || (reply ? undefined : item.done ? result : report) || (!props.stepHint && subtitle(props));
  const expanded = props.agent && !activity && !submitError && !submitting && !item.done &&
    (run?.state === 'queued' || run?.state === 'running');
  const showSubtitle = !expanded && (label || detail);
  const documentName = run?.hasPlan ? t('ブレイクダウン', 'Breakdown') : t('成果', 'Result');
  const replyLabel = question
    ? t(`${title}の質問に回答する、${run.headline}`, `Answer a question about ${title}. ${run.headline}`)
    : hasResult ? t(`${title}の${documentName}を見る`, `View ${documentName.toLowerCase()} for ${title}`) : undefined;
  const agentAction = props.chooseStep ? t(`${title}のサブタスクを開く`, `Open subtasks for ${title}`)
    : activity ? t(`${title}のBotとのやりとり`, `Bot messages for ${title}`)
    : native ? t(`${title}の依頼を開く`, `Open request for ${title}`)
    : t(`${title}をAgentに依頼`, `Assign ${title} to an agent`);
  const needsInput = canPull && (state === 'waiting' || (state === 'failed' && !!(run || activity)) || state === 'result' || ((state === 'queued' || state === 'sent' || state === 'running') && !!run));
  const blocked = props.unfinished && !item.done && !needsInput;
  const toggleLabel = blocked ? t('残りのサブタスクを確認', 'Review remaining subtasks')
    : state === 'result' ? t(`${documentName}を開く`, `Open ${documentName.toLowerCase()}`)
    : needsInput ? t(`${label}の内容を開く`, `Open details for ${label}`)
    : item.done ? t('未完了に戻す', 'Mark incomplete') : t('完了にする', 'Mark complete');
  const origin = () => row.current!.querySelector<HTMLButtonElement>('.todo-text')!;
  const open = () => actions.current.onAgent(origin());

  return <li className="todo-row" data-compact={!preview && !showSubtitle || undefined} data-row-id={item.id} data-state={state} data-level={props.depth || undefined}
    ref={row}>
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
        pull.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={track}
      onPointerUp={event => {
        const gesture = pull.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        const action = gesture.swipe && track(event);
        cancel();
        if (!action) return;
        if (action === 'note') return actions.current.onNote?.();
        if (action === 'agent') {
          if (canPull) actions.current.onPull(origin());
          return;
        }
        actions.current.onDelete();
      }}
      onPointerCancel={interrupted} onLostPointerCapture={interrupted}
      onKeyDown={event => { if (event.key === 'Escape') cancel(); }}>
      {canPull && <div className="todo-reveal" aria-hidden="true">
        {props.chooseStep ? <><ListTree size={24} /><span className="todo-breakdown">{t('サブタスク', 'Subtasks')}</span></>
          : props.canNote ? <span className="todo-swipe-options">
            <span><Send size={22} />Agent</span>
            <span><Pencil size={22} />{t('メモ', 'Note')}</span>
          </span> : <><CircleDot size={24} strokeWidth={2.2} /><span>Agent</span></>}
      </div>}
      <div className="todo-delete" aria-hidden="true">
        <Trash2 size={22} strokeWidth={2.1} /><span>{t('削除', 'Delete')}</span>
      </div>
      <div className="todo-front">
        <button type="button" className="todo-check" aria-label={toggleLabel}
          aria-haspopup={needsInput || blocked ? 'dialog' : undefined} aria-pressed={needsInput || blocked ? undefined : item.done}
          onClick={needsInput ? open : blocked ? () => actions.current.onInspect(origin()) : event => {
            if (!item.done && 'pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch') pulse(9);
            actions.current.onToggle();
          }}>
          <span className="todo-ring">{item.done && <Check size={16} strokeWidth={3.2} />}</span>
        </button>
        <button type="button" className="todo-text" aria-haspopup="dialog" aria-label={replyLabel} onClick={event => {
          if (actions.current.onQuestion) actions.current.onQuestion();
          else if (reply || planned || (item.done && accepted) ||
            (run?.state === 'queued' && props.dotAuto !== undefined) || (run?.state === 'running' && run.stalledAt)) open();
          else actions.current.onInspect(event.currentTarget);
        }}>
          {props.progress ? <span className="step-heading">
            <span className="todo-title">{title}</span>
            <span className="step-progress" aria-label={t(`サブタスク ${props.progress}件完了`, `${props.progress} subtasks complete`)}>{props.progress}</span>
          </span> : <span className="todo-title">{title}</span>}
          {preview && props.context && <span className="todo-sub">{props.context}</span>}
          {preview ? <span className="todo-result-preview" aria-live="polite" data-unread={!item.done && !run.viewedAt || undefined}>
            <PreviewIcon size={19} strokeWidth={1.7} aria-hidden />
            <span>{run.headline.trim() && run.headline.trim() !== title ? run.headline : t(`${run.botName}の${question ? '質問' : documentName}`, `${question ? 'Question' : documentName} from ${run.botName}`)}</span>
            <ChevronRight size={16} aria-hidden />
          </span> : showSubtitle && <span className="todo-sub" key={state + detail} aria-live="polite">
            {label && <strong>{label}</strong>}{label && detail && ' · '}{detail}
          </span>}
        </button>
        {collapsible && <TaskFold text={title} hidden={props.hidden} onToggle={() => actions.current.onCollapse?.()} />}
        {accepted && <button type="button" className="todo-accepted" aria-label={t(`${title}の成果を見る`, `View result for ${title}`)} aria-haspopup="dialog"
          title={t('受け取った成果', 'Accepted result')} onClick={open}><FileText size={19} aria-hidden /></button>}
        {canPull && !reply && !accepted && !props.chooseStep && <button type="button" className="todo-agent" aria-label={agentAction} aria-haspopup="dialog" title={agentAction} onClick={open}>
          <CircleDot size={21} />
        </button>}
      </div>
    </div>
    {props.agent}
  </li>;
});
