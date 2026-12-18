import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { TableSpec } from '../../../tables/types';
import { TableCheckForm } from '../TableCheckForm';

const base: TableSpec = {
  version: 1,
  source: 'native',
  columns: [{ name: 'Invoice' }, { name: 'Status' }],
  scope: 'all',
  check: { type: 'cell', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-1' }, column: { name: 'Status' }, match: { op: 'equals', value: 'Paid' } },
};

function Harness({ initial, onSpec }: { initial: TableSpec; onSpec?: (s: TableSpec) => void }) {
  const [spec, setSpec] = useState(initial);
  return <TableCheckForm spec={spec} onChange={(s) => { setSpec(s); onSpec?.(s); }} />;
}

describe('TableCheckForm', () => {
  it('edits the expected text and the row key', () => {
    let last = base;
    render(<Harness initial={base} onSpec={(s) => { last = s; }} />);
    fireEvent.change(screen.getByTestId('table-check-match-text'), { target: { value: 'Open' } });
    expect(last.check).toMatchObject({ match: { op: 'equals', value: 'Open' } });
    fireEvent.change(screen.getByTestId('table-check-row-value'), { target: { value: 'INV-2' } });
    expect(last.check).toMatchObject({ row: { by: 'cell', value: 'INV-2' } });
  });

  it('lists the picked table columns and switches to a new check type with valid defaults', () => {
    let last = base;
    render(<Harness initial={base} onSpec={(s) => { last = s; }} />);
    const options = Array.from(screen.getByTestId('table-check-column').querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(['Invoice', 'Status']);
    fireEvent.change(screen.getByTestId('table-check-type'), { target: { value: 'rowCount' } });
    expect(last.check).toMatchObject({ type: 'rowCount' });
    expect(screen.getByTestId('table-check-count')).toBeInTheDocument();
  });

  it('warns about personal data and about rows seen on the page only', () => {
    const personal: TableSpec = { ...base, scope: 'rendered', check: { ...base.check, match: { op: 'equals', value: 'jo@example.com' } } as TableSpec['check'] };
    render(<Harness initial={personal} />);
    expect(screen.getByTestId('table-check-personal')).toHaveTextContent('personal data');
    expect(screen.getByText(/Rows on the page only/)).toBeInTheDocument();
  });

  it('shows problems and the fragile note', () => {
    const bad: TableSpec = { ...base, fragile: true, check: { type: 'row', row: { by: 'index', value: 1 }, present: true } };
    render(<Harness initial={bad} />);
    expect(screen.getByText(/finds its row by position/)).toBeInTheDocument();
    const broken: TableSpec = { ...base, check: { type: 'cell', row: { by: 'cell', column: { name: 'Invoice' }, value: 'x' }, column: { name: 'Status' }, match: { op: 'matches', pattern: '(' } } };
    cleanup();
    render(<Harness initial={broken} />);
    expect(screen.getByTestId('table-check-problems')).toBeInTheDocument();
  });

  it('disables every control when disabled', () => {
    render(<TableCheckForm spec={base} onChange={() => {}} disabled />);
    expect(screen.getByTestId('table-check-form')).toBeDisabled();
  });
});
