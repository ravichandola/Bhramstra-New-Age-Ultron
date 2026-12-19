import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../entrypoints/sidepanel/App';
import { SCAN_SCHEMA_VERSION, type ScanRun } from '../../../scan/contracts';
import * as exportService from '../../../services/exportService';
import type { ScanService } from '../../../services/scanService';
import { clearScanDatabase, clearSessionDatabase } from '../../../storage/db';
import { resetScanServiceToDefault, setScanService, useScanStore } from '../../../store/useScanStore';
import { useSessionStore } from '../../../store/useSessionStore';

function buildDeferred<T>() {
  let resolve!: (val: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('ScanTab configuration, progress, cancellation, and report UI', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    useSessionStore.getState().cleanupSubscription();
    useScanStore.getState().cleanupPolling();
    await clearSessionDatabase();
    await clearScanDatabase();

    useSessionStore.setState({
      activeTab: 'overview',
      hydrated: false,
      session: null,
      actions: [],
      checkpoints: [],
      error: null,
    });

    useScanStore.setState({
      mode: 'quick',
      domainProfileId: 'generic',
      targetProfileId: '',
      quickPreset: 'current_page',
      checkFixtureControl: false,
      deepTargetUrl: '',
      deepMaxPages: 5,
      diagnostics: { performance: true, browserIssues: true, network: true, accessibility: true },
      resilienceEnabled: false,
      throttlingEnabled: false,
      offlineEnabled: false,
      activeTabInfo: null,
      companionHealth: null,
      activeRun: null,
      report: null,
      hydrated: false,
      isStarting: false,
      isCancelling: false,
      error: null,
      liveAnnouncement: '',
    });
  });

  afterEach(() => {
    useScanStore.getState().cleanupPolling();
    resetScanServiceToDefault();
    vi.restoreAllMocks();
  });

  it('prefills active tab URL, defaults domain to Generic, runs Quick scan with fixture option, shows live progress & Cancel, and renders sorted report', async () => {
    const user = userEvent.setup();
    const downloads = vi.spyOn(exportService, 'downloadFile').mockResolvedValue(undefined);
    const runningRun: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId: 'run-ui-1',
      requestId: 'req-ui-1',
      windowId: 1,
      mode: 'quick',
      quickPreset: 'current_page',
      sanitizedTarget: 'http://127.0.0.1:4174/',
      origin: 'http://127.0.0.1:4174',
      domainProfileId: 'generic',
      domainProfileVersion: '1.0.0',
      targetProfileId: 'local-fixture-generic',
      targetProfileVersion: '1.0.0',
      status: 'running',
      sequence: 1,
      startedAt: 1000,
      updatedAt: 1100,
      deadlineAt: 6000,
      finishedAt: null,
      progress: {
        attemptedPages: 1,
        maxPages: 1,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Evaluating image health',
      },
      pages: [],
      coverageEvents: [],
    };

    const cancelledRun: ScanRun = {
      ...runningRun,
      status: 'cancelled',
      sequence: 2,
      finishedAt: 1500,
      terminalReason: 'user_cancelled',
      progress: {
        attemptedPages: 1,
        maxPages: 1,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Cancelled',
      },
      pages: [
        {
          pageId: 'page-1',
          displayUrl: 'http://127.0.0.1:4174/',
          depth: 0,
          responseStatus: 200,
          inspectionScope: 'dom_snapshot',
          durationMs: 42,
          startedAt: 1000,
          outcomes: [
            {
              id: 'o-low',
              ruleId: 'image-loaded',
              checkType: 'ImageLoaded',
              status: 'FAIL',
              category: 'BROKEN_IMAGE',
              severity: 'low',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/',
              target: '#broken-img',
              evidence: { expected: 'Loaded image', observed: 'Broken image' },
              occurrenceCount: 1,
            },
            {
              id: 'o-high',
              ruleId: 'runtime-http-error',
              checkType: 'RuntimeTelemetry',
              status: 'FAIL',
              category: 'HTTP_ERROR',
              severity: 'high',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/',
              target: '/api/fail',
              evidence: { expected: '200 OK', observed: 'HTTP 500' },
              occurrenceCount: 1,
            },
            {
              id: 'o-pass',
              ruleId: 'image-loaded',
              checkType: 'ImageLoaded',
              status: 'PASS',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/',
              target: '#ok-img',
              evidence: { observed: 'Loaded' },
              occurrenceCount: 1,
            },
          ],
          coverageEvents: [
            {
              code: 'lazy_image_pending',
              message: 'Pending lazy image skipped',
              pageId: 'page-1',
              count: 1,
            },
            {
              code: 'iframe_not_covered',
              message: '2 iframe(s) present; Quick/top-frame snapshot excludes embedded frames',
              pageId: 'page-1',
              count: 2,
            },
          ],
        },
      ],
      coverageEvents: [
        {
          code: 'user_cancelled',
          message: 'Cancelled by user',
          count: 1,
        },
      ],
    };

    const startDeferred = buildDeferred<{ runId: string; run: ScanRun | null }>();
    const startSpy = vi.fn().mockReturnValue(startDeferred.promise);
    const cancelSpy = vi.fn().mockResolvedValue(runningRun);
    const cancelledSnapshot = buildDeferred<ScanRun>();

    const fakeService: ScanService = {
      getActiveTabInfo: vi.fn().mockResolvedValue({
        supported: true,
        tabId: 7,
        windowId: 1,
        url: 'http://127.0.0.1:4174/',
        sanitizedUrl: 'http://127.0.0.1:4174/',
        origin: 'http://127.0.0.1:4174',
        pathname: '/',
      }),
      startScan: startSpy,
      getScan: vi.fn((runId?: string) => runId
        ? cancelledSnapshot.promise
        : Promise.resolve(useScanStore.getState().activeRun)),
      cancelScan: cancelSpy,
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({
        ok: false,
        protocolVersion: 1,
        status: 'unavailable',
        error: 'Companion offline',
      }),
      saveCompanionSettings: vi.fn().mockResolvedValue({
        ok: true,
        protocolVersion: 1,
        status: 'ready',
      }),
    };
    setScanService(fakeService);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));

    await waitFor(() => {
      expect(screen.getByTestId('quick-active-tab-url')).toHaveTextContent(
        'http://127.0.0.1:4174/'
      );
    });
    await user.click(screen.getByTestId('scan-advanced-toggle'));
    expect(screen.getByTestId('scan-domain-select')).toHaveAttribute('data-value', 'generic');
    expect(screen.getByTestId('quick-fixture-checkbox')).toBeInTheDocument();
    await user.click(screen.getByTestId('quick-fixture-checkbox'));

    await user.click(screen.getByTestId('start-scan-btn'));
    startDeferred.resolve({ runId: 'run-ui-1', run: runningRun });

    await waitFor(() => {
      expect(screen.getByTestId('scan-progress-card')).toBeInTheDocument();
    });
    expect(screen.getByTestId('scan-progress-pages')).toHaveTextContent(
      'Attempted 1 / 1 pages'
    );
    expect(screen.getByTestId('scan-current-check')).toHaveTextContent(
      'Evaluating image health'
    );
    expect(screen.getByTestId('scan-live-region')).toHaveTextContent(/Started quick scan/i);

    await user.click(screen.getByTestId('scan-cancel-btn'));
    expect(screen.getByTestId('scan-cancel-btn')).toBeDisabled();
    expect(screen.getByTestId('scan-live-region')).toHaveTextContent('Cancellation requested');
    cancelledSnapshot.resolve(cancelledRun);
    await waitFor(() => {
      expect(screen.getByTestId('scan-partial-badge')).toBeInTheDocument();
    });

    expect(screen.getByTestId('summary-inspected-pages')).toHaveTextContent('1');
    expect(screen.getByTestId('summary-pass-rate')).toHaveTextContent('33%');

    const issues = screen.getAllByTestId('scan-issue-item');
    expect(issues).toHaveLength(2);
    expect(issues[0]).toHaveTextContent('HTTP_ERROR');
    expect(issues[1]).toHaveTextContent('BROKEN_IMAGE');
    expect(screen.getByTestId('scan-coverage-list')).toHaveTextContent('lazy_image_pending');

    expect(screen.getAllByTestId('copy-scan-issue')).toHaveLength(issues.length);
    await user.click(within(issues[0]!).getByRole('button', { name: 'Copy issue details' }));
    expect(await navigator.clipboard.readText()).toContain('Target: /api/fail');
    const coverage = within(screen.getByTestId('scan-coverage-list')).getAllByRole('listitem');
    const frames = coverage.find((item) => item.textContent?.includes('iframe_not_covered'))!;
    expect(frames).toHaveTextContent('The page contains 2 embedded frames');
    expect(screen.getAllByTestId('copy-scan-coverage')).toHaveLength(coverage.length);
    await user.click(within(frames).getByRole('button', { name: 'Copy coverage details' }));
    expect(await navigator.clipboard.readText()).toContain('Content inside those frames was outside this scan’s coverage');
    expect(await navigator.clipboard.readText()).toContain('Page: http://127.0.0.1:4174/');

    await act(() => useSessionStore.getState().loadDemoSession());
    await user.click(screen.getByTestId('tab-export'));
    await user.click(screen.getByTestId('export-scan-toggle'));
    const format = await screen.findByTestId('export-format');
    expect(screen.getByTestId('export-preview')).toHaveTextContent('# Bhramastra Exploratory Scan Report');
    await user.click(format.querySelector('input[value="json"]')!);
    expect(screen.getByTestId('export-preview')).toHaveTextContent('"runId": "run-ui-1"');
    expect(downloads).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('export-download-btn'));
    expect(screen.getByTestId('export-preview')).toHaveTextContent('"runId": "run-ui-1"');

    await user.click(format.querySelector('input[value="md"]')!);
    await user.click(screen.getByTestId('export-download-btn'));
    expect(screen.getByTestId('export-preview')).toHaveTextContent('# Bhramastra Exploratory Scan Report');
    expect(screen.getByTestId('export-preview')).toHaveTextContent('The page contains 2 embedded frames');

    await user.click(screen.getByTestId('export-functional-toggle'));
    expect(screen.getByTestId('export-scan-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('export-preview')).toHaveTextContent("import { test, expect } from '@playwright/test';");
    expect(screen.getAllByTestId('export-download-btn')).toHaveLength(1);
    expect(downloads).toHaveBeenCalledTimes(2);
    await user.click(screen.getByTestId('export-download-btn'));
    expect(downloads.mock.calls.map(([filename]) => filename)).toEqual([
      'bhramastra-scan-run-ui-1.json',
      'bhramastra-scan-run-ui-1.md',
      expect.stringMatching(/^bhramastra-session-.*\.spec\.ts$/),
    ]);
    expect(screen.getByTestId('export-preview')).toHaveTextContent("import { test, expect } from '@playwright/test';");
  });

  it('offers link checks on any http(s) page through a read-only seed, with no target chosen', async () => {
    const user = userEvent.setup();
    const startSpy = vi.fn().mockRejectedValue(new Error('stop here'));
    setScanService({
      getActiveTabInfo: vi.fn().mockResolvedValue({
        supported: true,
        tabId: 7,
        windowId: 1,
        url: 'https://www.example.org/docs',
        sanitizedUrl: 'https://www.example.org/docs',
        origin: 'https://www.example.org',
        pathname: '/docs',
      }),
      startScan: startSpy,
      getScan: vi.fn().mockResolvedValue(null),
      cancelScan: vi.fn().mockResolvedValue(null),
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable', error: 'x' }),
      saveCompanionSettings: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable' }),
    } as ScanService);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));
    await waitFor(() => expect(screen.getByTestId('quick-active-tab-url')).toHaveTextContent('example.org'));

    await user.click(screen.getByTestId('scan-advanced-toggle'));
    expect(screen.getByTestId('scan-target-profile-select')).toHaveTextContent(/seed origin \(read-only/i);

    await user.click(screen.getByTestId('quick-preset-select'));
    await user.click(screen.getByTestId('quick-preset-select-option-page_plus_links'));
    expect(screen.queryByTestId('quick-links-hint')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalled());
    expect(startSpy.mock.calls[0]![0]).toMatchObject({ mode: 'quick', quickPreset: 'page_plus_links', maxLinkProbes: 4 });
    expect(startSpy.mock.calls[0]![0].targetProfileId).toBeUndefined();
  });

  it('shows actionable error when active tab is unsupported or Deep companion is unavailable', async () => {
    const user = userEvent.setup();
    const fakeService: ScanService = {
      getActiveTabInfo: vi.fn().mockResolvedValue({
        supported: false,
        reason: 'Active tab URL is not supported for Quick scan. Open an http or https webpage tab.',
      }),
      startScan: vi.fn().mockRejectedValue(
        new Error('Local Playwright companion is unavailable. Start it with pnpm scan:companion and try again.')
      ),
      getScan: vi.fn().mockResolvedValue(null),
      cancelScan: vi.fn().mockResolvedValue(null),
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({
        ok: false,
        protocolVersion: 1,
        status: 'unavailable',
        error: 'Unavailable',
      }),
      saveCompanionSettings: vi.fn().mockResolvedValue({
        ok: false,
        protocolVersion: 1,
        status: 'unavailable',
      }),
    };
    setScanService(fakeService);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));

    await waitFor(() => {
      expect(screen.getByTestId('quick-active-tab-url')).toHaveTextContent(
        /not supported/i
      );
    });

    // Unsupported tab is validated up front: the button is disabled and says why.
    expect(screen.getByTestId('start-scan-btn')).toBeDisabled();
    expect(screen.getByTestId('quick-active-tab-url')).toHaveTextContent(/http or https/i);
    // The reason is said once: in the box, not again as a hint under it.
    expect(screen.queryByTestId('start-scan-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('start-scan-btn')).toHaveAttribute('aria-describedby', 'quick-active-tab-url');

    // Switch to Deep mode and trigger runner unavailable error
    await user.click(screen.getByTestId('scan-mode-deep'));
    expect(screen.getByTestId('companion-status-text')).toHaveTextContent(/unavailable/i);
    await user.type(screen.getByTestId('scan-target-url-input'), 'http://127.0.0.1:4174/');
    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('panel-error')).toHaveTextContent(
        /companion is unavailable/i
      );
      expect(screen.getByTestId('panel-error').closest('main')).toBeNull();
    });

    // Selecting a fixture target while seed URL is an external site shows mismatch hint and lets user switch back to read-only
    await user.clear(screen.getByTestId('scan-target-url-input'));
    await user.type(screen.getByTestId('scan-target-url-input'), 'https://www.amazon.in/');
    await user.click(screen.getByTestId('scan-advanced-toggle'));
    await user.click(screen.getByTestId('scan-target-profile-select'));
    await user.click(screen.getByTestId('scan-target-profile-select-option-local-fixture-ecommerce'));
    expect(screen.getByTestId('target-mismatch-hint')).toHaveTextContent(
      /only permits http:\/\/127\.0\.0\.1:4174/i
    );
    await user.click(screen.getByRole('button', { name: /Use read-only/i }));
    expect(screen.getByTestId('scan-target-profile-select')).toHaveAttribute('data-value', '');
    expect(screen.queryByTestId('target-mismatch-hint')).not.toBeInTheDocument();
  });

  it('lets the tester turn browser diagnostics off for Deep scans and sends that choice with the request', async () => {
    const user = userEvent.setup();
    const startSpy = vi.fn().mockRejectedValue(new Error('stop after capturing the request'));
    setScanService({
      getActiveTabInfo: vi.fn().mockResolvedValue({ supported: false, reason: 'Open an http or https webpage tab.' }),
      startScan: startSpy,
      getScan: vi.fn().mockResolvedValue(null),
      cancelScan: vi.fn().mockResolvedValue(null),
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable', error: 'Unavailable' }),
      saveCompanionSettings: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable' }),
    } as ScanService);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));
    // Diagnostics belong to Deep scans only.
    expect(screen.queryByTestId('scan-diagnostics')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('scan-mode-deep'));

    const keys = ['performance', 'browserIssues', 'network', 'accessibility'] as const;
    for (const key of keys) {
      expect(screen.getByTestId(`scan-diagnostic-${key}`)).toBeChecked();
    }
    await user.click(screen.getByTestId('scan-diagnostic-accessibility'));
    await user.click(screen.getByTestId('scan-diagnostic-network'));
    expect(screen.getByTestId('scan-diagnostic-accessibility')).not.toBeChecked();
    expect(screen.getByTestId('scan-diagnostic-performance')).toBeChecked();

    await user.type(screen.getByTestId('scan-target-url-input'), 'http://127.0.0.1:4174/');
    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
    expect(startSpy.mock.calls[0]![0]).toMatchObject({
      mode: 'deep',
      diagnostics: { performance: true, browserIssues: true, network: false, accessibility: false },
    });
  });

  it('keeps failure simulation off until the tester opts in, then sends it with the Deep request', async () => {
    const user = userEvent.setup();
    const startSpy = vi.fn().mockRejectedValue(new Error('stop after capturing the request'));
    setScanService({
      getActiveTabInfo: vi.fn().mockResolvedValue({ supported: false, reason: 'Open an http or https webpage tab.' }),
      startScan: startSpy,
      getScan: vi.fn().mockResolvedValue(null),
      cancelScan: vi.fn().mockResolvedValue(null),
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable', error: 'Unavailable' }),
      saveCompanionSettings: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable' }),
    } as ScanService);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));
    expect(screen.queryByTestId('scan-resilience')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('scan-mode-deep'));

    expect(screen.getByTestId('scan-resilience-checkbox')).not.toBeChecked();
    expect(screen.getByTestId('scan-resilience')).toHaveTextContent(/one of their API calls fails/i);
    expect(screen.getByTestId('scan-resilience')).not.toHaveTextContent(/needs the local companion/i);
    await user.type(screen.getByTestId('scan-target-url-input'), 'http://127.0.0.1:4174/');

    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
    expect(startSpy.mock.calls[0]![0].resilience).toBeUndefined();

    await user.click(screen.getByTestId('scan-resilience-checkbox'));
    expect(screen.getByTestId('scan-resilience-checkbox')).toBeChecked();
    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(2));
    expect(startSpy.mock.calls[1]![0].resilience).toEqual({ faults: ['http_500', 'network_error', 'empty_body'] });
  });

  it('offers the slow-connection test only in Deep mode, off by default, and sends it when on', async () => {
    const user = userEvent.setup();
    const startSpy = vi.fn().mockResolvedValue({
      runId: 'run-throttle', requestId: 'req', windowId: 1, mode: 'deep', status: 'running', startedAt: 1,
    });
    setScanService({
      getActiveTabInfo: vi.fn().mockResolvedValue({ supported: false, reason: 'Open an http or https webpage tab.' }),
      startScan: startSpy,
      getScan: vi.fn().mockResolvedValue(null),
      cancelScan: vi.fn().mockResolvedValue(null),
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable', error: 'Unavailable' }),
      saveCompanionSettings: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable' }),
    } as ScanService);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));
    expect(screen.queryByTestId('scan-throttling')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('scan-mode-deep'));

    expect(screen.getByTestId('scan-throttling-checkbox')).not.toBeChecked();
    expect(screen.getByTestId('scan-throttling')).toHaveTextContent(/slow 4G/i);
    expect(screen.getByTestId('scan-throttling')).not.toHaveTextContent(/needs the local companion/i);
    await user.type(screen.getByTestId('scan-target-url-input'), 'http://127.0.0.1:4174/');

    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
    expect(startSpy.mock.calls[0]![0].throttling).toBeUndefined();

    await user.click(screen.getByTestId('scan-throttling-checkbox'));
    expect(screen.getByTestId('scan-throttling-checkbox')).toBeChecked();
    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(2));
    expect(startSpy.mock.calls[1]![0].throttling).toEqual({ profiles: ['slow_4g'] });
  });

  it('offers the connection-loss test only in Deep mode, off by default, and sends it when on', async () => {
    const user = userEvent.setup();
    const startSpy = vi.fn().mockResolvedValue({
      runId: 'run-offline', requestId: 'req', windowId: 1, mode: 'deep', status: 'running', startedAt: 1,
    });
    setScanService({
      getActiveTabInfo: vi.fn().mockResolvedValue({ supported: false, reason: 'Open an http or https webpage tab.' }),
      startScan: startSpy,
      getScan: vi.fn().mockResolvedValue(null),
      cancelScan: vi.fn().mockResolvedValue(null),
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable', error: 'Unavailable' }),
      saveCompanionSettings: vi.fn().mockResolvedValue({ ok: false, protocolVersion: 1, status: 'unavailable' }),
    } as ScanService);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));
    expect(screen.queryByTestId('scan-offline')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('scan-mode-deep'));

    expect(screen.getByTestId('scan-offline-checkbox')).not.toBeChecked();
    expect(screen.getByTestId('scan-offline')).toHaveTextContent(/cuts the connection/i);
    await user.type(screen.getByTestId('scan-target-url-input'), 'http://127.0.0.1:4174/');

    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
    expect(startSpy.mock.calls[0]![0].checkOffline).toBeUndefined();

    await user.click(screen.getByTestId('scan-offline-checkbox'));
    expect(screen.getByTestId('scan-offline-checkbox')).toBeChecked();
    await user.click(screen.getByTestId('start-scan-btn'));
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(2));
    expect(startSpy.mock.calls[1]![0].checkOffline).toBe(true);
  });

  it('clears all scan reports and Deep Scan metrics history via Clear all', async () => {
    const user = userEvent.setup();
    const deepRun: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId: 'run-clear-1',
      requestId: 'req-clear-1',
      windowId: 1,
      mode: 'deep',
      deepRunner: 'browser',
      sanitizedTarget: 'http://127.0.0.1:4174/',
      origin: 'http://127.0.0.1:4174',
      domainProfileId: 'generic',
      domainProfileVersion: '1.0.0',
      status: 'completed',
      sequence: 2,
      startedAt: Date.now() - 1000,
      updatedAt: Date.now(),
      deadlineAt: Date.now() + 60_000,
      finishedAt: Date.now(),
      progress: {
        attemptedPages: 1,
        maxPages: 5,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Deep scan complete',
      },
      pages: [
        {
          pageId: 'page-1',
          displayUrl: 'http://127.0.0.1:4174/',
          kind: 'page',
          depth: 0,
          responseStatus: null,
          inspectionScope: 'dom_snapshot',
          durationMs: 120,
          startedAt: Date.now() - 500,
          outcomes: [],
          coverageEvents: [],
          vitals: {
            pageId: 'page-1',
            pageUrl: 'http://127.0.0.1:4174/',
            pathname: '/',
            navigationType: 'navigate',
            lcp: {
              name: 'LCP',
              value: 140,
              rating: 'good',
              navigationType: 'navigate',
              timestamp: Date.now(),
            },
            overallRating: 'good',
            capturedAt: Date.now(),
          },
        },
      ],
      coverageEvents: [],
    };

    const { claimScanRun, listScanRuns } = await import('../../../storage/scanStore');
    await claimScanRun(deepRun);

    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));
    await waitFor(() => {
      expect(screen.getByTestId('scan-report-view')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('tab-metrics'));
    await waitFor(() => {
      expect(screen.getByTestId('metrics-source-deepscan')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('tab-scan'));
    await user.click(screen.getByTestId('scan-clear-all-btn'));
    expect(await screen.findByTestId('confirm-dialog')).toHaveTextContent('Delete all scans?');
    await user.click(screen.getByTestId('confirm-cancel'));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('scan-report-view')).toBeInTheDocument();
    expect(await listScanRuns()).toHaveLength(1);
    await user.click(screen.getByTestId('scan-clear-all-btn'));
    await user.click(await screen.findByTestId('confirm-accept'));

    await waitFor(() => {
      expect(screen.queryByTestId('scan-report-view')).not.toBeInTheDocument();
      expect(screen.queryByTestId('scan-progress-card')).not.toBeInTheDocument();
    });
    expect(await listScanRuns()).toEqual([]);

    await user.click(screen.getByTestId('tab-metrics'));
    await waitFor(() => {
      expect(screen.getByTestId('metrics-empty')).toBeInTheDocument();
      expect(screen.queryByTestId('metrics-source-deepscan')).not.toBeInTheDocument();
    });
  });

  it('deep-links from Scan Page Results to Metrics and skips redundant report rebuilds on unchanged polls', async () => {
    const user = userEvent.setup();
    const reportMod = await import('../../../scan/report');
    const buildSpy = vi.spyOn(reportMod, 'buildScanReport');

    const baseRun: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId: 'run-perf-poll',
      requestId: 'req-perf-poll',
      windowId: 1,
      mode: 'deep',
      deepRunner: 'browser',
      sanitizedTarget: 'https://example.com/',
      origin: 'https://example.com',
      domainProfileId: 'generic',
      domainProfileVersion: '1.0.0',
      status: 'running',
      sequence: 2,
      startedAt: 1000,
      updatedAt: 1500,
      deadlineAt: 60_000,
      finishedAt: null,
      progress: {
        attemptedPages: 1,
        maxPages: 5,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Inspected /',
      },
      pages: [
        {
          pageId: 'page-1',
          displayUrl: 'https://example.com/',
          kind: 'page',
          depth: 0,
          responseStatus: null,
          inspectionScope: 'dom_snapshot',
          durationMs: 120,
          startedAt: 1000,
          outcomes: [],
          coverageEvents: [],
          vitals: {
            pageId: 'page-1',
            pageUrl: 'https://example.com/',
            pathname: '/',
            navigationType: 'navigate',
            lcp: { name: 'LCP', value: 180, rating: 'good', navigationType: 'navigate', timestamp: 1100 },
            overallRating: 'good',
            capturedAt: 1200,
            clientPerf: {
              source: 'cdp',
              dom: { domNodes: 42 },
            },
          },
        },
      ],
      coverageEvents: [],
    };

    const getDelta = vi
      .fn()
      .mockResolvedValueOnce({ unchanged: true, run: null })
      .mockResolvedValueOnce({
        unchanged: false,
        run: {
          ...baseRun,
          sequence: 3,
          progress: { ...baseRun.progress, currentCheck: 'Crawling /about' },
        },
      });

    setScanService({
      getActiveTabInfo: vi.fn().mockResolvedValue({
        supported: true,
        tabId: 1,
        windowId: 1,
        url: 'https://example.com/',
        sanitizedUrl: 'https://example.com/',
        origin: 'https://example.com',
        pathname: '/',
      }),
      startScan: vi.fn(),
      getScan: vi.fn().mockResolvedValue(baseRun),
      getScanIfUpdated: getDelta,
      cancelScan: vi.fn(),
      clearAllScans: vi.fn().mockResolvedValue(undefined),
      checkCompanionHealth: vi.fn().mockResolvedValue({ ok: true, protocolVersion: 1, status: 'ready' }),
      saveCompanionSettings: vi.fn().mockResolvedValue({ ok: true, protocolVersion: 1, status: 'ready' }),
    });

    await useScanStore.getState().hydrate();
    const buildsAfterHydrate = buildSpy.mock.calls.length;
    expect(buildsAfterHydrate).toBe(1);

    // 1. Unchanged poll -> skips state & buildScanReport
    await useScanStore.getState().refreshRun();
    expect(buildSpy).toHaveBeenCalledTimes(buildsAfterHydrate);

    // 2. Progress-message-only poll (same pages/outcomes/status) -> updates progress without rebuilding report
    await useScanStore.getState().refreshRun();
    expect(useScanStore.getState().activeRun?.progress.currentCheck).toBe('Crawling /about');
    expect(buildSpy).toHaveBeenCalledTimes(buildsAfterHydrate);

    // 3. Clicking "View performance in Metrics" switches to Metrics and renders ClientPerfPanel
    render(<App />);
    await user.click(screen.getByTestId('tab-scan'));
    expect(screen.queryByTestId('client-perf-panel')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('view-page-perf-metrics'));
    await waitFor(() => {
      expect(screen.getByTestId('drawer-client-perf-panel')).toBeInTheDocument();
      expect(screen.getByTestId('vitals-detail-drawer')).toBeInTheDocument();
    });
  });
});
