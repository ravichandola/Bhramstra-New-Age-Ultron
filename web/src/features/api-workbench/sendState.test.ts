import type { ExecutionEvent } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import type { WorkbenchSendUpdate } from '../../application/ports';
import { CONNECTING, IDLE, isBusy, nextSendState } from './sendState';

const ev = (type: string, data: object, seq = 1): WorkbenchSendUpdate => ({
  kind: 'event', final: type === 'completed' || type === 'error',
  event: { executionId: 'e', seq, type, data } as ExecutionEvent,
});

describe('send state', () => {
  it('follows a response from approval to the end, collecting what arrives', () => {
    const steps: WorkbenchSendUpdate[] = [
      { kind: 'approval_required', origin: 'https://api.test' },
      { kind: 'approved' },
      ev('accepted', {}),
      ev('warning', { code: 'missing_variable', name: 'token' }),
      ev('headers', { status: 200, headers: [['a', '1'], ['a', '2']] }),
      ev('preview_chunk', { text: 'hel' }),
      ev('preview_chunk', { text: 'lo' }),
      ev('completed', { outcome: 'response', status: 200, truncated: false }),
    ];
    const phases: string[] = [];
    let state = CONNECTING;
    for (const step of steps) {
      state = nextSendState(state, step);
      phases.push(state.phase);
    }
    expect(phases).toEqual(['approval', 'sending', 'sending', 'sending', 'sending', 'sending', 'sending', 'done']);
    expect(state).toMatchObject({
      origin: 'https://api.test', warnings: ['token'], status: 200, body: 'hello',
      headers: [['a', '1'], ['a', '2']], result: { outcome: 'response', status: 200 },
    });
  });

  it('ends on an error result', () => {
    const state = nextSendState(CONNECTING, ev('error', { outcome: 'timeout', deadline: 'total' }));
    expect(state).toMatchObject({ phase: 'done', result: { outcome: 'timeout' } });
  });

  it.each([
    [{ kind: 'interrupted' }, 'interrupted'],
    [{ kind: 'unavailable' }, 'unavailable'],
    [{ kind: 'incompatible' }, 'incompatible'],
    [{ kind: 'invalid_request' }, 'invalid'],
    [{ kind: 'refused', reason: 'approval_denied' }, 'refused'],
  ] as const)('maps %j to %s', (update, phase) => {
    expect(nextSendState(CONNECTING, update).phase).toBe(phase);
  });

  it('keeps each reported timing phase and does not change the send phase', () => {
    const wait = nextSendState(CONNECTING, ev('timing', { phase: 'wait', state: 'measured', ms: 12.5 }));
    const both = nextSendState(wait, ev('timing', { phase: 'tcp', state: 'reused' }));
    expect(both.phase).toBe('connecting');
    expect(both.timings).toEqual({
      wait: { phase: 'wait', state: 'measured', ms: 12.5 },
      tcp: { phase: 'tcp', state: 'reused' },
    });
    expect(CONNECTING.timings).toEqual({});
  });

  it('records redirect hops without changing the active phase', () => {
    const hop = { status: 302 as const, url: 'https://api.test/next', hop: 1, methodAfter: 'GET', droppedHeaders: ['Authorization'] };
    const next = nextSendState(CONNECTING, ev('redirect', hop));
    expect(next.phase).toBe('connecting');
    expect(next.redirects).toEqual([hop]);
  });

  it('notes a renewed OAuth token without listing it as a missing variable', () => {
    const next = nextSendState(CONNECTING, ev('warning', { code: 'token_renewed' }));
    expect(next.tokenRenewed).toBe(true);
    expect(next.warnings).toEqual([]);
  });

  it('reports busy only while a send is running', () => {
    expect(isBusy(IDLE)).toBe(false);
    for (const phase of ['connecting', 'approval', 'sending'] as const) expect(isBusy({ ...IDLE, phase })).toBe(true);
    for (const phase of ['done', 'refused', 'interrupted'] as const) expect(isBusy({ ...IDLE, phase })).toBe(false);
  });
});
