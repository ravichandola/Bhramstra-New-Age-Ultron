// @vitest-environment node
import type { Transport } from '@bhramastra/api-core';
import { SSRF_PUBLIC_ADDRESS } from '@bhramastra/api-testing/ssrf';
import { describe, expect, it, vi } from 'vitest';
import { fakeResolver, fakeTransport } from './fakes.ts';
import { createGuardedTransport } from './guardedTransport.ts';

const request = { url: 'https://example.com/a?x=1', method: 'GET', headers: [], settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1, headersMs: 1, totalMs: 1 } } } as never;
const send = (transport: Transport) =>
  transport.send(request, { signal: new AbortController().signal, deadlines: { connectMs: 1, headersMs: 1, totalMs: 1 }, onSent: () => undefined });

describe('guarded transport', () => {
  it('requires HTTPS before resolving a hosted target and refuses redirect downgrade', async () => {
    const inner = fakeTransport();
    const dns = fakeResolver();
    const guarded = createGuardedTransport({ inner: inner.transport, resolver: dns.resolver });
    expect(await guarded.send({ ...(request as Parameters<Transport['send']>[0]), url: 'http://example.com/' }, {
      signal: new AbortController().signal, deadlines: { connectMs: 1, headersMs: 1, totalMs: 1 }, onSent: () => undefined,
    })).toEqual({ outcome: 'config_error', code: 'destination_guard' });
    expect(dns.calls).toEqual([]);
    expect(inner.calls).toEqual([]);
    await send(guarded);
    expect(await inner.calls[0]!.options.checkRedirect('http://example.com/next', 1)).toEqual({ ok: false, reason: 'scheme' });
    expect(dns.calls).toEqual(['example.com']);
  });
  it('blocks revoked membership before DNS and before dispatch after DNS', async () => {
    for (const checks of [[false], [true, false]]) {
      const inner = fakeTransport();
      const dns = fakeResolver();
      const reauthorize = vi.fn(async () => checks.shift() ?? false);
      expect(await send(createGuardedTransport({ inner: inner.transport, resolver: dns.resolver, reauthorize })))
        .toEqual({ outcome: 'config_error', code: 'authorization_revoked' });
      expect(inner.calls).toEqual([]);
    }
  });

  it('rechecks revocation for a redirect and denies an unavailable policy service', async () => {
    const inner = fakeTransport();
    const dns = fakeResolver();
    let active = true;
    await send(createGuardedTransport({ inner: inner.transport, resolver: dns.resolver, reauthorize: async () => active }));
    active = false;
    expect(await inner.calls[0]!.options.checkRedirect('/next', 1)).toEqual({ ok: false, reason: 'authorization_revoked' });
    expect(dns.calls).toEqual(['example.com']);
    const down = fakeTransport();
    await send(createGuardedTransport({ inner: down.transport, resolver: dns.resolver, reauthorize: async () => { throw new Error('SYNTHETIC_SECRET'); } }));
    expect(down.calls).toEqual([]);
  });

  it('blocks revocation while redirect DNS is in flight', async () => {
    const inner = fakeTransport();
    let active = true;
    let resolvingRedirect = false;
    const resolver = async () => {
      if (resolvingRedirect) active = false;
      return [SSRF_PUBLIC_ADDRESS];
    };
    await send(createGuardedTransport({ inner: inner.transport, resolver, reauthorize: async () => active }));
    resolvingRedirect = true;
    expect(await inner.calls[0]!.options.checkRedirect('/next', 1)).toEqual({ ok: false, reason: 'authorization_revoked' });
  });
  it('reports itself as the cloud runner without private network access, whatever the inner port says', () => {
    const { transport } = fakeTransport();
    const inner = { ...transport, capabilities: () => ({ ...transport.capabilities(), runner: 'companion' as const, privateNetwork: true }) };
    const { resolver } = fakeResolver();
    expect(createGuardedTransport({ inner, resolver }).capabilities()).toMatchObject({ runner: 'cloud', privateNetwork: false });
  });

  it('resolves once and hands the checked address to the inner transport', async () => {
    const { transport, calls } = fakeTransport();
    const { resolver, calls: lookups } = fakeResolver();
    await send(createGuardedTransport({ inner: transport, resolver }));
    expect(lookups).toEqual(['example.com']);
    expect(calls[0]?.options.destination).toMatchObject({ address: SSRF_PUBLIC_ADDRESS, hostname: 'example.com', port: 443 });
  });

  it('refuses without calling the inner transport and reports the reason only to the hook', async () => {
    const { transport, calls } = fakeTransport();
    const { resolver } = fakeResolver({ 'example.com': ['10.0.0.5'] });
    const onRefused = vi.fn();
    const result = await send(createGuardedTransport({ inner: transport, resolver, onRefused }));
    expect(result).toEqual({ outcome: 'config_error', code: 'destination_guard' });
    expect(calls).toEqual([]);
    expect(onRefused).toHaveBeenCalledWith('blocked:private', 'example.com');
  });

  it('checks every redirect hop through the callback it gives the inner transport', async () => {
    const { transport, calls } = fakeTransport();
    const { resolver } = fakeResolver({ 'example.com': [SSRF_PUBLIC_ADDRESS], 'localtest.me': ['127.0.0.1'] });
    const onRefused = vi.fn();
    await send(createGuardedTransport({ inner: transport, resolver, onRefused }));
    const { checkRedirect } = calls[0]!.options;
    expect(await checkRedirect('/next', 1)).toMatchObject({ ok: true, address: SSRF_PUBLIC_ADDRESS });
    expect(await checkRedirect('https://169.254.169.254/', 2)).toEqual({ ok: false, reason: 'blocked:metadata' });
    expect(await checkRedirect('https://localtest.me/', 3)).toEqual({ ok: false, reason: 'blocked:loopback' });
    expect(onRefused).toHaveBeenCalledTimes(2);
  });

  it('spends a rate-limit token per redirect hop', async () => {
    const { transport, calls } = fakeTransport();
    const { resolver } = fakeResolver();
    const takeToken = vi.fn(() => false);
    await send(createGuardedTransport({ inner: transport, resolver, takeToken }));
    expect(await calls[0]!.options.checkRedirect('/x', 1)).toEqual({ ok: false, reason: 'rate_limited' });
  });
});
