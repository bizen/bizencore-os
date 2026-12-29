import { locale, t, translateError } from '../../lib/i18n';
import { useAuth } from '@clerk/clerk-react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { FunctionReturnType } from 'convex/server';
import { ChevronLeft } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import grokBotMark from '../../assets/grok-bot-mark.png';
import { isCloudConfigured } from '../../lib/cloudConfig';
import { formatDuration, pullRequest } from '../../lib/grokBotWork';
import { maxClockIns } from '../../lib/grokBotSchedule';

type Work = NonNullable<FunctionReturnType<typeof api.grokBot.taskHistory>>['rows'][number];
type Proposal = NonNullable<FunctionReturnType<typeof api.grokBot.inbox>>['proposals'][number];
type Metrics = NonNullable<FunctionReturnType<typeof api.grokBot.inbox>>['metrics'];
type Schedule = NonNullable<FunctionReturnType<typeof api.grokBot.schedule>>;
type Norm = FunctionReturnType<typeof api.grokBot.norms>[number];
type Employee = NonNullable<FunctionReturnType<typeof api.grokBot.team>>['employees'][number];
type Role = 'review' | 'challenge' | 'checked' | 'execute';
const roleNames: Record<Role, string> = { review: t('確認・監査', 'Review and audit'), challenge: t('まず反論・検証モックまで', 'Critique and prototype first'), checked: t('実行を任せ、完了は必ず確認', 'Delegate execution and review every result'), execute: t('実行も任せる', 'Delegate execution too') };
const roleOptions = Object.entries(roleNames).map(([value, name]) => <option key={value} value={value}>{name}</option>);
const errorText = (error: unknown, fallback: string) => {
  const data = (error as { data?: unknown })?.data;
  return typeof data === 'string' ? translateError(data) : fallback;
};
const reviewStatuses: Work['status'][] = ['review', 'approved', 'returned', 'revised', 'merging', 'merged', 'superseded'];
const isReview = (row: Pick<Work, 'status'>) => reviewStatuses.includes(row.status);

function useAccount() {
  const { userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  return isAuthenticated ? userId ?? null : null;
}

function AuthenticatedInboxLink({ onClick }: { onClick?: () => void }) {
  const userId = useAccount();
  const inbox = useQuery(api.grokBot.inbox, userId ? { expectedUserId: userId } : 'skip');
  const waiting = inbox?.pending.length ?? 0;
  // Quiet when nothing needs the human; a small count when something does. Never a colour alarm.
  return inbox ? (
    <NavLink to="/inbox" onClick={onClick} aria-label={waiting ? t(`受信箱（対応待ち${waiting}件）`, `Inbox (${waiting} pending)`) : undefined}
      className={({ isActive }) => `nav-link nav-link--inbox${waiting ? ' has-waiting' : ''}${isActive ? ' active' : ''}`}>
      {t('受信箱', 'Inbox')}{waiting ? <span className="nav-count" aria-hidden>{waiting}</span> : null}
    </NavLink>
  ) : null;
}

export function TaskWorkInboxLink({ onClick }: { onClick?: () => void }) {
  return isCloudConfigured ? <AuthenticatedInboxLink onClick={onClick} /> : null;
}

export function TaskWorkInbox() {
  return isCloudConfigured ? <AuthenticatedInbox /> : <section className="task-action-page"><h1>{t('受信箱', 'Inbox')}</h1><p>{t('アカウント接続が必要です。', 'Connect your account to continue.')}</p></section>;
}

function AuthenticatedInbox() {
  const userId = useAccount();
  const inbox = useQuery(api.grokBot.inbox, userId ? { expectedUserId: userId } : 'skip');
  const [params] = useSearchParams();
  const team = params.get('view') === 'team';
  // Patrol schedules live with the Bot connection settings, not here.
  return <section className="task-work-inbox">
    <header className="inbox-header">
      <h1>{t('受信箱', 'Inbox')}</h1>
      {userId && inbox ? <p role="status" className="task-work-summary">{inbox.pending.length ? t(`対応待ち ${inbox.pending.length}件`, `${inbox.pending.length} pending`) : t('対応待ちはありません', 'All caught up')}</p> : null}
      {userId ? <nav className="inbox-view-switch" aria-label={t('受信箱の表示', 'Inbox view')}>
        <Link to="/inbox" aria-current={team ? undefined : 'page'}>{t('対応待ち', 'Pending')}</Link>
        <Link to="/inbox?view=team" aria-current={team ? 'page' : undefined}>{t('Bot社員', 'Bot team')}</Link>
      </nav> : null}
    </header>
    {!userId ? <p className="task-work-hint">{t('受信箱を見るにはサインインしてください。', 'Sign in to view your inbox.')}</p> :
      team ? <BotTeamConsole userId={userId} /> :
      inbox === undefined ? <p role="status" className="task-work-hint">{t('読み込み中…', 'Loading…')}</p> :
      inbox === null ? <p className="task-work-hint">{t('Grok Botの担当ラベルが設定されていません。', 'No labels assigned to Grok Bot.')}</p> :
      <InboxConsole inbox={inbox} userId={userId} />}
  </section>;
}

type Inbox = NonNullable<FunctionReturnType<typeof api.grokBot.inbox>>;
type Completion = Inbox['recentCompletions'][number];
/** A row with its task and label, as the inbox places it. */
type Placed = Omit<Work, 'canReply'> & { taskId: string; title: string; label: string; stalled?: boolean; openTasks?: number };

const kindName = (row: Pick<Work, 'status' | 'prUrl' | 'kind'>) =>
  isReview(row) ? row.prUrl ? t('プルリクエストの確認', 'Review pull request') : t('完了の確認', 'Confirm completion') : row.kind === 'challenge' ? t('反論・検証', 'Critique and verify') : t('判断依頼', 'Decision needed');
const artifactNames: Record<NonNullable<Work['artifactKind']>, string> = { mock: t('モック', 'Prototype'), analysis: t('分析', 'Analysis'), counterargument: t('反論', 'Critique'), pr: 'PR' };
const ArtifactBadge = ({ kind }: { kind?: Work['artifactKind'] }) => kind ? <span className="task-work-badge">{artifactNames[kind]}</span> : null;
const headlineOf = (row: Pick<Work, 'headline' | 'text'>) => row.headline ?? row.text.split('\n')[0];
/** A second press sooner than this is a stray double press, never a confirmation. */
const strayPressMs = 400;

/** A key meant for the inbox: no modifier, no text field focused, and focus on the page or inside the inbox. */
function inboxKey(event: KeyboardEvent, root: HTMLElement | null) {
  if (!root || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return null;
  const active = document.activeElement;
  if (active && active !== document.body && !root.contains(active)) return null;
  if (active instanceof HTMLElement && (active.isContentEditable || active.matches('input, textarea, select'))) return null;
  return event.key.length === 1 ? event.key.toLowerCase() : event.key;
}

function patrolTime(at: number, now: number) {
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at);
  return new Date(at).toDateString() === new Date(now).toDateString() ? time
    : `${new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' }).format(at)} ${time}`;
}

/**
 * One console: the queue on the left in bottleneck order, the selected card on the right. On a phone the queue and
 * the card take turns. Skips and the unblocked tally belong to this visit only.
 */
function InboxConsole({ inbox, userId }: { inbox: Inbox; userId: string }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  /** The item to focus once it is on screen ('' for the empty state); null when focus should stay put. */
  const focusTarget = useRef<string | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [resolved, setResolved] = useState<ReadonlyMap<string, number>>(new Map());
  const [legend, setLegend] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [notice, setNotice] = useState('');
  const [rejectedCount, setRejectedCount] = useState(0);
  const [panel, setPanel] = useState<'rejections' | 'norms' | 'completions' | null>(null);
  const pending =[...inbox.pending.filter(row => !skipped.includes(row.id)),
    ...skipped.map(id => inbox.pending.find(row => row.id === id)).filter(row => row !== undefined)];
  const itemId = params.get('item');
  const selectedPending = pending.find(row => row.id === itemId);
  const proposal = inbox.proposals.find(row => row.id === itemId);
  const answered = inbox.answered.find(row => row.id === itemId);
  const explicit = !!(selectedPending || proposal || answered);
  const current = explicit ? selectedPending : pending[0];
  const currentId = explicit ? itemId : current?.id ?? null;
  const [showAwaiting, setShowAwaiting] = useState(!!answered);
  const queue: string[] = [...pending.map(row => row.id), ...inbox.proposals.map(row => row.id)];
  const unblocked = [...resolved].filter(([taskId]) => !inbox.pending.some(row => row.taskId === taskId)).reduce((sum, [, count]) => sum + count, 0);

  function select(id: string | null, push = false) {
    const next = new URLSearchParams(params);
    if (id) next.set('item', id);
    else next.delete('item');
    setNotice('');
    setParams(next, { replace: !push, state: push ? { fromQueue: true } : location.state });
  }

  function move(delta: number) {
    if (!queue.length) return;
    const index = currentId ? queue.indexOf(currentId) : -1;
    const next = queue[Math.min(queue.length - 1, Math.max(0, index + delta))];
    if (next && next !== currentId) {
      focusTarget.current = next;
      select(next);
    }
  }

  /** After an answer, approval or skip: the next item in the same section opens and keeps the keyboard. */
  function advance(id: string, section: { id: string; title: string }[], prefix = '') {
    const rest = section.filter(other => other.id !== id);
    const next = rest[section.findIndex(other => other.id === id)] ?? rest[0];
    // Past the last proposal, the pane falls back to the first waiting item, if any.
    const fallback = next ? undefined : pending.find(row => row.id !== id && section.every(other => other.id !== row.id));
    const title = next?.title ?? (fallback && headlineOf(fallback));
    focusTarget.current = next?.id ?? fallback?.id ?? '';
    setAnnouncement(t(`${prefix}${title ? `次の対応: ${title}` : '対応待ちはありません'}`, `${prefix}${title ? `Next up: ${title}` : 'All caught up'}`));
    select(next?.id ?? null);
  }

  const waitingSection = () => pending.map(row => ({ id: row.id, title: headlineOf(row) }));
  const resolvePending = (row: Placed) => {
    setResolved(previous => new Map(previous).set(row.taskId, Math.max(previous.get(row.taskId) ?? 0, row.openTasks ?? 1)));
    advance(row.id, waitingSection());
  };
  const resolveProposal = (id: string, prefix = '') => advance(id, inbox.proposals.map(row => ({ id: row.id, title: proposalSubject(row) ?? t('提案', 'Suggestion') })), prefix);
  // A rejection with a reason is an outcome of its own, never counted as unblocked.
  const rejectPending = (row: Placed) => {
    setRejectedCount(count => count + 1);
    advance(row.id, waitingSection(), t('納得してボツにしました。', 'Dismissed. '));
  };
  const rejectProposal = (id: string) => {
    setRejectedCount(count => count + 1);
    resolveProposal(id, t('納得してボツにしました。', 'Dismissed.'));
  };
  const activeNorms = inbox.norms?.filter(norm => norm.active).length ?? 0;
  const completions = inbox.recentCompletions ?? [];
  const togglePanel = (name: 'rejections' | 'norms' | 'completions') => setPanel(open => open === name ? null : name);

  // Once the item moved to is on screen, the keyboard stays in the console.
  useEffect(() => {
    const node = paneRef.current?.querySelector<HTMLElement>('[data-pane-focus]');
    if (focusTarget.current === null || node?.dataset.item !== focusTarget.current) return;
    focusTarget.current = null;
    node.focus();
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = inboxKey(event, rootRef.current);
      if (key === null || !rootRef.current?.offsetParent) return;
      if (key === 'j' || key === 'ArrowDown') move(1);
      else if (key === 'k' || key === 'ArrowUp') move(-1);
      else if (key === 's' && current && pending.length > 1) {
        setSkipped(previous => [...previous.filter(id => id !== current.id), current.id]);
        advance(current.id, waitingSection(), t('後回しにしました。', 'Deferred. '));
      } else if (key === '?') setLegend(open => !open);
      else if (key === 'Escape' && legend) setLegend(false);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const back = () => {
    if ((location.state as { fromQueue?: boolean } | null)?.fromQueue) navigate(-1);
    else select(null);
  };

  return <div ref={rootRef} className={`inbox-console${explicit ? ' is-detail' : ''}${pending.length ? '' : ' is-empty'}`}>
    <section className="inbox-queue" aria-label={t('対応の一覧', 'Pending items')}>
      {pending.length ? <section aria-labelledby="inbox-waiting">
        <h2 className="inbox-queue-heading" id="inbox-waiting">{t('対応待ち', 'Pending')} <span className="task-work-count">{pending.length}</span></h2>
        <ul className="inbox-queue-list">{pending.map(row => <li key={row.id}>
          <button type="button" className="inbox-row" aria-current={row.id === currentId ? 'true' : undefined} onClick={() => select(row.id, true)}>
            <span className="inbox-row-meta">{row.label} · {kindName(row)}{row.artifactKind ? ` · ${artifactNames[row.artifactKind]}` : ''}{row.openTasks ? t(` · ${row.openTasks}件停止`, ` · ${row.openTasks} paused`) : ''}
              {row.irreversible ? <span className="inbox-row-mark">{t('不可逆', 'Irreversible')}</span> : null}</span>
            <span className="inbox-row-title">{headlineOf(row)}</span>
          </button>
        </li>)}</ul>
      </section> : null}
      {inbox.proposals.length ? <section aria-labelledby="inbox-proposals" className="inbox-queue-proposals">
        <h2 className="inbox-queue-heading" id="inbox-proposals">{t('提案', 'Suggestion')} <span className="task-work-hint">{t('手が空いたときに', 'When you have time')}</span></h2>
        <ul className="inbox-queue-list">{inbox.proposals.map(row => <li key={row.id}>
          <button type="button" className="inbox-row" aria-current={row.id === currentId ? 'true' : undefined} onClick={() => select(row.id, true)}>
            <span className="inbox-row-meta">{row.vp ? 'VP' : row.proposer} · {t(proposalKinds[row.kind] + 'の提案', `Suggestion · ${proposalKinds[row.kind]}`)}</span>
            <span className="inbox-row-title">{proposalSubject(row) ?? t('見つからないタスク', 'Missing task')}</span>
          </button>
        </li>)}</ul>
      </section> : null}
      <div className="inbox-status">
        <p>{inbox.answered.length
          ? <button type="button" className="inbox-status-toggle" aria-expanded={showAwaiting} onClick={() => setShowAwaiting(open => !open)}>
            {t('Botの反映待ち', 'Awaiting bot update')} {inbox.answered.length}</button>
          : <span>{t('Botの反映待ち 0', 'Awaiting bot update · 0')}</span>}
          <span aria-hidden> · </span><span>{t('次の巡回', 'Next check')} {inbox.nextPatrolAt ? <><PatrolTime at={inbox.nextPatrolAt} />{inbox.nextPatrol ? `（${inbox.nextPatrol.label}）` : null}</> : t('未設定', 'Not set')}</span></p>
        {completions.length ? <p><button type="button" className="inbox-status-toggle" aria-expanded={panel === 'completions'}
          onClick={() => togglePanel('completions')}>{t('最近の成果', 'Recent results')} {completions.length}</button></p> : null}
        {panel === 'completions' && completions.length ? <CompletionList rows={completions} /> : null}
        {showAwaiting && inbox.answered.length ? <ul className="inbox-queue-list">{inbox.answered.map(row => <li key={row.id}>
          <button type="button" className="inbox-row is-quiet" aria-current={row.id === currentId ? 'true' : undefined} onClick={() => select(row.id, true)}>
            <span className="inbox-row-meta">{row.label} · {statusText(row, true)}</span>
            <span className="inbox-row-title">{headlineOf(row)}</span>
          </button>
        </li>)}</ul> : null}
        {inbox.rejections?.length || inbox.norms ? <p>
          {inbox.rejections?.length ? <button type="button" className="inbox-status-toggle" aria-expanded={panel === 'rejections'}
            onClick={() => togglePanel('rejections')}>{t('ボツと学び', 'Dismissals and lessons')} {inbox.rejections.length}</button> : null}
          {inbox.rejections?.length && inbox.norms ? <span aria-hidden> · </span> : null}
          {inbox.norms ? <button type="button" className="inbox-status-toggle" aria-expanded={panel === 'norms'}
            onClick={() => togglePanel('norms')}>{t('規範', 'Guidelines')} {activeNorms}</button> : null}
        </p> : null}
        {panel === 'rejections' && inbox.rejections?.length ? <ul className="inbox-rejections">{inbox.rejections.map(row => <li key={row.id}>
          <span className="inbox-row-meta">{row.labelName ?? t('未仕分け', 'Unsorted')} · <PatrolTime at={row.rejectedAt} /></span>
          <span className="inbox-rejection-title">{row.taskTitle}</span>
          <p className="inbox-rejection-reason">{row.reason}</p>
          {row.spawnedTaskId && row.spawnedTitle ? <Link to={`/?task=${encodeURIComponent(row.spawnedTaskId)}`}>{t('次の一手:', 'Next step:')} {row.spawnedTitle}</Link> : null}
        </li>)}</ul> : null}
        {panel === 'norms' && inbox.norms ? <div className="inbox-norms"><NormsManager norms={inbox.norms} userId={userId} /></div> : null}
      </div>
      {pending.length ? <WorkMetrics metrics={inbox.metrics} /> : null}
      <p className="inbox-keys-hint"><kbd>J</kbd><kbd>K</kbd> {t('移動 ·', 'Navigate ·')} <kbd>S</kbd> {t('後回し ·', 'Defer ·')} <kbd>X</kbd> {t('ボツ ·', 'Dismiss ·')} <kbd>?</kbd> {t('キー一覧', 'Shortcuts')}</p>
    </section>
    <div className="inbox-pane" ref={paneRef}>
      <button type="button" className="inbox-back" onClick={back}><ChevronLeft size={16} aria-hidden />{t('一覧に戻る', 'Back to list')}</button>
      {notice ? <p role="status" className="task-work-hint inbox-notice">{notice}</p> : null}
      {current ? <WorkCard key={current.id} row={current} botMode={current.botMode} userId={userId} canReply keyRoot={rootRef} onResolved={() => resolvePending(current)}
        onRejected={() => rejectPending(current)} />
        : proposal ? <article key={proposal.id} className="work-card is-proposal" tabIndex={-1} data-pane-focus data-item={proposal.id} aria-label={t(`${proposalKinds[proposal.kind]}の提案`, `Suggestion · ${proposalKinds[proposal.kind]}`)}>
          <ProposalItem row={proposal} userId={userId} keyRoot={rootRef} onChanged={setNotice} onResolved={() => resolveProposal(proposal.id)}
            onRejected={() => rejectProposal(proposal.id)} />
        </article>
        : answered ? <WorkCard key={answered.id} row={answered} userId={userId} canReply />
        : <div className="inbox-empty">
          <h2 tabIndex={-1} data-pane-focus data-item="">{t('対応待ちはありません', 'All caught up')}</h2>
          {unblocked || rejectedCount ? <p>{t('この間に', 'Meanwhile, ')}{unblocked ? t(`${unblocked}件が動き出${rejectedCount ? 'し、' : 'しました。'}`, `${unblocked} ${unblocked === 1 ? 'item' : 'items'} moved forward${rejectedCount ? ' and ' : '.'}`) : ''}
            {rejectedCount ? t(`${rejectedCount}件を納得して手放しました。`, `you dismissed ${rejectedCount} ${rejectedCount === 1 ? 'item' : 'items'}.`) : ''}</p>
            : <p className="task-work-hint">{t('Botが判断や確認を求めると、ここに届きます。', 'Requests for decisions and reviews appear here.')}</p>}
          {completions.length ? <section className="inbox-completions" aria-labelledby="inbox-completions-title">
            <h3 id="inbox-completions-title">{t('最近の成果', 'Recent results')}</h3>
            <CompletionList rows={completions} />
          </section> : null}
          <WorkMetrics metrics={inbox.metrics} />
        </div>}
    </div>
    {legend ? <KeyLegend onClose={() => setLegend(false)} /> : null}
    <p className="task-work-live" aria-live="polite">{announcement}</p>
  </div>;
}

/** What the Bots finished over the last 72 hours: the morning briefing. */
function CompletionList({ rows }: { rows: Completion[] }) {
  return <ul className="inbox-completions-list">{rows.map(row => <li key={row.id}>
    <span className="inbox-row-meta">{row.label ?? t('未仕分け', 'Unsorted')} · <PatrolTime at={row.completedAt} /></span>
    <Link className="inbox-completion-title" to={`/?task=${encodeURIComponent(row.taskId)}`}>{row.title}</Link>
    {row.headline || row.summary ? <p className="inbox-completion-summary">{row.headline ?? row.summary}</p> : null}
    {row.prUrl ? <PullRequest url={row.prUrl} sha={row.prHeadSha ?? undefined} /> : null}
    <WorkLinks links={row.links.filter(link => link !== row.prUrl)} />
  </li>)}</ul>;
}

function PatrolTime({ at }: { at: number }) {
  const [now] = useState(Date.now);
  return <time dateTime={new Date(at).toISOString()}>{patrolTime(at, now)}</time>;
}

function KeyLegend({ onClose }: { onClose: () => void }) {
  const keys: [string, string][] = [['1–4', t('選択肢を選ぶ', 'Choose an option')], ['Enter', t('確定（取り消せない選択は2回）', 'Confirm (twice for irreversible choices)')], ['J / ↓', t('次へ', 'Next')], ['K / ↑', t('前へ', 'Previous')],
    ['S', t('このセッションの最後に回す', 'Move to the end of this session')], ['A', t('確認依頼を承認', 'Approve review')], ['R', t('差し戻しの理由を書く', 'Explain why you’re sending this back')], ['X', t('納得してボツにする', 'Dismiss')], ['?', t('この一覧', 'Show shortcuts')]];
  return <section className="inbox-legend" aria-labelledby="inbox-legend-title">
    <h2 id="inbox-legend-title">{t('キー操作', 'Keyboard shortcuts')}</h2>
    <dl>{keys.map(([key, action]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{action}</dd></div>)}</dl>
    <button type="button" className="ghost-btn" onClick={onClose}>{t('閉じる', 'Close')}</button>
  </section>;
}

/** Quiet outcome figures for the last 7 days. Not a score: no colours, no streaks. */
function WorkMetrics({ metrics }: { metrics: Metrics }) {
  const none = '—';
  return <section className="task-work-metrics" aria-labelledby="task-work-metrics">
    <h2 className="task-work-heading" id="task-work-metrics">{t('直近7日', 'Last 7 days')}</h2>
    <dl>
      <div><dt>{t('前に進んだ件数', 'Moved forward')}</dt><dd>{metrics.forwardWeek ? <>{metrics.forwardWeek}{t('件', '')}
        <span className="task-work-count"> {t('今日', 'Today')} {metrics.forwardToday}{t('件', '')}</span></> : none}</dd></div>
      <div><dt>{t('納得して手放した件数', 'Dismissed')}</dt><dd>{metrics.rejectedWeek ? <>{metrics.rejectedWeek}{t('件', '')}
        <span className="task-work-count"> {t('今日', 'Today')} {metrics.rejectedToday}{t('件', '')}{metrics.spawnedWeek ? t(` · 次の一手 ${metrics.spawnedWeek}件`, ` · ${metrics.spawnedWeek} next steps`) : ''}</span></> : none}</dd></div>
      <div><dt>{t('差し戻し率', 'Return rate')}</dt><dd>{metrics.returnRate === null ? none : <>{Math.round(metrics.returnRate * 100)}%
        <span className="task-work-count"> {metrics.returned}/{metrics.reviewed}{t('件', '')}</span></>}</dd></div>
      <div><dt>{t('回答までの時間（中央値）', 'Median response time')}</dt><dd>{metrics.medianAnswerMs === null ? none : formatDuration(metrics.medianAnswerMs)}</dd></div>
    </dl>
  </section>;
}

const proposalKinds: Record<Proposal['kind'], string> = { delete: t('削除', 'Delete'), defer: t('延期', 'Defer'), move: t('仕分け', 'Move'), new_task: t('新しいタスク', 'New task') };
const formatDay = (day: string) => day.replaceAll('-', '/');
const proposalSubject = (row: Proposal) => row.kind === 'new_task' ? row.title : row.taskTitle;

function proposalEffect(row: Proposal) {
  switch (row.kind) {
    case 'delete': return row.count && row.count > 1 ? t(`サブタスクを含む${row.count}件を削除`, `Delete ${row.count} items including subtasks`) : t('削除', 'Delete');
    case 'defer': return t(`${formatDay(row.until ?? '')}まで延期（それまでBotの一覧に出ません）`, `Defer until ${formatDay(row.until ?? '')} (hidden from the bot until then)`);
    case 'move': return t(`「${row.labelName ?? '見つからないラベル'}」へ移動`, `Move to “${row.labelName ?? 'Missing label'}”`);
    case 'new_task': return row.labelId ? t(`「${row.labelName ?? '見つからないラベル'}」に追加`, `Add to “${row.labelName ?? 'Missing label'}”`) : t('未仕分けに追加', 'Add to Unsorted');
  }
}

/** A Bot idea. Quieter than decisions: it never blocks a Bot and only changes anything once adopted. */
function ProposalItem({ row, userId, keyRoot, onChanged, onResolved, onRejected }: {
  row: Proposal; userId: string; keyRoot?: RefObject<HTMLElement | null>; onChanged: (notice: string) => void; onResolved: () => void; onRejected: () => void;
}) {
  const adopt = useMutation(api.grokBot.adoptProposal);
  const dismiss = useMutation(api.grokBot.dismissProposal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const subject = proposalSubject(row);
  const rejectable = !!row.taskId;
  useEffect(() => {
    if (!keyRoot || !rejectable) return;
    const onKey = (event: KeyboardEvent) => {
      if (inboxKey(event, keyRoot.current) !== 'x' || busy) return;
      event.preventDefault();
      setRejecting(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await action();
      onResolved();
      if (result && typeof result === 'object' && 'status' in result && result.status === 'changed') {
        onChanged(t(`「${subject ?? 'タスク'}」は提案のあとに変わったため、${proposalKinds[row.kind]}しませんでした。`, `“${subject ?? 'Task'}” changed after the suggestion. Action skipped (${proposalKinds[row.kind]}).`));
      }
    } catch (error) {
      const data = (error as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : t('送信できませんでした。もう一度お試しください。', 'Couldn’t send. Try again.'));
    } finally {
      setBusy(false);
    }
  }
  const args = { id: row.id, expectedUserId: userId };
  return <>
    <p className="work-card-meta">{row.vp ? 'VP' : t(`${row.proposer}のBot`, `${row.proposer}’s bot`)} · {proposalKinds[row.kind]}{t('の提案 · 採用するまで何も変わりません', ' · No changes until you accept')}</p>
    <h3 className="work-card-headline">{row.kind === 'new_task' ? row.title : row.taskId && subject !== undefined
      ? <Link to={`/?task=${encodeURIComponent(row.taskId)}`}>{subject}</Link> : t('見つからないタスク', 'Missing task')}</h3>
    <p className="task-work-effect">{proposalEffect(row)}</p>
    {row.note ? <p className="task-work-text task-work-note">{row.note}</p> : null}
    <p className="work-card-context">{row.reason}</p>
    <div className="work-card-actions">
      <button type="button" className={`ghost-btn${row.kind === 'delete' ? ' is-danger' : ''}`} disabled={busy} onClick={() => { void run(() => adopt(args)); }}>
        {row.kind === 'delete' ? t('採用して削除', 'Accept and delete') : t('採用', 'Accept')}</button>
      <button type="button" className="ghost-btn" disabled={busy} onClick={() => { void run(() => dismiss(args)); }}>{t('見送り', 'Skip')}</button>
    </div>
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
    {rejectable ? rejecting
      ? <RejectForm target={{ proposalId: row.id }} userId={userId} onRejected={onRejected} onCancel={() => setRejecting(false)} />
      : <RejectToggle keys={!!keyRoot} disabled={busy} onClick={() => setRejecting(true)} /> : null}
  </>;
}

function RejectToggle({ keys, disabled, onClick }: { keys: boolean; disabled: boolean; onClick: () => void }) {
  return <div className="work-card-actions work-card-reject-toggle">
    <button type="button" className="ghost-btn" disabled={disabled} onClick={onClick}>{keys ? <kbd aria-hidden>X</kbd> : null}{t('納得してボツにする', 'Dismiss')}</button>
  </div>;
}

/**
 * Killing a task on purpose, with the reason kept as learning. The task is removed; the reason, an optional next step
 * and an optional standing norm stay behind.
 */
function RejectForm({ target, userId, onRejected, onCancel }: {
  target: { workId: Work['id'] } | { proposalId: Proposal['id'] }; userId: string; onRejected?: () => void; onCancel: () => void;
}) {
  const reject = useMutation(api.grokBot.rejectTaskWithLearning);
  const id = useId();
  const [reason, setReason] = useState('');
  const [spawnTitle, setSpawnTitle] = useState('');
  const [alsoCreateNorm, setAlsoCreateNorm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !reason.trim()) return;
    setBusy(true);
    setError('');
    try {
      await reject({ expectedUserId: userId, ...target, reason, spawnTitle: spawnTitle.trim() || undefined, alsoCreateNorm });
      onRejected?.();
    } catch (error) {
      const data = (error as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : t('ボツにできませんでした。もう一度お試しください。', 'Couldn’t dismiss. Try again.'));
      setBusy(false);
    }
  }

  return <form className="work-card-reject" onSubmit={event => { void submit(event); }}
    onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onCancel(); } }}>
    <p className="task-work-hint">{t('ボツにするとタスクは削除され、理由は「ボツと学び」に残ります。', 'Dismissing deletes this task and saves your reason in Dismissals and lessons.')}</p>
    <label htmlFor={`${id}-reason`}>{t('なぜやらないと決めたか・分かったこと', 'Why you decided against it and what you learned')}</label>
    <textarea id={`${id}-reason`} rows={3} className="inspector-note" value={reason} maxLength={2000} autoFocus required
      onChange={event => setReason(event.target.value)} />
    <label htmlFor={`${id}-spawn`}>{t('この対話から生まれた次の一手（任意）', 'Next step from this conversation (optional)')}</label>
    <input id={`${id}-spawn`} className="inspector-input" value={spawnTitle} maxLength={500} onChange={event => setSpawnTitle(event.target.value)} />
    <label className="work-card-reject-norm">
      <input type="checkbox" checked={alsoCreateNorm} onChange={event => setAlsoCreateNorm(event.target.checked)} /> {t('この判断基準を規範にも残す', 'Save this decision as a guideline')}
    </label>
    <div className="work-card-actions">
      <button type="submit" className="ghost-btn is-primary" disabled={busy || !reason.trim()}>{t('ボツにして学びを残す', 'Dismiss and save lesson')}</button>
      <button type="button" className="ghost-btn" disabled={busy} onClick={onCancel}>{t('やめる', 'Cancel')}</button>
    </div>
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </form>;
}

/** The main Bot's daily patrol, shown with the other Bot connection settings. Renders nothing without a main Bot. */
export function MainBotPatrolSettings() {
  return isCloudConfigured ? <AuthenticatedMainBotPatrol /> : null;
}

/** Remount the form whenever the saved schedule changes, so it always starts from what is stored. */
const scheduleKey = (schedule: Schedule) => JSON.stringify([schedule.enabled, schedule.time, schedule.times]);

function AuthenticatedMainBotPatrol() {
  const userId = useAccount();
  const schedule = useQuery(api.grokBot.schedule, userId ? { expectedUserId: userId } : 'skip');
  return userId && schedule ? <section className="settings-section" aria-labelledby="settings-main-patrol-title">
    <h3 id="settings-main-patrol-title">{t('メインBotの巡回', 'Main bot checks')}</h3>
    <div className="settings-group settings-block">
      <PatrolSettings key={`${userId}:${scheduleKey(schedule)}`} schedule={schedule} userId={userId} heading={false} />
    </div>
  </section> : null;
}

export function LabelPatrolSettings({ labelId, vp, userId, connected }: { labelId?: string; vp?: boolean; userId: string; connected?: boolean }) {
  const target = vp ? { vp: true as const } : { labelId };
  const schedule = useQuery(api.grokBot.schedule, { expectedUserId: userId, ...target });
  return schedule ? <PatrolSettings key={scheduleKey(schedule)} schedule={schedule} userId={userId} target={target} connected={connected} /> : null;
}

/** Each Bot clocks in at one to six times a day, like a person's working rhythm. The first time is the main one. */
function PatrolSettings({ schedule, userId, target, connected, heading = true }: {
  schedule: Schedule; userId: string; target?: { labelId?: string; vp?: true }; connected?: boolean; heading?: boolean;
}) {
  const save = useMutation(api.grokBot.saveSchedule);
  const patrolNow = useMutation(api.grokBot.patrolNow);
  const saved = { enabled: schedule.enabled, times: schedule.times.length ? schedule.times : [schedule.time] };
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const { times } = draft;
  const setTimes = (next: string[]) => setDraft(previous => ({ ...previous, times: next }));

  async function attempt(action: () => Promise<unknown>, fallback: string, done?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      if (done) setNotice(done);
    } catch (error) {
      const data = (error as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : fallback);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!changed) return;
    // A single time saves exactly as the original daily patrol did.
    const many = times.length > 1 ? { times } : {};
    void attempt(() => save({ expectedUserId: userId, enabled: draft.enabled, time: [...times].sort()[0], ...target, ...many }), t('巡回時刻を保存できませんでした。', 'Couldn’t save check times.'));
  }

  const lastStatus = schedule.lastStatus === 'accepted' ? t('Grok Botが受付', 'Grok Bot accepted') : schedule.lastStatus === 'failed' ? t('呼び出しに失敗', 'Check failed') : t('呼び出し中', 'Requesting check');
  const timeZone = schedule.timeZone ?? undefined;
  return <section className={`task-work-patrol${heading ? '' : ' is-embedded'}`}>
    {heading ? <h2>{t('Grok Botの巡回', 'Grok Bot checks')}</h2> : null}
    <form onSubmit={submit}>
      <label><input type="checkbox" checked={draft.enabled} onChange={event => setDraft(previous => ({ ...previous, enabled: event.target.checked }))} /> {t('毎日巡回する', 'Check daily')}</label>
      <span className="patrol-times">
        {times.map((time, index) => <span className="patrol-time" key={index}>
          {index === 0 ? <label> {t('巡回時刻', 'Check times')} <input type="time" className="inspector-input" value={time} required
            onChange={event => setTimes(times.map((other, at) => at === index ? event.target.value : other))} /></label>
            : <>
              <input type="time" className="inspector-input" aria-label={t(`出勤時刻 ${index + 1}`, `Check time ${index + 1}`)} value={time} required
                onChange={event => setTimes(times.map((other, at) => at === index ? event.target.value : other))} />
              <button type="button" className="ghost-btn" aria-label={t(`出勤時刻 ${index + 1} を削除`, `Remove check time ${index + 1}`)} onClick={() => setTimes(times.filter((_, at) => at !== index))}>×</button>
            </>}
        </span>)}
        {times.length < maxClockIns ? <button type="button" className="ghost-btn" onClick={() => setTimes([...times, times.at(-1) ?? '06:00'])}>{t('+ 出勤時刻を追加', '+ Add check time')}</button> : null}
      </span>
      <button type="submit" className="ghost-btn" disabled={busy || !changed}>{busy ? t('保存中…', 'Saving…') : t('保存', 'Save')}</button>
      {target && connected ? <button type="button" className="ghost-btn" disabled={busy}
        onClick={() => { void attempt(() => patrolNow({ expectedUserId: userId, ...target }), t('呼び出せませんでした。', 'Couldn’t request a check.'), t('巡回を依頼しました。', 'Check requested.')); }}>{t('今すぐ巡回させる', 'Check now')}</button> : null}
    </form>
    <p className="task-work-hint">{schedule.timeZone ? t(`タイムゾーン ${schedule.timeZone}`, `Time zone · ${schedule.timeZone}`) : t('先に 設定 › 一般 でタイムゾーンを保存してください。', 'Save a time zone in Settings › General first.')}</p>
    {schedule.lastRunAt ? <p role="status" className="task-work-hint">{t('前回', 'Last check')} {formatTime(schedule.lastRunAt, timeZone)} · {lastStatus}</p> : null}
    {notice ? <p role="status" className="task-work-hint">{notice}</p> : null}
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </section>;
}

/** Standing rules every Bot reads before it proposes or acts. */
export function NormsSettings() {
  return isCloudConfigured ? <AuthenticatedNorms /> : null;
}

function AuthenticatedNorms() {
  const userId = useAccount();
  const norms = useQuery(api.grokBot.norms, userId ? { expectedUserId: userId } : 'skip');
  if (!userId || norms === undefined) return <p className="settings-muted">{t('読み込み中…', 'Loading…')}</p>;
  return <NormsManager norms={norms ?? []} userId={userId} />;
}

const normKinds: Record<Norm['kind'], string> = { rule: t('判断基準', 'Decision criteria'), kill_criterion: t('ボツ基準', 'Dismissal criteria'), autonomy: t('自律範囲', 'Autonomy') };

function NormsManager({ norms, userId }: { norms: Norm[]; userId: string }) {
  const add = useMutation(api.grokBot.addNorm);
  const toggle = useMutation(api.grokBot.toggleNorm);
  const remove = useMutation(api.grokBot.deleteNorm);
  const id = useId();
  const [text, setText] = useState('');
  const [kind, setKind] = useState<Norm['kind']>('rule');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<unknown>, done?: () => void) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      done?.();
    } catch (error) {
      const data = (error as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : t('規範を保存できませんでした。', 'Couldn’t save guidelines.'));
    } finally {
      setBusy(false);
    }
  }

  return <div className="norms-manager">
    <p className="settings-muted">{t('Botが提案や実行の前に必ず読む、あなたの判断基準です。', 'Your bot reads these guidelines before suggesting or doing any work.')}</p>
    <form className="norms-add" onSubmit={event => {
      event.preventDefault();
      if (text.trim()) void run(() => add({ expectedUserId: userId, text, kind }), () => setText(''));
    }}>
      <label htmlFor={`${id}-text`}>{t('新しい規範', 'New guideline')}</label>
      <input id={`${id}-text`} className="inspector-input" value={text} maxLength={300} placeholder={t('例: 売上に直結しない改修は今月やらない', 'Example: Skip changes that don’t directly drive revenue this month')}
        onChange={event => setText(event.target.value)} />
      <select className="inspector-input" aria-label={t('規範の種類', 'Guideline type')} value={kind} onChange={event => setKind(event.target.value as Norm['kind'])}>
        {Object.entries(normKinds).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
      <button type="submit" className="ghost-btn" disabled={busy || !text.trim()}>{t('追加', 'Add')}</button>
    </form>
    {norms.length ? <ul className="norms-list">{norms.map(norm => <li key={norm.id} className={norm.active ? undefined : 'is-inactive'}>
      <span className="norms-meta">
        <span className="task-work-badge">{normKinds[norm.kind]}</span>
        <span className="task-work-badge">{norm.labelId ? norm.labelName ?? t('ラベル', 'Label') : t('全社共通', 'Company-wide')}</span>
      </span>
      <p className="norms-text">{norm.text}</p>
      <span className="norms-actions">
        <label><input type="checkbox" checked={norm.active} disabled={busy} aria-label={t(`有効: ${norm.text}`, `Enabled: ${norm.text}`)}
          onChange={event => { void run(() => toggle({ expectedUserId: userId, id: norm.id, active: event.target.checked })); }} /> {t('有効', 'Enabled')}</label>
        <button type="button" className="ghost-btn" disabled={busy} aria-label={t(`削除: ${norm.text}`, `Delete: ${norm.text}`)}
          onClick={() => { void run(() => remove({ expectedUserId: userId, id: norm.id })); }}>{t('削除', 'Delete')}</button>
      </span>
    </li>)}</ul> : <p className="settings-muted">{t('まだ規範はありません。ボツにした理由から残すこともできます。', 'No guidelines yet. You can also save a reason for dismissing a task.')}</p>}
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </div>;
}

export function TaskWorkSection({ taskId }: { taskId: string }) {
  return isCloudConfigured ? <AuthenticatedTaskWork key={taskId} taskId={taskId} /> : null;
}

function AuthenticatedTaskWork({ taskId }: { taskId: string }) {
  const userId = useAccount();
  const data = useQuery(api.grokBot.taskHistory, userId ? { taskId, expectedUserId: userId } : 'skip');
  if (!userId || !data) return null;
  const { rows, canReply, mayExecute, reviewRequired, botMode, deferredUntil } = data;
  const decisions = rows.filter(row => row.status === 'waiting' || row.status === 'answered' || row.status === 'applied' || isReview(row));
  const results = rows.filter(row => row.status === 'progress' || row.status === 'complete');
  return <>
    {deferredUntil ? <TaskDeferral taskId={taskId} userId={userId} until={deferredUntil} /> : null}
    {canReply ? <TaskDelegation key={userId} taskId={taskId} userId={userId} role={botMode ?? (mayExecute ? reviewRequired ? 'checked' : 'execute' : 'review')} /> : null}
    {decisions.length ? <section className="inspector-section">
      <h3 className="inspector-label">{t('Botとのやりとり', 'Bot conversation')}</h3>
      <ul className="task-work-list">{decisions.map(row => <li key={row.id}>
        <WorkCard key={userId} row={row} botMode={botMode} userId={userId} canReply={canReply && row.canReply} />
      </li>)}</ul>
    </section> : null}
    {results.length ? <section className="inspector-section">
      <h3 className="inspector-label">{t('Botの作業報告', 'Bot updates')}</h3>
      <ul className="task-work-list">{results.map(row => <li className="task-work-card" key={row.id}>
        <span className="task-work-status">{row.status === 'complete' ? t('完了報告', 'Completion report') : t('途中経過', 'Progress')} · {formatTime(row.createdAt)}</span>
        <p className="task-work-text">{row.text}</p>
        <WorkLinks links={row.links} />
      </li>)}</ul>
    </section> : null}
  </>;
}

function TaskDeferral({ taskId, userId, until }: { taskId: string; userId: string; until: string }) {
  const cancel = useMutation(api.grokBot.cancelDeferral);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div className="inspector-prop task-work-deferral">
    <p><span className="task-work-badge">{t('延期', 'Deferred')}</span> {t(`${formatDay(until)}まで。それまでGrok Botの一覧に出ません。`, `until ${formatDay(until)}. Hidden from Grok Bot until then.`)}</p>
    <button type="button" className="ghost-btn" disabled={busy} onClick={() => {
      setBusy(true);
      setError('');
      cancel({ expectedUserId: userId, taskId }).catch(() => {
        setError(t('延期を取り消せませんでした。もう一度お試しください。', 'Couldn’t undo deferral. Try again.'));
        setBusy(false);
      });
    }}>{t('延期を取り消す', 'Undo deferral')}</button>
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </div>;
}

/** With name, a compact select for a task list (Bot社員); otherwise the labelled field of the task detail. */
function TaskDelegation({ taskId, userId, role, name, inherited }: { taskId: string; userId: string; role: Role; name?: string; inherited?: boolean }) {
  const setDelegation = useMutation(api.grokBot.setDelegation);
  const inputId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function change(next: Role) {
    setBusy(true);
    setError('');
    try {
      await setDelegation({ expectedUserId: userId, taskId, mode: next, execute: next === 'execute' || next === 'checked',
        ...(next === 'checked' ? { reviewCompletion: true } : {}) });
    } catch (error) {
      const data = (error as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : t('Grok Botの関わり方を変更できませんでした。', 'Couldn’t change Grok Bot’s role.'));
    } finally {
      setBusy(false);
    }
  }

  return <div className={name ? 'bot-task-mode' : 'inspector-prop task-work-delegation'}>
    {name ? null : <label className="inspector-label" htmlFor={inputId}>{t('Grok Botの関わり方', 'Grok Bot’s role')}</label>}
    <select id={inputId} className="inspector-input task-work-role" value={role} disabled={busy} aria-label={name ? t(`関わり方: ${name}`, `Role: ${name}`) : undefined}
      onChange={event => { void change(event.target.value as Role); }}>{roleOptions}</select>
    {inherited ? <span className="task-work-hint">{t('既定', 'Default')}</span> : null}
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </div>;
}

/** A label Bot's default mode: every task without its own override follows it. */
export function BotDefaultModeSelect({ labelId, userId, mode, label }: { labelId: string; userId: string; mode: Role; label: string }) {
  const save = useMutation(api.grokBot.setAssignmentDefaultMode);
  const inputId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div className="bot-default-mode">
    <label className="inspector-label" htmlFor={inputId}>{label}</label>
    <select id={inputId} className="inspector-input task-work-role" value={mode} disabled={busy} onChange={event => {
      setBusy(true);
      setError('');
      save({ expectedUserId: userId, labelId, defaultMode: event.target.value as Role })
        .catch(error => setError(errorText(error, t('既定の関わり方を変更できませんでした。', 'Couldn’t change the default role.')))).finally(() => setBusy(false));
    }}>{roleOptions}</select>
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </div>;
}

/* ---------- Bot社員: each Bot employee's posture, clock-ins, goals and open work in one calm place ---------- */

function BotTeamConsole({ userId }: { userId: string }) {
  const team = useQuery(api.grokBot.team, { expectedUserId: userId });
  if (team === undefined) return <p role="status" className="task-work-hint">{t('読み込み中…', 'Loading…')}</p>;
  if (!team?.employees.length) return <p className="task-work-hint">{t('Grok Botの担当ラベルが設定されていません。ラベルのBotマークから接続できます。', 'No labels assigned to Grok Bot. Tap the bot icon on a label to connect.')}</p>;
  return <ul className="bot-team-list">{team.employees.map(employee => <li key={employee.id}>
    <BotEmployeeCard employee={employee} userId={userId} />
  </li>)}</ul>;
}

function BotEmployeeCard({ employee, userId }: { employee: Employee; userId: string }) {
  const patrolNow = useMutation(api.grokBot.patrolNow);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [failedSkin, setFailedSkin] = useState<string>();
  const { schedule, counts } = employee;
  const skin = employee.skin && employee.skin !== failedSkin ? employee.skin : undefined;
  const figures = [t(`未完了 ${counts.openTasks}件`, `${counts.openTasks} open`), counts.waiting ? t(`回答待ち ${counts.waiting}`, `${counts.waiting} awaiting answers`) : '', counts.review ? t(`確認待ち ${counts.review}`, `${counts.review} awaiting review`) : '',
    counts.completedRecent ? t(`72時間の成果 ${counts.completedRecent}件`, `${counts.completedRecent} completed in 72h`) : ''].filter(Boolean).join(' · ');
  function callNow() {
    setBusy(true);
    setError('');
    setNotice('');
    patrolNow({ expectedUserId: userId, ...(employee.vp ? { vp: true as const } : { labelId: employee.labelId }) })
      .then(() => setNotice(t('巡回を依頼しました。', 'Check requested.')), error => setError(errorText(error, t('呼び出せませんでした。', 'Couldn’t request a check.')))).finally(() => setBusy(false));
  }
  return <article className="bot-employee-card" aria-labelledby={`${id}-name`}>
    <header className="bot-employee-head">
      <img className="bot-employee-avatar" src={skin ?? grokBotMark} alt="" width={32} height={32} onError={() => setFailedSkin(employee.skin)} />
      <div className="bot-employee-title">
        <h2 id={`${id}-name`}>{employee.name}</h2>
        <p>{employee.labelName}</p>
      </div>
      <span className={`task-work-badge${employee.connected ? ' is-connected' : ''}`}>{employee.connected ? t('接続済み', 'Connected') : t('設定途中', 'Setup in progress')}</span>
      {employee.connected ? <button type="button" className="ghost-btn" disabled={busy} onClick={callNow}>{t('今すぐ巡回', 'Check now')}</button> : null}
    </header>
    <p className="bot-employee-meta">
      {schedule.enabled ? <>{t('出勤', 'Checks')} {schedule.times.join(t('・', ', '))}{schedule.nextCheckAt ? <> {t('· 次回', '· Next')} <PatrolTime at={schedule.nextCheckAt} /></> : null}</> : t('巡回は未設定', 'No checks scheduled')}
      {figures ? ` · ${figures}` : ''}
    </p>
    {notice ? <p role="status" className="task-work-hint">{notice}</p> : null}
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
    {employee.vp ? <p className="task-work-hint">{t('VPは全ラベルを見て、提案だけを行います。', 'The VP reviews every label and only makes suggestions.')}</p> : <>
      <BotDefaultModeSelect labelId={employee.labelId} userId={userId} mode={employee.defaultMode} label={t('既定の任せ方', 'Default role')} />
      <BotGoalForm employee={employee} userId={userId} />
      {employee.tasks.length ? <ul className="bot-task-list" aria-label={t(`${employee.name}の未完了タスク`, `${employee.name}’s open tasks`)}>{employee.tasks.map(task => <li key={task.id}>
        <span className="bot-task-main">
          <Link to={`/?task=${encodeURIComponent(task.id)}`} className="bot-task-title">{task.title}</Link>
          {task.waiting ? <span className="task-work-badge">{t('回答待ち', 'Awaiting answer')}</span> : null}
          {task.review ? <span className="task-work-badge">{t('確認待ち', 'Awaiting review')}</span> : null}
          {task.merging ? <span className="task-work-badge">{t('マージ待ち', 'Awaiting merge')}</span> : null}
        </span>
        <TaskDelegation taskId={task.id} userId={userId} role={task.botMode} name={task.title} inherited={task.inherited} />
      </li>)}</ul> : <p className="task-work-hint">{t('未完了のタスクはありません。', 'No open tasks.')}</p>}
      {counts.openTasks > employee.tasks.length ? <p className="task-work-hint">{t(`ほか${counts.openTasks - employee.tasks.length}件`, `${counts.openTasks - employee.tasks.length} more`)}</p> : null}
    </>}
  </article>;
}

/** 成し遂げたいことを書いたら朝にはできてる: a goal becomes a task in the Bot's label, in its default mode unless chosen. */
function BotGoalForm({ employee, userId }: { employee: Employee; userId: string }) {
  const assign = useMutation(api.grokBot.assignGoalToBot);
  const id = useId();
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<Role | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const runNow = (event.nativeEvent as SubmitEvent).submitter?.dataset.run === 'now';
    const goal = title.trim();
    if (busy || !goal) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await assign({ expectedUserId: userId, labelId: employee.labelId, title: goal, mode: mode ?? employee.defaultMode, ...(runNow ? { runNow: true } : {}) });
      setTitle('');
      setMode(null);
      setNotice(t(`「${goal}」を追加しました。${runNow ? '巡回を依頼しました。' : ''}`, `Added “${goal}”.${runNow ? ' Check requested.' : ''}`));
    } catch (error) {
      setError(errorText(error, t('追加できませんでした。', 'Couldn’t add goal.')));
    } finally {
      setBusy(false);
    }
  }
  return <form className="bot-goal-form" onSubmit={event => { void submit(event); }}>
    <label htmlFor={`${id}-goal`} className="task-work-live">{t(employee.name + 'に任せる目標', `Goal for ${employee.name}`)}</label>
    <input id={`${id}-goal`} className="inspector-input" value={title} maxLength={500} placeholder={t('成し遂げたいことを書く…', 'What do you want to achieve?')}
      onChange={event => setTitle(event.target.value)} />
    <select className="inspector-input" aria-label={t('この目標の任せ方', 'Role for this goal')} value={mode ?? employee.defaultMode} disabled={busy}
      onChange={event => setMode(event.target.value as Role)}>{roleOptions}</select>
    <button type="submit" className="ghost-btn" disabled={busy || !title.trim()}>{t('追加', 'Add')}</button>
    {employee.connected ? <button type="submit" data-run="now" className="ghost-btn is-primary" disabled={busy || !title.trim()}>{t('追加してすぐ巡回', 'Add and check now')}</button> : null}
    {notice ? <p role="status" className="task-work-hint">{notice}</p> : null}
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
  </form>;
}

const formatTime = (time: number, timeZone?: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone }).format(time);

function WorkLinks({ links }: { links?: string[] }) {
  return links?.length ? <ul className="task-work-links">{links.map(link =>
    <li key={link}><a href={link} target="_blank" rel="noopener noreferrer">{link}</a></li>
  )}</ul> : null;
}

function PullRequest({ url, sha }: { url: string; sha?: string }) {
  return <p className="task-work-pr">
    <span className="task-work-status">{t('プルリクエスト', 'Pull request')}</span>
    <a href={url} target="_blank" rel="noopener noreferrer">{pullRequest(url)?.label ?? url}</a>
    {sha ? <code title={sha}>{sha.slice(0, 7)}</code> : null}
  </p>;
}

function statusText(row: Omit<Work, 'canReply'>, canReply: boolean) {
  const wake = row.wakeStatus === 'failed' ? t('再開通知に失敗', 'Failed to notify bot to resume') : row.wakeStatus === 'accepted' ? t('反映待ち', 'Pending update') : t('通知中', 'Notifying');
  switch (row.status) {
    case 'applied': return t('反映済み', 'Updated');
    case 'approved': return t('承認済み', 'Approved');
    case 'merged': return t('承認済み・マージ済み', 'Approved · Merged');
    case 'superseded': return t('承認後に新しいコミットで再提出', 'Resubmitted with new commits after approval');
    case 'merging': return canReply ? t(`承認済み・Botのマージ待ち${row.wakeStatus === 'failed' ? '・再開通知に失敗' : ''}`, `Approved · Awaiting bot merge${row.wakeStatus === 'failed' ? ' · Failed to notify bot to resume' : ''}`) : t('受付終了', 'Closed');
    case 'revised': return t('差し戻し・反映済み', 'Returned · Updated');
    case 'waiting': return canReply ? t('回答待ち', 'Awaiting answer') : t('受付終了', 'Closed');
    case 'review': return canReply ? row.prHeadSha ? t('マージ前の確認待ち', 'Awaiting pre-merge review') : t('確認待ち', 'Awaiting review') : t('受付終了', 'Closed');
    case 'answered': return canReply ? t(`回答済み・${wake}`, `Answered · ${wake}`) : t('受付終了', 'Closed');
    case 'returned': return canReply ? t(`差し戻し・${wake}`, `Returned · ${wake}`) : t('受付終了', 'Closed');
    default: return '';
  }
}

const confidenceNames = { high: t('高', 'High'), medium: t('中', 'Medium'), low: t('低', 'Low') } as const;

/** The answers a card offers. Older rows flag the whole question, so each of their answers is treated as irreversible. */
function choicesOf(row: Omit<Work, 'canReply'>) {
  const legacyIrreversible = !row.headline && !!row.irreversible;
  const options = row.kind === 'approval' && !row.options ? [{ label: t('承認', 'Approve') }, { label: t('却下', 'Reject') }]
    : row.kind === 'approval' || row.kind === 'choice' || row.kind === 'challenge' ? row.options ?? [] : [];
  return options.map(option => ({ label: option.label, consequence: 'consequence' in option ? option.consequence : undefined,
    irreversible: ('irreversible' in option && !!option.irreversible) || legacyIrreversible }));
}

/** Holding Enter must not repeat a confirmation. */
const noRepeat = (event: ReactKeyboardEvent) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); };

/**
 * One decision or review in a fixed layout: meta, headline, context, options or what was done, the reason, what to
 * check, evidence, then actions. Rows without a headline predate cards and show their question as written.
 * With keyRoot the card answers to the inbox keys.
 */
export function WorkCard({ row, botMode, userId, canReply, keyRoot, onResolved, onRejected }: {
  row: Omit<Work, 'canReply'> & Partial<Pick<Placed, 'taskId' | 'title' | 'label' | 'stalled' | 'openTasks'>>;
  botMode?: Role; userId: string; canReply: boolean; keyRoot?: RefObject<HTMLElement | null>; onResolved?: () => void; onRejected?: () => void;
}) {
  const id = useId();
  const cardRef = useRef<HTMLElement>(null);
  const optionsRef = useRef<HTMLOListElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const reply = useMutation(api.grokBot.reply);
  const retry = useMutation(api.grokBot.retry);
  const approve = useMutation(api.grokBot.approveReview);
  const sendBack = useMutation(api.grokBot.returnReview);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retryReady, setRetryReady] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [armed, setArmed] = useState<{ target: string; at: number } | null>(null);
  const [writing, setWriting] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [promote, setPromote] = useState(false);
  const [keepAsNorm, setKeepAsNorm] = useState(false);
  const [autonomyRule, setAutonomyRule] = useState('');
  const review = isReview(row);
  const awaitsBot = row.status === 'answered' || row.status === 'returned' || row.status === 'merging';
  const open = canReply && (row.status === 'waiting' || row.status === 'review');
  const choices = choicesOf(row);
  const freeText = !review && (row.kind ?? 'info') === 'info';
  const showForm = open && !rejecting && (freeText || writing);
  // Greenlighting is opt-in: the answer can also hand the task to the Bot for execution, completion still checked.
  const canPromote = open && !review && (botMode === 'review' || botMode === 'challenge');
  useEffect(() => {
    if (!awaitsBot || !row.wakeAt) return;
    const timer = setTimeout(() => setRetryReady(true), Math.max(0, row.wakeAt + 60_000 - Date.now()));
    return () => { clearTimeout(timer); setRetryReady(false); };
  }, [awaitsBot, row.wakeAt]);

  async function run(action: () => Promise<unknown>, done?: () => void) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      setDraft('');
      setArmed(null);
      done?.();
    } catch (error) {
      const data = (error as { data?: unknown })?.data;
      setError(typeof data === 'string' ? translateError(data) : t('送信できませんでした。もう一度お試しください。', 'Couldn’t send. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  /** Irreversible actions take a second, deliberate press. */
  function guarded(target: string, irreversible: boolean, act: () => void) {
    if (!irreversible) return act();
    const now = Date.now();
    if (armed?.target !== target) setArmed({ target, at: now });
    else if (now - armed.at >= strayPressMs) act();
  }

  const args = { id: row.id, expectedUserId: userId };
  const answer = (text: string) => run(() => reply({ ...args, answer: text, ...(canPromote && promote ? { promoteToExecution: true } : {}) }), onResolved);
  const choose = (index: number) => {
    setSelected(index);
    guarded(choices[index].label, choices[index].irreversible, () => { void answer(choices[index].label); });
  };
  const approveNow = () => guarded('approve', !!row.prHeadSha, () => {
    void run(() => approve({ ...args, ...(autonomyRule.trim() ? { autonomyRule } : {}) }), onResolved);
  });
  function openWriting() {
    setWriting(true);
    setRejecting(false);
    setArmed(null);
    requestAnimationFrame(() => textRef.current?.focus());
  }
  function openRejecting() {
    setRejecting(true);
    setWriting(false);
    setDraft('');
    setArmed(null);
  }
  function closeRejecting() {
    setRejecting(false);
    cardRef.current?.focus();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    void (review ? run(() => sendBack({ ...args, comment: draft, ...(keepAsNorm ? { alsoCreateNorm: true } : {}) }), onResolved) : answer(draft));
  }

  useEffect(() => {
    if (!keyRoot || !open) return;
    const onKey = (event: KeyboardEvent) => {
      const key = inboxKey(event, keyRoot.current);
      if (key === null || !cardRef.current?.offsetParent || busy) return;
      if (event.repeat && key === 'Enter') return event.preventDefault();
      const index = Number(key) - 1;
      const onControl = document.activeElement?.matches('button, a, summary');
      if (!review && Number.isInteger(index) && index >= 0 && index < choices.length) {
        setSelected(index);
        setArmed(null);
        optionsRef.current?.querySelectorAll('button')[index]?.focus();
      } else if (key === 'Enter' && !onControl && !review && selected !== null) choose(selected);
      else if (key === 'a' && review) approveNow();
      else if (key === 'r' && review) openWriting();
      else if (key === 'x' && !rejecting) openRejecting();
      else if (key === 'Escape' && (armed || selected !== null)) { setArmed(null); setSelected(null); }
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const legacy = !row.headline;
  const recommended = row.recommendation;
  const recommendedChoice = choices.some(choice => choice.label === recommended);
  const evidence = row.evidence ?? row.links?.filter(link => link !== row.prUrl).map(url => ({ url, title: undefined }));
  const keys = !!keyRoot;
  const blocked = row.openTasks;
  return <article ref={cardRef} className={`work-card${open ? ' is-open' : ''}`} tabIndex={-1} data-pane-focus data-item={row.id} aria-labelledby={`${id}-headline`}>
    <p className="work-card-meta">
      {row.taskId ? <>{row.label} / <Link to={`/?task=${encodeURIComponent(row.taskId)}`}>{row.title}</Link> · </> : null}
      {kindName(row)}<ArtifactBadge kind={row.artifactKind} />{open && blocked ? <> · <strong>{t(`この${review ? '確認' : '判断'}で${blocked}件が止まっています`, `${blocked} blocked pending this ${review ? 'review' : 'decision'}`)}</strong></> : null}
      {open && row.stalled ? t(' · Botの手が止まっています', ' · Bot paused') : null}
      {legacy && row.irreversible ? <span className="task-work-badge">{t('不可逆', 'Irreversible')}</span> : null}
    </p>
    {legacy ? <p className="task-work-text work-card-legacy" id={`${id}-headline`}>{row.text}</p> : <>
      <h3 className="work-card-headline" id={`${id}-headline`}>{row.headline}</h3>
      <p className="work-card-context">{row.text}</p>
    </>}
    {row.assumptions ? <section className="work-card-section">
      <h4>{t('Botが補った前提・判断', 'Bot assumptions and decisions')}</h4><p className="work-card-prose">{row.assumptions}</p>
    </section> : null}
    {open && choices.length ? <ol className="work-card-options" ref={optionsRef} aria-label={t('選択肢', 'Options')}>{choices.map((choice, index) => {
      const isArmed = armed?.target === choice.label;
      return <li key={choice.label}>
        <button type="button" disabled={busy} onKeyDown={noRepeat} onClick={() => choose(index)}
          className={`work-card-option${choice.label === recommended ? ' is-recommended' : ''}${selected === index ? ' is-selected' : ''}${isArmed ? ' is-armed' : ''}`}>
          <span className="work-card-option-head">
            {keys ? <kbd aria-hidden>{index + 1}</kbd> : null}
            <span className="work-card-option-label">{choice.label}</span>
            {choice.label === recommended ? <span className="task-work-badge">{t('推奨', 'Recommended')}</span> : null}
            {choice.irreversible ? <span className="task-work-badge is-irreversible">{t('不可逆', 'Irreversible')}</span> : null}
          </span>
          {choice.consequence ? <span className="work-card-consequence">{choice.consequence}</span> : null}
          {isArmed ? <span className="work-card-armed">{t('取り消せません。もう一度押して確定', 'This can’t be undone. Tap again to confirm.')}</span> : null}
        </button>
      </li>;
    })}</ol> : null}
    {row.recommendationReason ? <section className="work-card-section">
      <h4>{t('推奨の理由', 'Why this is recommended')}{row.confidence ? <span className="work-card-confidence">{t('確度', 'Confidence')} {confidenceNames[row.confidence]}</span> : null}</h4>
      <p className="work-card-prose">{row.recommendationReason}</p>
    </section> : recommended && !recommendedChoice ? <p className="task-work-text task-work-note"><strong>{t('推奨', 'Recommended')}</strong>{'\n'}{recommended}</p> : null}
    {row.checks?.length ? <section className="work-card-section">
      <h4>{t('あなたが確かめる点', 'What to check')}</h4>
      <ul className="work-card-checks">{row.checks.map(check => <li key={check}>{check}</li>)}</ul>
    </section> : null}
    {row.prUrl ? <PullRequest url={row.prUrl} sha={row.prHeadSha} /> : null}
    {evidence?.length ? <details className="work-card-evidence">
      <summary>{t('根拠', 'Evidence')} {evidence.length}{t('件', '')}</summary>
      <ul className="task-work-links">{evidence.map(link => <li key={link.url}>
        <a href={link.url} target="_blank" rel="noopener noreferrer">{link.title ?? link.url}</a>
      </li>)}</ul>
    </details> : null}
    {row.answer ? <p className="task-work-text task-work-answer"><strong>{review ? t('差し戻しの理由', 'Reason for returning') : t('あなたの回答', 'Your answer')}</strong>{'\n'}{row.answer}</p> : null}
    {open && review ? <div className="work-card-actions">
      <button type="button" className="ghost-btn is-primary" disabled={busy} onKeyDown={noRepeat} aria-describedby={row.prHeadSha ? `${id}-merge` : undefined}
        onClick={approveNow}>{keys ? <kbd aria-hidden>A</kbd> : null}{armed?.target === 'approve' ? t('取り消せません。もう一度押して確定', 'This can’t be undone. Tap again to confirm.')
          : row.prHeadSha ? t('承認してマージを任せる', 'Approve and let the bot merge') : t('承認して完了', 'Approve and complete')}</button>
      {!writing ? <button type="button" className="ghost-btn" disabled={busy} onClick={openWriting}>{keys ? <kbd aria-hidden>R</kbd> : null}{t('差し戻す', 'Send back')}</button> : null}
      {row.prHeadSha ? <p className="task-work-hint" id={`${id}-merge`}>{t('承認すると、Botがこのコミットをマージします。マージすると本番に公開されます。', 'Once approved, the bot will merge this commit and deploy it to production.')}</p> : null}
    </div> : null}
    {open && review && !writing && !rejecting ? <details className="work-card-autonomy">
      <summary>{t('承認と同時に自律ルールを追加（任意）', 'Add a rule when approving (optional)')}</summary>
      <label htmlFor={`${id}-autonomy`}>{t('この種は今後聞かずに進めてよい', 'Proceed without asking next time')}</label>
      <input id={`${id}-autonomy`} className="inspector-input" value={autonomyRule} maxLength={300} disabled={busy}
        placeholder={t('例: 文言の微修正は確認なしで完了してよい', 'Example: Finish minor copy edits without review')} onChange={event => setAutonomyRule(event.target.value)} />
      <p className="task-work-hint">{t('入力すると、承認と同時にこのラベルの自律範囲として保存されます。', 'On approval, this will be saved as an autonomy rule for this label.')}</p>
    </details> : null}
    {canPromote && !rejecting ? <label className="work-card-promote">
      <input type="checkbox" checked={promote} disabled={busy} onChange={event => setPromote(event.target.checked)} /> {t('この回答で実行へ進める（完了は確認）', 'Proceed with this answer and request a final review')}
    </label> : null}
    {open && !review && !freeText && !writing ? <div className="work-card-actions">
      <button type="button" className="ghost-btn" disabled={busy} onClick={openWriting}>{t('別の答えを書く', 'Write another answer')}</button>
    </div> : null}
    {showForm ? <form className="task-work-reply" onSubmit={submit}>
      <label htmlFor={`${id}-text`}>{review ? t('差し戻しの理由', 'Reason for returning') : t('回答', 'Answer')}</label>
      <textarea id={`${id}-text`} ref={textRef} rows={3} className="inspector-note" value={draft} maxLength={8000}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && !freeText) { setWriting(false); cardRef.current?.focus(); } }} required />
      {review ? <label className="work-card-promote">
        <input type="checkbox" checked={keepAsNorm} disabled={busy} onChange={event => setKeepAsNorm(event.target.checked)} /> {t('この指摘を規範にも残す', 'Save this feedback as a guideline')}
      </label> : null}
      <div className="work-card-actions">
        <button type="submit" className="ghost-btn is-primary" disabled={busy || !draft.trim()}>{review ? t('差し戻す', 'Send back') : t('返信する', 'Reply')}</button>
        {!freeText ? <button type="button" className="ghost-btn" disabled={busy} onClick={() => { setWriting(false); setDraft(''); }}>{t('やめる', 'Cancel')}</button> : null}
      </div>
    </form> : null}
    {open ? rejecting
      ? <RejectForm target={{ workId: row.id }} userId={userId} onRejected={onRejected} onCancel={closeRejecting} />
      : <RejectToggle keys={keys} disabled={busy} onClick={openRejecting} /> : null}
    {canReply && awaitsBot && (row.wakeStatus === 'failed' || retryReady) ?
      <button type="button" className="ghost-btn" disabled={busy} onClick={() => { void run(() => retry(args)); }}>{t('担当Botに再通知', 'Notify assigned bot again')}</button> : null}
    {error ? <p role="alert" className="settings-error">{error}</p> : null}
    <p className="work-card-footer" role="status">{statusText(row, canReply)} · Grok Bot · {formatTime(row.createdAt)}</p>
  </article>;
}
