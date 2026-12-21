import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchHelloRequestSchema,
  workbenchHelloResponseSchema,
  type WorkbenchHelloRequest,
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
  sendMessage(extensionId: string, message: WorkbenchHelloRequest, callback: (reply?: unknown) => void): void;
  lastError?: { message?: string };
}

function chromeRuntime(): Runtime | undefined {
  const runtime = globalThis.chrome?.runtime;
  return typeof runtime?.sendMessage === 'function' ? runtime : undefined;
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
