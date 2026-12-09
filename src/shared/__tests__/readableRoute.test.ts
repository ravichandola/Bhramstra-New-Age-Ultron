import { describe, expect, it } from 'vitest';
import { readableRoute, readableRoutesIn } from '../sanitize';

const GOOGLE = '/search?q=ravi+chandola&sca_esv=6a73e61a7f1695f9&sxsrf=AKL5yDimI5hNTrcs5NN84dccWgIEZfwXVg%3A1796844568900&source=hp&ei=GKwZa5TCNPSf4-EPrafU0QY';

describe('readableRoute', () => {
  it('keeps short paths and short params as they are', () => {
    expect(readableRoute('/orders')).toBe('/orders');
    expect(readableRoute('/orders?status=open')).toBe('/orders?status=open');
  });
  it('drops opaque ids and signatures from a search URL and says so with an ellipsis', () => {
    const shown = readableRoute(GOOGLE);
    expect(shown.startsWith('/search?q=ravi chandola')).toBe(true);
    expect(shown).not.toContain('sxsrf');
    expect(shown.length).toBeLessThanOrEqual(56);
    expect(shown.endsWith('…')).toBe(true);
  });
  it('caps very long plain paths', () => {
    expect(readableRoute(`/${'a'.repeat(120)}`).length).toBe(56);
  });
  it('rewrites routes inside a sentence and leaves the rest', () => {
    expect(readableRoutesIn(`Navigate to ${GOOGLE}`).length).toBeLessThan(80);
    expect(readableRoutesIn('Click Save order')).toBe('Click Save order');
  });
});
