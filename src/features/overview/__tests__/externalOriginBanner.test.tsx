import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ExternalOriginBanner } from '../ExternalOriginBanner';

describe('ExternalOriginBanner', () => {
  it('renders nothing for ordinary gaps', () => {
    const { container } = render(<ExternalOriginBanner gaps={[{ id: '1', reason: 'Unsupported interaction', route: '/', timestamp: 1 }]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('tells the user recording stopped on an external site', () => {
    render(<ExternalOriginBanner gaps={[{ id: '1', reason: 'Left the app for https://pay.example.com. Recording does not continue there: steps on that site are NOT captured.', route: 'x', timestamp: 1, externalOrigin: 'https://pay.example.com' }]} />);
    expect(screen.getByRole('alert')).toHaveTextContent('NOT captured');
  });

  it('is one line until opened, and the same button closes it again', async () => {
    const user = userEvent.setup();
    render(<ExternalOriginBanner gaps={[
      { id: '1', reason: 'Embedded frame from https://a.example', route: 'x', timestamp: 1, externalOrigin: 'https://a.example' },
      { id: '2', reason: 'Left the app for https://b.example', route: 'y', timestamp: 2, externalOrigin: 'https://b.example' },
    ]} />);
    const toggle = screen.getByTestId('external-origin-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('Outside your app (2)');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
