import { t } from '../../lib/i18n';
import { ArrowUp } from 'lucide-react';
import { Component, createRef, type ReactElement } from 'react';

type Props = { children: ReactElement[]; unread?: ReadonlyMap<string, number> };
type Anchor = { element?: Element; top: number; target: string };
type Positions = Map<Element, number>;

// Measure before React moves keyed rows. A layout effect would see only the new order.
export class ReplyList extends Component<Props, { jump: string | null }> {
  state = { jump: null as string | null };
  private list = createRef<HTMLUListElement>();
  private shifts: Animation[] = [];

  getSnapshotBeforeUpdate(previous: Props): Anchor | Positions | null {
    const list = this.list.current;
    if (!list) return null;
    const anchor = this.replyAnchor(list, previous);
    if (anchor) return anchor;
    if (previous.children.length === this.props.children.length) return null;
    const positions: Positions = new Map();
    if (previous.children.length === this.props.children.length + 1 && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      for (const row of list.children) {
        const { top, bottom } = row.getBoundingClientRect();
        if (top > window.innerHeight) break;
        if (bottom > 0) positions.set(row, top);
      }
      const composer = list.nextElementSibling;
      if (composer?.matches('.todo-composer:not([hidden])')) positions.set(composer, composer.getBoundingClientRect().top);
    }
    return positions;
  }

  private replyAnchor(list: HTMLUListElement, previous: Props): Anchor | null {
    if (!previous.unread || !this.props.unread) return null;
    const arrived = new Set<string>();
    for (const [id, attempt] of this.props.unread) {
      if (previous.unread.get(id) !== attempt) arrived.add(id);
    }
    if (!arrived.size || (!window.scrollY && !document.querySelector('textarea:focus, input:focus, dialog[open], .inspector, .todo-panel'))) return null;
    const element = Array.from(list.children).find(row =>
      !arrived.has((row as HTMLElement).dataset.rowId!) && row.getBoundingClientRect().bottom > 0);
    return { element, top: element?.getBoundingClientRect().top ?? 0, target: [...arrived][0] };
  }

  componentDidUpdate(_previous: Props, _state: unknown, snapshot: Anchor | Positions | null) {
    if (!snapshot) return;
    for (const shift of this.shifts) shift.cancel();
    this.shifts = [];
    if (snapshot instanceof Map) {
      // Retarget from the current visual positions on rapid swipes. Undo cancels any remaining movement.
      this.shifts = Array.from(snapshot)
        .filter(([row]) => row.isConnected)
        .map(([row, top]) => ({ row, dy: top - row.getBoundingClientRect().top }))
        .filter(({ dy }) => dy > 0)
        .map(({ row, dy }) => row.animate(
          { transform: [`translateY(${dy}px)`, 'translateY(0)'] },
          { duration: 240, easing: 'cubic-bezier(.22,.8,.28,1)' },
        ));
      return;
    }
    const anchor = snapshot;
    if (anchor.element?.isConnected) window.scrollBy(0, anchor.element.getBoundingClientRect().top - anchor.top);
    this.setState({ jump: anchor.target });
  }

  componentWillUnmount() {
    for (const shift of this.shifts) shift.cancel();
  }

  render() {
    const { jump } = this.state;
    return <>
      {jump && this.props.unread?.has(jump) && <button type="button" className="todo-jump" onClick={() => {
        const target = this.list.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(jump)}"] .todo-text`);
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        this.setState({ jump: null });
      }}><ArrowUp size={16} />{t('新しい返信', 'New replies')}</button>}
      <ul className="todo-list" ref={this.list}>{this.props.children}</ul>
    </>;
  }
}
