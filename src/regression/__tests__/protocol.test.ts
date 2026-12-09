import { describe, expect, it } from 'vitest';
import { blockedOriginOf } from '../protocol';

describe('blockedOriginOf', () => {
  it('reads the address from the companion refusal', () => {
    expect(blockedOriginOf('Origin https://www.google.com is not a local development address, so it must be allowed explicitly. Launch companion with X.')).toBe('https://www.google.com');
    expect(blockedOriginOf('Origin http://staging.test:8080 is not a local development address.')).toBe('http://staging.test:8080');
  });

  it('returns null for anything else', () => {
    expect(blockedOriginOf('Something else was refused.')).toBeNull();
    expect(blockedOriginOf('Origin ftp://a.test is not a local development address.')).toBeNull();
    expect(blockedOriginOf('')).toBeNull();
  });
});
