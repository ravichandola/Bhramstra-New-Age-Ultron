import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avatar, initials } from '../Avatar';

describe('initials', () => {
  it('takes up to two initials', () => {
    expect(initials('Neha Rao')).toBe('NR');
    expect(initials('  arjun  ')).toBe('A');
    expect(initials('Anna Maria Lopez')).toBe('AM');
    expect(initials('')).toBe('');
  });
});

describe('Avatar', () => {
  it('shows initials and is hidden from screen readers when the name is written beside it', () => {
    render(<Avatar name="Neha Rao" data-testid="a" />);
    const avatar = screen.getByTestId('a');
    expect(avatar).toHaveTextContent('NR');
    expect(avatar).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('is an image named after the person when it stands alone', () => {
    render(<Avatar name="Neha Rao" labelled />);
    expect(screen.getByRole('img', { name: 'Neha Rao' })).toBeInTheDocument();
  });

  it('shows the picture, and falls back to initials when it fails to load', () => {
    render(<Avatar name="Neha Rao" src="https://example.test/n.png" data-testid="a" />);
    const img = screen.getByTestId('a').querySelector('img');
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer');
    fireEvent.error(img!);
    expect(screen.getByTestId('a').querySelector('img')).toBeNull();
    expect(screen.getByTestId('a')).toHaveTextContent('NR');
  });

  it('has three sizes', () => {
    render(
      <>
        <Avatar name="A" size="small" data-testid="s" />
        <Avatar name="B" data-testid="d" />
        <Avatar name="C" size="large" data-testid="l" />
      </>,
    );
    expect(screen.getByTestId('s').className).toContain('size-7');
    expect(screen.getByTestId('d').className).toContain('size-8');
    expect(screen.getByTestId('l').className).toContain('size-10');
  });
});
