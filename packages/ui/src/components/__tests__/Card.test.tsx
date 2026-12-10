import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Card, cardClass } from '../Card';

describe('Card', () => {
  it('renders a div by default with the plain look', () => {
    render(<Card data-testid="card">Body</Card>);
    const card = screen.getByTestId('card');
    expect(card.tagName).toBe('DIV');
    expect(card).toHaveAttribute('data-variant', 'plain');
    expect(card.className).toContain('bg-card');
    expect(card.className).toContain('rounded-[var(--radius-card)]');
  });

  it('has a danger and a dashed variant', () => {
    expect(cardClass('danger')).toContain('border-danger/35');
    expect(cardClass('danger')).toContain('bg-danger/5');
    expect(cardClass('dashed')).toContain('border-dashed');
    expect(cardClass('dashed')).toContain('bg-transparent');
  });

  it('is a named region when rendered as a section labelled by its heading', () => {
    render(
      <Card as="section" aria-labelledby="h">
        <h2 id="h">Danger zone</h2>
      </Card>,
    );
    expect(screen.getByRole('region', { name: 'Danger zone' }).tagName).toBe('SECTION');
  });

  it('can be a form and keeps extra classes', () => {
    render(<Card as="form" aria-label="Invite people" className="extra" />);
    const form = screen.getByRole('form', { name: 'Invite people' });
    expect(form.className).toContain('extra');
  });

  it('has a compact size for the side panel', () => {
    expect(cardClass()).toContain('p-5');
    expect(cardClass()).toContain('gap-3');
    expect(cardClass('plain', 'compact')).toContain('p-3.5');
    expect(cardClass('plain', 'compact')).toContain('gap-2.5');
    expect(cardClass('plain', 'compact')).not.toContain('p-5');
  });

  it('uses no raw colours, so every theme works', () => {
    for (const v of ['plain', 'danger', 'dashed'] as const) expect(cardClass(v)).not.toMatch(/#|rgb/);
  });
});
