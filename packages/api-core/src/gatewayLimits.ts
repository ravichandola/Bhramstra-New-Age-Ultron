/**
 * Request validation and rate limits for the cloud gateway (plan 09). Pure: the clock is injected and nothing here
 * touches the network. Error messages never repeat what the caller sent, because it can hold secrets.
 */
import { requestDefinitionSchema, type RequestDefinition } from '@bhramastra/api-contracts';

export const GATEWAY_LIMITS = {
  /** WB-ADM-04: above this a workspace needs proof of domain control (plan 14). */
  perHostPerSecond: 5,
  perWorkspacePerSecond: 20,
  maxBucketKeys: 10_000,
  maxTotalMs: 60_000,
  maxRedirects: 10,
  maxScopeEntries: 1_000,
  maxScopeBytes: 256 * 1024,
} as const;

export function normalizeHost(host: string): string {
  const lower = host.trim().toLowerCase();
  return lower.endsWith('.') ? lower.slice(0, -1) : lower;
}

export type TakeResult =
  | { ok: true }
  | { ok: false; scope: 'host' | 'workspace' | 'capacity'; retryAfterMs: number; message: string };

export interface TokenBucketOptions {
  now: () => number;
  perHostPerSecond?: number;
  perWorkspacePerSecond?: number;
  maxKeys?: number;
}

interface Bucket { tokens: number; updatedAt: number }

/** One bucket per workspace and host, and one per workspace, each holding one second of burst. */
export function createTokenBuckets(options: TokenBucketOptions) {
  const hostRate = options.perHostPerSecond ?? GATEWAY_LIMITS.perHostPerSecond;
  const workspaceRate = options.perWorkspacePerSecond ?? GATEWAY_LIMITS.perWorkspacePerSecond;
  const maxKeys = options.maxKeys ?? GATEWAY_LIMITS.maxBucketKeys;
  const buckets = new Map<string, { bucket: Bucket; rate: number }>();

  function refill(entry: { bucket: Bucket; rate: number }, now: number) {
    const elapsed = Math.max(0, now - entry.bucket.updatedAt);
    entry.bucket.tokens = Math.min(entry.rate, entry.bucket.tokens + (elapsed * entry.rate) / 1000);
    entry.bucket.updatedAt = now;
  }

  function prune(now: number) {
    for (const [key, entry] of buckets) {
      refill(entry, now);
      if (entry.bucket.tokens >= entry.rate) buckets.delete(key);
    }
  }

  function get(key: string, rate: number, now: number) {
    let entry = buckets.get(key);
    if (!entry) {
      entry = { bucket: { tokens: rate, updatedAt: now }, rate };
      buckets.set(key, entry);
    } else {
      refill(entry, now);
    }
    return entry;
  }

  const wait = (entry: { bucket: Bucket; rate: number }) =>
    Math.max(1, Math.ceil(((1 - entry.bucket.tokens) * 1000) / entry.rate));

  function take(workspaceId: string, host: string): TakeResult {
    const now = options.now();
    const name = normalizeHost(host);
    const hostKey = `h\u0000${workspaceId}\u0000${name}`;
    const workspaceKey = `w\u0000${workspaceId}`;
    if (buckets.size + 2 > maxKeys && (!buckets.has(hostKey) || !buckets.has(workspaceKey))) {
      prune(now);
      if (buckets.size + 2 - Number(buckets.has(hostKey)) - Number(buckets.has(workspaceKey)) > maxKeys) {
        return { ok: false, scope: 'capacity', retryAfterMs: 1000, message: 'The gateway is busy. Try again in a moment.' };
      }
    }
    const hostEntry = get(hostKey, hostRate, now);
    const workspaceEntry = get(workspaceKey, workspaceRate, now);
    if (hostEntry.bucket.tokens < 1) {
      const retryAfterMs = wait(hostEntry);
      return {
        ok: false, scope: 'host', retryAfterMs,
        message: `Too many requests to ${name}. The limit is ${hostRate} per second; try again in ${retryAfterMs} ms.`,
      };
    }
    if (workspaceEntry.bucket.tokens < 1) {
      const retryAfterMs = wait(workspaceEntry);
      return {
        ok: false, scope: 'workspace', retryAfterMs,
        message: `This workspace is sending too fast. The limit is ${workspaceRate} per second; try again in ${retryAfterMs} ms.`,
      };
    }
    hostEntry.bucket.tokens -= 1;
    workspaceEntry.bucket.tokens -= 1;
    return { ok: true };
  }

  return { take };
}

export interface GatewayRequest {
  executionId: string;
  workspaceId: string;
  definition: RequestDefinition;
  scopes?: Partial<Record<'local' | 'data' | 'environment' | 'collection' | 'workspace', Record<string, string>>>;
}

export type GatewayRequestResult =
  | { ok: true; value: GatewayRequest }
  | { ok: false; code: 'invalid_request' | 'cloud_secrets_unavailable' | 'local_files_unsupported' | 'limit_exceeded'; message: string };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPES = ['local', 'data', 'environment', 'collection', 'workspace'] as const;

const fail = (code: Extract<GatewayRequestResult, { ok: false }>['code'], message: string): GatewayRequestResult =>
  ({ ok: false, code, message });
const invalid = () => fail('invalid_request', 'The request is not valid.');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validScopes(value: unknown): GatewayRequest['scopes'] | undefined {
  if (!isRecord(value)) return undefined;
  const result: NonNullable<GatewayRequest['scopes']> = {};
  let entries = 0;
  let bytes = 0;
  for (const [scope, values] of Object.entries(value)) {
    if (!(SCOPES as readonly string[]).includes(scope) || !isRecord(values)) return undefined;
    const copy: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [key, item] of Object.entries(values)) {
      if (typeof item !== 'string') return undefined;
      entries += 1;
      bytes += key.length + item.length;
      if (entries > GATEWAY_LIMITS.maxScopeEntries || bytes > GATEWAY_LIMITS.maxScopeBytes) return undefined;
      copy[key] = item;
    }
    result[scope as (typeof SCOPES)[number]] = copy;
  }
  return result;
}

/** Validates the execute body with the shared schema, then the rules that only apply to the cloud runner. */
export function validateGatewayRequest(input: unknown): GatewayRequestResult {
  if (!isRecord(input)) return invalid();
  const allowed = new Set(['executionId', 'workspaceId', 'definition', 'scopes']);
  if (Object.keys(input).some((key) => !allowed.has(key))) return invalid();
  const { executionId, workspaceId } = input;
  if (typeof executionId !== 'string' || !ID.test(executionId)) return invalid();
  if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) return invalid();
  const parsed = requestDefinitionSchema.safeParse(input.definition);
  if (!parsed.success) return invalid();
  const definition = parsed.data;
  let scopes: GatewayRequest['scopes'];
  if (input.scopes !== undefined) {
    scopes = validScopes(input.scopes);
    if (!scopes) return invalid();
  }

  if (definition.auth.type !== 'none') return fail('cloud_secrets_unavailable', 'Cloud sends need hosted secrets.');
  const hasFile = definition.body.kind === 'binary'
    || (definition.body.kind === 'multipart' && definition.body.parts.some((part) => part.kind === 'file'));
  if (hasFile) return fail('local_files_unsupported', 'Cloud sends cannot read local files.');
  const { timeouts, followRedirects, maxRedirects } = definition.settings;
  if (timeouts.totalMs > GATEWAY_LIMITS.maxTotalMs || (followRedirects && maxRedirects > GATEWAY_LIMITS.maxRedirects)) {
    return fail('limit_exceeded', 'The timeout or redirect count is above what the cloud runner allows.');
  }
  return { ok: true, value: { executionId, workspaceId, definition, ...(scopes ? { scopes } : {}) } };
}
