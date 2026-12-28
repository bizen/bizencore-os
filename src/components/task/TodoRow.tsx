import { Check, ChevronRight, CircleDot, LockKeyhole } from 'lucide-react';
import { memo, useLayoutEffect, useRef, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { taskProgressDocument } from '../../lib/attachments';
import type { TaskActivity } from '../../lib/taskActivity';
import { formatEstimate } from '../../lib/taskEstimate';
import type { Item } from '../../lib/taskModel';
import { runStatus, type Run } from './useTerminalAgent';

type RowActions = {
  onSelect?: (id: string) => void;
  onCollapse?: () => void;
  onPull: () => void;
  onToggle: () => void;
  onInspect: (origin: HTMLElement) => void;
  onAgent: () => void;
};

type RowContent = {
  selected?: boolean;
  dotAuto?: boolean;
  item: Item;
  context?: string;
  todayDate: string;
  blocked: boolean;
  hidden?: number;
  activity?: TaskActivity;
  run?: Run;
  submitting?: boolean;
  submitError?: string;
  result?: string;
  agent: React.ReactNode;
};

export function TodoRow(props: RowContent & RowActions) {
  const { item, context, todayDate, blocked, hidden, activity, run, submitting, submitError, result, agent } = props;
  // Inline actions capture the current list and Bot settings. Keep the latest committed handlers even on skipped paints.
  const actions = useRef<RowActions>(props);
  useLayoutEffect(() => { actions.current = props; });
  return <Row item={item} context={context} todayDate={todayDate} blocked={blocked} hidden={hidden}
    dotAuto={props.dotAuto} activity={activity} run={run} submitting={submitting} submitError={submitError} result={result}
    agent={agent} selected={props.selected} selecting={!!props.onSelect} actions={actions} collapsible={!!props.onCollapse} />;
}

function subtitle({ item, todayDate, context, hidden }: RowContent) {
  const due = item.dueDate;
  const date = due && (due === todayDate ? '今日'
    : (due.slice(0, 4) === todayDate.slice(0, 4) ? due.slice(5) : due).replaceAll('-', '/'));
  const deadline = date && [date, item.dueTime].filter(Boolean).join(' ');
  const note = item.note?.trim().split('\n')[0];
  return [hidden && `${hidden}件`, deadline, context, note || (item.estimate && formatEstimate(item.estimate))].filter(Boolean).join(' · ');
}

const pullThreshold = 88;
type Pull = { id: number; x: number; y: number; horizontal: boolean };
const rest = { '--pull': '0px' } as CSSProperties;

const Row = memo(function Row(props: RowContent & { actions: RefObject<RowActions>; collapsible: boolean; selecting: boolean }) {
  const { item, blocked, actions, collapsible, activity, result, run, submitting, submitError } = props;
  const row = useRef<HTMLLIElement>(null);
  const reveal = useRef<HTMLDivElement>(null);
  const pull = useRef<Pull | null>(null);
  const dragged = useRef(false);
  const title = item.text.trim() || '無題';
  const canPull = !props.selecting && !item.locked && (!item.done || run?.state === 'result');
  const cancel = () => {
    const gesture = pull.current;
    pull.current = null;
    if (!gesture?.horizontal || !row.current) return;
    delete row.current.dataset.pulling;
    row.current.style.setProperty('--pull', '0px');
    if (reveal.current) reveal.current.dataset.ready = 'false';
  };
  useLayoutEffect(() => {
    if (!canPull) cancel();
  }, [canPull]);
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = pull.current;
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x;
    const dy = Math.abs(event.clientY - gesture.y);
    if (!gesture.horizontal) {
      if (Math.hypot(dx, dy) < 7) return;
      dragged.current = true;
      if (!canPull || dx <= dy * 1.4) return cancel();
      gesture.horizontal = true;
      row.current!.dataset.pulling = 'true';
    }
    if (dy > Math.max(24, dx)) return cancel();
    // Track the finger 1:1 until armed, then progressively resist overshoot. No layout read or React render.
    const overshoot = Math.max(0, dx - pullThreshold);
    const offset = Math.max(0, dx - overshoot) + overshoot / (1 + overshoot / pullThreshold);
    row.current!.style.setProperty('--pull', offset + 'px');
    const ready = String(dx >= pullThreshold);
    if (reveal.current && reveal.current.dataset.ready !== ready) reveal.current.dataset.ready = ready;
  };
  const interrupted = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerId === pull.current?.id) cancel();
  };
  if (props.selecting) {
    const meta = subtitle(props);
    const selected = !!props.selected && !item.locked;
    return <li className="todo-row" data-row-id={item.id} data-compact={!meta || undefined}
      data-selecting data-selected={selected || undefined} ref={row} style={rest}>
      <div className="todo-track">
        <button type="button" className="todo-select" role="checkbox" aria-checked={selected} aria-label={title}
          disabled={item.locked} onClick={() => actions.current.onSelect?.(item.id)}>
          <span className="todo-ring">{item.locked ? <LockKeyhole size={16} /> : selected && <Check size={16} strokeWidth={3.2} />}</span>
          <span className="todo-selection-copy">
            <span className="todo-title">{title}</span>
            {meta && <span className="todo-sub">{meta}</span>}
          </span>
        </button>
      </div>
    </li>;
  }

  const progress = !item.done && !activity && item.attachments ? taskProgressDocument(item.attachments)?.text : undefined;
  const native = run && run.state !== 'cancelled' ? runStatus(run, props.dotAuto) : undefined;
  const status = submitting ? { state: 'queued', label: '依頼中' }
    : submitError ? { state: 'failed', label: '要確認' } : activity ?? native;
  const state = item.done ? 'done' : status?.state ?? (progress ? 'agent' : 'idle');
  const completion = item.completedBy === 'ai' ? 'AIが完了' : '完了';
  const label = item.done ? completion : status?.label;
  const report = activity ? activity.work.headline || activity.work.text : native ? run?.headline || run?.botName : progress;
  const detail = (item.done ? result || (run?.state === 'result' && run.headline) : submitError || report) || subtitle(props);
  const agentAction = activity ? `${title}のBotとのやりとり` : native ? `${title}の依頼を開く` : `${title}をAgentに依頼`;
  const needsInput = canPull && (state === 'waiting' || (state === 'failed' && !!(run || activity)) || state === 'result' || ((state === 'queued' || state === 'sent') && !!run));
  const toggleLabel = collapsible ? (props.hidden ? 'サブタスクを展開' : 'サブタスクを収納')
    : state === 'result' ? '成果を開く' : needsInput ? `${label}の内容を開く` : blocked ? 'ロック中・完了不可' : item.done ? '未完了に戻す' : '完了にする';
  const open = () => actions.current.onAgent();

  return <li className="todo-row" data-compact={!label && !detail || undefined} data-row-id={item.id} data-state={state}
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
        pull.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
      }}
      onPointerMove={move}
      onPointerUp={event => {
        const gesture = pull.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        const dx = event.clientX - gesture.x;
        const trigger = canPull && gesture.horizontal && dx >= pullThreshold && Math.abs(event.clientY - gesture.y) < dx;
        cancel();
        if (trigger) actions.current.onPull();
      }}
      onPointerCancel={interrupted} onLostPointerCapture={interrupted}
      onKeyDown={event => { if (event.key === 'Escape') cancel(); }}>
      {canPull && <div ref={reveal} className="todo-reveal" aria-hidden="true" data-ready="false">
        <CircleDot size={24} strokeWidth={2.2} /><span>Agent</span>
      </div>}
      <div className="todo-front">
        <button type="button" className="todo-check" disabled={blocked && !collapsible && !needsInput}
          aria-label={toggleLabel}
          aria-haspopup={needsInput ? 'dialog' : undefined} aria-pressed={blocked || needsInput ? undefined : item.done}
          aria-expanded={collapsible ? !props.hidden : undefined}
          onClick={() => {
            if (collapsible) actions.current.onCollapse?.();
            else if (needsInput) open();
            else actions.current.onToggle();
          }}>
          {blocked ? collapsible ? <ChevronRight className="todo-fold" size={22} /> : <LockKeyhole size={18} />
            : <span className="todo-ring">{item.done && <Check size={16} strokeWidth={3.2} />}</span>}
        </button>
        <button type="button" className="todo-text" aria-haspopup="dialog" onClick={event => {
          if ((run?.state === 'result' && item.done) || (run?.state === 'queued' && props.dotAuto !== undefined)) open();
          else actions.current.onInspect(event.currentTarget);
        }}>
          <span className="todo-title">{title}</span>
          {(label || detail) && <span className="todo-sub" key={state + detail} aria-live="polite">{label && <strong>{label}</strong>}{label && detail && ' · '}{detail}</span>}
        </button>
        {canPull && <button type="button" className="todo-agent" aria-label={agentAction} aria-haspopup="dialog" title={agentAction} onClick={open}>
          <CircleDot size={21} />
        </button>}
      </div>
    </div>
    {props.agent}
  </li>;
});
