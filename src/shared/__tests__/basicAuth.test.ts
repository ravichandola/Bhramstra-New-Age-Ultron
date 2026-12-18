import { describe, expect, it } from 'vitest';
import { basicAuthToNote, BASIC_AUTH_LABEL, basicAuthLines, basicAuthOrigin, isBasicAuthStep } from '../basicAuth';

describe('basic auth', () => {
  it('names its step and exports credentials from the environment only', () => {
    expect(isBasicAuthStep({ label: BASIC_AUTH_LABEL })).toBe(true);
    expect(isBasicAuthStep({ label: 'Navigate to /' })).toBe(false);
    expect(basicAuthLines([{ label: 'Click' }])).toEqual([]);
    const out = basicAuthLines([{ label: BASIC_AUTH_LABEL }]).join('\n');
    expect(out).toContain('process.env.BASIC_AUTH_USER');
    expect(out).toContain('process.env.BASIC_AUTH_PASS');
    expect(out).toContain('httpCredentials');
    expect(out).toContain('origin: new URL(BASE_URL).origin');
  });

  it('takes the origin of a server challenge and ignores proxies and other schemes', () => {
    expect(basicAuthOrigin({ url: 'https://app.test/admin', scheme: 'Basic' })).toBe('https://app.test');
    expect(basicAuthOrigin({ url: 'https://app.test/', isProxy: true })).toBeNull();
    expect(basicAuthOrigin({ url: 'https://app.test/', scheme: 'NTLM' })).toBeNull();
    expect(basicAuthOrigin({ url: 'nonsense' })).toBeNull();
  });
});

describe('basicAuthToNote', () => {
  const binding = { status: 'recording', allowedOrigin: 'https://app.test', followOrigins: ['https://id.test'] };
  const challenge = (url: string, extra = {}) => ({ url, scheme: 'Basic', ...extra });

  it('notes an origin once, even when two challenges arrive before storage is written', () => {
    const noted = new Set<string>();
    expect(basicAuthToNote(binding, challenge('https://app.test/a'), true, noted)).toBe('https://app.test');
    expect(basicAuthToNote(binding, challenge('https://app.test/b'), true, noted)).toBeNull();
    expect(basicAuthToNote({ ...binding, authOrigins: ['https://id.test'] }, challenge('https://id.test/'), true, new Set())).toBeNull();
  });

  it('ignores proxies, other sites, other tabs and a recording that is not running', () => {
    const noted = new Set<string>();
    expect(basicAuthToNote(binding, challenge('https://app.test/', { isProxy: true }), true, noted)).toBeNull();
    expect(basicAuthToNote(binding, challenge('https://other.test/'), true, noted)).toBeNull();
    expect(basicAuthToNote(binding, challenge('https://app.test/'), false, noted)).toBeNull();
    expect(basicAuthToNote({ ...binding, status: 'paused' }, challenge('https://app.test/'), true, noted)).toBeNull();
  });
});
