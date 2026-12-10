import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge, Pill } from '../Badge';

describe('Badge', () => {
  it('is neutral by default', () => {
    render(<Badge>Tester</Badge>);
    const badge = screen.getByText('Tester');
    expect(badge).toHaveAttribute('data-tone', 'neutral');
    expect(badge.className).toContain('text-muted');
  });

  it.each([
    ['accent', 'text-accent-text'],
    ['success', 'text-success'],
    ['warning', 'text-warning'],
    ['danger', 'text-danger'],
  ] as const)('has a %s tone', (tone, text) => {
    render(<Badge tone={tone}>{tone}</Badge>);
    const badge = screen.getByText(tone);
    expect(badge).toHaveAttribute('data-tone', tone);
    expect(badge.className).toContain(text);
    expect(badge.className).not.toMatch(/#|rgb/);
  });

  it('can use monospace digits for counts and pass attributes through', () => {
    render(<Badge mono aria-label="3 runs" data-testid="b">3</Badge>);
    const badge = screen.getByTestId('b');
    expect(badge.className).toContain('font-mono');
    expect(badge).toHaveAttribute('aria-label', '3 runs');
  });

  it('has a small size for statuses in list rows', () => {
    render(
      <>
        <Badge data-testid="d">Default</Badge>
        <Badge size="small" data-testid="s">Small</Badge>
      </>,
    );
    expect(screen.getByTestId('d').className).toContain('text-[12px]');
    expect(screen.getByTestId('s').className).toContain('text-[11px]');
    expect(screen.getByTestId('s').className).not.toContain('text-[12px]');
  });

  it('Pill is the same component', () => {
    expect(Pill).toBe(Badge);
  });
});
