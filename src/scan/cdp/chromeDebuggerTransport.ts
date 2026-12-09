import type { CdpTransport } from './transport';

export interface ChromeDebuggerTransport extends CdpTransport {
  /** Removes the shared `chrome.debugger.onEvent` listener. Does not detach the debugger. */
  dispose: () => void;
}

/**
 * CDP over `chrome.debugger` for one tab. The caller owns attach/detach; this only sends commands
 * and fans events out to per-event handlers, ignoring events from other tabs. One handler throwing
 * does not stop the others.
 */
export function createChromeDebuggerTransport(tabId: number): ChromeDebuggerTransport {
  const handlers = new Map<string, Set<(params: unknown) => void>>();

  const onEvent = (source: chrome.debugger.Debuggee, method: string, params?: object) => {
    if (source.tabId !== tabId) return;
    for (const handler of [...(handlers.get(method) ?? [])]) {
      try {
        handler(params);
      } catch {
        // A faulty collector must not break the others sharing this tab.
      }
    }
  };
  chrome.debugger.onEvent.addListener(onEvent);

  return {
    runtime: 'chrome-debugger',
    send: <T = unknown>(method: string, params?: Record<string, unknown>) =>
      chrome.debugger.sendCommand({ tabId }, method, params) as Promise<T>,
    on: (event, handler) => {
      const set = handlers.get(event) ?? new Set();
      set.add(handler);
      handlers.set(event, set);
    },
    off: (event, handler) => {
      handlers.get(event)?.delete(handler);
    },
    dispose: () => {
      chrome.debugger.onEvent.removeListener(onEvent);
      handlers.clear();
    },
  };
}
