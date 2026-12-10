import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export type CardVariant = 'plain' | 'danger' | 'dashed';

const VARIANT: Record<CardVariant, string> = {
  plain: 'border-line bg-card',
  /** For actions that cannot be undone, such as deleting a workspace. */
  danger: 'border-danger/35 bg-danger/5',
  /** For help text and placeholders: present, but quieter than a real card. */
  dashed: 'border-dashed border-line bg-transparent',
};

export type CardSize = 'default' | 'compact';

const SIZE: Record<CardSize, string> = {
  default: 'gap-3 p-5',
  /** For the narrow side panel: 14px padding, 10px between children. */
  compact: 'gap-2.5 p-3.5',
};

/** The card look as a class string, for elements the Card component cannot render (a link, a form). */
export function cardClass(variant: CardVariant = 'plain', size: CardSize = 'default'): string {
  return `theme-surface flex flex-col rounded-[var(--radius-card)] border ${SIZE[size]} ${VARIANT[variant]}`;
}

export interface CardProps extends HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  size?: CardSize;
  /** The element to render. A `section` with `aria-labelledby` makes the card a named region. */
  as?: 'div' | 'section' | 'article' | 'aside' | 'form';
}

/** A bordered block on the page background. Children stack with a 12px gap (10px when compact). */
export function Card({ variant = 'plain', size = 'default', as: Tag = 'div', className, ...rest }: CardProps) {
  return <Tag data-variant={variant} className={cx(cardClass(variant, size), className)} {...rest} />;
}
