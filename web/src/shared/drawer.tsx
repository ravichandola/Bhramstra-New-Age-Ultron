import { X } from 'lucide-react';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea, [tabindex]:not([tabindex="-1"])';

/** A panel that slides in from the right over the page, for working on one thing without leaving the list. */
export function Drawer({ title, lead, icon, wide = false, onClose, footer, children }: {
  title: string;
  lead?: ReactNode;
  icon?: ReactNode;
  /** For editors and reports. */
  wide?: boolean;
  onClose: () => void;
  /** Stays in view under the scrolling body. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const scroll = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = scroll;
      before?.focus();
    };
  }, []);

  // Content that replaces itself (a saved editor) drops the focus; bring it back so Escape and Tab keep working.
  useEffect(() => {
    if (document.activeElement === document.body) panel.current?.focus();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return onClose();
    if (e.key !== 'Tab') return;
    const all = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const edge = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === edge || document.activeElement === panel.current) {
      e.preventDefault();
      (e.shiftKey ? all.at(-1) : all[0])?.focus();
    }
  };

  return createPortal(
    <div className="drawer-backdrop" onKeyDown={onKeyDown} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="drawer-panel" data-wide={wide || undefined}>
        <header className="flex items-center gap-3 border-b border-line px-5 py-4">
          {icon}
          <span className="min-w-0 flex-1">
            <h2 id={titleId} className="m-0 truncate text-[17px] font-bold text-text">{title}</h2>
            {lead && <p className="m-0 truncate text-[13px] text-muted">{lead}</p>}
          </span>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-muted hover:bg-text/8 hover:text-text">
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3.5">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
