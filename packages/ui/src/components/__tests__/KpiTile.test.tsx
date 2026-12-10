import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { KpiTile } from '../KpiTile';

describe('KpiTile', () => {
  it('shows the number and its label', () => {
    render(<KpiTile value={12} label="Members" hint="2 joined this week" data-testid="kpi" valueTestId="kpi-value" />);
    expect(screen.getByTestId('kpi-value')).toHaveTextContent('12');
    expect(screen.getByTestId('kpi')).toHaveTextContent('12Members2 joined this week');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('is one link, named by its number and label, when it has an address', () => {
    render(<KpiTile value={3} label="Pending invites" href="#/members" />);
    const link = screen.getByRole('link', { name: '3 Pending invites' });
    expect(link).toHaveAttribute('href', '#/members');
    expect(link.className).toContain('focus-visible:outline-accent');
    expect(link.className).toContain('surface-interactive');
  });
});
