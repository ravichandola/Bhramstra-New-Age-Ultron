import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { VariableUrlInput, variableAtOffset } from './VariableUrlInput';
import type { RequestRow } from './RequestRows';

function Harness({ initialUrl = 'https://{{host}}/items/{{id}}', initialVars = [{ id: 1, key: 'host', value: 'api.test', enabled: true }] }: {
  initialUrl?: string;
  initialVars?: RequestRow[];
}) {
  const [url, setUrl] = useState(initialUrl);
  const [vars, setVars] = useState(initialVars);
  return (
    <VariableUrlInput
      value={url}
      variables={vars}
      onChange={setUrl}
      onUpdateVariable={(name, value) => {
        setVars((cur) => {
          const hit = cur.find((row) => row.key === name);
          return hit ? cur.map((row) => (row.id === hit.id ? { ...row, value } : row)) : [...cur, { id: cur.length + 1, key: name, value, enabled: true }];
        });
      }}
      onOpenVariablesTab={vi.fn()}
    />
  );
}

describe('variableAtOffset', () => {
  it('finds variables at the start, inside, and end offsets and ignores outside text', () => {
    const url = 'https://{{host}}/{{id}}';
    expect(variableAtOffset(url, 0)).toBeNull();
    expect(variableAtOffset(url, 8)).toMatchObject({ name: 'host', index: 0 });
    expect(variableAtOffset(url, 12)).toMatchObject({ name: 'host', index: 0 });
    expect(variableAtOffset(url, 16)).toMatchObject({ name: 'host', index: 0 });
    expect(variableAtOffset(url, 18)).toMatchObject({ name: 'id', index: 1 });
    expect(variableAtOffset(url, null)).toBeNull();
  });
});

describe('VariableUrlInput keyboard access', () => {
  it('opens the variable popover with Alt+ArrowDown at the caret, edits it, and returns focus on Escape', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText('Request URL') as HTMLInputElement;
    await user.click(input);
    input.setSelectionRange(10, 10);

    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    const valueInput = await screen.findByLabelText('Value for host');
    expect(valueInput).toHaveFocus();
    expect(valueInput).toHaveValue('api.test');

    await user.clear(valueInput);
    await user.type(valueInput, 'staging.test');
    expect(valueInput).toHaveValue('staging.test');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Variable host' })).not.toBeInTheDocument();
    expect(input).toHaveFocus();
  });

  it('opens the second variable at the caret and ignores Alt+ArrowDown outside a variable', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText('Request URL') as HTMLInputElement;
    await user.click(input);
    input.setSelectionRange(2, 2);
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(screen.queryByRole('region')).not.toBeInTheDocument();

    input.setSelectionRange(25, 25);
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(await screen.findByLabelText('Value for id')).toHaveFocus();
  });

  it('closes on blur/Tab out and does not submit a wrapping form on Enter', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Harness initialUrl="https://{{host}}/items" />
        <button type="button">After</button>
      </form>,
    );
    const trigger = screen.getByRole('button', { name: 'Edit variable host' });
    await user.click(trigger);
    const valueInput = await screen.findByLabelText('Value for host');
    expect(valueInput).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Variable host' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    expect(await screen.findByRole('region', { name: 'Variable host' })).toBeInTheDocument();
    await user.tab(); // focus moves to "Variables" link inside popover
    expect(screen.getByRole('region', { name: 'Variable host' })).toBeInTheDocument();
    await user.tab(); // focus leaves popover -> closes immediately
    expect(screen.queryByRole('region', { name: 'Variable host' })).not.toBeInTheDocument();
  });

  it('toggles the popover from the inline button with aria-expanded and aria-controls', async () => {
    const user = userEvent.setup();
    render(<Harness initialUrl="https://{{host}}/items" />);
    const trigger = screen.getByRole('button', { name: 'Edit variable host' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).not.toHaveAttribute('aria-controls');

    await user.click(trigger);
    const region = screen.getByRole('region', { name: 'Variable host' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', region.id);
    expect(screen.getByLabelText('Value for host')).toHaveFocus();

    await user.click(trigger);
    expect(screen.queryByRole('region', { name: 'Variable host' })).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    expect(screen.getByLabelText('Value for host')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Variable host' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('does not steal focus back to a stale opener when Escape closes a hover-opened popover', async () => {
    const user = userEvent.setup();
    render(<Harness initialUrl="https://{{host}}/items" />);
    const input = screen.getByLabelText('Request URL') as HTMLInputElement;
    const mirror = input.previousElementSibling as HTMLElement;
    const span = mirror.querySelector('[data-var-name="host"]') as HTMLElement;
    mirror.parentElement!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 32, width: 400, height: 32, x: 0, y: 0, toJSON: () => ({}) });
    span.getBoundingClientRect = () => ({ left: 80, top: 0, right: 150, bottom: 32, width: 70, height: 32, x: 80, y: 0, toJSON: () => ({}) });

    const trigger = screen.getByRole('button', { name: 'Edit variable host' });
    await user.click(trigger);
    await user.keyboard('{Escape}');
    await user.click(document.body);

    input.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100 }));
    expect(await screen.findByRole('region', { name: 'Variable host' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Variable host' })).not.toBeInTheDocument();
    expect(trigger).not.toHaveFocus();
  });

  it('hides the inline button when the URL has no variables', () => {
    render(<Harness initialUrl="https://api.test/items" />);
    expect(screen.queryByRole('button', { name: /Edit variable/ })).not.toBeInTheDocument();
  });
});
