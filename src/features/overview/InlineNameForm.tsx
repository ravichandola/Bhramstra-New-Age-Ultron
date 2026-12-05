import { type FormEvent, type KeyboardEvent, useRef, useState } from 'react';

interface InlineNameFormProps {
  formId: string;
  inputId: string;
  inputName: string;
  label: string;
  placeholder: string;
  emptyErrorMessage: string;
  formTestId: string;
  inputTestId: string;
  saveTestId: string;
  cancelTestId: string;
  onSubmitName: (name: string) => Promise<boolean>;
  onCancel: () => void;
}

export function InlineNameForm({
  formId,
  inputId,
  inputName,
  label,
  placeholder,
  emptyErrorMessage,
  formTestId,
  inputTestId,
  saveTestId,
  cancelTestId,
  onSubmitName,
  onCancel,
}: InlineNameFormProps) {
  const [value, setValue] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = `${inputId}-error`;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setValidationError(emptyErrorMessage);
      inputRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await onSubmitName(trimmed);
      if (saved) {
        setValue('');
        setValidationError(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <form
      id={formId}
      data-testid={formTestId}
      onSubmit={(e) => void handleSubmit(e)}
      className="theme-surface mt-1 flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-line bg-card p-3"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className="text-[12px] font-medium text-muted">
          {label}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          name={inputName}
          data-testid={inputTestId}
          type="text"
          value={value}
          maxLength={40}
          autoFocus
          spellCheck={false}
          placeholder={placeholder}
          aria-invalid={validationError ? 'true' : undefined}
          aria-describedby={validationError ? errorId : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            if (validationError) setValidationError(null);
          }}
          onKeyDown={handleKeyDown}
          className="min-h-[44px] w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] text-text placeholder:text-muted"
        />
        {validationError && (
          <p
            id={errorId}
            role="status"
            aria-live="polite"
            className="m-0 text-[12px] text-danger"
          >
            {validationError}
          </p>
        )}
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          data-testid={cancelTestId}
          onClick={onCancel}
          className="theme-surface inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12.5px] font-medium text-muted hover:text-text"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          data-testid={saveTestId}
          className="theme-surface inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-btn)] bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
        >
          Add
        </button>
      </div>
    </form>
  );
}
