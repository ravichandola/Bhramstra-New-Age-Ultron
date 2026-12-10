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

/** The card look as a class string, for elements the Card component cannot render (a link, a form). */
export function cardClass(variant: CardVariant = 'plain'): string {
  return `theme-surface flex flex-col gap-3 rounded-[var(--radius-card)] border p-5 ${VARIANT[variant]}`;
}

export interface CardProps extends HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  /** The element to render. A `section` with `aria-labelledby` makes the card a named region. */
  as?: 'div' | 'section' | 'article' | 'aside' | 'form';
}

/** A bordered block on the page background. Children stack with a 12px gap. */
export function Card({ variant = 'plain', as: Tag = 'div', className, ...rest }: CardProps) {
  return <Tag data-variant={variant} className={cx(cardClass(variant), className)} {...rest} />;
}
