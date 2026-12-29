import { t } from '../../lib/i18n';
import { ChevronUp, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from 'react';
import { taskStore } from '../../lib/taskStore';

const undoMs = 6000;
const exitMs = 260;

export type DeletionNotice = {
  rev: number;
  title: string;
  count: number;
  created: number;
  renewed?: number;
  removeAt?: number;
  leaving?: 'restored' | 'expired';
};

// Leave time for the restored state to sync before the 60s file cleanup.
function expires(card: DeletionNotice) {
  return card.removeAt ?? Math.min((card.renewed ?? card.created) + undoMs, card.created + 45000);
}

export function DeletionStack({ cards, setCards }: {
  cards: DeletionNotice[];
  setCards: Dispatch<SetStateAction<DeletionNotice[]>>;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [expandedFor, setExpandedFor] = useState<number>();
  const visible = cards.filter(card => card.leaving || taskStore.deletionStatus(card.rev) !== 'stale');
  const active = visible.filter(card => !card.leaving);
  const front = active[0]?.rev;
  const expanded = active.length > 1 && expandedFor === front;

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [front, expanded]);

  useEffect(() => {
    if (!cards.length) return;
    const due = Math.min(...cards.map(expires));
    const timer = window.setTimeout(() => {
      const now = Date.now();
      const motion = matchMedia('(prefers-reduced-motion: no-preference)').matches;
      setCards(current => current.flatMap<DeletionNotice>(card => {
        if (expires(card) > now) return [card];
        if (card.leaving || !motion) return [];
        return [{ ...card, leaving: 'expired', removeAt: now + exitMs }];
      }));
    }, Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [cards, setCards]);

  function restore(card: DeletionNotice, now: number) {
    if (now >= expires(card) || !taskStore.undoDeletion(card.rev)) return;
    const motion = matchMedia('(prefers-reduced-motion: no-preference)').matches;
    const promote = front === card.rev && visible.find(item => item !== card && !item.leaving && expires(item) > now);
    setCards(visible.flatMap<DeletionNotice>(item => {
      if (item === promote) return [{ ...item, renewed: now }];
      if (item !== card) return [item];
      return motion ? [{ ...item, leaving: 'restored', removeAt: now + exitMs }] : [];
    }));
  }

  if (!visible.length) return null;
  return <div className="deletion-space" data-expanded={expanded || undefined}
    style={{ '--cards': Math.max(1, Math.min(active.length, 3)) } as CSSProperties}>
    <div className="deletion-stack" ref={list} role="region" aria-label={t('削除の取り消し', 'Undo deletion')}>
      {visible.map((card, index) => {
        const depth = active.indexOf(card);
        const hidden = !!card.leaving || (!expanded && depth > 0);
        return <div key={card.rev} className="deletion-slot" data-leaving={card.leaving}
          aria-hidden={hidden} inert={hidden}
          style={{ '--depth': Math.max(0, depth), zIndex: visible.length - index } as CSSProperties}>
          <DeletionCard card={card} front={depth === 0} restore={restore}>
            {depth === 0 && active.length > 1 && <button type="button" className="deletion-toggle"
              aria-expanded={expanded} onClick={() => setExpandedFor(expanded ? undefined : front)}>
              {expanded ? t('閉じる', 'Close') : t(`ほか${active.length - 1}件`, `${active.length - 1} more`)}<ChevronUp size={14} />
            </button>}
          </DeletionCard>
        </div>;
      })}
    </div>
  </div>;
}

function DeletionCard({ card, front, restore, children }: {
  card: DeletionNotice; front: boolean; restore: (card: DeletionNotice, now: number) => void; children: React.ReactNode;
}) {
  const blocked = taskStore.deletionStatus(card.rev) === 'blocked';
  const message = blocked ? t('先に親タスクを戻してください', 'Restore the parent task first') : card.count === 1 ? t('削除しました', 'Task deleted') : t(`${card.count}件を削除しました`, `${card.count} tasks deleted`);
  return <div className="deletion-card" data-front={front || undefined}>
      <span className="deletion-clock" aria-hidden="true">
        <svg viewBox="0 0 36 36" key={card.renewed} style={{ animationDuration: (expires(card) - (card.renewed ?? card.created)) + 'ms' }}>
          <circle cx="18" cy="18" r="16" pathLength="1" />
        </svg>
        <Trash2 size={16} />
      </span>
      <span className="deletion-detail">
        <span id={'deletion-' + card.rev} role="status"><strong>{card.title}</strong> <span>{message}</span></span>
        {children}
      </span>
      <button type="button" className="deletion-undo" aria-describedby={'deletion-' + card.rev} disabled={blocked}
        onClick={() => restore(card, Date.now())}><Undo2 size={17} />{t('元に戻す', 'Undo')}</button>
  </div>;
}
