import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PausedNotice } from '../PausedNotice';

describe('PausedNotice', () => {
  it('says the tab was closed, that steps are kept, and both ways forward', () => {
    render(<PausedNotice reason="tab-closed" origin="shop.test" />);
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent('The recorded tab was closed');
    expect(note).toHaveTextContent('your steps are kept');
    expect(note).toHaveTextContent('shop.test');
    expect(note).toHaveTextContent('press Resume');
    expect(note).toHaveTextContent('press Stop');
  });

  it('works without a known site', () => {
    render(<PausedNotice reason="tab-closed" />);
    expect(screen.getByTestId('paused-notice')).toHaveTextContent('Open the page again');
  });

  it('shows nothing when the person paused it themselves', () => {
    const { container } = render(<PausedNotice reason={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
