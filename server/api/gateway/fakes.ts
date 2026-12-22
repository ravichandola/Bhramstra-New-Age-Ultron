import { SSRF_PUBLIC_ADDRESS, type FakeDns } from '@bhramastra/api-testing/ssrf';
import type { Resolver } from '@bhramastra/api-core';
import type { GatewayAuthorization, GatewayAuthorizer, GatewayLogEntry, GatewayLogger, PinnedSendOptions, PinnedTransport } from './ports.ts';
import type { TransportRequest, TransportResult } from '@bhramastra/api-core';

/** Test doubles for the gateway ports. Nothing here touches the network. */

export function fakeAuthorizer(result: GatewayAuthorization = { ok: true, userId: 'user-1', role: 'editor' }) {
  const calls: { token: string; workspaceId: string }[] = [];
  const authorizer: GatewayAuthorizer = {
    async authorize(token, workspaceId) {
      calls.push({ token, workspaceId });
      return result;
    },
  };
  return { authorizer, calls };
}

export function fakeResolver(dns: FakeDns = { 'example.com': [SSRF_PUBLIC_ADDRESS] }) {
  const calls: string[] = [];
  const resolver: Resolver = async (host) => {
    calls.push(host);
    const answer = dns[host];
    if (!answer) throw new Error('NXDOMAIN');
    return answer;
  };
  return { resolver, calls };
}

export interface FakeTransportCall { request: TransportRequest; options: PinnedSendOptions }

export function fakeTransport(
  respond: (call: FakeTransportCall) => Promise<TransportResult> | TransportResult = () => textResponse('ok'),
) {
  const calls: FakeTransportCall[] = [];
  const transport: PinnedTransport = {
    capabilities: () => ({
      runner: 'cloud', protocol: 1, forbiddenHeaders: true, redirectHops: false, cookieJar: false, phaseTiming: false,
      http2: false, maxBodyBytes: 1_048_576, privateNetwork: false, cookieHeader: false, rawCapture: false, concurrentSends: false,
    }),
    async send(request, options) {
      options.onSent();
      const call = { request, options };
      calls.push(call);
      return respond(call);
    },
  };
  return { transport, calls };
}

export function textResponse(text: string, headers: [string, string][] = [['content-type', 'text/plain']]): TransportResult {
  const bytes = new TextEncoder().encode(text);
  return {
    outcome: 'response', status: 200, headers,
    body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }),
  };
}

export function memoryLogger() {
  const entries: GatewayLogEntry[] = [];
  const lines: string[] = [];
  const logger: GatewayLogger = { log: (entry) => { entries.push(entry); lines.push(JSON.stringify(entry)); } };
  return { logger, entries, lines };
}
