import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchExecuteSchema,
  workbenchPortReplySchema,
  type ExecutionEvent,
} from '@bhramastra/api-contracts';
import type { WorkbenchSendInput, WorkbenchSendUpdate } from '../../application/ports';

const PORT_NAME = 'bhramastra-workbench-execute';
export const PING_MS = 10_000;
/** The extension waits up to 120 s for approval, then the request's own deadline. */
const APPROVAL_MS = 120_000;
const MARGIN_MS = 10_000;

interface ExecutionPort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

export interface ExecutionRuntime {
  connect(extensionId: string, info: { name: string }): ExecutionPort;
  lastError?: { message?: string };
}

/** Opens one port, sends one request, and reports each step. Calls onUpdate until a final update, then never again. */
export function startExecution(
  runtime: ExecutionRuntime,
  extensionId: string,
  input: WorkbenchSendInput,
  onUpdate: (update: WorkbenchSendUpdate) => void,
  newId: () => string = () => crypto.randomUUID(),
): { cancel(): void } {
  const executionId = newId();
  const message = workbenchExecuteSchema.safeParse({
    type: 'BHRAMASTRA_WORKBENCH_EXECUTE', version: WORKBENCH_BRIDGE_VERSION, executionId,
    userId: input.userId, workspaceId: input.workspaceId, definition: input.definition, variables: input.variables,
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    ...(input.allowedHosts?.length ? { allowedHosts: input.allowedHosts } : {}),
    ...(input.runner === 'companion' ? { runner: input.runner } : {}),
    ...(input.runner === 'companion' && input.environmentId ? { environmentId: input.environmentId } : {}),
  });
  let finished = false;
  const finish = (update: WorkbenchSendUpdate) => {
    if (finished) return;
    finished = true;
    clearInterval(ping);
    clearTimeout(watchdog);
    onUpdate(update);
  };
  let ping: ReturnType<typeof setInterval>;
  let watchdog: ReturnType<typeof setTimeout>;

  if (!message.success) {
    queueMicrotask(() => finish({ kind: 'invalid_request' }));
    return { cancel() {} };
  }

  let port: ExecutionPort;
  try {
    port = runtime.connect(extensionId, { name: PORT_NAME });
  } catch {
    queueMicrotask(() => finish({ kind: 'unavailable' }));
    return { cancel() {} };
  }
  const close = () => { try { port.disconnect(); } catch { /* already closed */ } };
  const post = (payload: unknown) => { try { port.postMessage(payload); } catch { /* the port closed */ } };
  const control = (type: 'BHRAMASTRA_WORKBENCH_PING' | 'BHRAMASTRA_WORKBENCH_CANCEL') =>
    ({ type, version: WORKBENCH_BRIDGE_VERSION, executionId });

  let heard = false;
  let cancelled = false;
  ping = setInterval(() => post(control('BHRAMASTRA_WORKBENCH_PING')), PING_MS);
  watchdog = setTimeout(() => {
    close();
    finish({ kind: 'interrupted' });
  }, APPROVAL_MS + message.data.definition.settings.timeouts.totalMs + MARGIN_MS);

  port.onMessage.addListener((raw) => {
    if (finished) return;
    const reply = workbenchPortReplySchema.safeParse(raw);
    if (!reply.success) {
      close();
      return finish({ kind: 'incompatible' });
    }
    const data = reply.data;
    const id = data.type === 'BHRAMASTRA_WORKBENCH_EVENT' ? data.event.executionId : data.executionId;
    if (id !== executionId) return;
    heard = true;
    if (data.type === 'BHRAMASTRA_WORKBENCH_STATE') {
      return onUpdate(data.state === 'approved' ? { kind: 'approved' } : { kind: 'approval_required', origin: data.origin });
    }
    if (data.type === 'BHRAMASTRA_WORKBENCH_REFUSED') {
      close();
      return finish({ kind: 'refused', reason: data.reason });
    }
    const event: ExecutionEvent = data.event;
    if (event.type === 'completed' || event.type === 'error') {
      close();
      return finish({ kind: 'event', event, final: true });
    }
    onUpdate({ kind: 'event', event, final: false });
  });

  port.onDisconnect.addListener(() => {
    if (finished) return;
    const failed = runtime.lastError !== undefined;
    if (!heard && !cancelled) finish({ kind: failed ? 'unavailable' : 'incompatible' });
    else finish({ kind: 'interrupted' });
  });

  post(message.data);
  return {
    cancel() {
      if (finished) return;
      cancelled = true;
      post(control('BHRAMASTRA_WORKBENCH_CANCEL'));
    },
  };
}
