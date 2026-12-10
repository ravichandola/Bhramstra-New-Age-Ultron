import type { ReactNode } from 'react';
import { cx, FOCUS_RING } from './cx';

export interface KpiTileProps {
  /** The number. Use an en dash (–) while it is loading or failed. */
  value: ReactNode;
  label: ReactNode;
  /** A short line under the label, such as "in the last 7 days". */
  hint?: ReactNode;
  /** Makes the whole tile a link to the page behind the number. */
  href?: string;
  className?: string;
  'data-testid'?: string;
  /** Test id on the number itself. */
  valueTestId?: string;
}

const BASE = 'theme-surface flex flex-col gap-0.5 rounded-[var(--radius-card)] border border-line bg-card px-5 py-4 text-text no-underline';

/** One headline number with its label, for a row of key figures. Lay several out with `grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4`. */
export function KpiTile({ value, label, hint, href, className, 'data-testid': testId, valueTestId }: KpiTileProps) {
  const body = (
    <>
      <span data-testid={valueTestId} className="font-[family-name:var(--font-brand)] text-[36px] font-bold leading-[1.1] tabular-nums">
        {value}
      </span>
      <span className="text-[13px] text-muted">{label}</span>
      {hint && <span className="text-[12px] text-muted">{hint}</span>}
    </>
  );
  if (href) {
    return (
      <a href={href} data-testid={testId} className={cx(BASE, 'surface-interactive hover:text-text', FOCUS_RING, className)}>
        {body}
      </a>
    );
  }
  return (
    <div data-testid={testId} className={cx(BASE, className)}>
      {body}
    </div>
  );
}
