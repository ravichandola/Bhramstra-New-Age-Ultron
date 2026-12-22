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
    expect(await checkRedirect('http://169.254.169.254/', 2)).toEqual({ ok: false, reason: 'blocked:metadata' });
    expect(await checkRedirect('http://localtest.me/', 3)).toEqual({ ok: false, reason: 'blocked:loopback' });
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
