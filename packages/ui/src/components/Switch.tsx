import type { ButtonHTMLAttributes } from 'react';
import { cx, FOCUS_RING } from './cx';

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'role' | 'type' | 'children'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/**
 * An on/off switch. Name it with `aria-label` or `aria-labelledby` (the text it sits next to).
 * The track is 44 by 26px; the button around it is 44px tall so it is easy to tap.
 * Space and Enter toggle it, as on any button.
 */
export function Switch({ checked, onCheckedChange, disabled, className, onClick, ...rest }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onCheckedChange(!checked);
      }}
      className={cx(
        'group inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 disabled:cursor-not-allowed disabled:opacity-50',
        FOCUS_RING,
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden="true"
        className={cx('theme-surface relative block h-[26px] w-[44px] rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line')}
      >
        <span
          className={cx(
            'absolute left-[3px] top-[3px] block size-5 rounded-full shadow-sm transition-transform motion-reduce:transition-none',
            checked ? 'translate-x-[18px] bg-accent-ink' : 'bg-text',
          )}
        />
      </span>
    </button>
  );
}
