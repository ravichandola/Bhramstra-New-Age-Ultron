import { describe, expect, it } from 'vitest';
import { flowKindOf, isBotGuardedHost } from '../flowProviders';
import { buildPlaywrightSpec, signInBlocks } from '../../services/exportService';

describe('flowKindOf', () => {
  it('knows sign-in providers by host, and generic ones by path', () => {
    for (const url of ['https://accounts.google.com/o/oauth2/v2/auth', 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', 'https://acme.us.auth0.com/u/login', 'https://dev-1.okta.com/oauth2/default', 'https://github.com/login/oauth/authorize', 'https://id.acme.dev/realms/qa/protocol/openid-connect/auth', 'https://sso.acme.dev/authorize?client_id=x']) {
      expect(flowKindOf(url), url).toBe('sign-in');
    }
  });
  it('knows payment pages: hosted checkout and 3-D Secure', () => {
    for (const url of ['https://checkout.stripe.com/c/pay/cs_test', 'https://api.razorpay.com/v1/checkout', 'https://www.sandbox.paypal.com/checkoutnow', 'https://acs.mybank.example/3ds2/challenge']) {
      expect(flowKindOf(url), url).toBe('payment');
    }
  });
  it('leaves other external sites alone', () => {
    expect(flowKindOf('https://docs.example.com/guide')).toBeNull();
    expect(flowKindOf('https://github.com/acme/repo')).toBeNull();
  });
});

describe('sign-in blocks', () => {
  const step = (n: number, over: any): any => ({ id: `a${n}`, sessionId: 's', step: n, kind: 'click', label: `Click ${n}`, selector: `#b${n}`, timestamp: n * 1000, durationMs: 0, result: 'Clicked', ...over });
  const P = 'https://id.acme.dev';
  const steps = [
    step(1, { externalOrigin: P }),
    step(2, { kind: 'input', label: 'Enter "a@b.co" in "Email" field', inputValue: 'a@b.co', pageOrigin: P, pageFlow: 'sign-in' }),
    step(3, { pageOrigin: P, pageFlow: 'sign-in' }),
    step(4, { kind: 'navigation', label: 'Navigate', result: 'Route changed → /callback?code=REDACTED&state=xyz' }),
    step(5, {}),
  ];

  it('groups the step that goes to the provider, the steps there and the way back', () => {
    const blocks = signInBlocks(steps);
    expect([...blocks.keys()]).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(blocks.get('a3')).toEqual({ flag: 'signIn1', leaderId: 'a1', origin: P });
  });

  it('skips the block when signed in and waits for the callback by path, not its fresh code', () => {
    const out = buildPlaywrightSpec({ id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' } as any, steps, []);
    expect(out).toContain('signIn1 = await page.locator("#b1").waitFor(');
    expect(out).toContain('if (!signIn1) return;');
    expect(out).toContain(`if (!page.url().startsWith("${P}")) return;`);
    expect(out).toContain('await assertSignInNotBlocked(page);');
    expect(out).toContain('await page.waitForURL((url) => url.pathname === "/callback", { timeout: 60000 }).catch(');
    expect(out).toContain("import { test, expect, type Page } from '@playwright/test';");
  });

  it('a payment page is never skipped', () => {
    const pay = [step(1, { externalOrigin: 'https://checkout.stripe.com' }), step(2, { pageOrigin: 'https://checkout.stripe.com', pageFlow: 'payment' })];
    expect(signInBlocks(pay).size).toBe(0);
  });
});

describe('isBotGuardedHost', () => {
  it('covers Google and YouTube hosts in any country', () => {
    for (const h of ['www.google.com', 'google.co.in', 'www.google.com.au', 'accounts.google.com', 'www.youtube.com', 'm.youtube.com']) expect(isBotGuardedHost(h)).toBe(true);
  });
  it('leaves ordinary and look-alike hosts alone', () => {
    for (const h of ['example.com', 'notgoogle.com', 'google.evil.com', 'myyoutube.com', 'localhost']) expect(isBotGuardedHost(h)).toBe(false);
  });
});
