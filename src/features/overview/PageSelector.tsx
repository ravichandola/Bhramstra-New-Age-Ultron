import { confirmAndDelete } from '../../shared/confirm';
import { useSessionStore } from '../../store/useSessionStore';
import { SelectableAddField } from './SelectableAddField';

interface PageSelectorProps {
  pages: string[];
  selectedPageName: string | null;
  disabled?: boolean;
  onSelect: (pageName: string) => void;
  onAddPage: (name: string) => Promise<string | null>;
}

function toPageSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'page'
  );
}

export function PageSelector({
  pages,
  selectedPageName,
  disabled = false,
  onSelect,
  onAddPage,
}: PageSelectorProps) {
  const deletePage = useSessionStore((state) => state.deletePage);
  return (
    <SelectableAddField
      idPrefix="page"
      label="Current page"
      placeholder="Select or add a page…"
      emptyMessage="No pages added yet — click + to add one."
      options={pages.map((page) => ({
        value: page,
        label: page,
        testId: `page-option-${toPageSlug(page)}`,
      }))}
      selectedValue={selectedPageName}
      disabled={disabled}
      selectTestId="page-select"
      addButtonTestId="add-page-btn"
      addButtonLabel="Add page"
      closeButtonLabel="Close page input"
      formLabel="New page name"
      formPlaceholder="e.g. Order page, Checkout page"
      emptyErrorMessage="Enter a page name."
      formTestId="custom-page-form"
      inputTestId="custom-page-input"
      saveTestId="save-page-btn"
      cancelTestId="cancel-page-btn"
      onRemoveSelected={selectedPageName ? () => void confirmAndDelete({
        title: `Delete page label "${selectedPageName}"?`,
        description: 'The label is removed from the saved list. Steps already tagged with it keep their tag.',
        confirmLabel: 'Delete label',
      }, () => deletePage(selectedPageName), 'Page label deleted') : undefined}
      removeLabel="Delete selected page label"
      removeTestId="remove-page-btn"
      onSelect={onSelect}
      onAdd={async (name) => Boolean(await onAddPage(name))}
    />
  );
}
