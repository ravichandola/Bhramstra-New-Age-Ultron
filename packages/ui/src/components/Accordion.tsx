import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * One section of a page that folds. Only the header shows until it is opened, so a long page is a short list of
 * titles with a count each. Open sections are controlled by the page (`open` / `onToggle`), which is how opening
 * one closes the others. The body stays mounted when closed, so filters, drafts and scroll inside it are kept.
 */
export function AccordionSection({
  id,
  title,
  count,
  open,
  onToggle,
  testId,
  children,
}: {
  id: string;
  title: string;
  count?: number | string;
  open: boolean;
  onToggle: (id: string) => void;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section className="theme-surface overflow-hidden rounded-[var(--radius-card)] border border-line bg-card" data-open={open}>
      <h2 className="m-0">
        <button
          type="button"
          id={`acc-${id}`}
          aria-expanded={open}
          aria-controls={`acc-body-${id}`}
          data-testid={testId ?? `section-${id}`}
          onClick={() => onToggle(id)}
          className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-[13.5px] font-semibold text-text"
        >
          <span>{title}</span>
          <span className="flex items-center gap-2">
            {count !== undefined && (
              <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-[12px] font-medium text-muted">{count}</span>
            )}
            <ChevronDown size={16} aria-hidden="true" className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
          </span>
        </button>
      </h2>
      <div id={`acc-body-${id}`} role="region" aria-labelledby={`acc-${id}`} hidden={!open} className="border-t border-line px-4 py-3">
        {children}
      </div>
    </section>
  );
}

/** Exclusive open state: opening a section closes the others; opening the open one folds everything. */
export const nextOpen = (current: string | null, toggled: string): string | null => (current === toggled ? null : toggled);
