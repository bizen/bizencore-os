import { t } from '../../lib/i18n';
import { CalendarDays, CalendarMinus, Check, CircleCheck, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { batchTargets, taskStore, type BatchAction } from '../../lib/taskStore';
import type { ItemMap, Row } from '../../lib/taskModel';
import { DeletionStack, type DeletionNotice } from './DeletionStack';

type Confirmation = { targets: string[]; snapshot: ItemMap; extra: number; botWork: boolean };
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
      setError(t('変更できませんでした。対象のタスクを確認してください。', 'Couldn’t save changes. Check the selected tasks.'));
      return false;
    }
    const rev = taskStore.getState().rev;
    if (action === 'delete') {
      setReceipt(null);
      const title = items[targets[0]].text.trim() || t('無題', 'Untitled');
      const notice = { rev, title, count, created: Date.now() };
      setDeletions(previous => [notice, ...previous]);
    } else {
      const tasks = `${count} ${count === 1 ? 'task' : 'tasks'}`;
      const text = {
        complete: t(`${count}件完了しました`, `${tasks} completed`),
        today: t(`${count}件を今日に追加しました`, `${tasks} added to Today`),
        unschedule: t(`${count}件を今日から外しました`, `${tasks} removed from Today`),
      };
      setReceipt({ text: text[action], rev });
    }
    finish();
    return true;
  }

  function request(action: BatchAction, ids = selected, confirmed = false) {
    const targets = batchTargets(items, ids, action);
    if (!targets && action === 'complete' && items === taskStore.getState().items) {
      setError(t('未完了のサブタスクも選択するか、先に完了してください。', 'Select the unfinished subtasks too or complete them first.'));
      return false;
    }
    if (!targets || items !== taskStore.getState().items) {
      setError(t('一覧が更新されました。対象を確認してもう一度操作してください。', 'The list changed. Check the selection and try again.'));
      return false;
    }
    if (confirmed) return apply(action, targets);
    const extra = targets.length - ids.length;
    const botWork = action === 'delete' && targets.some(hasBotWork);
    if (action === 'delete' && (active || extra || botWork)) {
      setConfirmation({ targets, extra, snapshot: items, botWork });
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
      }}>{all ? t('選択解除', 'Deselect all') : t('すべて選択', 'Select all')}</button>
      <strong aria-live="polite">{selected.length ? t(`${selected.length}件を選択`, `${selected.length} selected`) : t('一括編集', 'Edit tasks')}</strong>
      <button type="button" className="batch-exit" ref={exit} onClick={finish}>{t('終了', 'Done')}</button>
    </header>,
    controls: <>
      {active && <div className="batch-bottom">
        {error && <p role="alert">{error}</p>}
        <div className="batch-bar" role="group" aria-label={t('選択したタスクの操作', 'Actions for selected tasks')}>
          <button type="button" disabled={!selected.length} onClick={() => request(scheduled ? 'unschedule' : 'today')}>
            {scheduled ? <CalendarMinus /> : <CalendarDays />}{scheduled ? t('今日から外す', 'Skip today') : t('今日に追加', 'Add to Today')}
          </button>
          <button type="button" disabled={!canComplete} onClick={() => request('complete')}><CircleCheck />{t('完了', 'Complete')}</button>
          <button type="button" className="batch-danger" disabled={!selected.length} onClick={() => request('delete')}><Trash2 />{t('削除', 'Delete')}</button>
        </div>
      </div>}
      {confirmation && <dialog className="todo-sheet batch-confirm" ref={confirm} aria-labelledby="batch-confirm-title"
        onCancel={() => setConfirmation(null)} onClick={event => { if (event.target === event.currentTarget) setConfirmation(null); }}>
        <div>
          <h2 id="batch-confirm-title">{t(`${t(`${confirmation.targets.length}件を削除`, `Delete ${confirmation.targets.length} ${confirmation.targets.length === 1 ? 'task' : 'tasks'}`)}しますか？`, `Delete ${confirmation.targets.length} ${confirmation.targets.length === 1 ? 'task' : 'tasks'}?`)}</h2>
          {confirmation.extra > 0 && <p>{t(`選択したタスクのほかに、子タスク${confirmation.extra}件も含まれます。`, `This includes ${confirmation.extra} additional ${confirmation.extra === 1 ? 'subtask' : 'subtasks'}.`)}</p>}
          {confirmation.botWork && <p>{t('Botに依頼中のタスクがあります。削除してもBot側の作業が続く場合があります。', 'Some tasks are assigned to bots. The bots may keep working after deletion.')}</p>}
          <button type="button" autoFocus onClick={() => setConfirmation(null)}>{t('キャンセル', 'Cancel')}</button>
          <button type="button" className="batch-danger" onClick={() => {
            if (confirmation.snapshot !== taskStore.getState().items) {
              setConfirmation(null);
              setError(t('一覧が更新されました。対象を確認してもう一度操作してください。', 'The list changed. Check the selection and try again.'));
            } else apply('delete', confirmation.targets);
          }}>{t(`${confirmation.targets.length}件を削除`, `Delete ${confirmation.targets.length} ${confirmation.targets.length === 1 ? 'task' : 'tasks'}`)}</button>
        </div>
      </dialog>}
      {!active && error && <div className="batch-receipt" role="alert">{error}</div>}
      {!active && !error && deletions.length > 0 && <DeletionStack cards={deletions} setCards={setDeletions} />}
      {!active && !error && receipt && receipt.rev === taskStore.getState().rev && <div className="batch-receipt" role="status">
        <Check size={18} />{receipt.text}
        <button type="button" onClick={() => {
          if (receipt.rev === taskStore.getState().rev) taskStore.undo();
          setReceipt(null);
        }}><Undo2 size={17} />{t('元に戻す', 'Undo')}</button>
      </div>}
    </>,
  };
}
