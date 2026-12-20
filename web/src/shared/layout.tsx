import { Button, cx, Note } from '@bhramastra/ui';
import { createContext, useContext, type ButtonHTMLAttributes, type ReactNode } from 'react';

/**
 * Layout pieces only the Admin Console uses. Everything that looks like a control comes from @bhramastra/ui;
 * these are the page frame around it, written with Tailwind utilities on the shared tokens.
 */

export const H1 = 'm-0 text-[30px] [overflow-wrap:anywhere] font-extrabold leading-[1.2] text-text';
export const H2 = 'm-0 text-[16px] font-bold text-text';
/** A smaller heading, for quiet cards such as help text. */
export const H3 = 'm-0 text-[13.5px] font-semibold text-text';
/** Form controls side by side, wrapping on narrow screens, lined up at the bottom. */
export const ROW = 'flex flex-wrap items-end gap-3';
/** Two cards side by side, one under the other when there is no room. */
export const GRID2 = 'grid grid-cols-[repeat(auto-fit,minmax(min(360px,100%),1fr))] items-start gap-6';
/** A title on the left and actions on the right. */
export const HEAD = 'flex flex-wrap items-end justify-between gap-3';
/** Help text under a heading, with room for longer lines. */
export const PROSE = 'leading-[1.6]';
/** Every list in the console is a grid of cards; a card opens its drawer. */
export const CARDS = 'grid grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] gap-3';
export const CARD =
  'theme-surface relative flex flex-col items-start gap-1 rounded-[var(--radius-card)] border border-line bg-card p-4 text-left text-text hover:-translate-y-0.5 hover:border-accent/60';

/** The sidebar group of the open page, shown above its title. */
export const PageSection = createContext<string>('');

/** Page title, one line about the page, and optional actions on the right. */
export function PageHead({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  const section = useContext(PageSection);
  return (
    <header className={cx(HEAD, 'border-b border-line pb-5')}>
      <div className="min-w-0 flex-[1_1_440px]">
        {section && <span className="eyebrow mb-1.5" aria-hidden="true">{section}</span>}
        <h1 className={cx(H1, 'page-title')}>{title}</h1>
        {lead && <p className="m-0 mt-1.5 text-[14px] text-muted">{lead}</p>}
      </div>
      {children}
    </header>
  );
}

/** The product name and logo, at the top of the sidebar and the sign-in page. */
export function Brand({ className }: { className?: string }) {
  return (
    <div className={cx('flex items-center gap-2.5', className)}>
      <img src="/icon.png" alt="" className="size-7" />
      <span className="leading-tight">
        <b className="block font-[family-name:var(--font-brand)] text-[16px] tracking-[0.08em]">BHRAMASTRA</b>
        <small className="block text-[11.5px] text-muted">Admin console</small>
      </span>
    </div>
  );
}

/** A button that reads as a text link, for small secondary actions in a row. */
export function LinkButton({ tone = 'accent', className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'accent' | 'danger' }) {
  return (
    <button
      type={type}
      className={cx(
        'cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[13px] font-medium underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline',
        tone === 'danger' ? 'text-danger' : 'text-accent-text',
        className,
      )}
      {...rest}
    />
  );
}

/**
 * One line of a card: a title with a line of detail on the left, and a control or action on the right.
 * Lines are separated by a hairline.
 */
export function LineItem({
  title,
  detail,
  titleId,
  quiet = false,
  children,
  'data-testid': testId,
}: {
  title: ReactNode;
  detail?: ReactNode;
  titleId?: string;
  /** A normal-weight title, for lists of items rather than settings. */
  quiet?: boolean;
  children?: ReactNode;
  'data-testid'?: string;
}) {
  return (
    <div data-testid={testId} className="flex flex-wrap items-center gap-3.5 border-t border-line/70 py-3">
      <span className="flex min-w-0 flex-[1_1_260px] flex-col gap-0.5">
        <b id={titleId} className={quiet ? 'text-[13.5px] font-medium' : 'text-[14px] font-semibold'}>{title}</b>
        {detail && <small className="text-[12.5px] text-muted">{detail}</small>}
      </span>
      {children}
    </div>
  );
}

/** A full-height page with one thing in the middle: sign-in, loading, or no workspace. */
export function Centered({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        'flex min-h-screen items-center justify-center bg-[radial-gradient(800px_400px_at_50%_0%,color-mix(in_srgb,var(--accent)_14%,transparent),transparent)] p-6',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Switches between views of one page. Give each panel `role="tabpanel"` and the id `<name>-panel-<tab>`. */
export function Tabs<T extends string>({ name, label, tabs, current, onPick }: {
  name: string;
  label: string;
  tabs: ReadonlyArray<{ id: T; label: string }>;
  current: T;
  onPick: (tab: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-6 border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`${name}-tab-${t.id}`}
          aria-selected={current === t.id}
          aria-controls={`${name}-panel-${t.id}`}
          onClick={() => onPick(t.id)}
          className="-mb-px cursor-pointer border-0 border-b-2 border-solid border-transparent bg-transparent px-0.5 pb-2.5 text-[13.5px] font-medium text-muted hover:text-text aria-selected:border-accent aria-selected:text-text"
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Waiting for something that takes a moment. */
export function Loading({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-[13px] text-muted">
      <span className="size-8 animate-spin rounded-full border-[3px] border-line border-t-accent" aria-hidden="true" />
      {children}
    </div>
  );
}

/**
 * A load that failed: a plain sentence, the raw message in small print, and Retry (`useLoad`'s `reload`).
 * With `stale`, older data is still on screen below it, so it says so instead of "could not load".
 */
export function LoadError({ error, onRetry, stale = false, what = 'this page' }: { error: string; onRetry: () => void; stale?: boolean; what?: string }) {
  return (
    <Note tone="error" live="assertive" data-testid="load-error">
      <span className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col gap-0.5">
          <b className="text-[13.5px]">{stale ? `Could not refresh ${what}. The data below may be out of date.` : `Could not load ${what}.`}</b>
          <small className="text-[12px] opacity-80 [overflow-wrap:anywhere]">{error}</small>
        </span>
        <Button size="small" onClick={onRetry}>Retry</Button>
      </span>
    </Note>
  );
}
