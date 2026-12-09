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
});
