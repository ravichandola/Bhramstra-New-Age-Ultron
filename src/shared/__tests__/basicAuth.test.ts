import { describe, expect, it } from 'vitest';
import { BASIC_AUTH_LABEL, basicAuthLines, basicAuthOrigin, isBasicAuthStep } from '../basicAuth';

describe('basic auth', () => {
  it('names its step and exports credentials from the environment only', () => {
    expect(isBasicAuthStep({ label: BASIC_AUTH_LABEL })).toBe(true);
    expect(isBasicAuthStep({ label: 'Navigate to /' })).toBe(false);
    expect(basicAuthLines([{ label: 'Click' }])).toEqual([]);
    const out = basicAuthLines([{ label: BASIC_AUTH_LABEL }]).join('\n');
    expect(out).toContain('process.env.BASIC_AUTH_USER');
    expect(out).toContain('process.env.BASIC_AUTH_PASS');
    expect(out).toContain('httpCredentials');
  });

  it('takes the origin of a server challenge and ignores proxies and other schemes', () => {
    expect(basicAuthOrigin({ url: 'https://app.test/admin', scheme: 'Basic' })).toBe('https://app.test');
    expect(basicAuthOrigin({ url: 'https://app.test/', isProxy: true })).toBeNull();
    expect(basicAuthOrigin({ url: 'https://app.test/', scheme: 'NTLM' })).toBeNull();
    expect(basicAuthOrigin({ url: 'nonsense' })).toBeNull();
  });
});
