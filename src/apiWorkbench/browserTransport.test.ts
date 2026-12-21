// @vitest-environment node
import type { TransportRequest } from '@bhramastra/api-core';
import { describe, expect, it, vi } from 'vitest';
import { createBrowserTransport } from './browserTransport.ts';

const url = 'https://example.test/echo';
const deadlines = { connectMs: 1_000, headersMs: 2_000, totalMs: 3_000 };
const request: TransportRequest = {
  method: 'POST', url, headers: [['Authorization', 'Bearer browser-fixture']],
  body: { kind: 'raw', mime: 'application/json', text: '{"name":"Paper"}' },
  settings: { followRedirects: true, maxRedirects: 10, timeouts: deadlines },
};

function setup(fetchRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response('fixture', { status: 200 }))) {
  const transport = createBrowserTransport({ isApproved: (candidate) => candidate === url, fetchRequest });
  const controller = new AbortController();
  const onSent = vi.fn();
  function send(input = request, timeouts = deadlines) {
    return transport.send(input, { signal: controller.signal, deadlines: timeouts, onSent });
  }
  return { fetchRequest, controller, onSent, send };
}

describe('Workbench browser Fetch transport', () => {
  it('hands off one native Request with manual redirects and ambient credentials omitted', async () => {
    const { send, fetchRequest, onSent } = setup();
    const response = await send();
    expect(response).toMatchObject({ outcome: 'response', status: 200 });
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(fetchRequest).toHaveBeenCalledTimes(1);
    const outgoing = fetchRequest.mock.calls[0]?.[0];
    expect(outgoing).toBeInstanceOf(Request);
    if (!(outgoing instanceof Request)) throw new Error('Expected a native Request');
    expect(outgoing.url).toBe(url);
    expect(outgoing.redirect).toBe('manual');
    expect(outgoing.credentials).toBe('omit');
    expect(outgoing.cache).toBe('no-store');
    expect(outgoing.referrerPolicy).toBe('no-referrer');
    expect(outgoing.headers.get('Authorization')).toBe('Bearer browser-fixture');
    expect(outgoing.headers.get('Content-Type')).toBe('application/json');
    expect(await outgoing.text()).toBe('{"name":"Paper"}');
  });

  it('measures from Fetch handoff through visible headers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const fetchRequest = vi.fn<typeof fetch>(() => new Promise((resolve) => {
        setTimeout(() => resolve(new Response('fixture', { status: 200 })), 40);
      }));
      const { send, onSent } = setup(fetchRequest);
      onSent.mockImplementation(() => vi.advanceTimersByTime(60));

      const response = send();
      await vi.advanceTimersByTimeAsync(40);

      await expect(response).resolves.toMatchObject({ outcome: 'response', status: 200, headerWaitMs: 40 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends encoded form text and respects an explicit content type', async () => {
    const { send, fetchRequest } = setup();
    const form: TransportRequest = { ...request, headers: [], body: { kind: 'urlencoded', text: 'tag=a+%26+b' } };
    await send(form);
    await send({ ...form, headers: [['Content-Type', 'application/custom']] });
    const sent = fetchRequest.mock.calls.map(([outgoing]) => outgoing);
    const [defaultType, explicitType] = sent;
    if (!(defaultType instanceof Request) || !(explicitType instanceof Request)) throw new Error('Expected native Requests');
    expect(defaultType.headers.get('Content-Type')).toBe('application/x-www-form-urlencoded;charset=UTF-8');
    expect(await defaultType.text()).toBe('tag=a+%26+b');
    expect(explicitType.headers.get('Content-Type')).toBe('application/custom');
  });

  it.each<[string, Partial<TransportRequest>]>([
    ['destination_denied', { url: 'https://other.example.test/echo' }],
    ['unsupported_request', { method: 'GET' }],
    ['unsupported_body', { body: { kind: 'binary', fileRef: 'sample.dat' } }],
    ['unsupported_body', { body: { kind: 'multipart', parts: [] } }],
    ['request_body_too_large', { body: { kind: 'raw', mime: 'text/plain', text: 'é'.repeat(1024 * 1024 + 1) } }],
  ])('refuses invalid or unsupported requests before Fetch (%s)', async (code, overrides) => {
    const { send, fetchRequest, onSent } = setup();
    await expect(send({ ...request, ...overrides })).resolves.toEqual({ outcome: 'config_error', code });
    expect(onSent).not.toHaveBeenCalled();
    expect(fetchRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['opaqueredirect', 'opaque_redirect'],
    ['opaque', 'opaque_response'],
  ])('reports an unavailable response for %s without a synthetic HTTP status', async (type, reason) => {
    const hidden = Object.defineProperty(Response.error(), 'type', { value: type });
    const { send } = setup(vi.fn<typeof fetch>().mockResolvedValue(hidden));
    await expect(send()).resolves.toEqual({ outcome: 'response_unavailable', reason });
  });

  it.each([
    ['GET', { outcome: 'transport_error', phase: 'wait' }],
    ['POST', { outcome: 'outcome_unknown' }],
  ])('classifies a Fetch rejection after handoff for %s', async (method, expected) => {
    const { send, onSent } = setup(vi.fn<typeof fetch>().mockRejectedValue(new Error('sensitive adapter details')));
    await expect(send({ ...request, method, body: undefined })).resolves.toEqual(expected);
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('never calls Fetch after preflight cancellation', async () => {
    const { send, controller, fetchRequest, onSent } = setup();
    controller.abort();
    await expect(send()).resolves.toEqual({ outcome: 'transport_error', phase: 'wait' });
    expect(fetchRequest).not.toHaveBeenCalled();
    expect(onSent).not.toHaveBeenCalled();
  });

  it('aborts Fetch when the header deadline expires', async () => {
    vi.useFakeTimers();
    try {
      const fetchRequest = vi.fn<typeof fetch>((outgoing) => {
        if (!(outgoing instanceof Request)) throw new Error('Expected a native Request');
        return new Promise<Response>((_, reject) => {
          outgoing.signal.addEventListener('abort', () => reject(new Error('fixture abort')), { once: true });
        });
      });
      const { send } = setup(fetchRequest);
      const result = send(request, { ...deadlines, headersMs: 15 });
      await vi.advanceTimersByTimeAsync(15);
      await expect(result).resolves.toEqual({ outcome: 'timeout', deadline: 'headers' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the parent abort signal linked after receiving headers and clears the header deadline', async () => {
    vi.useFakeTimers();
    try {
      const { send, controller, fetchRequest } = setup();
      const response = await send(request, { ...deadlines, headersMs: 100 });
      expect(response.outcome).toBe('response');
      const outgoing = fetchRequest.mock.calls[0]?.[0];
      if (!(outgoing instanceof Request)) throw new Error('Expected a native Request');
      await vi.advanceTimersByTimeAsync(200);
      expect(outgoing.signal.aborted).toBe(false);
      controller.abort();
      expect(outgoing.signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
