import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CaptureGap } from '../../../types/session';
import { FollowedSitesStrip, followedSites } from '../FollowedSitesStrip';

const followed = (id: string, origin: string): CaptureGap => ({ id, reason: `Also recording on ${origin}`, route: origin, timestamp: 1, externalOrigin: origin, followed: true });

describe('FollowedSitesStrip', () => {
  it('renders nothing when no site is followed', () => {
    const { container } = render(<FollowedSitesStrip gaps={[{ id: '1', reason: 'Left the app', route: 'x', timestamp: 1, externalOrigin: 'https://a.test' }]} onStop={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each followed site once, by host', () => {
    render(<FollowedSitesStrip gaps={[followed('1', 'https://a.test'), followed('2', 'https://a.test'), followed('3', 'https://b.test:8080')]} onStop={() => {}} />);
    expect(screen.getAllByTestId('stop-following-btn')).toHaveLength(2);
    expect(screen.getByTestId('followed-sites-strip')).toHaveTextContent('a.test');
    expect(screen.getByTestId('followed-sites-strip')).toHaveTextContent('b.test:8080');
  });

  it('Stop calls onStop with the origin', async () => {
    const onStop = vi.fn();
    render(<FollowedSitesStrip gaps={[followed('1', 'https://a.test')]} onStop={onStop} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Stop recording on a.test' }));
    expect(onStop).toHaveBeenCalledWith('https://a.test');
  });

  it('drops a site once a stopped note exists for it', () => {
    const stopped: CaptureGap = { id: '9', reason: 'Stopped recording on https://a.test. Steps there are not captured.', route: '/', timestamp: 5, stoppedOrigin: 'https://a.test' };
    expect(followedSites([followed('1', 'https://a.test'), followed('2', 'https://b.test'), stopped])).toEqual(['https://b.test']);
  });

  it('stopping one site keeps another whose address starts the same way', () => {
    const stop = (origin: string): CaptureGap => ({ id: 's', reason: `Stopped recording on ${origin}.`, route: '/', timestamp: 5, stoppedOrigin: origin });
    const both = [followed('1', 'https://shop.com'), followed('2', 'https://shop.com.au')];
    expect(followedSites([...both, stop('https://shop.com.au')])).toEqual(['https://shop.com']);
    expect(followedSites([followed('1', 'https://a.test'), followed('2', 'https://a.test:8443'), stop('https://a.test:8443')])).toEqual(['https://a.test']);
  });

  it('does not read the wording of a note: only its stopped origin counts', () => {
    const wording: CaptureGap = { id: '9', reason: 'Stopped recording on https://a.test.', route: '/', timestamp: 5 };
    expect(followedSites([followed('1', 'https://a.test'), wording])).toEqual(['https://a.test']);
  });
});
