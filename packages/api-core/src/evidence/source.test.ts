import type { RedactedExchange } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { createFakeExchangeSource } from './source.ts';

const ex = (id: string, stepRef: string): RedactedExchange => ({
  id, stepRef, method: 'GET', url: 'https://shop.test/orders?q=***', status: 200, startedAt: 1, durationMs: 2,
});

describe('in-memory exchange source', () => {
  it('says needs_capture when no capture is connected', async () => {
    expect(await createFakeExchangeSource().exchangesForStep('s1')).toEqual({ status: 'needs_capture', exchanges: [] });
  });
  it('returns the exchanges of one step only', async () => {
    const source = createFakeExchangeSource({ connected: true, exchanges: [ex('a', 's1'), ex('b', 's2')] });
    const out = await source.exchangesForStep('s1');
    expect(out.status).toBe('ready');
    expect(out.exchanges.map((e) => e.id)).toEqual(['a']);
  });
  it('is ready with nothing for a step that called nothing', async () => {
    const source = createFakeExchangeSource({ connected: true, exchanges: [ex('a', 's1')] });
    expect(await source.exchangesForStep('s9')).toEqual({ status: 'ready', exchanges: [] });
  });
  it('refuses an exchange that is not redacted when it is given to the fake', () => {
    const bad = { ...ex('a', 's1'), url: 'https://shop.test/orders?token=real' };
    expect(() => createFakeExchangeSource({ connected: true, exchanges: [bad] })).toThrow();
    expect(() => createFakeExchangeSource({ connected: true, exchanges: [{ ...ex('a', 's1'), body: 'x' } as never] })).toThrow();
  });
});
