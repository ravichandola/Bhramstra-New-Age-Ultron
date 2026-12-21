import {
  BRIDGE_LIMITS,
  capabilitiesSchema,
  executionEventSchema,
  executionResultSchema,
  httpHeaderValueSchema,
  requestDefinitionSchema,
  type Capabilities,
  type CompiledRequest,
  type ExecutionEvent,
  type ExecutionResult,
  type RequestDefinition,
  type Timeouts,
} from '@bhramastra/api-contracts';
import { materializeAuth, type SecretResolver, type TokenProvider, type TransportRequest } from './auth.ts';
import { compileRequest } from './compile.ts';
import { isSameSite, matchCookies, parseSetCookie, type StoredCookie } from './cookieJar.ts';
import { isCredentialName } from './credentialNames.ts';
import { isRedirectStatus, MAX_REDIRECT_LIMIT, resolveRedirectHop } from './redirects.ts';
import { createResponseRedactor } from './responseRedaction.ts';
import type { CompileOptions } from './variables.ts';

export type TransportResult =
  | {
    outcome: 'response'; status: number; headers: [string, string][]; body?: ReadableStream<Uint8Array>;
    /** Elapsed time from handing the request to the transport to visible response headers. */
    headerWaitMs?: number;
  }
  | Extract<ExecutionResult, { outcome: 'config_error' | 'response_unavailable' | 'transport_error' | 'timeout' | 'outcome_unknown' }>;

/** Runner-local file bytes for one multipart file part or binary body; never serialized to events or logs. */
export interface TransportAttachment {
  /** Index into `definition.body.parts` (for `ExecuteInput`) or compiled `request.body.parts` (for `Transport.send`); `0` for binary. */
  partIndex: number;
  fileName: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface Transport {
  capabilities(): Capabilities;
  /** Sends one HTTP hop. Call onSent once bytes may have left the runner. */
  send(request: TransportRequest, options: {
    signal: AbortSignal;
    deadlines: Timeouts;
    onSent: () => void;
    attachments?: readonly TransportAttachment[];
  }): Promise<TransportResult>;
}

export interface CookieStore {
  read(url: URL): Promise<readonly StoredCookie[]>;
  apply(url: URL, setCookieHeaders: readonly string[]): Promise<void>;
}

export interface RunnerOptions {
  transport: Transport;
  secrets: SecretResolver;
  /** Gives OAuth 2.0 requests their access token. Without it an OAuth 2.0 request is refused, never sent without one. */
  tokens?: TokenProvider;
  /** Optional runner-local cookie jar (enabled only when transport can send Cookie headers). */
  cookies?: CookieStore;
  checkDestination(url: string, signal: AbortSignal): Promise<boolean>;
  previewBytes?: number;
}

export interface ExecuteInput {
  executionId: string;
  definition: unknown;
  compileOptions?: CompileOptions;
  attachments?: readonly TransportAttachment[];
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

/** Remaps original definition part indices to compiled part indices and enforces attachment presence and size cap. */
function prepareAttachments(
  definition: RequestDefinition,
  compiledBody: CompiledRequest['body'],
  provided: readonly TransportAttachment[] = [],
): { ok: true; attachments?: TransportAttachment[] } | { ok: false; error: { code: string; name?: string } } {
  if (!compiledBody || (compiledBody.kind !== 'multipart' && compiledBody.kind !== 'binary')) {
    return { ok: true };
  }
  const method = definition.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return { ok: false, error: { code: 'invalid_body' } };
  }
  const byIndex = new Map<number, TransportAttachment>();
  let totalBytes = 0;
  for (const attachment of provided) {
    if (byIndex.has(attachment.partIndex)) return { ok: false, error: { code: 'invalid_body' } };
    if (compiledBody.kind === 'binary') {
      if (attachment.partIndex !== 0) return { ok: false, error: { code: 'invalid_body' } };
    } else if (definition.body.kind === 'multipart') {
      const target = definition.body.parts[attachment.partIndex];
      if (!target || target.kind !== 'file' || !target.enabled) {
        return { ok: false, error: { code: 'invalid_body' } };
      }
    }
    totalBytes += attachment.bytes.byteLength;
    byIndex.set(attachment.partIndex, attachment);
  }
  if (totalBytes > BRIDGE_LIMITS.attachmentBytes) {
    return { ok: false, error: { code: 'body_too_large' } };
  }
  if (compiledBody.kind === 'binary') {
    const file = byIndex.get(0);
    if (!file) return { ok: false, error: { code: 'missing_file', name: compiledBody.fileRef } };
    return { ok: true, attachments: [{ ...file, partIndex: 0 }] };
  }
  if (definition.body.kind !== 'multipart') return { ok: false, error: { code: 'invalid_body' } };
  const remapped: TransportAttachment[] = [];
  let compiledIdx = 0;
  for (let originalIdx = 0; originalIdx < definition.body.parts.length; originalIdx++) {
    const rawPart = definition.body.parts[originalIdx]!;
    if (!rawPart.enabled) continue;
    const compiledPart = compiledBody.parts[compiledIdx];
    if (compiledPart?.kind === 'file') {
      const file = byIndex.get(originalIdx);
      if (!file) return { ok: false, error: { code: 'missing_file', name: compiledPart.key } };
      remapped.push({ ...file, partIndex: compiledIdx });
    }
    compiledIdx++;
  }
  return { ok: true, attachments: remapped };
}

function redactRedirectUrl(url: string, redactor: ReturnType<typeof createResponseRedactor>): string {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (isCredentialName(key)) parsed.searchParams.set(key, '[redacted]');
    }
    return redactor.text(parsed.href, false);
  } catch {
    return redactor.text(url, false);
  }
}

function discardBody(body?: ReadableStream<Uint8Array>) {
  void body?.cancel().catch(() => undefined);
}

/** Executes one manually authored request using injected runner-local ports. */
export function createRunner(options: RunnerOptions) {
  const { transport, secrets, checkDestination, tokens, cookies } = options;
  const limit = options.previewBytes === undefined || !Number.isFinite(options.previewBytes)
    ? maxPreviewBytes
    : Math.max(0, Math.min(Math.floor(options.previewBytes), maxPreviewBytes));
  const capabilities = (): Capabilities => capabilitiesSchema.parse({
    ...transport.capabilities(),
    cookieJar: Boolean(cookies && (transport.capabilities().cookieJar || transport.capabilities().forbiddenHeaders)),
  });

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
    const parsedDef = requestDefinitionSchema.safeParse(input.definition);
    const preparedAttachments = parsedDef.success
      ? prepareAttachments(parsedDef.data, request.body, input.attachments)
      : { ok: false as const, error: { code: 'invalid_definition' } };
    if (!preparedAttachments.ok) {
      return finish(configError(preparedAttachments.error.code, preparedAttachments.error.name));
    }
    const prepared = preparedAttachments.attachments;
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

      // An OAuth 2.0 request that gets a 401 with a cached token is sent once more with a new token (hop 0 only).
      // Transports with `redirectHops: true` follow 3xx hops up to `maxRedirects` with per-hop destination approval.
      const caps = capabilities();
      const canFollow = caps.redirectHops && request.settings.followRedirects;
      const maxHops = Math.min(Math.max(request.settings.maxRedirects, 0), MAX_REDIRECT_LIMIT);
      let hop = 0;
      let site: 'same-site' | 'cross-site' = 'same-site';
      let renew = false;
      let tokenFresh: boolean | undefined;
      let currentRequest: TransportRequest | undefined;
      let response: TransportResult;
      let redactionInput: Pick<TransportRequest, 'url' | 'headers'>;
      for (;;) {
        if (!currentRequest) {
          const auth = await materializeAuth(request, resolver, effectiveSignal, { tokens, renew });
          if (hasStopped()) return cancelled(sent);
          if (!auth.ok) {
            const error = auth.error;
            return configError(error.code, 'name' in error ? error.name : undefined);
          }
          tokenFresh = auth.token?.fresh;
          if (auth.token) resolvedSecrets.push(...auth.token.redact.filter(Boolean));
          currentRequest = auth.request;
        }

        const hopRequest: TransportRequest = {
          ...currentRequest,
          headers: currentRequest.headers.map(([name, value]) => [name, value]),
        };
        const hopUrl = new URL(hopRequest.url);
        let jarCookieSent = false;
        // Check transport header restrictions before injecting runner-managed Cookie headers.
        const unsupported = rejectedCapability(hopRequest, caps);
        if (unsupported) return configError(unsupported);
        if (cookies && caps.cookieJar && !hopRequest.headers.some(([name]) => name.toLowerCase() === 'cookie')) {
          const stored = await cookies.read(hopUrl);
          if (hasStopped()) return cancelled(sent);
          const matched = matchCookies(stored, hopUrl, undefined, { site });
          if (matched.length > 0) {
            const serialized = matched.map((c) => `${c.name}=${c.value}`).join('; ');
            if (httpHeaderValueSchema.safeParse(serialized).success) {
              hopRequest.headers.push(['Cookie', serialized]);
              jarCookieSent = true;
              for (const c of matched) if (c.value) resolvedSecrets.push(c.value);
            }
          }
        }

        redactionInput = {
          url: hopRequest.url,
          headers: hopRequest.headers.map(([name, value]) => [name, value]),
        };
        if (hasStopped()) return cancelled(sent);
        response = await transport.send(hopRequest, {
          signal: effectiveSignal, deadlines: request.settings.timeouts,
          onSent: () => { if (!effectiveSignal.aborted) sent = true; },
          ...(hopRequest.body && prepared ? { attachments: prepared } : {}),
        });
        if (hasStopped()) {
          if (response.outcome === 'response') discardBody(response.body);
          return cancelled(sent);
        }
        if (response.outcome === 'response' && cookies && caps.cookieJar) {
          const setCookies = response.headers.filter(([name]) => name.toLowerCase() === 'set-cookie').map(([, v]) => v);
          if (setCookies.length > 0) {
            for (const header of setCookies) {
              const parsed = parseSetCookie(header, hopUrl);
              if (parsed?.value) resolvedSecrets.push(parsed.value);
            }
            await cookies.apply(hopUrl, setCookies);
            if (hasStopped()) {
              discardBody(response.body);
              return cancelled(sent);
            }
          }
        }
        const retryOAuth = hop === 0 && !renew && tokens !== undefined && request.auth.type === 'oauth2'
          && tokenFresh === false && response.outcome === 'response' && response.status === 401 && canSendAgain(request.body);
        if (retryOAuth) {
          if (response.outcome === 'response') discardBody(response.body);
          currentRequest = undefined;
          renew = true;
          emit({ type: 'warning', data: { code: 'token_renewed' } });
          continue;
        }
        if (canFollow && response.outcome === 'response' && isRedirectStatus(response.status)) {
          discardBody(response.body);
          if (hop >= maxHops) return configError('too_many_redirects');
          const step = resolveRedirectHop(currentRequest, response.status, response.headers);
          if (!step.ok) return configError(step.code);
          const hopApproved = await checkDestination(step.url, effectiveSignal);
          if (hasStopped()) return cancelled(sent);
          if (hopApproved !== true) return configError('redirect_not_approved');
          const droppedHeaders = step.crossOrigin && jarCookieSent
            && !step.droppedHeaders.some((name) => name.toLowerCase() === 'cookie')
            ? [...step.droppedHeaders, 'Cookie']
            : step.droppedHeaders;
          const hopRedactor = createResponseRedactor(redactionInput, resolvedSecrets, response.headers);
          emit({
            type: 'redirect',
            data: {
              status: step.status,
              url: redactRedirectUrl(step.url, hopRedactor),
              hop: ++hop,
              methodAfter: step.methodAfter,
              droppedHeaders,
            },
          });
          if (!isSameSite(hopUrl, new URL(step.url))) site = 'cross-site';
          currentRequest = step.nextRequest;
          continue;
        }
        break;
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
