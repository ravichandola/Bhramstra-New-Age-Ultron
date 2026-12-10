import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Table, TableEmpty, TableWrap, TBody, Td, Th, THead, Tr } from '../Table';

function Members({ label }: { label?: string }) {
  return (
    <TableWrap label={label}>
      <Table aria-label="Members">
        <THead>
          <Tr>
            <Th>Person</Th>
            <Th align="right">
              <span className="sr-only">Actions</span>
            </Th>
          </Tr>
        </THead>
        <TBody>
          <Tr>
            <Th scope="row">Neha</Th>
            <Td muted align="right">
              Remove
            </Td>
          </Tr>
        </TBody>
      </Table>
    </TableWrap>
  );
}

describe('Table', () => {
  it('has column and row headers that name the cells', () => {
    render(<Members />);
    const table = screen.getByRole('table', { name: 'Members' });
    expect(within(table).getByRole('columnheader', { name: 'Person' })).toHaveAttribute('scope', 'col');
    expect(within(table).getByRole('rowheader', { name: 'Neha' })).toHaveAttribute('scope', 'row');
    expect(within(table).getByRole('cell', { name: 'Remove' })).toBeInTheDocument();
  });

  it('styles column headers small and muted, row headers like cells', () => {
    render(<Members />);
    expect(screen.getByRole('columnheader', { name: 'Person' }).className).toContain('text-muted');
    expect(screen.getByRole('rowheader', { name: 'Neha' }).className).toContain('font-normal');
  });

  it('aligns and mutes cells', () => {
    render(<Members />);
    const cell = screen.getByRole('cell', { name: 'Remove' });
    expect(cell.className).toContain('text-right');
    expect(cell.className).toContain('text-muted');
  });

  it('is a plain wrapper without a label, and a focusable named region with one', async () => {
    const { unmount } = render(<Members />);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    unmount();

    const user = userEvent.setup();
    render(<Members label="Members table" />);
    const region = screen.getByRole('region', { name: 'Members table' });
    await user.tab();
    expect(region).toHaveFocus();
  });

  it('has an empty line for tables with no rows', () => {
    render(<TableEmpty>No pending invites.</TableEmpty>);
    expect(screen.getByText('No pending invites.').className).toContain('text-center');
  });
});
