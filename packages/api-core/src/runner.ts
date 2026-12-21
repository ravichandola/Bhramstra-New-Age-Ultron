import {
  capabilitiesSchema,
  executionEventSchema,
  executionResultSchema,
  type Capabilities,
  type ExecutionEvent,
  type ExecutionResult,
  type Timeouts,
} from '@bhramastra/api-contracts';
import { materializeAuth, type SecretResolver, type TokenProvider, type TransportRequest } from './auth.ts';
import { compileRequest } from './compile.ts';
import { createResponseRedactor } from './responseRedaction.ts';
import type { CompileOptions } from './variables.ts';

export type TransportResult =
  | {
    outcome: 'response'; status: number; headers: [string, string][]; body?: ReadableStream<Uint8Array>;
    /** Elapsed time from handing the request to the transport to visible response headers. */
    headerWaitMs?: number;
  }
  | Extract<ExecutionResult, { outcome: 'config_error' | 'response_unavailable' | 'transport_error' | 'timeout' | 'outcome_unknown' }>;

export interface Transport {
  capabilities(): Capabilities;
  /** Sends one HTTP hop. Call onSent once bytes may have left the runner. */
  send(request: TransportRequest, options: {
    signal: AbortSignal;
    deadlines: Timeouts;
    onSent: () => void;
  }): Promise<TransportResult>;
}

export interface RunnerOptions {
  transport: Transport;
  secrets: SecretResolver;
  /** Gives OAuth 2.0 requests their access token. Without it an OAuth 2.0 request is refused, never sent without one. */
  tokens?: TokenProvider;
  checkDestination(url: string, signal: AbortSignal): Promise<boolean>;
  previewBytes?: number;
}

export interface ExecuteInput {
  executionId: string;
  definition: unknown;
  compileOptions?: CompileOptions;
}

export interface EventSink {
  emit(event: ExecutionEvent): void;
}

type EventPayload = {
  [Type in ExecutionEvent['type']]: Omit<Extract<ExecutionEvent, { type: Type }>, 'executionId' | 'seq'>
}[ExecutionEvent['type']];

const maxPreviewBytes = 2 * 1024 * 1024;
const maxTimerDelay = 2_147_483_647;
const forbiddenBrowserHeaders = new Set([
  'accept-charset', 'accept-encoding', 'access-control-request-headers', 'access-control-request-method',
  'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive', 'origin',
  'permissions-policy', 'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via',
  'x-http-method', 'x-http-method-override', 'x-method-override',
]);

const configError = (code: string, name?: string): ExecutionResult =>
  name === undefined ? { outcome: 'config_error', code } : { outcome: 'config_error', code, name };
const cancelled = (sent: boolean): ExecutionResult => ({ outcome: 'cancelled', sent });

function rejectedCapability(request: TransportRequest, capabilities: Capabilities): string | undefined {
  if (!capabilities.forbiddenHeaders) {
    for (const [header] of request.headers) {
      const name = header.toLowerCase();
      if (forbiddenBrowserHeaders.has(name) || name.startsWith('proxy-') || name.startsWith('sec-')) {
        return 'unsupported_header';
      }
    }
  }
  if (request.body?.kind === 'raw' || request.body?.kind === 'urlencoded') {
    if (new TextEncoder().encode(request.body.text).length > capabilities.maxBodyBytes) return 'request_body_too_large';
  }
}

function deadline(totalMs: number, expired: () => void): () => void {
  let remaining = totalMs;
  let timer: ReturnType<typeof setTimeout>;
  function arm() {
    const delay = Math.min(remaining, maxTimerDelay);
    remaining -= delay;
    timer = setTimeout(remaining > 0 ? arm : expired, delay);
  }
  arm();
  return () => clearTimeout(timer);
}

async function collectPreview(body: ReadableStream<Uint8Array>, limit: number, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remaining = limit;
  let text = '';
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) return { text: text + decoder.decode(), truncated: false };
      const take = Math.min(chunk.value.byteLength, remaining);
      text += decoder.decode(chunk.value.subarray(0, take), { stream: true });
      remaining -= take;
      if (take < chunk.value.byteLength) {
        cancel();
        return { text, truncated: true };
      }
    }
    return { text: '', truncated: false };
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

function limitRedactedPreview(text: string, limit: number) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength <= limit) return { text, truncated: false };
  return { text: new TextDecoder().decode(bytes.subarray(0, limit), { stream: true }), truncated: true };
}

/** A text or form body can be sent a second time; a file or multipart body might not be repeatable. */
function canSendAgain(body: TransportRequest['body']): boolean {
  return body === undefined || body.kind === 'raw' || body.kind === 'urlencoded';
}

function discardBody(body?: ReadableStream<Uint8Array>) {
  void body?.cancel().catch(() => undefined);
}

/** Executes one manually authored request using injected runner-local ports. */
export function createRunner(options: RunnerOptions) {
  const { transport, secrets, checkDestination, tokens } = options;
  const limit = options.previewBytes === undefined || !Number.isFinite(options.previewBytes)
    ? maxPreviewBytes
    : Math.max(0, Math.min(Math.floor(options.previewBytes), maxPreviewBytes));
  const capabilities = (): Capabilities => capabilitiesSchema.parse({ ...transport.capabilities(), redirectHops: false });

  async function execute(input: ExecuteInput, sink: EventSink, signal: AbortSignal): Promise<ExecutionResult> {
    const { executionId } = input;
    let seq = 0;
    const emit = (event: EventPayload) =>
      sink.emit(executionEventSchema.parse({ ...event, executionId, seq: ++seq }));
    const finish = (result: ExecutionResult): ExecutionResult => {
      if (result.outcome === 'response') emit({ type: 'completed', data: result });
      else emit({ type: 'error', data: result });
      return result;
    };

    emit({ type: 'accepted', data: {} });
    if (signal.aborted) return finish(cancelled(false));
    const compiled = compileRequest(input.definition, input.compileOptions);
    if (!compiled.ok) {
      const error = compiled.error;
      return finish(configError(error.code, 'name' in error ? error.name : undefined));
    }
    for (const warning of compiled.warnings) {
      if (signal.aborted) return finish(cancelled(false));
      emit({ type: 'warning', data: warning });
    }
    if (signal.aborted) return finish(cancelled(false));

    const request = compiled.request;
    const controller = new AbortController();
    const effectiveSignal = controller.signal;
    const expiresAt = performance.now() + request.settings.timeouts.totalMs;
    let sent = false;
    let settleAbort: (result: ExecutionResult) => void = () => {};
    const aborted = new Promise<ExecutionResult>((resolve) => { settleAbort = resolve; });
    function abort(result: ExecutionResult) {
      if (effectiveSignal.aborted) return;
      settleAbort(result);
      controller.abort();
    }
    const cancel = () => abort(cancelled(sent));
    const expire = () => abort({ outcome: 'timeout', deadline: 'total' });
    function hasStopped() {
      if (!effectiveSignal.aborted && performance.now() >= expiresAt) expire();
      return effectiveSignal.aborted;
    }
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    const stopDeadline = deadline(request.settings.timeouts.totalMs, expire);

    async function run(): Promise<ExecutionResult> {
      if (hasStopped()) return cancelled(sent);
      const approved = await checkDestination(request.url, effectiveSignal);
      if (hasStopped()) return cancelled(sent);
      if (approved !== true) return configError('destination_denied');

      const resolvedSecrets: string[] = [];
      const resolver: SecretResolver = {
        async resolve(ref, currentSignal) {
          const value = await secrets.resolve(ref, currentSignal);
          if (!currentSignal.aborted && value) resolvedSecrets.push(value);
          return value;
        },
      };

      // An OAuth 2.0 request that gets a 401 with a cached token is sent once more with a new token.
      let renew = false;
      let response: TransportResult;
      let redactionInput: Pick<TransportRequest, 'url' | 'headers'>;
      for (;;) {
        const auth = await materializeAuth(request, resolver, effectiveSignal, { tokens, renew });
        if (hasStopped()) return cancelled(sent);
        if (!auth.ok) {
          const error = auth.error;
          return configError(error.code, 'name' in error ? error.name : undefined);
        }
        if (auth.token) resolvedSecrets.push(...auth.token.redact.filter(Boolean));

        const unsupported = rejectedCapability(auth.request, capabilities());
        if (unsupported) return configError(unsupported);
        redactionInput = {
          url: auth.request.url,
          headers: auth.request.headers.map(([name, value]) => [name, value]),
        };
        if (hasStopped()) return cancelled(sent);
        response = await transport.send(auth.request, {
          signal: effectiveSignal, deadlines: request.settings.timeouts,
          onSent: () => { if (!effectiveSignal.aborted) sent = true; },
        });
        if (hasStopped()) {
          if (response.outcome === 'response') discardBody(response.body);
          return cancelled(sent);
        }
        const retry = !renew && tokens !== undefined && request.auth.type === 'oauth2' && auth.token?.fresh === false
          && response.outcome === 'response' && response.status === 401 && canSendAgain(request.body);
        if (!retry) break;
        if (response.outcome === 'response') discardBody(response.body);
        renew = true;
        emit({ type: 'warning', data: { code: 'token_renewed' } });
      }
      if (response.outcome !== 'response') return executionResultSchema.parse(response);

      const status = response.status;
      if (!Number.isInteger(status) || status < 100 || status > 599) {
        discardBody(response.body);
        return { outcome: 'tool_error', traceId: executionId };
      }
      let redactor: ReturnType<typeof createResponseRedactor>;
      try {
        redactor = createResponseRedactor(redactionInput, resolvedSecrets, response.headers);
        const headers = redactor.headers(response.headers);
        if (hasStopped()) {
          discardBody(response.body);
          return cancelled(sent);
        }
        emit({ type: 'headers', data: { status, headers } });
        const { headerWaitMs } = response;
        if (headerWaitMs !== undefined && Number.isFinite(headerWaitMs) && headerWaitMs >= 0 && !hasStopped()) {
          emit({ type: 'timing', data: { phase: 'wait', state: 'measured', ms: headerWaitMs } });
        }
      } catch (error) {
        discardBody(response.body);
        throw error;
      }
      if (!response.body) return { outcome: 'response', status, truncated: false };
      if (hasStopped()) {
        discardBody(response.body);
        return cancelled(sent);
      }

      let preview;
      try {
        preview = await collectPreview(response.body, limit, effectiveSignal);
      } catch {
        return { outcome: 'transport_error', phase: 'transfer' };
      }
      if (hasStopped()) return cancelled(sent);
      const safe = limitRedactedPreview(redactor.text(preview.text, preview.truncated), limit);
      if (hasStopped()) return cancelled(sent);
      if (safe.text) emit({ type: 'preview_chunk', data: { text: safe.text } });
      return { outcome: 'response', status, truncated: preview.truncated || safe.truncated };
    }

    try {
      const work = run().catch((): ExecutionResult => ({ outcome: 'tool_error', traceId: executionId }));
      const result = await Promise.race([aborted, work]);
      return finish(hasStopped() ? await aborted : result);
    } finally {
      stopDeadline();
      signal.removeEventListener('abort', cancel);
    }
  }

  return { capabilities, execute };
}
