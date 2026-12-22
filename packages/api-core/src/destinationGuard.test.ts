// @vitest-environment node
import {
  ALLOWED_URLS, HOSTILE_URLS, REBINDING_SEQUENCES, REDIRECT_CHAINS, SSRF_PUBLIC_ADDRESS, type FakeDns,
} from '@bhramastra/api-testing/ssrf';
import { describe, expect, it, vi } from 'vitest';
import { checkDestination, checkRedirect, classifyAddress, type Resolver } from './destinationGuard.ts';

function fakeResolver(dns: FakeDns = {}) {
  const calls: string[] = [];
  const resolver: Resolver = async (host) => {
    calls.push(host);
    const answer = dns[host];
    if (!answer) throw new Error('NXDOMAIN');
    return answer;
  };
  return { resolver, calls };
}

describe('SSRF corpus: hostile URLs are refused before any connection', () => {
  it.each(HOSTILE_URLS.map((row) => [row.name, row] as const))('%s', async (_name, row) => {
    const { resolver } = fakeResolver(row.dns);
    const result = await checkDestination(row.url, resolver);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe(row.reason);
  });
});

describe('SSRF corpus: public URLs pin the checked address', () => {
  it.each(ALLOWED_URLS.map((row) => [row.name, row] as const))('%s', async (_name, row) => {
    const { resolver } = fakeResolver(row.dns);
    const result = await checkDestination(row.url, resolver);
    expect(result).toMatchObject({ ok: true, address: row.pinned });
  });

  it('returns the normalized URL, host, port and family to connect with', async () => {
    const { resolver } = fakeResolver({ 'example.com': [SSRF_PUBLIC_ADDRESS] });
    expect(await checkDestination('HTTPS://Example.COM./a?b=1#frag', resolver)).toEqual({
      ok: true, url: 'https://example.com./a?b=1', hostname: 'example.com', port: 443, address: SSRF_PUBLIC_ADDRESS,
      family: 4, addresses: [SSRF_PUBLIC_ADDRESS],
    });
  });

  it('does not call the resolver for an address literal', async () => {
    const { resolver, calls } = fakeResolver();
    await checkDestination('https://93.184.216.34/', resolver);
    expect(calls).toEqual([]);
  });
});

describe('rebinding', () => {
  it('looks the name up once and pins the first public answer, never asking again', async () => {
    const sequence = REBINDING_SEQUENCES['rebind.attacker.test'] ?? [];
    let lookup = 0;
    const resolver = vi.fn<Resolver>(async () => sequence[Math.min(lookup++, sequence.length - 1)] ?? []);
    const result = await checkDestination('https://rebind.attacker.test/', resolver);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: true, address: SSRF_PUBLIC_ADDRESS });
  });

  it('refuses when one answer in the set is private', async () => {
    const { resolver } = fakeResolver({ 'rebind.attacker.test': [SSRF_PUBLIC_ADDRESS, '127.0.0.1'] });
    expect(await checkDestination('https://rebind.attacker.test/', resolver)).toEqual({ ok: false, reason: 'blocked:loopback' });
  });
});

describe('redirect chains are checked hop by hop', () => {
  it.each(REDIRECT_CHAINS.map((chain) => [chain.name, chain] as const))('%s', async (_name, chain) => {
    const { resolver } = fakeResolver(chain.dns);
    const start = await checkDestination(chain.start, resolver);
    expect(start.ok).toBe(true);
    let current = chain.start;
    for (const [index, location] of chain.locations.entries()) {
      const result = await checkRedirect(current, location, index + 1, resolver);
      if (chain.refusedAt === index) {
        expect(result).toEqual({ ok: false, reason: chain.reason });
        return;
      }
      expect(result.ok).toBe(true);
      if (result.ok) current = result.url;
    }
    expect(chain.refusedAt).toBeUndefined();
  });

  it('honours a lower hop limit', async () => {
    const { resolver } = fakeResolver({ 'example.com': [SSRF_PUBLIC_ADDRESS] });
    expect(await checkRedirect('https://example.com/', '/b', 3, resolver, { maxRedirects: 2 }))
      .toEqual({ ok: false, reason: 'too_many_redirects' });
  });
});

describe('options and failure modes', () => {
  it('limits ports when asked', async () => {
    const { resolver } = fakeResolver({ 'example.com': [SSRF_PUBLIC_ADDRESS] });
    expect(await checkDestination('http://example.com:8080/', resolver, { allowedPorts: [80, 443] }))
      .toEqual({ ok: false, reason: 'port' });
    expect(await checkDestination('http://example.com/', resolver, { allowedPorts: [80, 443] })).toMatchObject({ ok: true, port: 80 });
  });

  it('fails closed when the resolver throws or hangs past its signal', async () => {
    const throwing: Resolver = async () => { throw new Error('boom'); };
    expect(await checkDestination('https://example.com/', throwing)).toEqual({ ok: false, reason: 'dns_failure' });
    const notArray = (async () => 'oops') as unknown as Resolver;
    expect(await checkDestination('https://example.com/', notArray)).toEqual({ ok: false, reason: 'dns_failure' });
  });

  it('refuses non-string input', async () => {
    const { resolver } = fakeResolver();
    expect(await checkDestination(undefined as unknown as string, resolver)).toEqual({ ok: false, reason: 'invalid_url' });
  });

  it('never leaks the URL in the refusal', async () => {
    const { resolver } = fakeResolver();
    const result = await checkDestination('http://user:s3cret@10.0.0.1/?token=abc', resolver);
    expect(JSON.stringify(result)).not.toMatch(/s3cret|token|10\.0\.0\.1/);
  });
});

describe('classifyAddress', () => {
  it.each([
    ['93.184.216.34', { blocked: false, family: 4 }],
    ['0x5db8d822', { blocked: false, family: 4 }],
    ['169.254.169.254', { blocked: true, range: 'metadata' }],
    ['fd00:ec2::254', { blocked: true, range: 'metadata' }],
    ['::ffff:a9fe:a9fe', { blocked: true, range: 'metadata' }],
    ['2606:2800:220:1:248:1893:25c8:1946', { blocked: false, family: 6 }],
    ['::ffff:93.184.216.34', { blocked: true, range: 'reserved' }],
    ['1.2.3.4.5', { blocked: true, range: 'invalid' }],
    ['', { blocked: true, range: 'invalid' }],
    ['1::2::3', { blocked: true, range: 'invalid' }],
    ['1:2:3:4:5:6:7:8:9', { blocked: true, range: 'invalid' }],
    ['12345::1', { blocked: true, range: 'invalid' }],
  ])('%s', (address, expected) => {
    expect(classifyAddress(address)).toMatchObject(expected);
  });
});
