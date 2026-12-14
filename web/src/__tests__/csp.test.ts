// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, supabaseOrigin } from '../../csp';

describe('Admin Console Content-Security-Policy', () => {
  it('allows only the site itself and the Supabase project', () => {
    const csp = contentSecurityPolicy('https://abcd.supabase.co/');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src 'self' https://abcd.supabase.co wss://abcd.supabase.co");
    // Inline styles only, for the report frames. Never inline scripts.
    expect(csp).toContain("style-src 'self' 'unsafe-inline';");
    expect(csp.split('unsafe-inline')).toHaveLength(2);
    expect(csp).not.toContain('unsafe-eval');
  });

  it('works without a Supabase address and ignores one that is not http(s)', () => {
    expect(contentSecurityPolicy(undefined)).toContain("connect-src 'self';");
    expect(supabaseOrigin('javascript:alert(1)')).toBeNull();
    expect(supabaseOrigin('http://127.0.0.1:54321')).toBe('http://127.0.0.1:54321');
    expect(contentSecurityPolicy('http://127.0.0.1:54321')).toContain('ws://127.0.0.1:54321');
  });
});
