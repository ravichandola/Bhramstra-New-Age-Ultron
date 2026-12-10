import { cx } from '@bhramastra/ui';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

/**
 * Layout pieces only the Admin Console uses. Everything that looks like a control comes from @bhramastra/ui;
 * these are the page frame around it, written with Tailwind utilities on the shared tokens.
 */

export const H1 = 'm-0 text-[32px] font-bold leading-[1.1] tracking-[-0.01em] text-text';
export const H2 = 'm-0 text-[18px] font-semibold text-text';
/** A smaller heading, for quiet cards such as help text. */
export const H3 = 'm-0 text-[15px] font-semibold text-text';
/** Form controls side by side, wrapping on narrow screens, lined up at the bottom. */
export const ROW = 'flex flex-wrap items-end gap-3';
/** Two cards side by side, one under the other when there is no room. */
export const GRID2 = 'grid grid-cols-[repeat(auto-fit,minmax(min(360px,100%),1fr))] items-start gap-6';
/** A title on the left and actions on the right. */
export const HEAD = 'flex flex-wrap items-end justify-between gap-3';
/** Help text under a heading, with room for longer lines. */
export const PROSE = 'leading-[1.6]';

/** Page title, one line about the page, and optional actions on the right. */
export function PageHead({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  const text = (
    <div>
      <h1 className={H1}>{title}</h1>
      {lead && <p className="m-0 mt-1 text-[15px] text-muted">{lead}</p>}
    </div>
  );
  if (!children) return text;
  return (
    <div className={HEAD}>
      {text}
      {children}
    </div>
  );
}

/** The product name and logo, at the top of the sidebar and the sign-in page. */
export function Brand({ className }: { className?: string }) {
  return (
    <div className={cx('flex items-center gap-2.5', className)}>
      <img src="/icon.png" alt="" className="size-8" />
      <span>
        <b className="block font-[family-name:var(--font-brand)] text-[18px] tracking-[0.08em]">BHRAMASTRA</b>
        <small className="block text-[12px] text-muted">Admin console</small>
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
        'cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[13px] underline underline-offset-2 hover:text-text disabled:cursor-not-allowed disabled:opacity-50',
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
        <b id={titleId} className={quiet ? 'text-[14px] font-medium' : 'text-[14.5px] font-semibold'}>{title}</b>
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
