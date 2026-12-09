import type { CDPSession } from 'playwright';
import type { CdpTransport } from '../../src/scan/cdp/transport.ts';

export function createPlaywrightTransport(client: CDPSession): CdpTransport {
  return {
    runtime: 'playwright',
    send: (method, params) =>
      // Playwright types `send` per known method; ours are dynamic strings.
      (client as unknown as { send: (m: string, p?: object) => Promise<never> }).send(method, params),
    on: (event, handler) => {
      (client as unknown as { on: (e: string, h: (p: unknown) => void) => void }).on(event, handler);
    },
    off: (event, handler) => {
      (client as unknown as { off: (e: string, h: (p: unknown) => void) => void }).off(event, handler);
    },
  };
}
