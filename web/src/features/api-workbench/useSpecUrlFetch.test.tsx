import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Services, WorkbenchConnection, WorkbenchSendUpdate } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import { IMPORT_LIMITS } from '../../domain/importers';
import { useSpecUrlFetch, validateSpecUrl, type FetchedSpec } from './useSpecUrlFetch';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('validateSpecUrl', () => {
  it('accepts http/https URLs and rejects invalid protocols or credentials', () => {
    expect(validateSpecUrl('https://api.test/openapi.json')).toEqual({ ok: true, url: 'https://api.test/openapi.json' });
    expect(validateSpecUrl('')).toMatchObject({ ok: false });
    expect(validateSpecUrl('file:///etc/passwd')).toMatchObject({ ok: false });
    expect(validateSpecUrl('https://user:pass@api.test/spec.json')).toMatchObject({ ok: false });
  });
});

describe('useSpecUrlFetch', () => {
  it('fetches via the extension bridge and rejects truncated or non-2xx responses', async () => {
    let emit!: (update: WorkbenchSendUpdate) => void;
    const send = vi.fn((_input, onUpdate: (update: WorkbenchSendUpdate) => void) => {
      emit = onUpdate;
      return { cancel: vi.fn() };
    });
    const services = {
      workbenchConnection: { check: vi.fn(), send, secretStatus: vi.fn(), openSecretSetup: vi.fn(), oauthStatus: vi.fn(), oauthStart: vi.fn(), oauthClear: vi.fn() } satisfies WorkbenchConnection,
    } as unknown as Services;
    const wrapper = ({ children }: { children: ReactNode }) => <ServicesProvider services={services}>{children}</ServicesProvider>;
    const { result } = renderHook(() => useSpecUrlFetch('u1', 'w1'), { wrapper });

    let promise!: Promise<FetchedSpec | null>;
    act(() => { promise = result.current.fetchUrl('https://api.test/spec/openapi.yaml?temporary=sample'); });
    act(() => {
      emit({ kind: 'approval_required', origin: 'https://api.test' });
      emit({ kind: 'event', final: false, event: { executionId: 'e1', seq: 1, type: 'headers', data: { status: 200, headers: [] } } });
      emit({ kind: 'event', final: false, event: { executionId: 'e1', seq: 2, type: 'preview_chunk', data: { text: 'openapi: 3.0.0' } } });
      emit({ kind: 'event', final: true, event: { executionId: 'e1', seq: 3, type: 'completed', data: { outcome: 'response', status: 200, truncated: false } } });
    });
    expect(await promise).toEqual({ text: 'openapi: 3.0.0', sourceUrl: 'https://api.test/spec/openapi.yaml' });

    act(() => { promise = result.current.fetchUrl('https://api.test/huge.yaml'); });
    act(() => {
      emit({ kind: 'event', final: true, event: { executionId: 'e2', seq: 1, type: 'completed', data: { outcome: 'response', status: 200, truncated: true } } });
    });
    expect(await promise).toBeNull();
    expect(result.current.state).toEqual({ phase: 'error', message: expect.stringContaining('2 MB') });

    act(() => { promise = result.current.fetchUrl('https://api.test/redirect.yaml'); });
    act(() => {
      emit({ kind: 'event', final: true, event: { executionId: 'e3', seq: 1, type: 'error', data: { outcome: 'response_unavailable', reason: 'opaque_redirect' } } });
    });
    expect(await promise).toBeNull();
    expect(result.current.state.phase).toBe('error');
  });

  it('falls back to a no-cookie browser fetch when no extension is configured', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{"openapi":"3.0.0"}', { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 200, headers: { 'content-length': String(IMPORT_LIMITS.maxBytes + 1) } }))
      .mockRejectedValueOnce(new TypeError('CORS'));
    vi.stubGlobal('fetch', fetchMock);
    const services = {} as Services;
    const wrapper = ({ children }: { children: ReactNode }) => <ServicesProvider services={services}>{children}</ServicesProvider>;
    const { result } = renderHook(() => useSpecUrlFetch(undefined, 'w1'), { wrapper });

    let document: FetchedSpec | null = null;
    await act(async () => { document = await result.current.fetchUrl('https://api.test/spec.json?temporary=sample'); });
    expect(document).toEqual({ text: '{"openapi":"3.0.0"}', sourceUrl: 'https://api.test/spec.json' });
    expect(fetchMock).toHaveBeenCalledWith('https://api.test/spec.json?temporary=sample', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));

    await act(async () => { document = await result.current.fetchUrl('https://api.test/big.json'); });
    expect(document).toBeNull();
    expect(result.current.state).toEqual({ phase: 'error', message: expect.stringContaining('2 MB') });

    await act(async () => { document = await result.current.fetchUrl('https://api.test/cors.json'); });
    expect(document).toBeNull();
    expect(result.current.state).toEqual({ phase: 'error', message: expect.stringContaining('CORS') });
  });
});
