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
  function send(
    input = request,
    timeouts = deadlines,
    attachments?: Parameters<ReturnType<typeof createBrowserTransport>['send']>[1]['attachments'],
  ) {
    return transport.send(input, { signal: controller.signal, deadlines: timeouts, onSent, attachments });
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

  it('sends multipart text and file parts with its own boundary in place of the caller Content-Type', async () => {
    const { send, fetchRequest } = setup();
    const bytes = new Uint8Array([0x41, 0x42, 0x43]);
    const multipart: TransportRequest = {
      ...request,
      headers: [['Content-Type', 'multipart/form-data']],
      body: {
        kind: 'multipart',
        parts: [
          { kind: 'text', key: 'tag', value: 'first' },
          { kind: 'text', key: 'meta', value: '{"ok":true}', contentType: 'application/json' },
          { kind: 'file', key: 'doc', fileRef: 'sample.bin', contentType: 'application/octet-stream' },
        ],
      },
    };
    await send(multipart, deadlines, [
      { partIndex: 2, fileName: 'sample.bin', contentType: 'application/octet-stream', bytes },
    ]);
    const outgoing = fetchRequest.mock.calls[0]?.[0];
    if (!(outgoing instanceof Request)) throw new Error('Expected a native Request');
    expect(outgoing.headers.get('Content-Type')).toMatch(/^multipart\/form-data; boundary=-{4}bhramastra[0-9a-f]{24}$/);
    const raw = await outgoing.clone().text();
    // Like the companion: a typed text part is a field (no file name), so servers read it as a form value.
    expect(raw).toContain('Content-Disposition: form-data; name="meta"\r\nContent-Type: application/json\r\n\r\n{"ok":true}\r\n');
    expect(raw).not.toContain('filename="blob"');
    const parsed = await outgoing.formData();
    expect(parsed.get('tag')).toBe('first');
    expect(parsed.get('meta')).toBe('{"ok":true}');
    const file = parsed.get('doc');
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe('sample.bin');
    expect((file as File).type).toBe('application/octet-stream');
    expect(new Uint8Array(await (file as File).arrayBuffer())).toEqual(bytes);
  });

  it('prefers compiled part and binary contentType over attachment fallback type', async () => {
    const { send, fetchRequest } = setup();
    const bytes = new Uint8Array([1, 2]);
    await send(
      { ...request, headers: [], body: { kind: 'binary', fileRef: 'a.pdf', contentType: 'application/pdf' } },
      deadlines,
      [{ partIndex: 0, fileName: 'a.pdf', contentType: '{{mime}}', bytes }],
    );
    const outgoing = fetchRequest.mock.calls[0]?.[0] as Request;
    expect(outgoing.headers.get('Content-Type')).toBe('application/pdf');
  });

  it('sends a binary file body with its content type and respects an explicit header', async () => {
    const { send, fetchRequest } = setup();
    const bytes = new Uint8Array([0x00, 0xff, 0x7f]);
    const binary: TransportRequest = { ...request, headers: [], body: { kind: 'binary', fileRef: 'raw.bin' } };
    await send(binary, deadlines, [{ partIndex: 0, fileName: 'raw.bin', contentType: 'application/pdf', bytes }]);
    await send({ ...binary, headers: [['Content-Type', 'application/custom']] }, deadlines, [
      { partIndex: 0, fileName: 'raw.bin', contentType: 'application/pdf', bytes },
    ]);
    const [defaultReq, customReq] = fetchRequest.mock.calls.map(([outgoing]) => outgoing) as [Request, Request];
    expect(defaultReq.headers.get('Content-Type')).toBe('application/pdf');
    expect(new Uint8Array(await defaultReq.arrayBuffer())).toEqual(bytes);
    expect(customReq.headers.get('Content-Type')).toBe('application/custom');
  });

  it.each<[string, Partial<TransportRequest>, string?]>([
    ['destination_denied', { url: 'https://other.example.test/echo' }],
    ['unsupported_request', { method: 'GET' }],
    ['missing_file', { body: { kind: 'binary', fileRef: 'sample.dat' } }, 'sample.dat'],
    ['missing_file', { body: { kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'sample.dat' }] } }, 'doc'],
    ['request_body_too_large', { body: { kind: 'raw', mime: 'text/plain', text: 'é'.repeat(1024 * 1024 + 1) } }],
  ])('refuses invalid or unsupported requests before Fetch (%s)', async (code, overrides, name) => {
    const { send, fetchRequest, onSent } = setup();
    const expected = name ? { outcome: 'config_error', code, name } : { outcome: 'config_error', code };
    await expect(send({ ...request, ...overrides })).resolves.toEqual(expected);
    expect(onSent).not.toHaveBeenCalled();
    expect(fetchRequest).not.toHaveBeenCalled();
  });

  it('refuses attachments over 25 MB before Fetch with body_too_large', async () => {
    const { send, fetchRequest, onSent } = setup();
    const binary: TransportRequest = { ...request, headers: [], body: { kind: 'binary', fileRef: 'huge.bin' } };
    await expect(send(binary, deadlines, [
      { partIndex: 0, fileName: 'huge.bin', contentType: 'application/octet-stream', bytes: new Uint8Array(25 * 1024 * 1024 + 1) },
    ])).resolves.toEqual({ outcome: 'config_error', code: 'body_too_large' });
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
