import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../../types/session';
import { ActionRow } from '../ActionRow';

const action = (extra: Partial<ActionItem> = {}) => ({ id: 'a1', sessionId: 's', step: 3, kind: 'click', label: 'Click', timestamp: 1, selector: '#b', durationMs: 0, result: 'ok', ...extra }) as ActionItem;

describe('ActionRow other-site badge', () => {
  it('shows the host of a step recorded on another site', () => {
    render(<ActionRow action={action({ pageOrigin: 'https://en.wikipedia.org', pageFlow: 'site' })} expanded={false} onToggle={() => {}} />);
    expect(screen.getByTestId('action-site-3')).toHaveTextContent('en.wikipedia.org');
  });

  it('shows no badge for the app, or for a sign-in provider step', () => {
    const { rerender } = render(<ActionRow action={action()} expanded={false} onToggle={() => {}} />);
    expect(screen.queryByTestId('action-site-3')).toBeNull();
    rerender(<ActionRow action={action({ pageOrigin: 'https://id.test', pageFlow: 'sign-in' })} expanded={false} onToggle={() => {}} />);
    expect(screen.queryByTestId('action-site-3')).toBeNull();
  });
});
