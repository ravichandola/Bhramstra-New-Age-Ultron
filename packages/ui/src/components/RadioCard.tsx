import { createContext, useContext, useId, type ReactNode } from 'react';
import { cx } from './cx';

interface RadioCardGroupContextValue {
  name: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
}

const RadioCardGroupContext = createContext<RadioCardGroupContextValue | null>(null);

export interface RadioCardGroupProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Shared name of the radios. Generated when omitted. */
  name?: string;
  /** Name of the group, when no heading labels it. */
  'aria-label'?: string;
  /** Id of the heading that names the group. */
  'aria-labelledby'?: string;
  /** Turns every option off, for people who may not change the setting. */
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * A choice of one from a few options, each a card with a title and a line of detail.
 * Uses native radio buttons, so arrow keys move the choice and Tab enters and leaves the group.
 */
export function RadioCardGroup({ value, onValueChange, name, disabled = false, className, children, ...aria }: RadioCardGroupProps) {
  const generated = useId();
  return (
    <div role="radiogroup" {...aria} aria-disabled={disabled || undefined} className={cx('flex flex-col gap-2', className)}>
      <RadioCardGroupContext.Provider value={{ name: name ?? `radio-${generated}`, value, onValueChange, disabled }}>{children}</RadioCardGroupContext.Provider>
    </div>
  );
}

export interface RadioCardProps {
  value: string;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
  'data-testid'?: string;
}

/** One option of a RadioCardGroup. */
export function RadioCard({ value, label, description, disabled = false, className, 'data-testid': testId }: RadioCardProps) {
  const group = useContext(RadioCardGroupContext);
  const id = useId();
  if (!group) throw new Error('RadioCard must be inside a RadioCardGroup');
  const off = disabled || group.disabled;
  const checked = group.value === value;
  return (
    <label
      htmlFor={id}
      data-checked={checked}
      className={cx(
        'theme-surface flex min-h-[44px] w-full cursor-pointer items-start gap-3 rounded-[var(--radius-btn)] border border-line bg-transparent px-3.5 py-3 text-left transition-colors hover:border-accent/60',
        'has-checked:border-accent has-checked:bg-accent/12',
        'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
        'has-disabled:cursor-not-allowed has-disabled:opacity-60 has-disabled:hover:border-line',
        className,
      )}
    >
      <input
        id={id}
        type="radio"
        name={group.name}
        value={value}
        checked={checked}
        disabled={off}
        data-testid={testId}
        onChange={() => group.onValueChange(value)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border-2 border-line peer-checked:border-accent peer-checked:after:block peer-checked:after:size-2 peer-checked:after:rounded-full peer-checked:after:bg-accent peer-checked:after:content-['']"
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[13.5px] font-semibold text-text">{label}</span>
        {description && <span className="text-[12.5px] text-muted">{description}</span>}
      </span>
    </label>
  );
}
