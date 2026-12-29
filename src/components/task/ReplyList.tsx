import { t } from '../../lib/i18n';
import { ArrowUp } from 'lucide-react';
import { Component, createRef, type ReactNode } from 'react';

type Props = { children: ReactNode; unread?: ReadonlyMap<string, number> };
type Anchor = { element?: Element; top: number; target: string };

// Measure before React moves keyed rows. A layout effect would see only the new order.
export class ReplyList extends Component<Props, { jump: string | null }> {
  state = { jump: null as string | null };
  private list = createRef<HTMLUListElement>();

  getSnapshotBeforeUpdate(previous: Props): Anchor | null {
    const list = this.list.current;
    if (!list || !previous.unread || !this.props.unread) return null;
    const arrived = new Set<string>();
    for (const [id, attempt] of this.props.unread) {
      if (previous.unread.get(id) !== attempt) arrived.add(id);
    }
    if (!arrived.size || (!window.scrollY && !document.querySelector('textarea:focus, input:focus, dialog[open], .inspector, .todo-panel'))) return null;
    const element = Array.from(list.children).find(row =>
      !arrived.has((row as HTMLElement).dataset.rowId!) && row.getBoundingClientRect().bottom > 0);
    return { element, top: element?.getBoundingClientRect().top ?? 0, target: [...arrived][0] };
  }

  componentDidUpdate(_previous: Props, _state: unknown, anchor: Anchor | null) {
    if (!anchor) return;
    if (anchor.element?.isConnected) window.scrollBy(0, anchor.element.getBoundingClientRect().top - anchor.top);
    this.setState({ jump: anchor.target });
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
