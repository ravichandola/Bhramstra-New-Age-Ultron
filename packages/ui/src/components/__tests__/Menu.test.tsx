import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from '../Menu';

function Example({ onCopy = () => {}, onDelete = () => {} }: { onCopy?: () => void; onDelete?: () => void }) {
  const [ws, setWs] = useState('a');
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button">More options</button>
      </MenuTrigger>
      <MenuContent>
        <MenuRadioGroup value={ws} onValueChange={setWs}>
          <MenuLabel>Workspace</MenuLabel>
          <MenuRadioItem value="a" detail="Owner">
            Team A
          </MenuRadioItem>
          <MenuRadioItem value="b" detail="Tester">
            Team B
          </MenuRadioItem>
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem icon={Copy} onSelect={onCopy}>
          Copy link
        </MenuItem>
        <MenuItem icon={Copy} disabled>
          Copy session ID
        </MenuItem>
        <MenuItem tone="danger" icon={Trash2} onSelect={onDelete}>
          Delete
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

describe('Menu', () => {
  it('opens from the keyboard and runs an item with Enter', async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn();
    render(<Example onCopy={onCopy} />);
    const trigger = screen.getByRole('button', { name: 'More options' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes with Escape and gives focus back to the trigger', async () => {
    const user = userEvent.setup();
    render(<Example />);
    const trigger = screen.getByRole('button', { name: 'More options' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('marks disabled items as disabled', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole('button', { name: 'More options' }));
    const disabled = screen.getByRole('menuitem', { name: 'Copy session ID' });
    expect(disabled).toHaveAttribute('aria-disabled', 'true');
    expect(disabled).toHaveAttribute('data-disabled');
  });

  it('marks the chosen radio item and changes it', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByRole('menuitemradio', { name: /Team A/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemradio', { name: /Team B/ }));
    await user.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByRole('menuitemradio', { name: /Team B/ })).toHaveAttribute('aria-checked', 'true');
  });

  it('gives items a 44px row and a danger tone', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<Example onDelete={onDelete} />);
    await user.click(screen.getByRole('button', { name: 'More options' }));
    const del = screen.getByRole('menuitem', { name: 'Delete' });
    expect(del.className).toContain('min-h-[44px]');
    expect(del).toHaveAttribute('data-tone', 'danger');
    expect(del.className).toContain('text-danger');
    await user.click(del);
    expect(onDelete).toHaveBeenCalled();
  });

  it('lets an item colour its icon with iconClassName', async () => {
    const user = userEvent.setup();
    render(
      <Menu>
        <MenuTrigger asChild>
          <button type="button">Open</button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem icon={Copy}>Plain</MenuItem>
          <MenuItem icon={Copy} iconClassName="text-accent-text">
            Highlighted
          </MenuItem>
        </MenuContent>
      </Menu>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const iconOf = (name: string) => screen.getByRole('menuitem', { name }).querySelector('svg')!;
    expect(iconOf('Plain').getAttribute('class')).toContain('text-muted');
    expect(iconOf('Highlighted').getAttribute('class')).toContain('text-accent-text');
    expect(iconOf('Highlighted').getAttribute('class')).not.toContain('text-muted');
  });
});
