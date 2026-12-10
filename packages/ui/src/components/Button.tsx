import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'ghost' | 'danger';
export type ButtonSize = 'large' | 'default' | 'compact' | 'small';

const BASE = 'inline-flex items-center justify-center rounded-[var(--radius-btn)] font-semibold disabled:opacity-50';
const VARIANT: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  ghost: 'btn-ghost border border-line bg-bg text-text hover:border-accent',
  danger: 'btn-ghost border border-danger/50 bg-danger/10 text-danger hover:bg-danger/20',
};
const SIZE: Record<ButtonSize, string> = {
  /** The one main action of a page, e.g. Start recording. */
  large: 'min-h-[52px] gap-2 px-4 text-[15px]',
  default: 'min-h-[44px] gap-2 px-4 text-[13px]',
  compact: 'min-h-[40px] gap-2 px-3 text-[12.5px]',
  small: 'min-h-[36px] gap-1.5 px-3 text-[12.5px]',
};

/** The one place a button's look is defined. Every tab uses these, so a button is the same size, weight and hover everywhere. */
export function buttonClass(variant: ButtonVariant = 'ghost', size: ButtonSize = 'default', block = true): string {
  return `${VARIANT[variant]} ${BASE} ${SIZE[size]}${block ? ' w-full' : ''}`;
}

export const primaryBtn = buttonClass('primary');
export const ghostBtn = buttonClass('ghost');
/** Not full width: sits beside other controls. */
export const smallBtn = buttonClass('ghost', 'small', false);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Fill the row. Off for buttons that sit next to other controls. */
  block?: boolean;
}

export function Button({ variant = 'ghost', size = 'default', block = false, className = '', type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={`${buttonClass(variant, size, block)} ${className}`.trim()} {...rest} />;
}
