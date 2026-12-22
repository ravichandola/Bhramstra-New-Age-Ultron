import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';
import type { buildConnector } from 'undici';

/** Where a hostname really connects to. The companion's own machine is trusted; the cloud runner pins a vetted address. */
export type AddressResolver = (hostname: string, signal: AbortSignal) => Promise<string>;

/** What one new connection cost. A request on an existing connection gets none of these. */
export interface ConnectSpan {
  finishedAt: number;
  /** `undefined` when the host was an IP address, so there was nothing to look up. */
  dnsMs?: number;
  tcpMs: number;
  /** `undefined` for plain HTTP. */
  tlsMs?: number;
  alpn?: string;
}

export const defaultResolver: AddressResolver = async (hostname) => (await dnsLookup(hostname)).address;

export interface ConnectorOptions {
  resolve?: AddressResolver;
  /** Offer HTTP/2 in the TLS handshake. */
  http2: boolean;
  /** Time allowed for DNS, TCP and TLS together; read at connect time so a send can change it. */
  connectMs: () => number;
  onConnected(span: ConnectSpan): void;
}

export class ConnectTimeoutError extends Error {
  readonly code = 'BHRAMASTRA_CONNECT_TIMEOUT';
  constructor() { super('connect timeout'); }
}

/**
 * An undici `connect` function that connects to a pinned address (the hostname is resolved once, here, and the socket
 * goes to that address, never to a second lookup) and times DNS, TCP and TLS apart.
 */
export function createPinnedConnector(options: ConnectorOptions): buildConnector.connector {
  const resolve = options.resolve ?? defaultResolver;
  return (opts, done) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new ConnectTimeoutError()), options.connectMs());
    const hostname = opts.hostname.replace(/^\[|\]$/g, '');
    const secure = opts.protocol === 'https:';
    const port = Number(opts.port) || (secure ? 443 : 80);
    let socket: net.Socket | undefined;
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      done(controller.signal.reason instanceof ConnectTimeoutError ? controller.signal.reason
        : error instanceof Error ? error : new Error('connect failed'), null);
    };
    controller.signal.addEventListener('abort', () => fail(controller.signal.reason), { once: true });

    void (async () => {
      const t0 = performance.now();
      const literal = net.isIP(hostname) !== 0;
      const address = literal ? hostname : await resolve(hostname, controller.signal);
      const t1 = performance.now();
      if (controller.signal.aborted) return;
      socket = net.connect({ host: address, port, ...(opts.localAddress ? { localAddress: opts.localAddress } : {}) });
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 60_000);
      await new Promise<void>((ok, bad) => { socket!.once('connect', ok); socket!.once('error', bad); });
      const t2 = performance.now();
      let tlsMs: number | undefined;
      let alpn: string | undefined;
      if (secure) {
        const secureSocket = tls.connect({
          socket,
          // Do not inherit a process-wide attempt to disable certificate verification.
          rejectUnauthorized: true,
          servername: net.isIP(opts.servername ?? hostname) ? undefined : (opts.servername ?? hostname),
          ALPNProtocols: options.http2 ? ['h2', 'http/1.1'] : ['http/1.1'],
        });
        socket = secureSocket;
        await new Promise<void>((ok, bad) => { secureSocket.once('secureConnect', ok); secureSocket.once('error', bad); });
        tlsMs = performance.now() - t2;
        alpn = secureSocket.alpnProtocol || undefined;
      }
      if (controller.signal.aborted || settled) return;
      settled = true;
      clearTimeout(timer);
      options.onConnected({
        finishedAt: performance.now(),
        ...(literal ? {} : { dnsMs: t1 - t0 }),
        tcpMs: t2 - t1,
        ...(tlsMs === undefined ? {} : { tlsMs }),
        ...(alpn === undefined ? {} : { alpn }),
      });
      socket.removeAllListeners('error');
      done(null, socket);
    })().catch(fail);
  };
}
