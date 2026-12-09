import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { InlineNameForm } from './InlineNameForm';

export interface SelectOptionItem {
  value: string;
  label: string;
  testId: string;
}

interface SelectableAddFieldProps {
  idPrefix: string;
  label: string;
  placeholder: string;
  emptyMessage: string;
  options: SelectOptionItem[];
  selectedValue: string | null;
  disabled?: boolean;
  selectTestId: string;
  addButtonTestId: string;
  addButtonLabel: string;
  closeButtonLabel: string;
  formLabel: string;
  formPlaceholder: string;
  emptyErrorMessage: string;
  formTestId: string;
  inputTestId: string;
  saveTestId: string;
  cancelTestId: string;
  onSelect: (value: string) => void;
  onAdd: (name: string) => Promise<boolean>;
  /** When provided, a trash button removes the currently selected item. */
  onRemoveSelected?: () => void;
  removeLabel?: string;
  removeTestId?: string;
}

export function SelectableAddField({
  idPrefix,
  label,
  placeholder,
  emptyMessage,
  options,
  selectedValue,
  disabled = false,
  selectTestId,
  addButtonTestId,
  addButtonLabel,
  closeButtonLabel,
  formLabel,
  formPlaceholder,
  emptyErrorMessage,
  formTestId,
  inputTestId,
  saveTestId,
  cancelTestId,
  onSelect,
  onAdd,
  onRemoveSelected,
  removeLabel = 'Remove selected',
  removeTestId,
}: SelectableAddFieldProps) {
  const [isAdding, setIsAdding] = useState(false);

  const labelId = `${idPrefix}-select-label`;
  const triggerId = `${idPrefix}-select-trigger`;
  const formId = `${idPrefix}-custom-form`;
  const inputId = `${idPrefix}-custom-input`;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        id={labelId}
        htmlFor={triggerId}
        className="text-[13px] font-medium text-muted"
      >
        {label}
      </label>

      <div className="flex items-center gap-2">
        <Select.Root
          value={selectedValue ?? ''}
          onValueChange={onSelect}
          disabled={disabled}
        >
          <Select.Trigger
            id={triggerId}
            aria-labelledby={labelId}
            data-testid={selectTestId}
            className="theme-surface flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-3.5 text-left text-[13.5px] font-medium text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="truncate">
              <Select.Value placeholder={placeholder} />
            </span>
            <Select.Icon asChild>
              <ChevronDown
                size={16}
                className="shrink-0 text-muted"
                aria-hidden="true"
              />
            </Select.Icon>
          </Select.Trigger>

          <Select.Portal>
            <Select.Content
              position="popper"
              sideOffset={6}
              className="z-50 w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[var(--radius-card)] border border-line bg-card p-1.5 shadow-lg"
            >
              <Select.Viewport className="flex flex-col gap-0.5">
                {options.length === 0 ? (
                  <div className="px-3 py-2.5 text-[12.5px] text-muted">
                    {emptyMessage}
                  </div>
                ) : (
                  options.map((option) => (
                    <Select.Item
                      key={option.value}
                      value={option.value}
                      data-testid={option.testId}
                      className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[highlighted]:bg-bg"
                    >
                      <Select.ItemText>{option.label}</Select.ItemText>
                      <Select.ItemIndicator>
                        <Check
                          size={15}
                          className="text-accent-text"
                          aria-hidden="true"
                        />
                      </Select.ItemIndicator>
                    </Select.Item>
                  ))
                )}
              </Select.Viewport>
            </Select.Content>
          </Select.Portal>
        </Select.Root>

        {onRemoveSelected && selectedValue && (
          <button
            type="button"
            disabled={disabled}
            onClick={onRemoveSelected}
            aria-label={removeLabel}
            title={removeLabel}
            data-testid={removeTestId}
            className="btn-ghost animate-pop inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-btn)] border border-line bg-card text-muted hover:border-danger/60 hover:text-danger disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          disabled={disabled}
          onClick={() => setIsAdding((prev) => !prev)}
          aria-label={isAdding ? closeButtonLabel : addButtonLabel}
          aria-expanded={isAdding}
          aria-controls={formId}
          title={addButtonLabel}
          data-testid={addButtonTestId}
          className="theme-surface inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-btn)] border border-line bg-card text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isAdding ? (
            <X size={16} aria-hidden="true" />
          ) : (
            <Plus size={16} aria-hidden="true" />
          )}
        </button>
      </div>

      {isAdding && (
        <InlineNameForm
          formId={formId}
          inputId={inputId}
          inputName={`${idPrefix}Name`}
          label={formLabel}
          placeholder={formPlaceholder}
          emptyErrorMessage={emptyErrorMessage}
          formTestId={formTestId}
          inputTestId={inputTestId}
          saveTestId={saveTestId}
          cancelTestId={cancelTestId}
          onCancel={() => setIsAdding(false)}
          onSubmitName={async (name) => {
            const ok = await onAdd(name);
            if (ok) setIsAdding(false);
            return ok;
          }}
        />
      )}
    </div>
  );
}
