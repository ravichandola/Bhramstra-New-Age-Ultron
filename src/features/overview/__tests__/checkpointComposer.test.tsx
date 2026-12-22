import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '../../../store/useSessionStore';
import type { PickedTable } from '../../../types/session';
import { CheckpointComposer } from '../CheckpointComposer';

const choose = async (user: ReturnType<typeof userEvent.setup>, kind: string) => {
  await user.click(screen.getByTestId('cp-kind-select'));
  await user.click(screen.getByTestId(`cp-kind-select-option-${kind}`));
};

describe('CheckpointComposer kinds', () => {
  it('offers all six types', () => {
    render(<CheckpointComposer onSubmitted={() => {}} />);
    fireEvent.click(screen.getByTestId('cp-kind-select'));
    const options = screen.getAllByRole('option').map((o) => o.dataset.testid?.replace('cp-kind-select-option-', ''));
    expect(options).toEqual(['visible', 'hidden', 'enabled', 'text_equals', 'text_contains', 'url_matches']);
  });

  it('asks for a value only where one is compared; picking stays available for every type (URL prefill)', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    const pick = (kind: string) => choose(user, kind);

    for (const kind of ['visible', 'hidden', 'enabled']) {
      await pick(kind);
      expect(screen.queryByTestId('cp-expected-input')).toBeNull();
      expect(screen.getByTestId('pick-element-btn')).toBeInTheDocument();
    }
    for (const kind of ['text_equals', 'text_contains']) {
      await pick(kind);
      expect(screen.getByTestId('cp-expected-input')).toBeInTheDocument();
      expect(screen.getByTestId('pick-element-btn')).toBeInTheDocument();
    }
    await pick('url_matches');
    expect(screen.getByTestId('cp-expected-input')).toBeInTheDocument();
    expect(screen.getByTestId('pick-element-btn')).toBeInTheDocument();
  });

  it('shows the must-exist option, on by default, only for Hidden', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    expect(screen.queryByTestId('cp-require-exists')).toBeNull();
    await choose(user, 'hidden');
    expect(screen.getByTestId('cp-require-exists')).toBeChecked();
    await choose(user, 'enabled');
    expect(screen.queryByTestId('cp-require-exists')).toBeNull();
  });
});

const pickedTable: PickedTable = {
  selector: '[data-testid="invoices"]',
  source: 'native',
  columns: [{ name: 'Invoice' }, { name: 'Customer' }, { name: 'Status' }],
  samples: [['INV-001', 'Acme', 'Paid'], ['INV-002', 'Globex', 'Open']],
  clicked: { row: 0, col: 2 },
  partial: { virtualized: false, paginated: false },
  locale: 'en-US',
  warnings: [],
  sourceTabId: 7,
  sourceFrameId: 0,
};

describe('CheckpointComposer table mode', () => {
  const pickTable = vi.fn();
  const addCheckpoint = vi.fn();
  beforeEach(() => {
    pickTable.mockReset();
    addCheckpoint.mockReset().mockResolvedValue(undefined);
    useSessionStore.setState({ pickTable, addCheckpoint } as never);
  });

  it('starts with no table picked and a disabled Add button', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    await user.click(screen.getByTestId('cp-mode-table'));
    expect(screen.getByTestId('cp-table-selector')).toHaveTextContent('No table picked');
    expect(screen.queryByTestId('cp-kind-select')).toBeNull();
    expect(screen.getByTestId('submit-checkpoint-btn')).toBeDisabled();
  });

  it('adds a table checkpoint with its spec and a readable summary', async () => {
    pickTable.mockResolvedValue(pickedTable);
    const onSubmitted = vi.fn();
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={onSubmitted} />);
    await user.click(screen.getByTestId('cp-mode-table'));
    await user.click(screen.getByTestId('pick-table-btn'));
    expect(pickTable).toHaveBeenCalledWith(undefined);
    await screen.findByTestId('cp-table-form');
    expect(screen.getByTestId('cp-table-selector')).toHaveTextContent('invoices');
    await user.click(screen.getByTestId('submit-checkpoint-btn'));
    await waitFor(() => expect(addCheckpoint).toHaveBeenCalledTimes(1));
    const input = addCheckpoint.mock.calls[0]![0];
    expect(input).toMatchObject({
      kind: 'table',
      selector: '[data-testid="invoices"]',
      sourceTabId: 7,
      expectedValue: 'In the row where Invoice = "INV-001", Status equals "Paid"',
      table: { version: 1, check: { type: 'cell', column: { name: 'Status' }, match: { op: 'equals', value: 'Paid' } } },
    });
    expect(onSubmitted).toHaveBeenCalled();
  });

  it('asks for the two-click fallback when picking manually', async () => {
    pickTable.mockResolvedValue({ ...pickedTable, source: 'manual' });
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    await user.click(screen.getByTestId('cp-mode-table'));
    await user.click(screen.getByTestId('pick-table-manual-btn'));
    expect(pickTable).toHaveBeenCalledWith({ manual: true });
  });

  it('shows why nothing was picked and keeps Add disabled', async () => {
    pickTable.mockRejectedValue(new Error("Couldn't read a table here"));
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    await user.click(screen.getByTestId('cp-mode-table'));
    await user.click(screen.getByTestId('pick-table-btn'));
    expect(await screen.findByTestId('cp-table-error')).toHaveTextContent("Couldn't read a table here");
    expect(screen.getByTestId('submit-checkpoint-btn')).toBeDisabled();
    expect(addCheckpoint).not.toHaveBeenCalled();
  });

  it('does not add a check with problems', async () => {
    pickTable.mockResolvedValue(pickedTable);
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    await user.click(screen.getByTestId('cp-mode-table'));
    await user.click(screen.getByTestId('pick-table-btn'));
    await screen.findByTestId('cp-table-form');
    fireEvent.change(screen.getByTestId('cp-table-match-op'), { target: { value: 'matches' } });
    fireEvent.change(screen.getByTestId('cp-table-match-pattern'), { target: { value: '(' } });
    expect(screen.getByTestId('cp-table-problems')).toBeInTheDocument();
    expect(screen.getByTestId('submit-checkpoint-btn')).toBeDisabled();
  });
});

describe('CheckpointComposer PDF mode', () => {
  const addCheckpoint = vi.fn();
  beforeEach(() => {
    addCheckpoint.mockReset().mockResolvedValue(undefined);
    useSessionStore.setState({ addCheckpoint } as never);
  });

  it('keeps Add disabled until the check is complete, and adds an open PDF with no file', async () => {
    const onSubmitted = vi.fn();
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={onSubmitted} />);
    await user.click(screen.getByTestId('cp-mode-pdf'));
    expect(screen.queryByTestId('cp-kind-select')).toBeNull();
    expect(screen.getByTestId('submit-checkpoint-btn')).toBeDisabled();
    fireEvent.change(screen.getByTestId('cp-pdf-value'), { target: { value: 'Total due' } });
    expect(screen.getByTestId('submit-checkpoint-btn')).toBeEnabled();
    await user.click(screen.getByTestId('submit-checkpoint-btn'));
    await waitFor(() => expect(addCheckpoint).toHaveBeenCalledTimes(1));
    const input = addCheckpoint.mock.calls[0]![0];
    expect(input).toMatchObject({ kind: 'pdf', selector: 'body', expectedValue: 'PDF text contains "Total due"', pdf: { from: 'opened', check: { value: 'Total due' } } });
    expect('pdfFile' in input).toBe(false);
    expect(onSubmitted).toHaveBeenCalled();
  });

  it('needs the downloaded file chosen, and passes it on', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    await user.click(screen.getByTestId('cp-mode-pdf'));
    fireEvent.change(screen.getByTestId('cp-pdf-value'), { target: { value: 'Total due' } });
    fireEvent.change(screen.getByTestId('cp-pdf-from'), { target: { value: 'download' } });
    expect(screen.getByText('Choose the downloaded file')).toBeInTheDocument();
    expect(screen.getByTestId('submit-checkpoint-btn')).toBeDisabled();
    const file = new File(['%PDF-1.4'], 'invoice.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByTestId('cp-pdf-file'), file);
    expect(screen.getByTestId('submit-checkpoint-btn')).toBeEnabled();
    await user.click(screen.getByTestId('submit-checkpoint-btn'));
    await waitFor(() => expect(addCheckpoint).toHaveBeenCalledTimes(1));
    expect(addCheckpoint.mock.calls[0]![0]).toMatchObject({ kind: 'pdf', pdf: { from: 'download' }, pdfFile: file });
  });
});

describe('CheckpointComposer element locator for text checks', () => {
  const pickElement = vi.fn();
  const addCheckpoint = vi.fn();
  const locator = {
    version: 1 as const,
    selector: 'text="Order saved"',
    selectedId: 'c0',
    frames: [],
    documentId: 'd',
    candidates: [
      { id: 'c0', steps: [{ kind: 'text' as const, value: 'Order saved' }], matchCount: 1, fragile: false, reason: 'Exact visible text' },
      { id: 'c1', steps: [{ kind: 'css' as const, value: '#outcome' }], matchCount: 1, fragile: false, reason: 'Stable element ID' },
    ],
  };
  beforeEach(() => {
    pickElement.mockReset().mockResolvedValue({ selector: locator.selector, locator, label: 'status', sampleText: 'Order saved', currentUrl: '/', sourceTabId: 3, sourceFrameId: 0 });
    addCheckpoint.mockReset().mockResolvedValue(undefined);
    useSessionStore.setState({ pickElement, addCheckpoint } as never);
  });

  it('checks the text through the stable id, not through the text it checks', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    await choose(user, 'text_equals');
    await user.click(screen.getByTestId('pick-element-btn'));
    await waitFor(() => expect(screen.getByTestId('cp-expected-input')).toHaveValue('Order saved'));
    await user.click(screen.getByTestId('submit-checkpoint-btn'));

    expect(addCheckpoint).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'text_equals',
      selector: '#outcome',
      locator: expect.objectContaining({ selectedId: 'c1', selector: '#outcome' }),
      sourceTabId: 3,
    }));
  });

  it('keeps the picked locator for a visibility check, where the text is the point', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    await choose(user, 'visible');
    await user.click(screen.getByTestId('pick-element-btn'));
    await user.click(screen.getByTestId('submit-checkpoint-btn'));

    expect(addCheckpoint).toHaveBeenCalledWith(expect.objectContaining({ kind: 'visible', selector: 'text="Order saved"', locator }));
  });
});
