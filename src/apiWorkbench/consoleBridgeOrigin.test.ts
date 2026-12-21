// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { consoleBridgeMatch, consoleBridgeOrigin } from './consoleBridgeOrigin';

describe('Workbench Console origin', () => {
  it.each([
    ['https://admin.example.com/shell#/workbench', 'https://admin.example.com'],
    [' https://Admin.example.com:443/ ', 'https://admin.example.com'],
    ['http://localhost:5174/', 'http://localhost:5174'],
    ['http://127.0.0.1:5174/', 'http://127.0.0.1:5174'],
  ])('normalizes the configured Console URL %s to one origin', (url, expected) => {
    expect(consoleBridgeOrigin(url, '1')).toBe(expected);
  });

  it.each([
    undefined, '', 'not a URL', 'http://admin.example.com', 'http://localhost.example.com',
    'file:///tmp/index.html', 'https://*.example.com', 'https://admin.example.com.',
    'https://user@example.com', 'https://user:pass@example.com',
  ])('does not enable external messages for %s', (url) => {
    expect(consoleBridgeOrigin(url, '1')).toBeUndefined();
  });

  it('leaves existing Console navigation-only builds disconnected by default', () => {
    expect(consoleBridgeOrigin('https://admin.example.com', undefined)).toBeUndefined();
    expect(consoleBridgeOrigin('https://admin.example.com', '0')).toBeUndefined();
  });

  it('pins both default and explicit ports in the Chrome manifest', () => {
    expect(consoleBridgeMatch('https://admin.example.com')).toBe('https://admin.example.com:443/*');
    expect(consoleBridgeMatch('http://localhost:5174')).toBe('http://localhost:5174/*');
  });
});
