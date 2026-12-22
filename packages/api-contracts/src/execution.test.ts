import { describe, expect, it } from 'vitest';
import { capabilitiesSchema, executionEventSchema, executionResultSchema } from '.';

const envelope = { executionId: 'send-1', seq: 1 };
const capabilities = {
  runner: 'browser',
  protocol: 1,
  forbiddenHeaders: false,
  redirectHops: false,
  cookieJar: false,
  phaseTiming: false,
  http2: false,
  maxBodyBytes: 1024,
  privateNetwork: true,
};

describe('execution contracts', () => {
  it('distinguishes a hidden browser redirect from an HTTP status', () => {
    const hidden = { outcome: 'response_unavailable', reason: 'opaque_redirect' };
    expect(executionResultSchema.parse(hidden)).toEqual(hidden);
    expect(executionResultSchema.safeParse({ ...hidden, status: 0 }).success).toBe(false);
  });

  it('validates capability declarations and defaults new extension flags to false (WB-EXE-01, WB-EXT-07)', () => {
    expect(capabilitiesSchema.parse(capabilities)).toEqual({
      ...capabilities,
      cookieHeader: false,
      rawCapture: false,
      concurrentSends: false,
    });
    const extended = { ...capabilities, cookieHeader: true, rawCapture: true, concurrentSends: true };
    expect(capabilitiesSchema.parse(extended)).toEqual(extended);
    expect(capabilitiesSchema.safeParse({ ...capabilities, protocol: 0 }).success).toBe(false);
    expect(capabilitiesSchema.safeParse({ ...capabilities, maxBodyBytes: -1 }).success).toBe(false);
  });

  it('distinguishes an HTTP 500 response from a tool failure (WB-EXE-07)', () => {
    const result = { outcome: 'response', status: 500, truncated: false };
    expect(executionResultSchema.parse(result)).toEqual(result);
    expect(executionResultSchema.safeParse({ outcome: 'tool_error', traceId: 'trace-1', status: 500 }).success).toBe(false);
    expect(executionResultSchema.safeParse({ ...result, status: 600 }).success).toBe(false);
  });

  it.each([false, true])('keeps whether a cancelled request was sent (%s) (WB-EXE-02)', (sent) => {
    const cancelled = { ...envelope, type: 'error', data: { outcome: 'cancelled', sent } };
    expect(executionEventSchema.parse(cancelled)).toEqual(cancelled);
  });

  it('keeps repeated response headers in order (WB-RES-01)', () => {
    const event = {
      ...envelope,
      type: 'headers',
      data: { status: 200, headers: [['Link', '</prev>; rel=prev'], ['Link', '</next>; rel=next']] },
    };
    expect(executionEventSchema.parse(event)).toEqual(event);
  });

  it('validates sequence numbers and the payload for each event', () => {
    expect(executionEventSchema.safeParse({ ...envelope, seq: 0, type: 'accepted', data: {} }).success).toBe(false);
    expect(executionEventSchema.safeParse({ ...envelope, type: 'preview_chunk', data: { status: 200 } }).success).toBe(false);
    expect(executionEventSchema.safeParse({
      ...envelope, type: 'error', data: { outcome: 'response', status: 200, truncated: false },
    }).success).toBe(false);
  });

  it('represents unavailable and reused timing without made-up durations (WB-RES-04)', () => {
    const event = { ...envelope, type: 'timing', data: { phase: 'dns', state: 'unavailable' } };
    expect(executionEventSchema.parse(event)).toEqual(event);
    expect(executionEventSchema.safeParse({ ...event, data: { ...event.data, state: 'reused', ms: 0 } }).success).toBe(false);
  });
});
