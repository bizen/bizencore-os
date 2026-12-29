import { t } from '../../lib/i18n';
import { useContext, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { DesktopInspectorContext } from '../../lib/desktopInspector';

const CONTROLS = 'summary, a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])';

export function InspectorDialog({ label, heading, onClose, children }: { label: string; heading?: string; onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLElement>(null);
  const desktop = useContext(DesktopInspectorContext);
  const host = desktop?.host;
  const setOpen = desktop?.setOpen;
  useLayoutEffect(() => {
    if (!host || !setOpen) return;
    setOpen(true);
    return () => setOpen(false);
  }, [host, setOpen]);
  const modal = !!heading;
  useLayoutEffect(() => {
    if (!modal) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    panelRef.current?.querySelector<HTMLButtonElement>('.inspector-head button')?.focus({ preventScroll: true });
    return () => { root.style.overflow = previous; };
  }, [modal]);
  const drag = useRef<{ id: number; start: number } | null>(null);
  const endDrag = (event: PointerEvent, cancelled = false) => {
    const panel = panelRef.current;
    if (!panel || drag.current?.id !== event.pointerId) return;
    const distance = Math.max(0, event.clientY - drag.current.start);
    drag.current = null;
    const close = !cancelled && distance > Math.min(100, panel.clientHeight * .22);
    const transform = panel.style.transform;
    panel.style.removeProperty('transform');
    if (!transform || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (close) onClose();
      return;
    }
    const release = panel.animate([{ transform }, { transform: close ? 'translateY(100%)' : 'none' }],
      { duration: close ? 155 : 205, easing: 'cubic-bezier(.18,.82,.24,1)', fill: close ? 'forwards' : 'none' });
    if (close) release.onfinish = () => { if (panel.isConnected) onClose(); };
  };
  const moveFocus = (current: EventTarget | null, direction: -1 | 1) => {
    const controls = [...(panelRef.current?.querySelectorAll<HTMLElement>(CONTROLS) ?? [])]
      .filter(element => element.getClientRects().length > 0);
    if (!controls.length) return;
    const index = controls.indexOf(current as HTMLElement);
    controls[index < 0 ? (direction === 1 ? 0 : controls.length - 1)
      : (index + direction + controls.length) % controls.length].focus();
  };
  const panel = (
    <aside ref={panelRef} className="inspector" data-intent={!!heading || undefined} aria-modal={!!heading || undefined} role="dialog" aria-label={label}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
        if (event.key === 'Tab') { event.preventDefault(); moveFocus(event.target, event.shiftKey ? -1 : 1); return; }
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        const target = event.target;
        if (!event.altKey && target instanceof HTMLTextAreaElement) {
          if (target.selectionStart !== target.selectionEnd) return;
          if (event.key === 'ArrowUp' && target.selectionStart !== 0) return;
          if (event.key === 'ArrowDown' && target.selectionStart !== target.value.length) return;
        } else if (!event.altKey && (target instanceof HTMLSelectElement ||
          (target instanceof HTMLInputElement && (target.type === 'date' || target.type === 'time')))) return;
        event.preventDefault();
        moveFocus(target, event.key === 'ArrowUp' ? -1 : 1);
      }}>
      <div className="inspector-head"
        onPointerDown={event => {
          if (!modal || !event.isPrimary || event.button !== 0 || !matchMedia('(max-width: 640px)').matches
            || (event.target as Element).closest('button')) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, start: event.clientY };
        }}
        onPointerMove={event => {
          if (drag.current?.id !== event.pointerId || !panelRef.current) return;
          panelRef.current.style.transform = `translateY(${Math.max(0, event.clientY - drag.current.start)}px)`;
        }}
        onPointerUp={event => endDrag(event)}
        onPointerCancel={event => endDrag(event, true)}
        onLostPointerCapture={event => endDrag(event, true)}>
        <span className="inspector-kicker">{heading ?? t('詳細', 'Details')}</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('閉じる（Esc）', 'Close (Esc)')} title={t('閉じる（Esc）', 'Close (Esc)')}>
          <X size={16} aria-hidden />
        </button>
      </div>
      {host ? <div className="desktop-inspector-content">{children}</div> : children}
    </aside>
  );
  return host ? createPortal(panel, host) : panel;
}
