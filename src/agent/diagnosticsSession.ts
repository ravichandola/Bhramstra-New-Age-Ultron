import { createChromeDebuggerTransport } from '../scan/cdp/chromeDebuggerTransport';
import { type DiagnosticsCollector, type DiagnosticsOptions, startDiagnostics, UNAVAILABLE_DIAGNOSTICS } from './diagnostics';
import type { DiagnosticsReport } from './diagnostics';

export interface DiagnosticsSession {
  /** Null when the debugger could not be attached. */
  collector: DiagnosticsCollector | null;
  /** Why there is no collector. */
  unavailableReason?: string;
  report(): DiagnosticsReport;
  /** Stops listening and detaches. Safe to call twice. */
  detach(): Promise<void>;
}

/**
 * Attaches the Chrome debugger to the tester's tab and starts collecting. Attach this before the page loads so the
 * first request is seen. Never throws: DevTools being open on the same tab, for example, only means no diagnostics.
 */
export async function attachDiagnostics(tabId: number, opts: DiagnosticsOptions): Promise<DiagnosticsSession> {
  const target: chrome.debugger.Debuggee = { tabId };
  let attached = false;
  let transport: ReturnType<typeof createChromeDebuggerTransport> | null = null;
  const none = (reason: string): DiagnosticsSession => ({
    collector: null,
    unavailableReason: reason,
    report: () => UNAVAILABLE_DIAGNOSTICS(reason),
    detach: async () => {},
  });
  try {
    if (typeof chrome === 'undefined' || !chrome.debugger?.attach) return none('Chrome debugger access is not available.');
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    transport = createChromeDebuggerTransport(tabId);
    const collector = await startDiagnostics(transport, opts);
    return {
      collector,
      report: () => collector.report(),
      detach: async () => {
        if (!attached) return;
        attached = false;
        collector.stop();
        transport?.dispose();
        await chrome.debugger.detach(target).catch(() => {});
      },
    };
  } catch (err) {
    transport?.dispose();
    if (attached) await chrome.debugger.detach(target).catch(() => {});
    return none(err instanceof Error && err.message ? err.message : 'The debugger could not be attached.');
  }
}
