import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TestCase } from '../../../testcase/types';
import { HealReview } from '../HealReview';

const heal = { actionId: 'a', candidateId: 'c2', selector: 'page.getByLabel("Go")' };
const tc = (selector?: string) => ({
  id: 't', steps: [{ actionId: 'a', step: 1, action: 'Click Go' }],
  recording: { actions: [{ id: 'a', locator: selector ? { selector } : undefined }] },
}) as unknown as TestCase;

describe('HealReview was and now', () => {
  it('shows the locator used today next to the one that matched', () => {
    render(<HealReview heals={[heal]} testCase={tc('page.locator("#go")')} onAccept={vi.fn()} />);
    expect(screen.getByTestId('reg-heal-was-a')).toHaveTextContent('page.locator("#go")');
    expect(screen.getByTestId('reg-heal-now-a')).toHaveTextContent('page.getByLabel("Go")');
  });

  it('shows only the new locator when the old one is unknown', () => {
    render(<HealReview heals={[heal]} testCase={tc()} onAccept={vi.fn()} />);
    expect(screen.queryByTestId('reg-heal-was-a')).toBeNull();
    expect(screen.getByTestId('reg-heal-now-a')).toHaveTextContent('page.getByLabel("Go")');
  });
});
