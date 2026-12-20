import { Eye, EyeOff } from 'lucide-react';
import { forwardRef, useState } from 'react';
import { cx, FOCUS_RING } from './cx';
import { Input, type InputProps } from './Field';

export type PasswordInputProps = Omit<InputProps, 'type'>;

/** A password Input with a button that shows or hides what was typed. Use it inside a Field. */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput({ className, ...rest }, ref) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative flex min-w-0">
      <Input ref={ref} {...rest} type={shown ? 'text' : 'password'} className={cx('pr-12', className)} />
      <button
        type="button"
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
        onClick={() => setShown((s) => !s)}
        className={cx(
          'absolute right-0 top-0 inline-flex h-full w-11 cursor-pointer items-center justify-center rounded-[var(--radius-btn)] border-0 bg-transparent text-muted transition-colors hover:text-text',
          FOCUS_RING,
        )}
      >
        {shown ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
      </button>
    </span>
  );
});
