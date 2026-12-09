import type { LucideIcon } from 'lucide-react';

/** Title and subtitle every tab uses, so a page title is the same size wherever you are. */
export const PAGE_TITLE = 'm-0 text-[18px] font-bold tracking-tight text-text';
export const PAGE_SUBTITLE = 'm-0 mt-0.5 text-[12.5px] text-muted';

interface EmptyStateProps {
  testId: string;
  icon: LucideIcon;
  title: string;
  hint: string;
  /** The one thing to do next. Omit when nothing is needed (for example a filter that matched nothing). */
  action?: { label: string; onClick: () => void };
}

/** The same empty page on every tab: an icon, what is missing, why, and one button to the next step. */
export function EmptyState({ testId, icon: Icon, title, hint, action }: EmptyStateProps) {
  return (
    <section data-testid={testId} className="surface flex flex-col items-center gap-2 px-4 py-8 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-accent/12 text-accent-text">
        <Icon size={22} aria-hidden="true" />
      </span>
      <h2 className="m-0 text-[15px] font-bold text-text">{title}</h2>
      <p className="m-0 max-w-[32ch] text-[12.5px] text-muted">{hint}</p>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="btn-primary mt-2 inline-flex min-h-[40px] items-center rounded-[var(--radius-btn)] px-4 text-[13px] font-semibold"
        >
          {action.label}
        </button>
      )}
    </section>
  );
}
