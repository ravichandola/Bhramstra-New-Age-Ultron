import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Field, Input, Select, Textarea } from '../Field';

describe('Field and Input', () => {
  it('names the input with its label and describes it with the hint', () => {
    render(
      <Field label="Email addresses" hint="Separate addresses with commas.">
        <Input />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Email addresses' });
    expect(input).toHaveAccessibleDescription('Separate addresses with commas.');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('marks the input invalid and reads the error with it', () => {
    render(
      <Field label="Domain" hint="Like company.com" error="Enter a domain without the @.">
        <Input />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Domain' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Like company.com Enter a domain without the @.');
  });

  it('uses the id given to the Field and can hide the label visually', () => {
    render(
      <Field label="Add a domain" id="dom" hideLabel>
        <Input />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Add a domain' });
    expect(input).toHaveAttribute('id', 'dom');
    expect(screen.getByText('Add a domain')).toHaveClass('sr-only');
  });

  it('works on its own with aria-label, and has 44px and 36px sizes', () => {
    render(
      <>
        <Input aria-label="Big" />
        <Input aria-label="Small" size="small" />
      </>,
    );
    expect(screen.getByRole('textbox', { name: 'Big' }).className).toContain('min-h-[44px]');
    expect(screen.getByRole('textbox', { name: 'Small' }).className).toContain('min-h-[36px]');
  });

  it('types, and does not when disabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <>
        <Input aria-label="On" onChange={onChange} />
        <Input aria-label="Off" disabled onChange={onChange} />
      </>,
    );
    await user.type(screen.getByRole('textbox', { name: 'On' }), 'ab');
    expect(onChange).toHaveBeenCalledTimes(2);
    await user.type(screen.getByRole('textbox', { name: 'Off' }), 'cd');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('textbox', { name: 'Off' })).toBeDisabled();
  });
});

describe('Textarea', () => {
  it('is labelled by its Field and resizes vertically unless it grows with its text', () => {
    render(
      <>
        <Field label="Invite message">
          <Textarea />
        </Field>
        <Textarea aria-label="Notes" autoGrow />
      </>,
    );
    expect(screen.getByRole('textbox', { name: 'Invite message' }).className).toContain('resize-y');
    expect(screen.getByRole('textbox', { name: 'Notes' }).className).toContain('field-sizing-content');
  });
});

describe('Select', () => {
  it('is a native select named by its Field, with a decorative chevron', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(
      <Field label="Role">
        <Select defaultValue="tester" onChange={(e) => onChange(e.target.value)}>
          <option value="tester">Tester</option>
          <option value="reviewer">Reviewer</option>
        </Select>
      </Field>,
    );
    const select = screen.getByRole('combobox', { name: 'Role' });
    await user.selectOptions(select, 'reviewer');
    expect(onChange).toHaveBeenCalledWith('reviewer');
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('has a small size and can be disabled', () => {
    render(
      <Select aria-label="Role for Neha" size="small" disabled>
        <option>Tester</option>
      </Select>,
    );
    const select = screen.getByRole('combobox', { name: 'Role for Neha' });
    expect(select).toBeDisabled();
    expect(select.className).toContain('min-h-[36px]');
  });
});
