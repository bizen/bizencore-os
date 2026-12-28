import { useLayoutEffect, useRef } from 'react';

export function fitTextarea(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  const border = el.offsetHeight - el.clientHeight;
  el.style.height = `${el.scrollHeight + border}px`;
}

export function useAutoGrow(value: string, hidden = false) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || hidden) return;
    const fit = () => fitTextarea(el);
    fit();
    let width = el.clientWidth;
    let active = true;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || el.clientWidth === width) return;
      width = el.clientWidth;
      // Changing height during resize delivery triggers a second notification in WebKit.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(el);
    const fitAfterFonts = () => { if (active) fit(); };
    void document.fonts.ready.then(fitAfterFonts);
    document.fonts.addEventListener('loadingdone', fitAfterFonts);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', fitAfterFonts);
    };
  }, [value, hidden]);
  return ref;
}
