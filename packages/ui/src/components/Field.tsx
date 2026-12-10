import { ChevronDown } from 'lucide-react';
import {
  createContext,
  forwardRef,
  useContext,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from './cx';

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export interface FieldProps {
  /** The visible label. Use `hideLabel` to keep it for screen readers only. */
  label: ReactNode;
  /** Id of the control. Generated when omitted. */
  id?: string;
  /** Help under the control, read out with it. */
  hint?: ReactNode;
  /** An error under the control. Marks the control invalid and is read out with it. */
  error?: ReactNode;
  hideLabel?: boolean;
  className?: string;
  /** One Input, Textarea or Select. It picks up the id, description and invalid state from the Field. */
  children: ReactNode;
}

/** A label, one control and optional help or error text, wired together for screen readers. */
export function Field({ label, id, hint, error, hideLabel = false, className, children }: FieldProps) {
  const generated = useId();
  const controlId = id ?? `field-${generated}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={controlId} className={hideLabel ? 'sr-only' : 'text-[12.5px] font-semibold text-text'}>
        {label}
      </label>
      <FieldContext.Provider value={{ id: controlId, describedBy, invalid: Boolean(error) }}>{children}</FieldContext.Provider>
      {hint && (
        <p id={hintId} className="m-0 text-[12px] text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="m-0 text-[12px] font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export type ControlSize = 'default' | 'small';

const CONTROL =
  'theme-surface w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg text-text outline-none transition-colors placeholder:text-muted hover:border-accent/60 focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/25 disabled:cursor-not-allowed disabled:opacity-55 aria-[invalid=true]:border-danger';
const SIZE: Record<ControlSize, string> = {
  /** 44px: the panel's touch target. */
  default: 'min-h-[44px] px-3 text-[13px]',
  /** 36px: for table rows and toolbars. */
  small: 'min-h-[36px] px-2.5 text-[12.5px]',
};

/** Props shared by every control: the Field's id, description and invalid state, unless given directly. */
function useFieldProps(props: { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: InputHTMLAttributes<HTMLInputElement>['aria-invalid'] }) {
  const field = useContext(FieldContext);
  const describedBy = [field?.describedBy, props['aria-describedby']].filter(Boolean).join(' ') || undefined;
  return {
    id: props.id ?? field?.id,
    'aria-describedby': describedBy,
    'aria-invalid': props['aria-invalid'] ?? (field?.invalid ? true : undefined),
  };
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: ControlSize;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ size = 'default', className, ...rest }, ref) {
  const field = useFieldProps(rest);
  return <input ref={ref} {...rest} {...field} className={cx(CONTROL, SIZE[size], className)} />;
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Grow with the text instead of scrolling (where the browser supports it). */
  autoGrow?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ autoGrow = false, className, ...rest }, ref) {
  const field = useFieldProps(rest);
  return (
    <textarea
      ref={ref}
      {...rest}
      {...field}
      className={cx(CONTROL, 'min-h-[44px] px-3 py-2.5 text-[13px] leading-normal', autoGrow ? 'field-sizing-content resize-none' : 'resize-y', className)}
    />
  );
});

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: ControlSize;
  /** Classes for the wrapper that holds the select and its chevron (for width and flex). */
  wrapperClassName?: string;
}

/**
 * A native <select> in the shared look. The open list is drawn by the browser; use ThemedSelect when the
 * options need descriptions or must follow the theme.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ size = 'default', className, wrapperClassName, children, ...rest }, ref) {
  const field = useFieldProps(rest);
  return (
    <span className={cx('relative inline-flex min-w-0', wrapperClassName)}>
      <select ref={ref} {...rest} {...field} className={cx(CONTROL, SIZE[size], 'cursor-pointer appearance-none pr-9 font-medium', className)}>
        {children}
      </select>
      <ChevronDown size={15} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
    </span>
  );
});
