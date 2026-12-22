import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchHelloRequestSchema,
  workbenchHelloResponseSchema,
  workbenchOAuthClearRequestSchema,
  workbenchOAuthClearResponseSchema,
  workbenchOAuthStartRequestSchema,
  workbenchOAuthStartResponseSchema,
  workbenchOAuthStatusRequestSchema,
  workbenchOAuthStatusResponseSchema,
  workbenchRunnersRequestSchema,
  workbenchRunnersResponseSchema,
  workbenchSecretSetupRequestSchema,
  workbenchSecretSetupResponseSchema,
  workbenchSecretStatusRequestSchema,
  workbenchSecretStatusResponseSchema,
} from '@bhramastra/api-contracts';
import type { ExtensionConnectionStatus, WorkbenchConnection } from '../../application/ports';
import { startExecution, type ExecutionRuntime } from './chromeExecution';

const ID = /^[a-p]{32}$/;

export function configuredWorkbenchExtensionId(override: string | undefined, storeUrl: string | null): string | null {
  const explicit = override?.trim();
  if (explicit) return ID.test(explicit) ? explicit : null;
  if (!storeUrl) return null;
  try {
    const url = new URL(storeUrl);
    if (url.origin !== 'https://chromewebstore.google.com' || url.username || url.password) return null;
    return /^\/detail\/(?:[^/]+\/)?([a-p]{32})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

interface Runtime extends Partial<Pick<ExecutionRuntime, 'connect'>> {
  sendMessage(extensionId: string, message: object, callback: (reply?: unknown) => void): void;
  lastError?: { message?: string };
}

function chromeRuntime(): Runtime | undefined {
  const runtime = globalThis.chrome?.runtime;
  return typeof runtime?.sendMessage === 'function' ? runtime : undefined;
}

const SECRET_ASK_MS = 5_000;
/** Get token for client credentials makes a network call to the token address, so it may take a while. */
const OAUTH_START_MS = 25_000;

/** What a contracts schema offers, without this package depending on zod itself. */
interface Parser<T> { safeParse(value: unknown): { success: true; data: T } | { success: false } }

/**
 * One secret question to the extension. `answer` is the parsed reply; `incompatible` means the extension did not
 * answer, or answered something else (an extension from before secrets); `unavailable` is a timeout or a throw.
 */
function askSecret<T>(
  runtime: Runtime | undefined, extensionId: string, message: object, schema: Parser<T>, timeoutMs: number = SECRET_ASK_MS,
): Promise<{ answer: T } | 'incompatible' | 'unavailable'> {
  if (!runtime || !ID.test(extensionId)) return Promise.resolve('unavailable');
  return new Promise((resolve) => {
    const finish = (result: { answer: T } | 'incompatible' | 'unavailable') => {
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => finish('unavailable'), timeoutMs);
    try {
      runtime.sendMessage(extensionId, message, (reply) => {
        if (runtime.lastError || reply == null) return finish('incompatible');
        const parsed = schema.safeParse(reply);
        finish(parsed.success ? { answer: parsed.data } : 'incompatible');
      });
    } catch {
      finish('unavailable');
    }
  });
}

/** Chrome 116 can use web-page messaging with a callback. Access lastError while the callback is active. */
export function createChromeWorkbenchConnection(extensionId: string, getRuntime = chromeRuntime): WorkbenchConnection {
  return {
    send(input, onUpdate) {
      const runtime = getRuntime();
      if (!runtime?.connect || !ID.test(extensionId)) {
        queueMicrotask(() => onUpdate({ kind: 'unavailable' }));
        return { cancel() {} };
      }
      return startExecution(runtime as ExecutionRuntime, extensionId, input, onUpdate);
    },
    async secretStatus(input) {
      const outgoing = workbenchSecretStatusRequestSchema.safeParse({
        type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS', version: WORKBENCH_BRIDGE_VERSION, ...input,
      });
      if (!outgoing.success) return { status: 'check_failed', set: [] };
      const result = await askSecret(getRuntime(), extensionId, outgoing.data, workbenchSecretStatusResponseSchema);
      if (typeof result === 'string') return { status: result, set: [] };
      // The extension may only name secrets that were asked about.
      return { status: result.answer.status, set: result.answer.set.filter((name) => input.names.includes(name)) };
    },
    async openSecretSetup(input) {
      const outgoing = workbenchSecretSetupRequestSchema.safeParse({
        type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP', version: WORKBENCH_BRIDGE_VERSION, ...input,
      });
      if (!outgoing.success) return 'check_failed';
      const result = await askSecret(getRuntime(), extensionId, outgoing.data, workbenchSecretSetupResponseSchema);
      return typeof result === 'string' ? result : result.answer.status;
    },
    async oauthStatus(input) {
      const outgoing = workbenchOAuthStatusRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_STATUS', version: WORKBENCH_BRIDGE_VERSION, ...input });
      if (!outgoing.success) return { status: 'invalid_settings', token: 'none', expiresAt: null };
      const result = await askSecret(getRuntime(), extensionId, outgoing.data, workbenchOAuthStatusResponseSchema);
      if (typeof result === 'string') return { status: result, token: 'none', expiresAt: null };
      const { status, token, expiresAt, scope, redirectUri } = result.answer;
      return { status, token, expiresAt, ...(scope === undefined ? {} : { scope }), ...(redirectUri === undefined ? {} : { redirectUri }) };
    },
    async oauthStart(input) {
      const outgoing = workbenchOAuthStartRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_START', version: WORKBENCH_BRIDGE_VERSION, ...input });
      if (!outgoing.success) return { status: 'invalid_settings' };
      const result = await askSecret(getRuntime(), extensionId, outgoing.data, workbenchOAuthStartResponseSchema, OAUTH_START_MS);
      if (typeof result === 'string') return { status: result };
      const { status, name } = result.answer;
      return name === undefined ? { status } : { status, name };
    },
    async oauthClear(input) {
      const outgoing = workbenchOAuthClearRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_CLEAR', version: WORKBENCH_BRIDGE_VERSION, ...input });
      if (!outgoing.success) return 'invalid_settings';
      const result = await askSecret(getRuntime(), extensionId, outgoing.data, workbenchOAuthClearResponseSchema);
      return typeof result === 'string' ? result : result.answer.status;
    },
    async runners() {
      const outgoing = workbenchRunnersRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_RUNNERS', version: WORKBENCH_BRIDGE_VERSION });
      if (!outgoing.success) return 'unavailable';
      const result = await askSecret(getRuntime(), extensionId, outgoing.data, workbenchRunnersResponseSchema);
      return typeof result === 'string' ? 'unavailable' : result.answer.runners;
    },
    async check(userId, workspaceId) {
      const runtime = getRuntime();
      if (!runtime || !ID.test(extensionId)) return 'unavailable';
      const outgoing = workbenchHelloRequestSchema.safeParse({
        type: 'BHRAMASTRA_WORKBENCH_HELLO', version: WORKBENCH_BRIDGE_VERSION, userId, workspaceId,
      });
      if (!outgoing.success) return 'check_failed';

      return new Promise<ExtensionConnectionStatus>((resolve) => {
        const finish = (status: ExtensionConnectionStatus) => {
          clearTimeout(timeout);
          resolve(status);
        };
        const timeout = setTimeout(() => finish('unavailable'), 5_000);
        try {
          runtime.sendMessage(extensionId, outgoing.data, (reply) => {
            if (runtime.lastError || reply == null) return finish('unavailable');
            const received = workbenchHelloResponseSchema.safeParse(reply);
            finish(received.success ? received.data.status : 'incompatible');
          });
        } catch {
          finish('unavailable');
        }
      });
    },
  };
}
