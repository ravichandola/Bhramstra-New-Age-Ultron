import type { TargetApp } from '../../types/session';
import { confirmAndDelete } from '../../shared/confirm';
import { useSessionStore } from '../../store/useSessionStore';
import { SelectableAddField } from './SelectableAddField';

interface EnvironmentSelectorProps {
  environments: TargetApp[];
  selectedEnvironmentId: string | null;
  disabled?: boolean;
  onSelect: (environmentId: string) => void;
  onAddEnvironment: (name: string) => Promise<TargetApp | null>;
}

export function EnvironmentSelector({
  environments,
  selectedEnvironmentId,
  disabled = false,
  onSelect,
  onAddEnvironment,
}: EnvironmentSelectorProps) {
  const customIds = useSessionStore((state) => state.customTargetIds);
  const deleteEnvironment = useSessionStore((state) => state.deleteEnvironment);
  const selected = environments.find((env) => env.id === selectedEnvironmentId);
  const removable = selected && customIds.includes(selected.id) ? selected : null;
  return (
    <SelectableAddField
      idPrefix="environment"
      label="Environment"
      placeholder="Select an environment…"
      emptyMessage="No environments yet — click + to add one."
      options={environments.map((env) => ({
        value: env.id,
        label: env.label,
        testId: `environment-option-${env.id}`,
      }))}
      selectedValue={selectedEnvironmentId}
      disabled={disabled}
      selectTestId="environment-select"
      addButtonTestId="add-environment-btn"
      addButtonLabel="Add custom environment"
      closeButtonLabel="Close custom environment input"
      formLabel="New environment name"
      formPlaceholder="e.g. Dev, Production, Sandbox"
      emptyErrorMessage="Enter an environment name."
      formTestId="custom-environment-form"
      inputTestId="custom-environment-input"
      saveTestId="save-environment-btn"
      cancelTestId="cancel-environment-btn"
      onRemoveSelected={removable ? () => void confirmAndDelete({
        title: `Delete "${removable.label}"?`,
        description: 'This saved environment is removed from the list. Recordings already made are not affected.',
        confirmLabel: 'Delete environment',
      }, () => deleteEnvironment(removable.id), 'Environment deleted') : undefined}
      removeLabel="Delete selected environment"
      removeTestId="remove-environment-btn"
      onSelect={onSelect}
      onAdd={async (name) => Boolean(await onAddEnvironment(name))}
    />
  );
}
