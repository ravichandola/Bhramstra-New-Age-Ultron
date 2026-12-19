import { describe, expect, it } from 'vitest';
import { MAX_FOLLOWED_ORIGINS, canStopSite, decideFollow, isCaptureOrigin, pageKeyOf, withFollowed, withUnfollowedSite, type FollowState } from '../followOrigins';

const APP = 'https://app.test';
const state = (over: Partial<FollowState> = {}): FollowState => ({ allowedOrigin: APP, ...over });

describe('isCaptureOrigin', () => {
  it('accepts the app and followed origins only', () => {
    const s = state({ followOrigins: ['https://id.test'] });
    expect(isCaptureOrigin(s, APP)).toBe(true);
    expect(isCaptureOrigin(s, 'https://id.test')).toBe(true);
    expect(isCaptureOrigin(s, 'https://other.test')).toBe(false);
    expect(isCaptureOrigin(s, null)).toBe(false);
    expect(isCaptureOrigin(s, undefined)).toBe(false);
  });
});

describe('decideFollow', () => {
  const site = 'https://en.wikipedia.org';

  it('always follows a sign-in or payment provider, whatever the setting', () => {
    expect(decideFollow({ origin: 'https://id.test', state: state(), recordOtherSites: false, flow: 'sign-in' })).toEqual({ follow: 'sign-in' });
    expect(decideFollow({ origin: 'https://pay.test', state: state(), recordOtherSites: false, flow: 'payment' })).toEqual({ follow: 'payment' });
  });

  it('follows an ordinary site when the setting is on, and not when it is off', () => {
    expect(decideFollow({ origin: site, state: state(), recordOtherSites: true, flow: null })).toEqual({ follow: 'site' });
    expect(decideFollow({ origin: site, state: state(), recordOtherSites: false, flow: null })).toEqual({ follow: null, reason: 'off' });
  });

  it('keeps following a site already followed, even when the setting is off now', () => {
    const s = state({ followOrigins: [site], followKinds: { [site]: 'site' } });
    expect(decideFollow({ origin: site, state: s, recordOtherSites: false, flow: null })).toEqual({ follow: 'site' });
  });

  it('reports the kind a followed origin was followed as', () => {
    const s = state({ followOrigins: ['https://id.test'], followKinds: { 'https://id.test': 'sign-in' } });
    expect(decideFollow({ origin: 'https://id.test', state: s, recordOtherSites: true, flow: null })).toEqual({ follow: 'sign-in' });
  });

  it('stops at the limit and never makes room by dropping a site', () => {
    const full = Array.from({ length: MAX_FOLLOWED_ORIGINS }, (_, i) => `https://s${i}.test`);
    const s = state({ followOrigins: full });
    expect(decideFollow({ origin: site, state: s, recordOtherSites: true, flow: null })).toEqual({ follow: null, reason: 'limit' });
    expect(decideFollow({ origin: full[0]!, state: s, recordOtherSites: true, flow: null })).toEqual({ follow: 'site' });
  });
});

describe('withFollowed', () => {
  it('adds the origin with its kind and keeps the earlier ones', () => {
    const s = withFollowed(withFollowed(state(), 'https://a.test', 'site'), 'https://id.test', 'sign-in');
    expect(s.followOrigins).toEqual(['https://a.test', 'https://id.test']);
    expect(s.followKinds).toEqual({ 'https://a.test': 'site', 'https://id.test': 'sign-in' });
  });

  it('returns the same state when the origin is already followed', () => {
    const s = withFollowed(state(), 'https://a.test', 'site');
    expect(withFollowed(s, 'https://a.test', 'site')).toBe(s);
  });
});

describe('pageKeyOf', () => {
  it('leaves routes of the app as they are and puts the origin before routes of another site', () => {
    expect(pageKeyOf(APP, APP, '/cart')).toBe('/cart');
    expect(pageKeyOf('https://b.test', APP, '/cart')).toBe('https://b.test/cart');
  });
});

describe('skipOrigins', () => {
  const site = 'https://en.wikipedia.org';

  it('never follows a skipped site, even with the setting on', () => {
    const s = state({ skipOrigins: [site] });
    expect(decideFollow({ origin: site, state: s, recordOtherSites: true, flow: null })).toEqual({ follow: null, reason: 'skipped' });
  });

  it('still follows other sites and providers', () => {
    const s = state({ skipOrigins: [site] });
    expect(decideFollow({ origin: 'https://b.test', state: s, recordOtherSites: true, flow: null })).toEqual({ follow: 'site' });
    expect(decideFollow({ origin: site, state: s, recordOtherSites: true, flow: 'sign-in' })).toEqual({ follow: 'sign-in' });
  });
});

describe('withUnfollowedSite', () => {
  const site = 'https://b.test';
  it('removes a followed site and remembers it as skipped', () => {
    const s = state({ followOrigins: ['https://id.test', site], followKinds: { 'https://id.test': 'sign-in', [site]: 'site' } });
    const next = withUnfollowedSite(s, site);
    expect(next.followOrigins).toEqual(['https://id.test']);
    expect(next.followKinds).toEqual({ 'https://id.test': 'sign-in' });
    expect(next.skipOrigins).toEqual([site]);
  });

  it('leaves a provider alone', () => {
    const s = state({ followOrigins: ['https://id.test'], followKinds: { 'https://id.test': 'sign-in' } });
    expect(withUnfollowedSite(s, 'https://id.test')).toBe(s);
  });
});

describe('canStopSite', () => {
  const binding = (): FollowState & { recordingId: string } => ({
    recordingId: 'rec1',
    allowedOrigin: APP,
    followOrigins: ['https://a.test', 'https://id.test'],
    followKinds: { 'https://a.test': 'site', 'https://id.test': 'sign-in' },
  });
  const ask = (over: Partial<Parameters<typeof canStopSite>[0]> = {}) =>
    canStopSite({ fromPanel: true, binding: binding(), recordingId: 'rec1', origin: 'https://a.test', ...over });

  it('allows the panel to stop an ordinary site of the running recording', () => {
    expect(ask()).toBe(true);
  });

  it('refuses a page: only the extension panel may stop a site', () => {
    expect(ask({ fromPanel: false })).toBe(false);
  });

  it('refuses another recording and no recording', () => {
    expect(ask({ recordingId: 'rec2' })).toBe(false);
    expect(ask({ recordingId: undefined })).toBe(false);
    expect(ask({ binding: null })).toBe(false);
  });

  it('refuses a sign-in provider, the app and a site that is not followed', () => {
    expect(ask({ origin: 'https://id.test' })).toBe(false);
    expect(ask({ origin: APP })).toBe(false);
    expect(ask({ origin: 'https://nobody.test' })).toBe(false);
  });
});
