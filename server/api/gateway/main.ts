import { nodeResolver } from './dnsResolver.ts';
import { createJsonLogger } from './logger.ts';
import { createGatewayServer } from './server.ts';
import type { GatewayAuthorizer, PinnedTransport } from './ports.ts';

/**
 * Entry point of the gateway container.
 *
 * NOT WIRED YET: the real network transport (undici, `packages/api-node`, plan 08) and the Supabase authorizer
 * (the contract-tested Supabase adapter and `security_authorize` RPC are not activated) need safe-execution gates.
 * Until then this entry point
 * starts the service with ports that refuse everything, so the image, the health route and the egress rules can be
 * deployed and tested, and no request can reach the network or pass authorization.
 */
const unwiredAuthorizer: GatewayAuthorizer = { authorize: async () => ({ ok: false, reason: 'unavailable' }) };

const unwiredTransport: PinnedTransport = {
  capabilities: () => ({
    runner: 'cloud', protocol: 1, forbiddenHeaders: true, redirectHops: false, cookieJar: false, phaseTiming: false,
    http2: false, maxBodyBytes: 1_048_576, privateNetwork: false, cookieHeader: false, rawCapture: false, concurrentSends: false,
  }),
  send: async () => ({ outcome: 'config_error', code: 'gateway_not_wired' }),
};

const port = Number(process.env.PORT ?? 8080);
const origins = (process.env.WB_ALLOWED_ORIGINS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is not a valid port');

const server = createGatewayServer({
  authorizer: unwiredAuthorizer,
  transport: unwiredTransport,
  resolver: nodeResolver,
  logger: createJsonLogger((line) => process.stdout.write(`${line}\n`)),
  allowedOrigins: origins,
});
server.listen(port, '0.0.0.0', () => process.stdout.write(`${JSON.stringify({ event: 'listening', port })}\n`));
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
