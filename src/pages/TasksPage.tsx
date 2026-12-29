import { language, t } from '../lib/i18n';
import { smartLists } from '../lib/smartLists';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { DesktopInspectorContext } from '../lib/desktopInspector';
import { ChevronRight, Search, X } from 'lucide-react';
import { KeyboardHelp } from '../components/KeyboardHelp';
import { notificationDesktop } from '../lib/notificationClient';
import { TaskScrollRail } from '../components/TaskScrollRail';
import { Mascot } from '../components/Mascot';
import { TodoList, type ListActions } from '../components/task/TodoList';
import { TaskInspector } from '../components/task/TaskInspector';
import { firstTaskDepths, treeContinuations } from '../lib/taskTreeGuides';
import { TaskRow } from '../components/task/TaskRow';
import { LabelGrokBotProvider } from '../components/task/LabelGrokBot';
import { TaskContextDropProvider } from '../components/task/TaskContextDrop';
import { TodayRecommendations } from '../components/task/TodayRecommendations';
import { PartnerWorkspace } from '../components/PartnerWorkspace';
import { focusFirstMeta } from '../lib/metaCursor';
import { FOCUS_SHORTCUT_CODES, FOOTER_SHORTCUTS, focusShortcut } from '../lib/shortcuts';
import { formatEstimate } from '../lib/taskEstimate';
import { dateInTimeZone, localDateString, timeInTimeZone } from '../lib/taskDates';
import { useUserTimeZone } from '../lib/userTimeZone';
import {
  type Item,
  type ItemMap,
  type LabelColor,
  type Row,
  LABEL_COLORS,
  flattenAll,
  flattenToday,
  hasOpenSubtasks,
  isLive,
  rowsForLabel,
} from '../lib/taskModel';
import { taskStore, useTaskState } from '../lib/taskStore';
import { collapseRows } from '../lib/collapsedRows';
import { FocusedLabelsProvider } from '../components/FocusedLabelsProvider';
import { useFocusedLabels } from '../lib/focusedLabelsContext';

export type ViewMode = 'all' | 'today' | 'board' | `label:${string}`;

interface BoardColumn {
  key: string;
  /** その列のラベル。ラベルの下にないタスクの列は null */
  label: Row | null;
  rows: Row[];
}

/**
 * board 表示の列に分ける。ルート直下の祖先がラベルならその列、そうでなければ
 * 「ラベルなし」の列へ。並びはリストの順のままなので、↑↓ や並べ替えはそのまま効く。
 */
function toBoardColumns(rows: Row[]): BoardColumn[] {
  const unlabeled: BoardColumn = { key: 'unlabeled', label: null, rows: [] };
  const columns: BoardColumn[] = [];
  let current = unlabeled;
  for (const row of rows) {
    if (row.depth === 0) {
      if (row.item.type === 'section') {
        current = { key: row.item.id, label: row, rows: [] };
        columns.push(current);
        continue;
      }
      current = unlabeled;
    }
    // ラベルの直下のタスクが列の左端にそろうよう、1段浅くする
    current.rows.push(current.label ? { ...row, depth: row.depth - 1 } : row);
  }
  return unlabeled.rows.length > 0 ? [unlabeled, ...columns] : columns;
}

/** 完了の演出が終わるまでの時間。CSS のアニメーションと合わせている */
const BURST_MS = 620;
const EMPTY_BURST: ReadonlyMap<string, number> = new Map();

/** 完了済みの棚を畳んでいたかどうかを覚えておく */
const SHELF_OPEN_KEY = 'chrct.tasks.completedOpen';

function loadShelfOpen(): boolean {
  try {
    // 何も入っていなければ開いた状態を既定にする
    return localStorage.getItem(SHELF_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}
const VIEW_KEY = 'chrct.tasks.view';

function labelView(id: string): ViewMode {
  return `label:${id}`;
}

/** 最後に見ていた表示を開き直しても保つ */
function loadView(): ViewMode {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    return saved === 'today' || saved === 'board' || (saved?.startsWith('label:') && saved.length > 6)
      ? saved as ViewMode
      : 'all';
  } catch {
    return 'all';
  }
}

type Caret = number | 'start' | 'end';
type FocusTarget = 'title' | 'note';
type PendingFocus = { id: string; target: FocusTarget; caret: Caret; misses: number };

/** 日付が変わったら today 表示も追従させる */
function useTodayClock(timeZone: string | null): { todayDate: string; todayTime: string } {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const localTime = new Date(now);
  return {
    todayDate: timeZone ? dateInTimeZone(timeZone, now) : localDateString(now),
    todayTime: timeZone ? timeInTimeZone(timeZone, now) : `${String(localTime.getHours()).padStart(2, '0')}:${String(localTime.getMinutes()).padStart(2, '0')}`,
  };
}

/**
 * 「完了を整理」で棚へ送った行を、リストから切り分ける。
 *
 * 完了しただけの行はその場に残る。棚へ移るのは filed が立ったものとその部分木。
 * 親が未完了のまま整理したサブタスクは単独で棚へ移り、親の名前を添える。
 * いま完了の演出が出ている行は、演出が終わるまで元の場所に置いたままにする。
 */
function partitionCompleted(
  rows: Row[],
  items: ItemMap,
  bursting: ReadonlyMap<string, number>
): { active: Row[]; done: Row[] } {
  const active: Row[] = [];
  const done: Row[] = [];
  let baseDepth: number | null = null;

  for (const row of rows) {
    if (baseDepth !== null && row.depth > baseDepth) {
      done.push({ item: row.item, depth: row.depth - baseDepth });
      continue;
    }
    baseDepth = null;

    const { item } = row;
    const filed = item.type === 'task' && item.done && item.filed === true && !bursting.has(item.id);

    if (filed) {
      baseDepth = row.depth;
      done.push({ item, depth: 0, context: parentPath(item, items) });
    } else {
      active.push(row);
    }
  }

  return { active, done };
}

/** 親のタスクを上へたどった名前（ラベルやルートで止まる）。親がタスクでなければ undefined */
function parentPath(item: Item, items: ItemMap): string | undefined {
  const names: string[] = [];
  let parent = item.parentId ? items[item.parentId] : undefined;
  while (parent && parent.type === 'task') {
    names.unshift(parent.text.trim() || t('（無題）', '(Untitled)'));
    parent = parent.parentId ? items[parent.parentId] : undefined;
  }
  return names.length > 0 ? names.join(' › ') : undefined;
}

/** 検索語に当たった行と、その祖先だけを残す */
function filterRows(rows: Row[], query: string): Row[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;

  const kept: Row[] = [];
  const ancestors: Row[] = [];
  const emitted = new Set<string>();

  for (const row of rows) {
    ancestors.length = row.depth;
    ancestors[row.depth] = row;

    if (!matchesQuery(row.item, needle)) continue;
    for (let d = 0; d <= row.depth; d++) {
      const ancestor = ancestors[d];
      if (!ancestor || emitted.has(ancestor.item.id)) continue;
      emitted.add(ancestor.item.id);
      kept.push(ancestor);
    }
  }

  return kept;
}

function matchesQuery(item: Item, needle: string): boolean {
  return item.text.toLowerCase().includes(needle) ||
    (item.note ?? '').toLowerCase().includes(needle);
}

type TasksPageProps = { openSettings?: () => void };

export function TasksPage(props: TasksPageProps) {
  return <FocusedLabelsProvider><TaskContextDropProvider><LabelGrokBotProvider><TasksPageContent {...props} /></LabelGrokBotProvider></TaskContextDropProvider></FocusedLabelsProvider>;
}

function TasksPageContent({ openSettings }: TasksPageProps) {
  const listRef = useRef<ListActions>(null);
  const [editing, setEditing] = useState(false);
  const listMode = !!openSettings && !editing;
  const pageRef = useRef<HTMLElement>(null);
  const { items } = useTaskState();
  const timeZone = useUserTimeZone();
  const { todayDate, todayTime } = useTodayClock(timeZone);

  const [selectedView, setView] = useState<ViewMode>(() => openSettings ? 'all' : loadView());
  const { ids: focusedLabelIds, change: changeLabelFocus, error: focusSaveError } = useFocusedLabels();
  const personal = useMemo(() => listMode ? smartLists(items, language) : undefined, [listMode, items]);
  const selectedLabelId = selectedView.startsWith('label:') ? selectedView.slice(6) : null;
  const selectedLabel = selectedLabelId ? items[selectedLabelId] : undefined;
  const validList = personal
    ? personal.lists.some(list => list.id === selectedLabelId)
    : isLive(selectedLabel) && selectedLabel.type === 'section' && (openSettings || focusedLabelIds.includes(selectedLabel.id));
  const view: ViewMode = selectedLabelId && !validList ? 'all' : selectedView;
  if (personal && view !== selectedView) setView(view);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [partnerSide, setPartnerSide] = useState<'self' | 'partner'>('self');
  const [activeId, setActiveId] = useState<string | null>(null);
  const collapsedIds = useMemo(() => new Set(
    Object.values(items).filter(item => item.collapsed).map(item => item.id),
  ), [items]);
  const toggleCollapse = useCallback((id: string) => {
    setActiveId(id);
    const item = taskStore.getState().items[id];
    if (item) taskStore.setCollapsed(id, !item.collapsed);
  }, []);
  const revealTask = useCallback((id: string) => {
    const tasks = taskStore.getState().items;
    const ancestors = new Set<string>();
    let parent = tasks[id]?.parentId ?? null;
    while (parent && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = tasks[parent]?.parentId ?? null;
    }
    for (const parent of ancestors) {
      if (tasks[parent]?.collapsed) taskStore.setCollapsed(parent, false);
    }
  }, []);
  const [noteOpenId, setNoteOpenId] = useState<string | null>(null);
  const [deadlineOpenId, setDeadlineOpenId] = useState<string | null>(null);
  const [colorOpenId, setColorOpenId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  /** 詳細パネルで開いているタスク */
  const [inspector, setInspector] = useState<{ id: string; focus: 'title' | 'estimate'; returnFocus?: () => boolean } | null>(null);
  const [notificationTaskId, setNotificationTaskId] = useState<string | null | undefined>(undefined);
  const openInspector = useCallback((selection: { id: string; focus: 'title' | 'estimate'; returnFocus?: () => boolean }) => {
    revealTask(selection.id);
    setInspector(selection);
  }, [revealTask]);
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('task') ?? notificationTaskId;
    const showToday = params.get('view') === 'today' || notificationTaskId === null;
    if (!showToday && (!id || items[id]?.type !== 'task' || items[id].deletedAt)) return;
    // Treat the external URL/native request as an event after task sync settles.
    queueMicrotask(() => {
      if (cancelled) return;
      if (showToday) setView('today');
      else if (id) openInspector({ id, focus: 'title' });
      setNotificationTaskId(undefined);
      params.delete('task'); params.delete('view');
      window.history.replaceState(null, '', `${window.location.pathname}${params.size ? '?' + params : ''}${window.location.hash}`);
    });
    return () => { cancelled = true; };
  }, [items, openInspector, notificationTaskId, setView]);
  useEffect(() => notificationDesktop()?.onOpenTask?.(setNotificationTaskId), []);
  useEffect(() => {
    const open = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === 'string') setNotificationTaskId(event.detail);
    };
    window.addEventListener('bizencore:inspect-task', open);
    return () => window.removeEventListener('bizencore:inspect-task', open);
  }, []);
  const registerTaskOpener = useContext(DesktopInspectorContext)?.registerTaskOpener;
  useEffect(() => {
    if (!registerTaskOpener) return;
    registerTaskOpener(id => {
      const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      openInspector({ id, focus: 'title', returnFocus: () => {
        if (!origin?.isConnected) return false;
        origin.focus(); return true;
      } });
    });
    return () => registerTaskOpener(null);
  }, [registerTaskOpener, openInspector]);
  const [completedOpen, setCompletedOpen] = useState(loadShelfOpen);
  /** 完了した瞬間だけ演出を出す行。値は上から数えた順番（点灯のずらし用） */
  const [burstOrder, setBurstOrder] = useState<ReadonlyMap<string, number>>(EMPTY_BURST);

  const titleRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const noteRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const searchRef = useRef<HTMLInputElement | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);
  const searchPanelRef = useRef<HTMLDivElement | null>(null);
  const viewSwitchRef = useRef<HTMLDivElement | null>(null);
  const pendingFocus = useRef<PendingFocus | null>(null);

  const allRows = useMemo(() => flattenAll(items), [items]);
  const todayRows = useMemo(() => flattenToday(items, todayDate, timeZone), [items, todayDate, timeZone]);
  const focusedLabelId = view.startsWith('label:') ? view.slice(6) : null;
  const focusedLabels = useMemo(() => {
    const labels = focusedLabelIds.map(id => items[id]).filter((item): item is Item => isLive(item) && item.type === 'section');
    if (editing && focusedLabelId && !focusedLabelIds.includes(focusedLabelId)) labels.push(items[focusedLabelId]);
    return labels;
  }, [focusedLabelIds, items, editing, focusedLabelId]);
  const focusRows = useMemo(() => {
    if (!focusedLabelId) return [];
    if (!personal) return rowsForLabel(allRows, focusedLabelId);
    // Personal filters can span several sections. Strip only the section level.
    const matches: Row[] = [];
    let base = 0;
    for (const row of allRows) {
      if (row.depth === 0) base = row.item.type === 'section' ? 1 : 0;
      if (personal.byTask.get(row.item.id) === focusedLabelId) matches.push({ ...row, depth: row.depth - base });
    }
    return matches;
  }, [allRows, focusedLabelId, personal]);
  const { activeRows, doneRows, hiddenCounts, unfoldedActiveRows } = useMemo(() => {
    const source = view === 'today' ? todayRows : focusedLabelId ? focusRows : allRows;
    const split = listMode && view === 'all' ? { active: source, done: [] } : partitionCompleted(source, items, burstOrder);
    const unfoldedActiveRows = filterRows(split.active, query);
    const folded = collapseRows(unfoldedActiveRows,
      row => !query.trim() && collapsedIds.has(row.item.id), row => row.item.id, row => row.item.type === 'task');
    return {
      activeRows: folded.rows,
      doneRows: filterRows(split.done, query),
      hiddenCounts: folded.hiddenCounts,
      unfoldedActiveRows,
    };
  }, [listMode, view, focusedLabelId, focusRows, todayRows, allRows, items, burstOrder, query, collapsedIds]);

  const doneCount = doneRows.filter(row => row.item.type === 'task').length;
  const fileCompleted = useCallback(() => { taskStore.fileCompleted(); }, []);
  const clearCompleted = useCallback(() => { taskStore.clearCompleted(); }, []);

  const boardColumns = useMemo(
    () => {
      if (view !== 'board') return [];
      const counts = new Map(toBoardColumns(unfoldedActiveRows).map(column => [column.key,
        column.rows.filter(row => row.item.type === 'task' && !row.item.done).length]));
      return toBoardColumns(activeRows).map(column => ({ ...column, remaining: counts.get(column.key) ?? 0 }));
    },
    [view, activeRows, unfoldedActiveRows]
  );

  const indexLabels = useMemo(() => {
    if (listMode || view !== 'all') return [];
    return activeRows.filter(row => row.depth === 0 && row.item.type === 'section');
  }, [activeRows, view, listMode]);
  const [currentLabelId, setCurrentLabelId] = useState<string | null>(null);

  useEffect(() => {
    if (indexLabels.length === 0) return;
    let container = pageRef.current?.parentElement ?? null;
    while (container && !['auto', 'scroll'].includes(getComputedStyle(container).overflowY)) container = container.parentElement;
    const nested = container && container !== document.scrollingElement ? container : null;
    const target = nested ?? window;
    let frame = 0;
    const update = () => {
      const page = pageRef.current;
      if (!page) return;
      const index = page.querySelector<HTMLElement>('.label-index');
      const list = index?.querySelector<HTMLElement>('.label-index-list');
      const horizontal = list && getComputedStyle(list).flexDirection === 'row';
      const top = nested?.getBoundingClientRect().top ?? 0;
      const threshold = Math.max(top,
        page.querySelector('.tasks-toolbar')?.getBoundingClientRect().bottom ?? 0,
        horizontal ? index?.getBoundingClientRect().bottom ?? 0 : 0) + 12;
      let current = indexLabels[0].item.id;
      for (const row of indexLabels) {
        const anchor = document.getElementById(`label-${row.item.id}`);
        if (!anchor) continue;
        // Match scrollIntoView's landing offset, including the sticky index and zoom rounding.
        const cutoff = Math.max(threshold, top + (Number.parseFloat(getComputedStyle(anchor).scrollMarginTop) || 0));
        if (anchor.getBoundingClientRect().top > cutoff + 2) break;
        current = row.item.id;
      }
      const maximum = nested ? nested.scrollHeight - nested.clientHeight : document.documentElement.scrollHeight - window.innerHeight;
      if (maximum > 0 && (nested?.scrollTop ?? window.scrollY) >= maximum - 2) {
        current = indexLabels[indexLabels.length - 1].item.id;
      }
      setCurrentLabelId(current);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule);
    if (pageRef.current) resize.observe(pageRef.current);
    if (nested) resize.observe(nested);
    update();
    target.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      resize.disconnect(); cancelAnimationFrame(frame);
      target.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [indexLabels]);

  useEffect(() => {
    try {
      localStorage.setItem(SHELF_OPEN_KEY, completedOpen ? '1' : '0');
    } catch {
      // 保存できなくても表示には困らない
    }
  }, [completedOpen]);

  useEffect(() => {
    if (openSettings) return;
    try {
      localStorage.setItem(VIEW_KEY, selectedView);
    } catch {
      // 保存できなくても表示には困らない
    }
  }, [openSettings, selectedView]);

  useEffect(() => {
    const nav = viewSwitchRef.current;
    const active = nav?.querySelector<HTMLElement>('.view-switch-btn.active');
    if (!nav || !active) return;
    const navRect = nav.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.right > navRect.right) nav.scrollLeft += activeRect.right - navRect.right + 4;
    else if (activeRect.left < navRect.left) nav.scrollLeft += activeRect.left - navRect.left - 4;
  }, [view, focusedLabels]);

  /** 検索中は、当たったものが隠れないよう棚を開けておく（この状態は覚えない） */
  const shelfOpen = completedOpen || (query.trim() !== '' && doneCount > 0);

  /** ↑↓ で行き来できる範囲。棚を開いているときはそこも含める */
  const rows = useMemo(
    () => (shelfOpen ? [...activeRows, ...doneRows] : activeRows),
    [shelfOpen, activeRows, doneRows]
  );
  const navigationIds = useMemo(() => rows.map(row => row.item.id), [rows]);
  const [replies, setReplies] = useState<ReturnType<ListActions['getReplies']>>([]);
  const openSearch = useCallback(() => {
    setReplies(listRef.current?.getReplies() ?? []);
    setSearchOpen(true);
  }, []);
  const replyMatches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = new Map<string, string>();
    if (listMode && needle) for (const run of replies) {
      if (run.state !== 'result' && run.state !== 'question') continue;
      const title = [run.headline, ...(run.resourceTitles ?? [])].find(s => s?.toLowerCase().includes(needle));
      if (title) matches.set(run.taskId, (run.state === 'result' ? t('成果 · ', 'Result · ') : t('質問 · ', 'Question · ')) + title);
    }
    return matches;
  }, [query, listMode, replies]);
  const searchResults = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const direct = rows.filter(row => (!listMode || row.item.type === 'task') && matchesQuery(row.item, needle));
    if (!replyMatches.size) return direct;
    return [...allRows.filter(row => row.item.type === 'task' && replyMatches.has(row.item.id)),
      ...direct.filter(row => !replyMatches.has(row.item.id))];
  }, [query, rows, listMode, allRows, replyMatches]);

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
    searchButtonRef.current?.focus();
  };

  const chooseSearchResult = (row: Row) => {
    if (replyMatches.has(row.item.id) && listRef.current?.openAgent(row.item.id)) {
      setSearchOpen(false);
      setQuery('');
      return;
    }
    revealTask(row.item.id);
    if (doneRows.some((doneRow) => doneRow.item.id === row.item.id)) setCompletedOpen(true);
    setSearchOpen(false);
    setQuery('');
    if (listMode && row.item.type === 'task') openInspector({ id: row.item.id, focus: 'title' });
    else pendingFocus.current = { id: row.item.id, target: 'title', caret: 'end', misses: 0 };
  };

  const todayNumbers = useMemo(() => {
    const numbers = new Map<string, number>();
    todayRows
      .filter((row) => row.depth === 0)
      .forEach((row, index) => numbers.set(row.item.id, index + 1));
    return numbers;
  }, [todayRows]);

  const todayCleared = useMemo(
    () =>
      todayRows.length > 0 &&
      todayRows.every((row) => row.item.type !== 'task' || row.item.done),
    [todayRows]
  );

  const stats = useMemo(() => {
    let remaining = 0;
    let remainingMinutes = 0;
    let completed = 0;
    let fileable = 0;
    for (const row of allRows) {
      const { item } = row;
      if (item.type !== 'task') continue;
      if (!item.done) continue;
      completed += 1;
      if (!item.filed) fileable += 1;
    }
    // 残りと合計時間は、いま見ている表示の分だけ数える（today なら today の合計）
    for (const row of view === 'today' ? todayRows : focusedLabelId ? focusRows : allRows) {
      const { item } = row;
      if (item.type !== 'task' || item.done) continue;
      remaining += 1;
      remainingMinutes += item.estimate ?? 0;
    }
    return { remaining, remainingMinutes, completed, fileable };
  }, [allRows, todayRows, focusRows, focusedLabelId, view]);
  const canClearCompleted = stats.completed > 0;

  const applyFocus = useCallback((pending: PendingFocus): boolean => {
    const map = pending.target === 'note' ? noteRefs.current : titleRefs.current;
    const el = map.get(pending.id);
    if (!el) return false;
    el.focus();
    const position =
      pending.caret === 'start'
        ? 0
        : pending.caret === 'end'
          ? el.value.length
          : Math.min(pending.caret, el.value.length);
    el.setSelectionRange(position, position);
    return true;
  }, []);

  /**
   * その行へフォーカスを移す。
   * まだ DOM に無い行（今作ったばかりなど）は次のレンダーまで待つ。
   * activeId は実際に focus が当たったときに onFocusRow が更新する。
   */
  const requestFocus = useCallback(
    (id: string | null | undefined, target: FocusTarget = 'title', caret: Caret = 'end') => {
      if (!id) return;
      const pending: PendingFocus = { id, target, caret, misses: 0 };
      if (applyFocus(pending)) pendingFocus.current = null;
      else { revealTask(id); pendingFocus.current = pending; }
    },
    [applyFocus, revealTask]
  );

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    if (applyFocus(pending)) {
      pendingFocus.current = null;
      return;
    }
    // 描かれない行を指したままだと、あとで思わぬところへフォーカスが飛ぶ
    pending.misses += 1;
    if (pending.misses > 1) pendingFocus.current = null;
  });

  // 空っぽのときは最初の1行を用意して、すぐ打ち始められるようにする
  const seeded = useRef(false);
  useEffect(() => {
    if (allRows.length > 0) {
      seeded.current = false;
      return;
    }
    if (openSettings || seeded.current) return; // StrictMode の二重実行で空行が増えないように
    seeded.current = true;
    requestFocus(taskStore.insertAfter(null));
  }, [allRows.length, openSettings, requestFocus]);

  const rowIndexOf = useCallback(
    (id: string) => rows.findIndex((row) => row.item.id === id),
    [rows]
  );

  const moveFocus = useCallback(
    (fromId: string, direction: -1 | 1, caret: Caret = 'end') => {
      const index = navigationIds.indexOf(fromId);
      const target = index >= 0 ? navigationIds[index + direction] : undefined;
      if (!target) return false;
      requestFocus(target, 'title', caret);
      return true;
    },
    [navigationIds, requestFocus]
  );

  const removeRow = useCallback(
    (id: string) => {
      const index = rowIndexOf(id);
      const fallback = rows[index - 1]?.item.id ?? rows[index + 1]?.item.id ?? null;
      taskStore.remove(id);
      if (noteOpenId === id) setNoteOpenId(null);
      if (deadlineOpenId === id) setDeadlineOpenId(null);
      if (colorOpenId === id) setColorOpenId(null);
      if (!listMode) requestFocus(fallback);
    },
    [rowIndexOf, rows, noteOpenId, deadlineOpenId, colorOpenId, requestFocus, listMode]
  );

  /** 開く前にフォーカスがあった場所。閉じたらそこへ返す */
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const rememberFocus = useCallback(() => {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);

  const restoreFocus = useCallback(
    (id: string) => {
      const back = returnFocusRef.current;
      returnFocusRef.current = null;
      if (back?.isConnected) back.focus();
      else requestFocus(id);
    },
    [requestFocus]
  );

  const handleDeadlineOpenChange = useCallback(
    (id: string, open: boolean) => {
      if (open) {
        rememberFocus();
        setDeadlineOpenId(id);
        return;
      }
      setDeadlineOpenId(null);
      restoreFocus(id);
    },
    [rememberFocus, restoreFocus]
  );

  const handleColorOpenChange = useCallback(
    (id: string, open: boolean) => {
      if (open) {
        rememberFocus();
        setColorOpenId(id);
        return;
      }
      setColorOpenId(null);
      restoreFocus(id);
    },
    [rememberFocus, restoreFocus]
  );

  /**
   * 何も書かずに離れた行は片づける。
   * ただし、同じ行のメタ欄や期限のポップオーバーへ移っただけのときは残す。
   */
  const handleTitleBlur = useCallback((id: string) => {
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) {
        if (active.closest('.color-popover') || active.closest('.deadline-popover')) return;
        if (active.closest<HTMLElement>('.row')?.dataset.rowId === id) return;
      }
      taskStore.removeEmpty(id);
    });
  }, []);

  const setLabelColor = useCallback((id: string, color: LabelColor | undefined) => {
    taskStore.setLabelColor(id, color);
  }, []);

  /** Today ではラベルを追加しない。 */
  const addLabel = useCallback(
    (anchorId: string | null) => {
      if (view === 'today') return;
      setView('all');
      setDeadlineOpenId(null);
      setColorOpenId(null);
      requestFocus(taskStore.insertAfter(anchorId, { type: 'section' }));
    },
    [requestFocus, setView, view]
  );

  const setViewMode = useCallback((next: ViewMode) => {
    setView(next);
    setDeadlineOpenId(null);
    setColorOpenId(null);
  }, [setView]);

  const toggleLabelFocus = useCallback((id: string) => {
    if (focusedLabelIds.includes(id)) {
      changeLabelFocus(id, false);
      if (view === labelView(id)) setViewMode('all');
    } else {
      changeLabelFocus(id, true);
    }
  }, [focusedLabelIds, changeLabelFocus, setViewMode, view]);

  /** board の列の下から、そのラベルにタスクを足す（ラベルなしの列はルートの末尾へ） */
  const addTaskToColumn = useCallback(
    (labelId: string | null) => {
      setDeadlineOpenId(null);
      setColorOpenId(null);
      requestFocus(labelId ? taskStore.insertAfter(labelId, { asChild: true }) : taskStore.insertAfter(null));
    },
    [requestFocus]
  );

  const burstTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toggleDone = useCallback((id: string) => {
    const becomesDone = !taskStore.getState().items[id]?.done;
    if (!taskStore.toggleDone(id) || !becomesDone) return;
    if (burstTimer.current) clearTimeout(burstTimer.current);
    setBurstOrder(new Map([[id, 0]]));
    burstTimer.current = setTimeout(() => setBurstOrder(EMPTY_BURST), BURST_MS);
  }, []);

  useEffect(() => () => {
    if (burstTimer.current) clearTimeout(burstTimer.current);
  }, []);

  /** 画面のどこにいても効くショートカット */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (document.getElementById('app-settings-panel')) return;
      const mod = event.metaKey || event.ctrlKey;
      const navigationCommand = (event.altKey && /^Digit[1-9]$/.test(event.code)) || (mod && (event.code === 'KeyF' || event.code === 'Slash'));
      if (event.target instanceof Element && event.target.closest('[data-partner-surface]') && !navigationCommand) return;
      if (window.matchMedia('(max-width: 1100px)').matches && document.querySelector('.partner-workspace[data-partner-view="partner"]') &&
          !navigationCommand) return;

      if (searchOpen) {
        if (event.key === 'Escape' && !event.isComposing) {
          event.preventDefault();
          closeSearch();
        } else if (mod && event.code === 'KeyF') {
          event.preventDefault();
          searchRef.current?.focus();
          searchRef.current?.select();
        }
        return;
      }

      if (inspector) {
        if (event.key === 'Escape' && !event.isComposing) {
          event.preventDefault();
          setInspector(null);
          if (!inspector.returnFocus?.() && !listMode) requestFocus(inspector.id);
        }
        return;
      }

      if (listMode) {
        if (mod && event.code === 'KeyF' && !document.querySelector('dialog[open]')) {
          event.preventDefault();
          openSearch();
        }
        return;
      }

      if (event.key === 'Escape') {
        if (deadlineOpenId) {
          handleDeadlineOpenChange(deadlineOpenId, false);
          event.preventDefault();
          return;
        }
        if (colorOpenId) {
          handleColorOpenChange(colorOpenId, false);
          event.preventDefault();
          return;
        }
        if (helpOpen) {
          setHelpOpen(false);
          event.preventDefault();
          return;
        }
        return;
      }

      // 完了の片づけ。同じ C で、⇧ を足すと消すほうになる
      // どこにフォーカスが無くても、矢印でリストに戻ってこられるようにする
      if (!mod && !event.altKey && event.key.startsWith('Arrow')) {
        if (helpOpen || document.querySelector('.color-popover')) return;

        const active = document.activeElement;
        if (active instanceof HTMLElement) {
          // 行の中や色の選択中は、そちらの処理に任せる
          if (active.closest('.row')) return;
          if (active === searchRef.current) {
            if (event.key !== 'ArrowDown') return;
            event.preventDefault();
            requestFocus(navigationIds[0]);
            return;
          }
        }

        event.preventDefault();
        const index = activeId ? navigationIds.indexOf(activeId) : -1;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          const target =
            index >= 0
              ? (navigationIds[index + step] ?? navigationIds[index])
              : (event.key === 'ArrowDown' ? navigationIds[0] : navigationIds[navigationIds.length - 1]);
          requestFocus(target);
          return;
        }
        // ← → は、いまいる行に戻るだけ
        requestFocus(index >= 0 ? navigationIds[index] : navigationIds[0]);
        return;
      }

      if (event.altKey && event.code === 'KeyC') {
        event.preventDefault();
        if (event.shiftKey) clearCompleted();
        else fileCompleted();
        return;
      }

      if (event.altKey && event.code === 'Digit1') {
        event.preventDefault();
        setViewMode('all');
        return;
      }
      if (event.altKey && event.code === 'Digit2') {
        event.preventDefault();
        setViewMode('board');
        return;
      }

      if (event.altKey && event.code === 'Digit3') {
        event.preventDefault();
        setViewMode('today');
        return;
      }
      const focusIndex = FOCUS_SHORTCUT_CODES.findIndex((code) => code === event.code);
      if (event.altKey && !mod && !event.shiftKey && !event.isComposing && focusIndex >= 0 && focusedLabels[focusIndex]) {
        event.preventDefault();
        setViewMode(labelView(focusedLabels[focusIndex].id));
        return;
      }
      if (mod && event.code === 'KeyF') {
        event.preventDefault();
        setPartnerSide('self');
        openSearch();
        return;
      }
      if (mod && event.code === 'Slash') {
        event.preventDefault();
        setHelpOpen((open) => !open);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    listMode,
    deadlineOpenId,
    colorOpenId,
    helpOpen,
    searchOpen,
    openSearch,
    navigationIds,
    activeId,
    requestFocus,
    handleDeadlineOpenChange,
    handleColorOpenChange,
    setViewMode,
    focusedLabels,
    inspector,
    fileCompleted,
    clearCompleted,
  ]);

  const handleTitleKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    item: Item
  ) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const el = event.currentTarget;
    const mod = event.metaKey || event.ctrlKey;
    const caret = el.selectionStart;

    // ---- 行を作る / 分ける ----
    if (event.key === 'Enter' && !event.shiftKey && !mod && !event.altKey) {
      event.preventDefault();
      const created = taskStore.insertAfter(item.id, {
        type: 'task',
        asChild: item.type === 'section',
        assignedDate: view === 'today' ? todayDate : undefined,
      });
      requestFocus(created);
      return;
    }

    if (event.key === 'Enter' && event.shiftKey && !mod) {
      event.preventDefault();
      setNoteOpenId(item.id);
      requestFocus(item.id, 'note');
      return;
    }

    // ---- 詳細パネル ----
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'i') {
      event.preventDefault();
      if (item.type === 'task') openInspector({ id: item.id, focus: 'title' });
      return;
    }

    if (event.key === 'Enter' && mod) {
      event.preventDefault();
      toggleDone(item.id);
      return;
    }

    // ---- 階層 ----
    if (event.key === 'Tab' || (mod && (event.key === 'ArrowRight' || event.key === 'ArrowLeft'))) {
      event.preventDefault();
      const outdent = event.shiftKey || event.key === 'ArrowLeft';
      if (outdent) taskStore.outdent(item.id);
      else taskStore.indent(item.id);
      requestFocus(item.id, 'title', caret);
      return;
    }

    // ---- 並べ替え ----
    if (mod && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      taskStore.move(item.id, direction);
      requestFocus(item.id, 'title', caret);
      return;
    }

    // ---- 行末から右へ抜けるとメタ欄（種別 / today / 期限 / 削除）へ ----
    if (event.key === 'ArrowRight' && !mod && !event.altKey && !event.shiftKey) {
      const atEnd = caret === el.value.length && el.selectionEnd === el.value.length;
      if (atEnd && focusFirstMeta(el.closest('.row'))) event.preventDefault();
      return;
    }

    // ---- 行間の移動 ----
    if (event.key === 'ArrowUp') {
      if (moveFocus(item.id, -1)) event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown') {
      if (moveFocus(item.id, 1)) event.preventDefault();
      return;
    }

    // ---- 削除 ----
    if (event.key === 'Backspace') {
      const isEmptyLeaf =
        item.text.length === 0 &&
        !item.note &&
        !allRows.some((r) => r.item.parentId === item.id);
      if (mod || (isEmptyLeaf && caret === 0)) {
        event.preventDefault();
        removeRow(item.id);
      }
      return;
    }

    // ---- 属性（macOS のブラウザに取られない ⌥ 側に寄せている） ----
    if (event.altKey && !mod) {
      if (event.code === 'KeyT' && item.type === 'task') {
        event.preventDefault();
        taskStore.toggleToday(item.id, todayDate, timeZone);
        return;
      }
      if (event.code === 'KeyE' && item.type === 'task') {
        event.preventDefault();
        openInspector({ id: item.id, focus: 'estimate' });
        return;
      }
      // タスクならクエスト種別、ラベルなら色を順に切り替える
      if (event.code === 'KeyM') {
        event.preventDefault();
        taskStore.cycleKind(item.id);
        return;
      }
      if (event.code === 'KeyS') {
        event.preventDefault();
        addLabel(item.id);
        return;
      }
    }

    if (mod && event.code === 'KeyZ') {
      event.preventDefault();
      taskStore.undo();
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      // activeId は残しておく。矢印でここから再開できる
      el.blur();
    }
  };

  const handleNoteKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    item: Item
  ) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const el = event.currentTarget;
    const mod = event.metaKey || event.ctrlKey;

    if (event.key === 'Escape' || (event.key === 'Enter' && mod)) {
      event.preventDefault();
      if (!el.value.trim()) setNoteOpenId(null);
      requestFocus(item.id, 'title');
      return;
    }

    if (event.key === 'Backspace' && el.value.length === 0) {
      event.preventDefault();
      setNoteOpenId(null);
      requestFocus(item.id, 'title');
      return;
    }

    if (event.key === 'ArrowUp' && el.selectionStart === 0) {
      event.preventDefault();
      requestFocus(item.id, 'title');
    }
  };

  const registerTitle = useCallback((id: string, el: HTMLTextAreaElement | null) => {
    if (el) titleRefs.current.set(id, el);
    else titleRefs.current.delete(id);
  }, []);

  const registerNote = useCallback((id: string, el: HTMLTextAreaElement | null) => {
    if (el) noteRefs.current.set(id, el);
    else noteRefs.current.delete(id);
  }, []);

  const renderRows = (list: Row[]) => {
    const continuations = treeContinuations(list);
    const taskDepths = firstTaskDepths(list);
    return list.map((row, index) => renderRow(row, index, list, continuations[index], taskDepths[index]));
  };
  const renderRow = (row: Row, index = 0, rows: Row[] = [], continuations: readonly boolean[] = [], firstTaskDepth = 0) => (
    <TaskRow
      key={row.item.id}
      item={row.item}
      depth={row.depth}
      guideContinuations={continuations}
      firstTaskDepth={firstTaskDepth}
      hasChildren={(rows[index + 1]?.depth ?? 0) > row.depth}
      hiddenCount={hiddenCounts.get(row.item.id) ?? 0}
      onToggleCollapse={query.trim() ? undefined : toggleCollapse}
      context={row.context}
      todayDate={todayDate}
      timeZone={timeZone}
      todayTime={todayTime}
      todayNumber={view === 'today' ? todayNumbers.get(row.item.id) : undefined}
      burstIndex={burstOrder.get(row.item.id)}
      isActive={activeId === row.item.id}
      noteOpen={noteOpenId === row.item.id}
      deadlineOpen={deadlineOpenId === row.item.id}
      colorOpen={colorOpenId === row.item.id}
      isFocusedLabel={focusedLabelIds.includes(row.item.id)}
      registerTitle={registerTitle}
      registerNote={registerNote}
      onKeyDown={handleTitleKeyDown}
      onNoteKeyDown={handleNoteKeyDown}
      onFocusRow={setActiveId}
      onTextChange={taskStore.setText}
      onNoteChange={taskStore.setNote}
      onToggleDone={toggleDone}
      onToggleToday={(id) => taskStore.toggleToday(id, todayDate, timeZone)}
      onCycleKind={taskStore.cycleKind}
      onSetDeadline={taskStore.setDeadline}
      onDeadlineOpenChange={handleDeadlineOpenChange}
      onColorOpenChange={handleColorOpenChange}
      onRemove={removeRow}
      onTitleBlur={handleTitleBlur}
      onSetLabelColor={setLabelColor}
      onToggleLabelFocus={toggleLabelFocus}
      onInspect={(id) => openInspector({ id, focus: 'title' })}
    />
  );

  const inspected = inspector ? items[inspector.id] : undefined;
  const showInspector = isLive(inspected) && inspected.type === 'task';
  const closeInspector = () => {
    const id = inspector?.id;
    setInspector(null);
    if (id && !inspector?.returnFocus?.() && !listMode) requestFocus(id);
  };

  return (
    <section ref={pageRef} className={`page${view === 'board' ? ' page--board' : ''}${indexLabels.length > 0 ? ' page--indexed' : ''}`}>
      {openSettings && (
        <TodoList listRef={listRef} openSettings={openSettings} items={items} rows={activeRows} allRows={allRows} completing={burstOrder} todayDate={todayDate}
          view={view} personal={personal}
          editing={editing} onEdit={() => {
            if (view === 'board' || (focusedLabelId && !selectedLabel)) setViewMode('all');
            setPartnerSide('self');
            setEditing(!editing);
            window.scrollTo(0, 0);
          }}
          remaining={stats.remaining}
          hiddenCounts={hiddenCounts} onCollapse={toggleCollapse}
          onView={setViewMode}
          onSearch={openSearch} onToggle={toggleDone}
          onInspect={(id, origin) => openInspector({ id, focus: 'title', returnFocus: () => {
            if (!origin.isConnected) return false;
            origin.focus({ preventScroll: true });
            return true;
          } })} />
      )}
      {editing && <TaskScrollRail controls="task-scroll-content" />}
      {!listMode && <>
      <div className="tasks-toolbar">
        <div ref={viewSwitchRef} className="view-switch" role="tablist" aria-label={t('表示', 'View')}>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'all'}
            className={`view-switch-btn${view === 'all' ? ' active' : ''}`}
            onClick={() => setViewMode('all')}
            title="⌥1"
          >
            {t('all', 'All')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'board'}
            className={`view-switch-btn${view === 'board' ? ' active' : ''}`}
            onClick={() => setViewMode('board')}
            title="⌥2"
          >
            {t('board', 'Board')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'today'}
            className={`view-switch-btn${view === 'today' ? ' active' : ''}`}
            onClick={() => setViewMode('today')}
            title="⌥3"
          >
            {t('today', 'Today')}
            <span className="view-switch-count">{todayNumbers.size}</span>
          </button>
          {focusedLabels.map((label, index) => (
            <button
              key={label.id}
              type="button"
              role="tab"
              aria-selected={view === labelView(label.id)}
              aria-label={label.text.trim() || t('無題のラベル', 'Untitled label')}
              aria-keyshortcuts={focusShortcut(index) ? `Alt+${index + 4}` : undefined}
              className={`view-switch-btn view-switch-btn--focus${view === labelView(label.id) ? ' active' : ''}`}
              onClick={() => setViewMode(labelView(label.id))}
              title={`${label.text.trim() || t('無題のラベル', 'Untitled label')}${focusShortcut(index) ? ` (${focusShortcut(index)})` : ''}`}
              style={label.color ? { '--focus-label-color': LABEL_COLORS[label.color] } as CSSProperties : undefined}
            >
              <span className="view-switch-dot" aria-hidden />
              <span className="view-switch-label">{label.text.trim() || t('無題のラベル', 'Untitled label')}</span>
            </button>
          ))}
        </div>

        <button
          ref={searchButtonRef}
          type="button"
          className="ghost-btn tasks-search-btn"
          onClick={() => { setPartnerSide('self'); openSearch(); }}
          title={t('検索（⌘F）', 'Search (⌘F)')}
          aria-label={t('検索', 'Search')}
          aria-haspopup="dialog"
        >
          <Search size={16} aria-hidden />
        </button>

        <button
          type="button"
          className="ghost-btn tasks-help-btn"
          onClick={() => setHelpOpen(true)}
          title="⌘/"
          aria-label={t('ヘルプ', 'Help')}
        >
          ?
        </button>
        {editing && <Mascot handoff />}
      </div>
      {focusSaveError ? <p className="focus-sync-error" role="alert">{focusSaveError}</p> : null}
      <PartnerWorkspace enabled={view === 'all'} side={partnerSide} onSideChange={setPartnerSide}>
      <div className={`tasks-layout${indexLabels.length > 0 ? ' has-index' : ''}`}>
        {indexLabels.length > 0 ? (
          <nav className="label-index" aria-label={t('ラベルの目次', 'Label index')}>
            <ul className="label-index-list">
              {indexLabels.map(({ item }) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`label-index-link${currentLabelId === item.id ? ' is-current' : ''}`}
                    aria-current={currentLabelId === item.id ? 'location' : undefined}
                    title={item.text.trim() || t('無題のラベル', 'Untitled label')}
                    onClick={() => {
                      setCurrentLabelId(item.id);
                      document.getElementById(`label-${item.id}`)?.scrollIntoView({
                        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                        block: 'start',
                      });
                    }}
                  >
                    <span
                      className="label-index-mark"
                      style={{ backgroundColor: item.color ? LABEL_COLORS[item.color] : undefined }}
                      aria-hidden
                    />
                    <span className="label-index-name">{item.text.trim() || t('無題のラベル', 'Untitled label')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <div className="tasks-content">
      {view === 'board' ? (
        <div className="board" role="list" aria-label={t('ラベルごとの列', 'Columns by label')}>
          {boardColumns.map((column) => (
            <section
              key={column.key}
              className="board-col"
              role="listitem"
              style={column.label?.item.color
                ? { '--board-color': LABEL_COLORS[column.label.item.color] } as CSSProperties
                : undefined}
            >
              <div className="board-col-head">
                {column.label ? (
                  <ul className="row-list">{renderRow(column.label)}</ul>
                ) : (
                  <p className="board-col-title">{t('ラベルなし', 'No label')}</p>
                )}
                <span className="board-col-count" title={t('残っているタスク', 'Remaining tasks')}>
                  {column.remaining}
                </span>
              </div>
              <ul className="row-list board-col-list">{renderRows(column.rows)}</ul>
              <button
                type="button"
                className="board-add"
                onClick={() => addTaskToColumn(column.label?.item.id ?? null)}
              >
                {t('+ タスク', '+ Task')}
              </button>
            </section>
          ))}
        </div>
      ) : (
        <ul className="row-list">{renderRows(activeRows)}</ul>
      )}

      {editing && !activeRows.length && !query && view !== 'board' ? (
        <button className="ghost-btn" type="button" onClick={() => requestFocus(taskStore.insertAfter(focusedLabelId, {
          asChild: !!focusedLabelId, assignedDate: view === 'today' ? todayDate : undefined,
        }))}>{t('＋ 新しいタスク', '+ New task')}</button>
      ) : activeRows.length === 0 ? (
        <p className="muted row-list-empty">
          {query
            ? t('一致するタスクはありません。', 'No matching tasks.')
            : view === 'today'
              ? t('⌥T で today に入れると、ここに並びます。', 'Press ⌥T to add a task to Today.')
              : t('Enter で新しい行を作れます。', 'Press Enter to add a row.')}
        </p>
      ) : null}

      {view === 'today' && todayCleared ? (
        <p className="today-cleared">{t('today は全部完了', 'All done for today')}</p>
      ) : null}

      <div className="tasks-footer">
        {view === 'today' ? <TodayRecommendations items={items} todayDate={todayDate} todayTime={todayTime} /> : null}
        <div className="tasks-footer-top">
          <span className="muted tasks-count">
            <b>{stats.remaining}</b> {t('残り', 'left')}
            {stats.remainingMinutes > 0 ? (
              <>
                {' · '}
                <b title={view === 'today' ? t('today に残っているタスクの作業想定時間の合計', 'Estimated time left today') : t('残っているタスクの作業想定時間の合計', 'Estimated time left')}>
                  {formatEstimate(stats.remainingMinutes)}
                </b>
              </>
            ) : null}
          </span>
          <div className="tasks-footer-actions">
            {view !== 'today' ? (
              <button
                type="button"
                className="ghost-btn"
                onClick={() => addLabel(activeRows[activeRows.length - 1]?.item.id ?? null)}
              >
                {t('+ ラベル（⌥S）', '+ Label (⌥S)')}
              </button>
            ) : null}
            {/* 位置が変わらないよう常に出しておく。整理は何度押しても害がないので、いつでも押せる */}
            <button
              type="button"
              className="ghost-btn"
              onClick={fileCompleted}
              title={t('完了したタスクを完了済みへ移す（⌥C）', 'Move finished tasks to Completed (⌥C)')}
            >
              {t('完了を整理（⌥C）', 'File completed (⌥C)')}
            </button>
            <button
              type="button"
              className="ghost-btn is-danger-on-hover"
              onClick={clearCompleted}
              disabled={!canClearCompleted}
              title={t('完了したタスクを削除（⌥⇧C）', 'Delete completed tasks (⌥⇧C)')}
            >
              {t('完了を削除（⌥⇧C）', 'Delete completed (⌥⇧C)')}
            </button>
          </div>
        </div>

        <ul className="tasks-legend" aria-label={t('キーボードの手引き', 'Keyboard shortcuts')}>
          {FOOTER_SHORTCUTS.map((shortcut) => (
            <li key={`${shortcut.keys}-${shortcut.label}`} className="tasks-legend-item">
              <kbd>{shortcut.keys}</kbd>
              <span>{shortcut.label}</span>
            </li>
          ))}
        </ul>
      </div>

      {doneCount > 0 ? (
        <section className={`done-shelf${shelfOpen ? ' is-open' : ''}`}>
          <div className="done-shelf-head">
            <button
              type="button"
              className="done-shelf-toggle"
              onClick={() => setCompletedOpen((open) => !open)}
              aria-expanded={shelfOpen}
            >
              <ChevronRight size={14} className="done-shelf-caret" aria-hidden />
              <span>{t('完了済み', 'Completed')}</span>
              <span className="done-shelf-count">{doneCount}</span>
            </button>
          </div>
          {shelfOpen ? (
            <ul className="row-list done-shelf-list">{renderRows(doneRows)}</ul>
          ) : null}
        </section>
      ) : null}
        </div>
      </div>
      </PartnerWorkspace>
      </>}

      {helpOpen ? <KeyboardHelp onClose={() => setHelpOpen(false)} /> : null}

      {searchOpen ? (
        <div className="task-search-backdrop" role="dialog" aria-modal="true" aria-label={t('検索', 'Search')} onClick={closeSearch}>
          <div
            ref={searchPanelRef}
            className="task-search-panel"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== 'Tab') return;
              const focusable = searchPanelRef.current?.querySelectorAll<HTMLElement>('input, button');
              if (!focusable?.length) return;
              const first = focusable[0];
              const last = focusable[focusable.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
              }
            }}
          >
            <div className="task-search-field">
              <Search size={18} aria-hidden />
              <input
                ref={searchRef}
                autoFocus
                value={query}
                placeholder={listMode ? t('タスク・成果・資料を検索', 'Search tasks, results and files') : t('検索', 'Search')}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === 'Enter' && searchResults[0]) {
                    event.preventDefault();
                    chooseSearchResult(searchResults[0]);
                  } else if (event.key === 'ArrowDown' && searchResults.length > 0) {
                    event.preventDefault();
                    searchPanelRef.current?.querySelector<HTMLButtonElement>('.task-search-result')?.focus();
                  }
                }}
                aria-label={t('タスクを検索', 'Search tasks')}
              />
              <button type="button" className="task-search-close" onClick={closeSearch} aria-label={t('検索を閉じる', 'Close search')} title={t('閉じる', 'Close')}>
                <X size={17} aria-hidden />
              </button>
            </div>
            {query.trim() ? (
              <div className="task-search-matches">
                {searchResults.length > 0 ? (
                  <>
                    <p className="task-search-count">{t(`${searchResults.length} 件`, `${searchResults.length} ${searchResults.length === 1 ? 'result' : 'results'}`)}</p>
                    <ul className="task-search-results">
                      {searchResults.map((row) => (
                        <li key={row.item.id}>
                          <button
                            type="button"
                            className="task-search-result"
                            onClick={() => chooseSearchResult(row)}
                            onKeyDown={(event) => {
                              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                              event.preventDefault();
                              const buttons = Array.from(searchPanelRef.current?.querySelectorAll<HTMLButtonElement>('.task-search-result') ?? []);
                              const index = buttons.indexOf(event.currentTarget);
                              const next = buttons[index + (event.key === 'ArrowDown' ? 1 : -1)];
                              (next ?? (event.key === 'ArrowUp' ? searchRef.current : event.currentTarget))?.focus();
                            }}
                          >
                            <span className="task-search-result-title">{row.item.text.trim() || t('無題', 'Untitled')}</span>
                            <span className="task-search-result-meta">
                              {replyMatches.get(row.item.id) ?? (row.item.type === 'section' ? t('ラベル', 'Label') : row.item.filed ? t('完了済み', 'Completed') : parentPath(row.item, items) || t('タスク', 'Task'))}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : <p className="task-search-empty">{t('一致するタスクはありません。', 'No matching tasks.')}</p>}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {listMode && showInspector && <div className="todo-scrim" onClick={closeInspector} />}
      {showInspector ? (
        <TaskInspector
          key={inspected.id} personal={personal}
          intent={listMode ? {
            complete: () => { toggleDone(inspected.id); closeInspector(); },
            delegate: !inspected.done ? () => { closeInspector(); listRef.current?.openAgent(inspected.id); } : undefined,
            inspect: id => openInspector({ id, focus: 'title', returnFocus: inspector?.returnFocus }),
            step: (id, action) => {
              if (action === 'delegate' && !hasOpenSubtasks(items, id) && listRef.current?.openAgent(id)) {
                closeInspector();
                return;
              }
              if (listRef.current?.resume(id)) { closeInspector(); return; }
              if (action === 'complete' && !hasOpenSubtasks(items, id)) toggleDone(id);
              else openInspector({ id, focus: 'title', returnFocus: inspector?.returnFocus });
            },
          } : undefined}
          item={inspected}
          items={items}
          initialFocus={inspector?.focus ?? 'title'}
          todayDate={todayDate}
          timeZone={timeZone}
          onClose={closeInspector}
          onTextChange={taskStore.setText}
          onNoteChange={taskStore.setNote}
          onCompletionCriteriaChange={taskStore.setCompletionCriteria}
          onSetDeadline={taskStore.setDeadline}
          onToggleToday={(id) => taskStore.toggleToday(id, todayDate, timeZone)}
          onSetEstimate={taskStore.setEstimate}
          onSetKind={taskStore.setKind}
          onRemove={(id) => {
            setInspector(null);
            if (listMode) listRef.current?.deleteConfirmed(id);
            else removeRow(id);
          }}
          onAddAttachment={taskStore.addAttachment}
          onRemoveAttachment={taskStore.removeAttachment}
        />
      ) : null}
    </section>
  );
}
