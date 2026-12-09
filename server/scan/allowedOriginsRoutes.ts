import type { IncomingMessage, ServerResponse } from 'node:http';
import { type AllowedOriginStore, OriginLimitError, parseAllowableOrigin } from './allowedOrigins.ts';
import { readJsonBody, sendJson } from './http.ts';

export interface AllowedOriginsContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  pathname: string;
  store: AllowedOriginStore;
  /** Origins fixed when the companion started (environment, flags). They cannot be removed from the panel. */
  startupOrigins: readonly string[];
  /** The caller is the paired extension, not just something holding the token. */
  fromExtension: boolean;
  /** The live list the replay, scan and suite checks read; kept in step with the store. */
  liveOrigins: string[];
}

const MAX_BODY_BYTES = 4 * 1024;

const view = (ctx: AllowedOriginsContext) => ({
  origins: [
    ...ctx.startupOrigins.map((origin) => ({ origin, source: 'startup' as const })),
    ...ctx.store.list().filter((origin) => !ctx.startupOrigins.includes(origin)).map((origin) => ({ origin, source: 'saved' as const })),
  ],
});

/** GET /v1/allowed-origins, POST /v1/allowed-origins {origin}, POST /v1/allowed-origins/remove {origin}. */
export async function handleAllowedOriginsRoute(ctx: AllowedOriginsContext): Promise<boolean> {
  const { req, res, method, pathname, store } = ctx;
  if (pathname !== '/v1/allowed-origins' && pathname !== '/v1/allowed-origins/remove') return false;

  if (method === 'GET' && pathname === '/v1/allowed-origins') {
    sendJson(res, 200, view(ctx));
    return true;
  }
  if (method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return true;
  }
  // Changing what the companion may test is a person's decision made in the panel: the token alone is not enough.
  if (!ctx.fromExtension) {
    sendJson(res, 403, { error: 'Allowed addresses can only be changed from the Bhramastra panel.' });
    return true;
  }
  let body: unknown;
  try {
    body = await readJsonBody(req, MAX_BODY_BYTES);
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON request body' });
    return true;
  }
  const origin = parseAllowableOrigin((body as { origin?: unknown } | null)?.origin);
  if (!origin) {
    sendJson(res, 400, { error: 'Enter an address that starts with http:// or https://, without a path or wildcard.' });
    return true;
  }

  if (pathname === '/v1/allowed-origins') {
    try {
      const added = store.add(origin);
      if (!ctx.liveOrigins.includes(origin)) ctx.liveOrigins.push(origin);
      sendJson(res, 200, { ...view(ctx), origin, added });
    } catch (error) {
      if (error instanceof OriginLimitError) sendJson(res, 409, { error: error.message });
      else sendJson(res, 500, { error: 'Could not save the allowed address.' });
    }
    return true;
  }

  if (ctx.startupOrigins.includes(origin)) {
    sendJson(res, 409, { error: 'This address was set when the companion was installed or started. Change it with companion:install-host.' });
    return true;
  }
  const removed = store.remove(origin);
  const index = ctx.liveOrigins.indexOf(origin);
  if (index !== -1) ctx.liveOrigins.splice(index, 1);
  sendJson(res, 200, { ...view(ctx), origin, removed });
  return true;
}
