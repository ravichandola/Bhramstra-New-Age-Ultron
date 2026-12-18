import { afterEach, describe, expect, it, vi } from 'vitest';
import { domShadowRootOf } from '../domShadowRoot';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('domShadowRootOf', () => {
  it('returns an open root without chrome.dom', () => {
    vi.stubGlobal('chrome', undefined);
    const host = document.createElement('my-card');
    const root = host.attachShadow({ mode: 'open' });
    expect(domShadowRootOf(host)).toBe(root);
  });

  it('returns null for an element with no root', () => {
    vi.stubGlobal('chrome', undefined);
    expect(domShadowRootOf(document.createElement('div'))).toBeNull();
  });

  it('asks chrome.dom, which also reaches a closed root', () => {
    const host = document.createElement('pay-widget');
    const closed = host.attachShadow({ mode: 'closed' });
    const openOrClosedShadowRoot = vi.fn((el: HTMLElement) => (el === host ? closed : null));
    vi.stubGlobal('chrome', { dom: { openOrClosedShadowRoot } });
    expect(domShadowRootOf(host)).toBe(closed);
    expect(openOrClosedShadowRoot).toHaveBeenCalledWith(host);
  });

  it('falls back to the open root when chrome.dom has none or is missing', () => {
    const host = document.createElement('my-card');
    const root = host.attachShadow({ mode: 'open' });
    vi.stubGlobal('chrome', { dom: { openOrClosedShadowRoot: () => null } });
    expect(domShadowRootOf(host)).toBe(root);
    vi.stubGlobal('chrome', {});
    expect(domShadowRootOf(host)).toBe(root);
  });

  it('does not ask chrome.dom about an element that is not an HTMLElement', () => {
    const openOrClosedShadowRoot = vi.fn();
    vi.stubGlobal('chrome', { dom: { openOrClosedShadowRoot } });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    expect(domShadowRootOf(svg)).toBeNull();
    expect(openOrClosedShadowRoot).not.toHaveBeenCalled();
  });
});
