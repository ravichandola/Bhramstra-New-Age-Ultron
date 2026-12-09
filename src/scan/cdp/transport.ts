/**
 * Minimal CDP surface shared by every runtime (Playwright CDPSession today,
 * chrome.debugger later). Domain collectors talk only to this interface, so each
 * domain is written once and the runtime is an adapter detail.
 */
export interface CdpTransport {
  /** Which runtime backs this transport; evaluators use it to explain coverage gaps. */
  readonly runtime: 'playwright' | 'chrome-debugger';
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  on(event: string, handler: (params: unknown) => void): void;
  off(event: string, handler: (params: unknown) => void): void;
}

/** Sends a command and swallows failure; used for best-effort `X.enable` calls. */
export async function trySend(
  transport: CdpTransport,
  method: string,
  params?: Record<string, unknown>
): Promise<boolean> {
  try {
    await transport.send(method, params);
    return true;
  } catch {
    return false;
  }
}
