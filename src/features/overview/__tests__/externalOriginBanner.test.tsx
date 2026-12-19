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

describe('ExternalOriginBanner with followed sites', () => {
  it('stops saying a site is not captured once the recording follows it', () => {
    const left = { id: '1', reason: 'Left the app for https://b.test. NOT captured.', route: 'https://b.test', timestamp: 1, externalOrigin: 'https://b.test' };
    const followedLater = { id: '2', reason: 'Also recording on https://b.test', route: 'https://b.test', timestamp: 2, externalOrigin: 'https://b.test', followed: true };
    const { container } = render(<ExternalOriginBanner gaps={[left, followedLater]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('leaves followed gaps out', () => {
    const { container } = render(<ExternalOriginBanner gaps={[{ id: '1', reason: 'Also recording on https://a.example', route: 'x', timestamp: 1, externalOrigin: 'https://a.example', followed: true }]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('counts only the gaps that are not followed', () => {
    render(<ExternalOriginBanner gaps={[
      { id: '1', reason: 'Also recording on https://a.example', route: 'x', timestamp: 1, externalOrigin: 'https://a.example', followed: true },
      { id: '2', reason: 'Left the app for https://b.example', route: 'y', timestamp: 2, externalOrigin: 'https://b.example' },
    ]} />);
    expect(screen.getByTestId('external-origin-toggle')).toHaveTextContent('Outside your app');
    expect(screen.getByTestId('external-origin-toggle')).not.toHaveTextContent('(2)');
  });
});
