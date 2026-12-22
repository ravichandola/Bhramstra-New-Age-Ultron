import { homedir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  companionCancelSchema,
  companionExecuteSchema,
  isUrlAllowedByHosts,
  parseHttpUrl,
  type CompanionApiStatus,
  type ExecutionEvent,
} from '@bhramastra/api-contracts';
import { createRunner, type TransportAttachment } from '@bhramastra/api-core';
import {
  createFileCookieStore,
  createKeyringSecretResolver,
  createUndiciTransport,
  createUnavailableKeyring,
  type AddressResolver,
  type Keyring,
  type UndiciTransport,
} from '@bhramastra/api-node';
import { PayloadTooLargeError, readJsonBody, sendJson } from './http.ts';

/** The most one execute request carries: 25 MB of files as base64, plus the request itself. */
const MAX_EXECUTE_BODY_BYTES = 40 * 1024 * 1024;
const MAX_CANCEL_BODY_BYTES = 1024;
const MAX_EXECUTIONS = 4;

export interface ApiRoutesOptions {
  /** Where cookie jars live. Default `~/.bhramastra/api`. */
  dataDir?: string;
  /** Where secret values come from. Default: none (a request that needs a secret is refused). */
  keyring?: Keyring;
  /** Replaces DNS (tests only). */
  resolve?: AddressResolver;
}

export interface ApiRoutes {
  /** Handles `/v1/api/*`. Returns false when the path is not one of ours. */
  handle(ctx: ApiRouteContext): Promise<boolean>;
  /** An execution is in progress, so the native host must not replace this companion. */
  readonly active: boolean;
  close(): Promise<void>;
}

export interface ApiRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  pathname: string;
  /** The caller is the paired extension, not just something holding the token. */
  fromExtension: boolean;
}

export function createApiRoutes(options: ApiRoutesOptions = {}): ApiRoutes {
  const dataDir = options.dataDir ?? join(homedir(), '.bhramastra', 'api');
  const keyring = options.keyring ?? createUnavailableKeyring();
  const executions = new Map<string, AbortController>();
  let transport: UndiciTransport | undefined;
  // Created on first use, so a companion that never sends an API request holds no connections.
  const sharedTransport = (): UndiciTransport => {
    // Approval is enforced per execution by the runner (every hop); the transport has no list of its own.
    transport ??= createUndiciTransport({ isApproved: () => true, ...(options.resolve ? { resolve: options.resolve } : {}) });
    return transport;
  };

  async function execute({ req, res }: ApiRouteContext): Promise<void> {
    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_EXECUTE_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) return sendJson(res, 413, { error: 'The request and its files are too large.' });
      return sendJson(res, 400, { error: 'Invalid JSON request body' });
    }
    const parsed = companionExecuteSchema.safeParse(body);
    if (!parsed.success) return sendJson(res, 400, { error: 'Invalid request' });
    const { environmentId, approvedOrigins, execute: request } = parsed.data;

    const approved = new Set<string>();
    for (const origin of approvedOrigins) {
      if (parseHttpUrl(origin)?.origin !== origin) return sendJson(res, 400, { error: 'Approved origins must be canonical http(s) origins.' });
      approved.add(origin);
    }
    const id = request.executionId;
    if (executions.has(id)) return sendJson(res, 409, { error: 'This execution is already running.' });
    if (executions.size >= MAX_EXECUTIONS) return sendJson(res, 429, { error: 'Too many requests are being sent at once.' });

    const controller = new AbortController();
    executions.set(id, controller);
    // The browser tab or extension went away before the response finished: stop sending.
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });

    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const emit = (event: ExecutionEvent) => { if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`); };

    try {
      const allowedHosts = request.allowedHosts ?? [];
      const scope = `${request.userId}/${request.workspaceId}`;
      const runner = createRunner({
        transport: sharedTransport(),
        cookies: createFileCookieStore({ directory: join(dataDir, 'cookies'), environmentId: `${scope}/${environmentId}` }),
        secrets: createKeyringSecretResolver(keyring, { scope }),
        // The Console is not trusted: only what the extension sent counts, and a redirect to another origin is checked again.
        checkDestination: async (url) => {
          const origin = parseHttpUrl(url)?.origin;
          return origin !== undefined && approved.has(origin) && isUrlAllowedByHosts(url, allowedHosts);
        },
      });
      const attachments: TransportAttachment[] | undefined = request.attachments?.map((attachment) => ({
        partIndex: attachment.partIndex,
        fileName: attachment.fileName,
        contentType: attachment.contentType,
        bytes: Buffer.from(attachment.dataBase64, 'base64'),
      }));
      await runner.execute(
        {
          executionId: id,
          definition: request.definition,
          compileOptions: { profile: 'native', scopes: { local: request.variables } },
          ...(attachments?.length ? { attachments } : {}),
        },
        { emit },
        controller.signal,
      );
    } catch {
      emit({ executionId: id, seq: 1_000_000, type: 'error', data: { outcome: 'tool_error', traceId: id } });
    } finally {
      executions.delete(id);
      if (!res.destroyed) res.end();
    }
  }

  async function cancel({ req, res }: ApiRouteContext): Promise<void> {
    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_CANCEL_BODY_BYTES);
    } catch {
      return sendJson(res, 400, { error: 'Invalid JSON request body' });
    }
    const parsed = companionCancelSchema.safeParse(body);
    if (!parsed.success) return sendJson(res, 400, { error: 'Invalid request' });
    const controller = executions.get(parsed.data.executionId);
    controller?.abort();
    sendJson(res, 200, { cancelled: controller !== undefined });
  }

  async function status({ res }: ApiRouteContext): Promise<void> {
    const body: CompanionApiStatus = {
      protocol: 1,
      capabilities: sharedTransport().capabilities(),
      keyring: (await createKeyringSecretResolver(keyring).available()) ? 'available' : 'unavailable',
    };
    sendJson(res, 200, body);
  }

  return {
    get active() { return executions.size > 0; },
    async close() {
      for (const controller of executions.values()) controller.abort();
      await transport?.close();
    },
    async handle(ctx) {
      if (!ctx.pathname.startsWith('/v1/api/')) return false;
      const { method, pathname, res } = ctx;
      const route = `${method} ${pathname}`;
      if (route !== 'POST /v1/api/execute' && route !== 'POST /v1/api/cancel' && route !== 'GET /v1/api/status') {
        sendJson(res, pathname === '/v1/api/execute' || pathname === '/v1/api/cancel' || pathname === '/v1/api/status' ? 405 : 404, { error: 'Not found' });
        return true;
      }
      // Sending requests from this computer is a decision made in the Bhramastra panel: the token alone is not enough.
      if (!ctx.fromExtension) {
        sendJson(res, 403, { error: 'API requests can only be sent from the Bhramastra extension.' });
        return true;
      }
      if (route === 'POST /v1/api/execute') await execute(ctx);
      else if (route === 'POST /v1/api/cancel') await cancel(ctx);
      else await status(ctx);
      return true;
    },
  };
}
