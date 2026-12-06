import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleScanRuntimeMessage } from '../extensionWorker';
import { isExtensionPageSender, validateScanPanelMessage } from '../messages';

describe('scan worker caller and payload validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects scan commands sent from a webpage content script and allows trusted extension pages', () => {
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'test-ext-id',
        getURL: (p: string) => `chrome-extension://test-ext-id/${p}`,
      },
    });

    expect(
      isExtensionPageSender({
        id: 'test-ext-id',
        url: 'https://shop.example.com/cart',
        tab: { id: 42, url: 'https://shop.example.com/cart' },
      } as chrome.runtime.MessageSender)
    ).toBe(false);

    expect(
      isExtensionPageSender({
        id: 'test-ext-id',
        url: 'chrome-extension://test-ext-id/sidepanel.html',
      } as chrome.runtime.MessageSender)
    ).toBe(true);

    expect(
      isExtensionPageSender({
        id: 'test-ext-id',
        url: 'chrome-extension://test-ext-id/sidepanel.html',
        tab: { id: 5, url: 'chrome-extension://test-ext-id/sidepanel.html' },
      } as chrome.runtime.MessageSender)
    ).toBe(true);

    const sendResponse = vi.fn();
    const handled = handleScanRuntimeMessage(
      {
        type: 'BHRAMASTRA_SCAN_START',
        payload: {
          requestId: 'req-1',
          mode: 'quick',
          targetUrl: 'http://127.0.0.1:4174/',
          domainProfileId: 'generic',
        },
      },
      {
        id: 'test-ext-id',
        url: 'https://shop.example.com/cart',
        tab: { id: 42, url: 'https://shop.example.com/cart' },
      } as chrome.runtime.MessageSender,
      sendResponse
    );

    expect(handled).toBe(true);
    expect(sendResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: false,
        code: 'unauthorized_sender',
      })
    );
  });

  it('validates runtime message payloads and rejects malformed scan commands', () => {
    expect(validateScanPanelMessage(null)).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_CANCEL', runId: '' })).toBeNull();
    expect(
      validateScanPanelMessage({
        type: 'BHRAMASTRA_SCAN_START',
        payload: {
          requestId: 'req-1',
          mode: 'invalid-mode',
          targetUrl: 'http://127.0.0.1:4174/',
          domainProfileId: 'generic',
        },
      })
    ).toBeNull();

    const valid = validateScanPanelMessage({
      type: 'BHRAMASTRA_SCAN_START',
      payload: {
        requestId: 'req-ok',
        mode: 'deep',
        targetUrl: 'http://127.0.0.1:4174/',
        domainProfileId: 'banking',
        maxPages: 50,
      },
    });
    expect(valid?.type).toBe('BHRAMASTRA_SCAN_START');
    if (valid?.type === 'BHRAMASTRA_SCAN_START') {
      expect(valid.payload.maxPages).toBe(15);
    }

    const sendResponse = vi.fn();
    const handled = handleScanRuntimeMessage(
      { type: 'BHRAMASTRA_SCAN_START', payload: { bad: true } },
      {} as chrome.runtime.MessageSender,
      sendResponse
    );
    expect(handled).toBe(true);
    expect(sendResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: false,
        code: 'invalid_payload',
      })
    );
  });

  it('automatically uses browser-native Deep Scan when no Playwright companion is running', async () => {
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'test-ext-id',
        getURL: (p: string) => `chrome-extension://test-ext-id/${p}`,
      },
      storage: {
        local: {
          setAccessLevel: vi.fn().mockResolvedValue(undefined),
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
        },
      },
      windows: {
        create: vi.fn().mockResolvedValue({ id: 99, tabs: [{ id: 101 }] }),
        remove: vi.fn().mockResolvedValue(undefined),
      },
      tabs: {
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
        update: vi.fn().mockResolvedValue(undefined),
        get: vi.fn().mockResolvedValue({ id: 101, url: 'https://example.com/' }),
        remove: vi.fn().mockResolvedValue(undefined),
      },
      scripting: {
        executeScript: vi.fn().mockResolvedValue([{ result: null }]),
      },
    });

    const healthResponse = await new Promise<Record<string, unknown>>((resolve) => {
      handleScanRuntimeMessage(
        { type: 'BHRAMASTRA_SCAN_COMPANION_HEALTH' },
        {
          id: 'test-ext-id',
          url: 'chrome-extension://test-ext-id/sidepanel.html',
        } as chrome.runtime.MessageSender,
        (res) => resolve(res as unknown as Record<string, unknown>)
      );
    });

    expect(healthResponse).toMatchObject({
      ok: true,
      health: {
        ok: true,
        status: 'ready',
        baseUrl: 'browser-native',
      },
    });

    const startResponse = await new Promise<Record<string, unknown>>((resolve) => {
      handleScanRuntimeMessage(
        {
          type: 'BHRAMASTRA_SCAN_START',
          payload: {
            requestId: 'req-deep-auto-1',
            mode: 'deep',
            targetUrl: 'https://example.com/',
            domainProfileId: 'generic',
            maxPages: 5,
            maxDepth: 1,
          },
        },
        {
          id: 'test-ext-id',
          url: 'chrome-extension://test-ext-id/sidepanel.html',
        } as chrome.runtime.MessageSender,
        (res) => resolve(res as unknown as Record<string, unknown>)
      );
    });

    expect(startResponse).toMatchObject({
      ok: true,
      run: {
        mode: 'deep',
        deepRunner: 'browser',
      },
    });

    const runId = (startResponse.run as { runId: string }).runId;
    await new Promise<void>((resolve) => {
      handleScanRuntimeMessage(
        { type: 'BHRAMASTRA_SCAN_CANCEL', runId },
        {
          id: 'test-ext-id',
          url: 'chrome-extension://test-ext-id/sidepanel.html',
        } as chrome.runtime.MessageSender,
        () => resolve()
      );
    });
    await new Promise((r) => setTimeout(r, 20));
  });

  it('validates and executes BHRAMASTRA_SCAN_CLEAR_ALL to wipe persisted scan runs', async () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_CLEAR_ALL' })).toEqual({
      type: 'BHRAMASTRA_SCAN_CLEAR_ALL',
    });

    const { listScanRuns } = await import('../../storage/scanStore');
    const clearResponse = await new Promise<Record<string, unknown>>((resolve) => {
      handleScanRuntimeMessage(
        { type: 'BHRAMASTRA_SCAN_CLEAR_ALL' },
        { tab: undefined } as chrome.runtime.MessageSender,
        (res) => resolve(res as unknown as Record<string, unknown>)
      );
    });

    expect(clearResponse).toMatchObject({ ok: true, run: null });
    expect(await listScanRuns()).toEqual([]);
  });

  it('returns unchanged=true without full run payload when sinceSequence matches active run', async () => {
    expect(
      validateScanPanelMessage({
        type: 'BHRAMASTRA_SCAN_GET',
        runId: 'run-1',
        sinceSequence: 4,
      })
    ).toEqual({
      type: 'BHRAMASTRA_SCAN_GET',
      runId: 'run-1',
      windowId: undefined,
      sinceSequence: 4,
    });

    const { clearScanDatabase } = await import('../../storage/db');
    const { claimScanRun } = await import('../../storage/scanStore');
    await clearScanDatabase();

    await claimScanRun({
      schemaVersion: 1,
      runId: 'run-delta-1',
      requestId: 'req-delta-1',
      windowId: 1,
      mode: 'deep',
      deepRunner: 'browser',
      sanitizedTarget: 'https://example.com/',
      origin: 'https://example.com',
      domainProfileId: 'generic',
      domainProfileVersion: '1.0.0',
      status: 'running',
      sequence: 4,
      startedAt: 1000,
      updatedAt: 1000,
      deadlineAt: 60_000,
      finishedAt: null,
      progress: {
        attemptedPages: 0,
        maxPages: 5,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Running',
      },
      pages: [],
      coverageEvents: [],
    });

    const unchangedRes = await new Promise<Record<string, unknown>>((resolve) => {
      handleScanRuntimeMessage(
        { type: 'BHRAMASTRA_SCAN_GET', runId: 'run-delta-1', sinceSequence: 4 },
        { tab: undefined } as chrome.runtime.MessageSender,
        (res) => resolve(res as unknown as Record<string, unknown>)
      );
    });
    expect(unchangedRes).toMatchObject({
      ok: true,
      runId: 'run-delta-1',
      sequence: 4,
      unchanged: true,
      run: null,
    });
  });
});
