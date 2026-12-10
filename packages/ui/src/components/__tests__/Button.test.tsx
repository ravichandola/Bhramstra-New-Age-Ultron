import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button, buttonClass, ghostBtn, primaryBtn, smallBtn } from '../Button';

describe('Button', () => {
  it('one definition per look: the exported class strings come from buttonClass', () => {
    expect(primaryBtn).toBe(buttonClass('primary'));
    expect(ghostBtn).toBe(buttonClass('ghost'));
    expect(smallBtn).toBe(buttonClass('ghost', 'small', false));
  });

  it('sizes are 52, 44, 40 and 36 px, nothing in between', () => {
    expect(buttonClass('primary', 'large')).toContain('min-h-[52px]');
    expect(buttonClass('primary')).toContain('min-h-[44px]');
    expect(buttonClass('ghost', 'compact')).toContain('min-h-[40px]');
    expect(buttonClass('ghost', 'small')).toContain('min-h-[36px]');
  });

  it('every look is disabled the same way and full width only when asked', () => {
    for (const v of ['primary', 'ghost', 'danger'] as const) expect(buttonClass(v)).toContain('disabled:opacity-50');
    expect(buttonClass('primary', 'default', true)).toContain('w-full');
    expect(buttonClass('primary', 'default', false)).not.toContain('w-full');
  });

  it('renders a type=button that does not submit forms by accident', () => {
    render(<Button variant="danger">Delete</Button>);
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveAttribute('type', 'button');
  });
});
