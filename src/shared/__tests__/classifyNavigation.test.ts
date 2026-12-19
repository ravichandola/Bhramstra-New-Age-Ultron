import { describe, expect, it } from 'vitest';
import { classifyNavigation } from '../classifyNavigation';
import { getOrigin, isSupportedPageUrl } from '../sanitize';

const APP = 'https://app.example.com';
const nav = (frameId: number, url: string) =>
  classifyNavigation({ frameId, url, allowedOrigin: APP, isSupportedUrl: isSupportedPageUrl(url), originOf: getOrigin });

describe('classifyNavigation', () => {
  it('treats the app main frame as in-app', () => {
    expect(nav(0, `${APP}/cart`)).toEqual({ kind: 'in-app' });
  });
  it('flags a main-frame commit to another origin as a page we left', () => {
    expect(nav(0, 'https://pay.other.com/x')).toEqual({ kind: 'external', origin: 'https://pay.other.com', frame: false });
  });
  it('flags a direct child iframe on another origin', () => {
    expect(nav(3, 'https://widget.other.org/w')).toEqual({ kind: 'external', origin: 'https://widget.other.org', frame: true });
  });
  it('flags a deeply nested iframe the same way (frame id and depth do not matter)', () => {
    for (const frameId of [7, 42, 9001]) {
      expect(nav(frameId, 'https://deep.other.net/')).toEqual({ kind: 'external', origin: 'https://deep.other.net', frame: true });
    }
  });
  it('ignores same-origin frames and non-http frames', () => {
    expect(nav(5, `${APP}/embed`)).toEqual({ kind: 'ignore' });
    expect(nav(5, 'about:srcdoc')).toEqual({ kind: 'ignore' });
    expect(nav(5, 'data:text/html,hi')).toEqual({ kind: 'ignore' });
  });
  it('ignores frames of a followed site, but not frames of an origin that is not followed', () => {
    const input = (frameId: number, url: string) =>
      classifyNavigation({ frameId, url, allowedOrigin: APP, captureOrigins: ['https://en.wikipedia.org'], isSupportedUrl: true, originOf: getOrigin });
    expect(input(4, 'https://en.wikipedia.org/embed')).toEqual({ kind: 'ignore' });
    expect(input(4, 'https://ads.other.net/x')).toEqual({ kind: 'external', origin: 'https://ads.other.net', frame: true });
  });
  it('still sees the main frame of a followed site as another origin', () => {
    expect(classifyNavigation({ frameId: 0, url: 'https://en.wikipedia.org/', allowedOrigin: APP, captureOrigins: ['https://en.wikipedia.org'], isSupportedUrl: true, originOf: getOrigin })).toEqual({
      kind: 'external',
      origin: 'https://en.wikipedia.org',
      frame: false,
    });
  });
});

describe('classifyNavigation: third-party frames and the tab top page', () => {
  const frame = (tabTopIsApp?: boolean, url = 'https://ads.other.net/x') =>
    classifyNavigation({ frameId: 4, url, allowedOrigin: APP, isSupportedUrl: true, originOf: getOrigin, ...(tabTopIsApp === undefined ? {} : { tabTopIsApp }) });
  it('reports a third-party frame while the top page is the app, and by default', () => {
    expect(frame(true)).toEqual({ kind: 'external', origin: 'https://ads.other.net', frame: true });
    expect(frame()).toEqual({ kind: 'external', origin: 'https://ads.other.net', frame: true });
  });
  it('ignores a third-party frame while the top page is a followed site', () => {
    expect(frame(false)).toEqual({ kind: 'ignore' });
    expect(frame(false, 'https://[bad')).toEqual({ kind: 'ignore' });
  });
  it('still reports a main-frame commit to another origin when the top page is not the app', () => {
    expect(classifyNavigation({ frameId: 0, url: 'https://en.wikipedia.org/', allowedOrigin: APP, tabTopIsApp: false, isSupportedUrl: true, originOf: getOrigin })).toEqual({
      kind: 'external',
      origin: 'https://en.wikipedia.org',
      frame: false,
    });
  });
  it('keeps app frames ignored and the app main frame in-app', () => {
    expect(classifyNavigation({ frameId: 0, url: `${APP}/x`, allowedOrigin: APP, tabTopIsApp: false, isSupportedUrl: true, originOf: getOrigin })).toEqual({ kind: 'in-app' });
  });
});
