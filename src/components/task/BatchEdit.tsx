import { CalendarDays, CalendarMinus, Check, CircleCheck, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { batchTargets, taskStore, type BatchAction } from '../../lib/taskStore';
import type { ItemMap, Row } from '../../lib/taskModel';
import { DeletionStack, type DeletionNotice } from './DeletionStack';

type Confirmation = { action: 'delete' | 'complete'; targets: string[]; snapshot: ItemMap; extra: number; botWork: boolean };
type Receipt = { text: string; rev: number };

export function useBatchEdit(tasks: Row[], items: ItemMap, todayDate: string, hasBotWork: (id: string) => boolean) {
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [deletions, setDeletions] = useState<DeletionNotice[]>([]);
  const [error, setError] = useState('');
  const confirm = useRef<HTMLDialogElement>(null);
  const exit = useRef<HTMLButtonElement>(null);
  const active = selection !== null;
  const available = active ? tasks.map(({ item }) => item.id) : [];
  const selected = available.filter(id => selection?.has(id));
  const all = !!selected.length && selected.length === available.length;
  const scheduled = !!selected.length && selected.every(id => {
    const date = items[id].assignedDate;
    return date && date <= todayDate;
  });
  const canComplete = selected.some(id => !items[id].done);

  function finish() {
    setSelection(null);
    setConfirmation(null);
    setError('');
  }

  useEffect(() => {
    if (!active) return;
    exit.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !document.querySelector('dialog[open]')) finish();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [active]);

  useEffect(() => {
    if (confirmation) confirm.current?.showModal();
  }, [confirmation]);

  useEffect(() => {
    if (!receipt && !error) return;
    const timer = window.setTimeout(() => { setReceipt(null); setError(''); }, 6000);
    return () => clearTimeout(timer);
  }, [receipt, error]);

  function apply(action: BatchAction, targets: string[]) {
    const count = taskStore.batch(targets, action, todayDate);
    setConfirmation(null);
    if (!count) {
      setError('変更できませんでした。対象のタスクを確認してください。');
      return false;
    }
    const rev = taskStore.getState().rev;
    if (action === 'delete') {
      setReceipt(null);
      const title = items[targets[0]].text.trim() || '無題';
      const notice = { rev, title, count, created: Date.now() };
      setDeletions(previous => [notice, ...previous]);
    } else {
      const text = { complete: '完了しました', today: '今日に追加しました', unschedule: '今日から外しました' };
      setReceipt({ text: count + (action === 'complete' ? '件' : '件を') + text[action], rev });
    }
    finish();
    return true;
  }

  function request(action: BatchAction, ids = selected, confirmed = false) {
    const targets = batchTargets(items, ids, action);
    if (!targets || items !== taskStore.getState().items) {
      setError('一覧が更新されました。対象を確認してもう一度操作してください。');
      return false;
    }
    if (confirmed) return apply(action, targets);
    const extra = targets.length - ids.length;
    const botWork = action === 'delete' && targets.some(hasBotWork);
    if ((action === 'delete' && (active || extra || botWork)) || (action === 'complete' && extra)) {
      setConfirmation({ action, targets, extra, snapshot: items, botWork });
      return false;
    }
    return apply(action, targets);
  }

  return {
    active,
    selection,
    start() { setSelection(new Set()); setDeletions([]); setReceipt(null); setError(''); },
    swipeDelete(id: string) { return request('delete', [id]); },
    deleteConfirmed(id: string) { return request('delete', [id], true); },
    toggle(id: string) {
      setError('');
      setSelection(current => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    header: <header className="todo-header batch-header">
      <button type="button" disabled={!available.length} onClick={() => {
        setError('');
        setSelection(new Set(all ? [] : available));
      }}>{all ? '選択解除' : 'すべて選択'}</button>
      <strong aria-live="polite">{selected.length ? selected.length + '件を選択' : '一括編集'}</strong>
      <button type="button" className="batch-exit" ref={exit} onClick={finish}>終了</button>
    </header>,
    controls: <>
      {active && <div className="batch-bottom">
        {error && <p role="alert">{error}</p>}
        <div className="batch-bar" role="group" aria-label="選択したタスクの操作">
          <button type="button" disabled={!selected.length} onClick={() => request(scheduled ? 'unschedule' : 'today')}>
            {scheduled ? <CalendarMinus /> : <CalendarDays />}{scheduled ? '今日から外す' : '今日に追加'}
          </button>
          <button type="button" disabled={!canComplete} onClick={() => request('complete')}><CircleCheck />完了</button>
          <button type="button" className="batch-danger" disabled={!selected.length} onClick={() => request('delete')}><Trash2 />削除</button>
        </div>
      </div>}
      {confirmation && <dialog className="todo-sheet batch-confirm" ref={confirm} aria-labelledby="batch-confirm-title"
        onCancel={() => setConfirmation(null)} onClick={event => { if (event.target === event.currentTarget) setConfirmation(null); }}>
        <div>
          <h2 id="batch-confirm-title">{confirmation.targets.length}件を{confirmation.action === 'delete' ? '削除' : '完了'}しますか？</h2>
          {confirmation.extra > 0 && <p>選択したタスクのほかに、子タスク{confirmation.extra}件も含まれます。</p>}
          {confirmation.botWork && <p>Botに依頼中のタスクがあります。削除してもBot側の作業が続く場合があります。</p>}
          <button type="button" autoFocus onClick={() => setConfirmation(null)}>キャンセル</button>
          <button type="button" className={confirmation.action === 'delete' ? 'batch-danger' : ''} onClick={() => {
            if (confirmation.snapshot !== taskStore.getState().items) {
              setConfirmation(null);
              setError('一覧が更新されました。対象を確認してもう一度操作してください。');
            } else apply(confirmation.action, confirmation.targets);
          }}>{confirmation.targets.length}件を{confirmation.action === 'delete' ? '削除' : '完了'}</button>
        </div>
      </dialog>}
      {!active && error && <div className="batch-receipt" role="alert">{error}</div>}
      {!active && !error && deletions.length > 0 && <DeletionStack cards={deletions} setCards={setDeletions} />}
      {!active && !error && receipt && receipt.rev === taskStore.getState().rev && <div className="batch-receipt" role="status">
        <Check size={18} />{receipt.text}
        <button type="button" onClick={() => {
          if (receipt.rev === taskStore.getState().rev) taskStore.undo();
          setReceipt(null);
        }}><Undo2 size={17} />元に戻す</button>
      </div>}
    </>,
  };
}
