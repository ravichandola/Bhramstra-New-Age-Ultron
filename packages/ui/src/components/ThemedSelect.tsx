import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

export interface ThemedSelectOption {
  value: string;
  label: string;
  /** Secondary line shown under the label. */
  description?: string;
  disabled?: boolean;
  /** Shown instead of `description` while the option is disabled. */
  disabledReason?: string;
}

export interface ThemedSelectProps {
  id: string;
  testId?: string;
  value: string;
  options: ThemedSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  labelledBy?: string;
  ariaLabel?: string;
  /** Smaller trigger for toolbars and filter rows. */
  compact?: boolean;
  /** Which edge the menu lines up with (compact menus are wider than the trigger). */
  align?: 'left' | 'right';
}

/**
 * Theme-aware replacement for a native <select>. The native popup is drawn by
 * the OS and ignores our design tokens, so we render our own listbox.
 */
export function ThemedSelect({
  id,
  testId,
  value,
  options,
  onChange,
  disabled = false,
  labelledBy,
  ariaLabel,
  compact = false,
  align = 'left',
}: ThemedSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );
  const selected = options[selectedIndex];

  const enabledIndexes = useMemo(
    () => options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0),
    [options]
  );

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const openList = () => {
    if (disabled) return;
    setActiveIndex(selectedIndex);
    setOpen(true);
  };

  const commit = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    if (option.value !== value) onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const move = (delta: 1 | -1) => {
    if (enabledIndexes.length === 0) return;
    const pos = enabledIndexes.indexOf(activeIndex);
    const next =
      pos === -1
        ? enabledIndexes[0]
        : enabledIndexes[(pos + delta + enabledIndexes.length) % enabledIndexes.length];
    setActiveIndex(next ?? 0);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        e.preventDefault();
        if (!open) openList();
        else move(e.key === 'ArrowDown' ? 1 : -1);
        break;
      case 'Home':
        if (open) {
          e.preventDefault();
          setActiveIndex(enabledIndexes[0] ?? 0);
        }
        break;
      case 'End':
        if (open) {
          e.preventDefault();
          setActiveIndex(enabledIndexes[enabledIndexes.length - 1] ?? 0);
        }
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (!open) openList();
        else commit(activeIndex);
        break;
      case 'Escape':
        if (open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
        break;
      case 'Tab':
        setOpen(false);
        break;
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={labelledBy}
        aria-label={ariaLabel}
        aria-activedescendant={open ? `${id}-opt-${activeIndex}` : undefined}
        disabled={disabled}
        data-testid={testId}
        data-value={value}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        className={`theme-surface flex w-full items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-bg text-left font-medium text-text hover:border-accent/60 focus:border-accent disabled:cursor-not-allowed disabled:opacity-55 ${
          compact ? 'min-h-[32px] px-2.5 text-[11.5px]' : 'min-h-[44px] px-3 text-[13px]'
        }`}
      >
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{selected?.label ?? ''}</span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={`shrink-0 text-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-labelledby={labelledBy}
          data-testid={testId ? `${testId}-list` : undefined}
          className={`animate-fade-up absolute top-[calc(100%+6px)] z-30 max-h-64 overflow-y-auto rounded-[var(--radius-btn)] border border-line bg-card p-1 shadow-xl ${
            compact ? `min-w-[11rem] max-w-[min(18rem,80vw)] ${align === 'right' ? 'right-0' : 'left-0'} w-max` : 'inset-x-0'
          }`}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            const isActive = index === activeIndex;
            const sub = option.disabled ? option.disabledReason ?? option.description : option.description;
            return (
              <li
                key={option.value}
                id={`${id}-opt-${index}`}
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                data-testid={testId ? `${testId}-option-${option.value || 'none'}` : undefined}
                onPointerEnter={() => !option.disabled && setActiveIndex(index)}
                onClick={() => commit(index)}
                className={`flex items-start gap-2 rounded-[calc(var(--radius-btn)-4px)] px-2.5 py-2 text-[13px] ${
                  option.disabled
                    ? 'cursor-not-allowed text-muted opacity-60'
                    : `cursor-pointer text-text ${isActive ? 'bg-accent/15' : ''}`
                }`}
              >
                <span className="mt-0.5 w-4 shrink-0 text-accent-text">
                  {isSelected && <Check size={14} aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                    {option.label}
                  </span>
                  {sub && <span className="mt-0.5 block text-[11.5px] text-muted">{sub}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
