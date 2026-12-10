import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const TONE: Record<BadgeTone, string> = {
  neutral: 'border-line bg-bg text-muted',
  accent: 'border-transparent bg-accent/14 text-accent-text',
  success: 'border-transparent bg-success/14 text-success',
  warning: 'border-transparent bg-warning/14 text-warning',
  danger: 'border-transparent bg-danger/14 text-danger',
};

export type BadgeSize = 'default' | 'small';

const SIZE: Record<BadgeSize, string> = {
  default: 'px-2.5 py-0.5 text-[12px]',
  /** For a status beside a list row's title, where the default pill would crowd it. */
  small: 'px-2 py-px text-[11px]',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: BadgeSize;
  /** Monospace digits, for counts. */
  mono?: boolean;
}

/** A short status or count in a rounded pill. Colour is never the only signal: the text says the status. */
export function Badge({ tone = 'neutral', size = 'default', mono = false, className, ...rest }: BadgeProps) {
  return (
    <span
      data-tone={tone}
      className={cx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-semibold',
        SIZE[size],
        mono && 'font-mono font-medium',
        TONE[tone],
        className,
      )}
      {...rest}
    />
  );
}

/** The Admin Console calls a badge a pill. */
export const Pill = Badge;
export type PillProps = BadgeProps;
