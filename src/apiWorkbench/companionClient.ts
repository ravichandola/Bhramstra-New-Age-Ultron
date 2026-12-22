import {
  COMPANION_API_PROTOCOL,
  companionApiStatusSchema,
  executionEventSchema,
  type CompanionApiStatus,
  type CompanionExecute,
  type ExecutionEvent,
} from '@bhramastra/api-contracts';
import type { EventSink } from '@bhramastra/api-core';

export interface CompanionConnection {
  baseUrl: string;
  pairingToken: string;
}

export interface CompanionClientDeps {
  /** The saved address and pairing token, or none when the companion was never set up. */
  connection(): Promise<CompanionConnection | undefined>;
  /** `chrome-extension://<id>`, which the companion checks against the extension it paired with. */
  extensionOrigin(): string;
  fetch?: typeof fetch;
  /** How long to wait for the companion to confirm a cancel before giving up on its stream. */
  cancelGraceMs?: number;
}

export interface CompanionClient {
  /** What the Computer runner can do now, or `undefined` when the companion cannot be reached. */
  status(): Promise<CompanionApiStatus | undefined>;
  /** Sends through the companion and relays its events. Always ends with `completed` or `error`. */
  execute(request: CompanionExecute, sink: EventSink, signal: AbortSignal): Promise<void>;
}

const STATUS_TIMEOUT_MS = 2_000;
const CANCEL_GRACE_MS = 3_000;

/** Talks to the companion's `/v1/api/*` routes. The extension is the only caller, so the Console never holds the token. */
export function createCompanionClient(deps: CompanionClientDeps): CompanionClient {
  const send = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const headers = (connection: CompanionConnection) => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${connection.pairingToken}`,
    'X-Bhramastra-Extension-Origin': deps.extensionOrigin(),
  });

  return {
    async status() {
      const connection = await deps.connection();
      if (!connection) return undefined;
      try {
        const response = await send(`${connection.baseUrl}/v1/api/status`, {
          headers: headers(connection), redirect: 'error', signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
        });
        if (!response.ok) return undefined;
        const parsed = companionApiStatusSchema.safeParse(await response.json());
        return parsed.success ? parsed.data : undefined;
      } catch {
        return undefined;
      }
    },

    async execute(request, sink, signal) {
      const executionId = request.execute.executionId;
      let seq = 0;
      let ended = false;
      const emit = (event: ExecutionEvent) => {
        seq = Math.max(seq, event.seq);
        if (event.type === 'completed' || event.type === 'error') ended = true;
        sink.emit(event);
      };
      // The companion or the connection to it failed: a fault of the tool, not an answer from the API.
      const toolError = () => {
        if (ended) return;
        if (seq === 0) emit({ executionId, seq: 1, type: 'accepted', data: {} });
        emit({ executionId, seq: seq + 1, type: 'error', data: { outcome: 'tool_error', traceId: executionId } });
      };

      const connection = await deps.connection();
      if (!connection) return toolError();
      const stop = new AbortController();
      const cancelOnCompanion = () => {
        void send(`${connection.baseUrl}/v1/api/cancel`, {
          method: 'POST', headers: headers(connection), redirect: 'error',
          body: JSON.stringify({ protocol: COMPANION_API_PROTOCOL, executionId }), signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
        }).catch(() => undefined);
        // The companion normally answers with `cancelled` and closes; if it does not, stop listening.
        setTimeout(() => stop.abort(), deps.cancelGraceMs ?? CANCEL_GRACE_MS);
      };
      if (signal.aborted) {
        if (seq === 0) emit({ executionId, seq: 1, type: 'accepted', data: {} });
        emit({ executionId, seq: seq + 1, type: 'error', data: { outcome: 'cancelled', sent: false } });
        return;
      }
      signal.addEventListener('abort', cancelOnCompanion, { once: true });

      try {
        const response = await send(`${connection.baseUrl}/v1/api/execute`, {
          method: 'POST', headers: headers(connection), redirect: 'error', body: JSON.stringify(request), signal: stop.signal,
        });
        if (!response.ok || !response.body) return toolError();
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffered = '';
        const take = (line: string) => {
          if (!line.trim()) return;
          let event: unknown;
          try { event = JSON.parse(line); } catch { return; }
          const parsed = executionEventSchema.safeParse(event);
          // Only events of this execution, in order, reach the Console.
          if (parsed.success && parsed.data.executionId === executionId && parsed.data.seq > seq) emit(parsed.data);
        };
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffered += chunk.value;
          let newline: number;
          while ((newline = buffered.indexOf('\n')) !== -1) {
            take(buffered.slice(0, newline));
            buffered = buffered.slice(newline + 1);
          }
        }
        take(buffered);
        if (!ended && signal.aborted) emit({ executionId, seq: seq + 1, type: 'error', data: { outcome: 'cancelled', sent: true } });
      } catch {
        if (signal.aborted && !ended) emit({ executionId, seq: seq + 1, type: 'error', data: { outcome: 'cancelled', sent: true } });
      } finally {
        signal.removeEventListener('abort', cancelOnCompanion);
      }
      // The stream ended, or broke, before the companion said how it finished (it stopped mid-send).
      toolError();
    },
  };
}
