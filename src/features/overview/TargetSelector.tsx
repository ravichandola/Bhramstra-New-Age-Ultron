import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { TargetApp } from '../../types/session';

interface TargetSelectorProps {
  targets: TargetApp[];
  selectedTargetId: string | null;
  disabled?: boolean;
  onSelect: (targetId: string) => void;
}

export function TargetSelector({
  targets,
  selectedTargetId,
  disabled = false,
  onSelect,
}: TargetSelectorProps) {
  return (
    <div className="flex items-center gap-3">
      <label
        id="target-select-label"
        htmlFor="target-select-trigger"
        className="shrink-0 text-[13px] font-medium text-muted"
      >
        Target
      </label>

      <Select.Root
        value={selectedTargetId ?? ''}
        onValueChange={onSelect}
        disabled={disabled}
      >
        <Select.Trigger
          id="target-select-trigger"
          aria-labelledby="target-select-label"
          data-testid="target-select"
          className="theme-surface flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-3.5 text-left text-[13.5px] font-medium text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Select.Value placeholder="Select a target…" />
          <Select.Icon asChild>
            <ChevronDown size={16} className="shrink-0 text-muted" aria-hidden="true" />
          </Select.Icon>
        </Select.Trigger>

        <Select.Portal>
          <Select.Content
            position="popper"
            sideOffset={6}
            className="z-50 w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[var(--radius-card)] border border-line bg-card p-1.5 shadow-lg"
          >
            <Select.Viewport className="flex flex-col gap-0.5">
              {targets.map((target) => (
                <Select.Item
                  key={target.id}
                  value={target.id}
                  data-testid={`target-option-${target.id}`}
                  className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[highlighted]:bg-bg"
                >
                  <Select.ItemText>{target.label}</Select.ItemText>
                  <Select.ItemIndicator>
                    <Check size={15} className="text-accent-text" aria-hidden="true" />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
