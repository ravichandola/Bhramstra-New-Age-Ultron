import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { SharedTestCaseStep } from '../../domain/testCase';
import { describeTableCheck, ELEMENT_CHECKPOINT_KINDS, selectableKinds, type TableSpec } from '../../shared-kernel/testCases';
import { TableCheckEditor } from './TableCheckEditor';

const columns = [{ name: 'Invoice' }, { name: 'Status' }, { name: 'Amount' }];
const spec = (over: Partial<TableSpec> = {}): TableSpec => ({
  version: 1, source: 'native', scope: 'all', columns,
  check: { type: 'cell', row: { by: 'cell', column: columns[0]!, value: 'INV-1' }, column: columns[1]!, match: { op: 'equals', value: 'Paid' } },
  ...over,
});
const step = (table: TableSpec): SharedTestCaseStep => ({
  id: 's1', step: 1, action: 'Check', expected: 'Reviewer words', assertion: 'table', assertValue: describeTableCheck(table), table,
  target: '#t', observed: '', validation: 'inferred', included: true, edited: true,
});

let latest: SharedTestCaseStep;
function Harness({ initial }: { initial: SharedTestCaseStep }) {
  const [s, setS] = useState(initial);
  latest = s;
  return <TableCheckEditor step={s} index={0} onChangeStep={(_id, patch) => setS((x) => ({ ...x, ...patch }))} />;
}
const open = (table = spec()) => render(<Harness initial={step(table)} />);

describe('TableCheckEditor', () => {
  it('changes the expected text, the table and its summary, and leaves the reviewer words', () => {
    open();
    fireEvent.change(screen.getByTestId('table-check-0-match-text'), { target: { value: 'Overdue' } });
    expect(latest.table!.check).toMatchObject({ match: { op: 'equals', value: 'Overdue' } });
    expect(latest.assertValue).toBe('In the row where Invoice = "INV-1", Status equals "Overdue"');
    expect(latest.expected).toBe('Reviewer words');
  });

  it('offers the captured columns', () => {
    open();
    const options = Array.from((screen.getByTestId('table-check-0-column') as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(['Invoice', 'Status', 'Amount']);
    fireEvent.change(screen.getByTestId('table-check-0-column'), { target: { value: 'Amount' } });
    expect(latest.table!.check).toMatchObject({ type: 'cell', column: { name: 'Amount' } });
  });

  it('switches the check type to a valid shape', () => {
    open();
    fireEvent.change(screen.getByTestId('table-check-0-type'), { target: { value: 'sorted' } });
    expect(latest.table!.check).toMatchObject({ type: 'sorted', direction: 'asc' });
    expect(latest.assertValue).toMatch(/is sorted low to high/);
    expect(screen.queryByTestId('table-check-0-problems')).toBeNull();
    fireEvent.change(screen.getByTestId('table-check-0-direction'), { target: { value: 'desc' } });
    expect(latest.assertValue).toMatch(/high to low/);
  });

  it('edits a row count', () => {
    open(spec({ check: { type: 'rowCount', cmp: 'eq', value: 3 } }));
    fireEvent.change(screen.getByTestId('table-check-0-count'), { target: { value: '5' } });
    fireEvent.change(screen.getByTestId('table-check-0-cmp'), { target: { value: 'gte' } });
    expect(latest.table!.check).toEqual({ type: 'rowCount', cmp: 'gte', value: 5 });
    expect(latest.assertValue).toBe('Row count is at least 5');
  });

  it('finds the row by position and says that is fragile', () => {
    open();
    fireEvent.change(screen.getByTestId('table-check-0-row-by'), { target: { value: 'index' } });
    expect(latest.table!.fragile).toBe(true);
    expect(screen.getByText(/finds its row by position/)).toBeInTheDocument();
  });

  it('warns when the expected value looks personal, and not otherwise', () => {
    open();
    expect(screen.queryByTestId('table-check-0-personal')).toBeNull();
    fireEvent.change(screen.getByTestId('table-check-0-match-text'), { target: { value: 'jo@example.com' } });
    expect(screen.getByTestId('table-check-0-personal')).toHaveTextContent('This looks like personal data. It is kept on this computer');
  });

  it('shows what is wrong as a note', () => {
    open(spec({ check: { type: 'cell', row: { by: 'cell', column: columns[0]!, value: 'x' }, column: columns[1]!, match: { op: 'matches', pattern: '(' } } }));
    expect(screen.getByTestId('table-check-0-problems')).toHaveTextContent('not a valid regular expression');
  });

  it('notes that only the rows on the page are seen', () => {
    open(spec({ scope: 'rendered' }));
    expect(screen.getByText(/Rows on the page only/)).toBeInTheDocument();
  });

  it('does not offer the table kind for an element step', () => {
    expect(selectableKinds('visible')).not.toContain('table');
    expect(ELEMENT_CHECKPOINT_KINDS).not.toContain('table');
    expect(selectableKinds('table')).toContain('table');
  });

  it.each([
    ['no check details', { check: { type: 'rowCount' } }],
    ['no cell column', { check: { type: 'cell', row: { by: 'index', value: 1 }, match: { op: 'notEmpty' } } }],
    ['no columns', { columns: undefined }],
    ['a newer check type', { check: { type: 'pivot' } }],
  ])('shows a note instead of crashing on a synced check with %s', (_name, over) => {
    render(<Harness initial={{ ...step(spec()), table: { ...spec(), ...over } as unknown as TableSpec }} />);
    expect(screen.getByText(/incomplete or from a newer version/)).toBeTruthy();
  });
});
