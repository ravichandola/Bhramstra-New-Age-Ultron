import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Note } from '../Note';

describe('Note', () => {
  it('is quiet info text by default, with no live role', () => {
    render(<Note>Invites expire after 7 days.</Note>);
    const note = screen.getByText('Invites expire after 7 days.');
    expect(note.tagName).toBe('P');
    expect(note).toHaveAttribute('data-tone', 'info');
    expect(note.className).toContain('text-muted');
    expect(note).not.toHaveAttribute('role');
  });

  it.each([
    ['error', 'text-danger'],
    ['success', 'text-success'],
  ] as const)('has an %s tone', (tone, text) => {
    render(<Note tone={tone} data-testid="n">Message</Note>);
    expect(screen.getByTestId('n').className).toContain(text);
  });

  it('announces politely as a status or assertively as an alert', () => {
    render(
      <>
        <Note live="polite">Saved.</Note>
        <Note live="assertive" tone="error">Could not save.</Note>
      </>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Saved.');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save.');
  });

  it('shows a decorative icon when asked, without changing the text read out', () => {
    const { container } = render(<Note icon tone="error" live="assertive">Failed.</Note>);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(/^Failed\.$/);
  });
});
