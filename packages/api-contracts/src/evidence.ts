import { z } from 'zod';
import { WORKBENCH_BRIDGE_VERSION } from './workbenchBridge.ts';

/** Limits shared by the Console and the extension for evidence exchanges. */
export const EVIDENCE_LIMITS = { exchanges: 200, bodyKeys: 100, keyChars: 128, urlChars: 4096 } as const;

/** What a masked query value looks like. The extension replaces every value with it. */
export const MASKED_QUERY_VALUE = '***';

/**
 * The URL of a redacted exchange: http(s), no credentials, no fragment, and every query value masked.
 * A real value (a token, an id) in the query makes the whole exchange invalid.
 */
function isMaskedUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password || url.hash) return false;
  for (const [, v] of url.searchParams) {
    if (v !== '' && v !== MASKED_QUERY_VALUE) return false;
  }
  return true;
}

/**
 * One request the browser made during a recorded step, reduced to what matching needs.
 * No bodies, no cookies, no authorization and no headers: the schema is strict, so those fields cannot be added.
 * `requestBodyKeys` are the top-level field NAMES of a JSON request body, never values.
 */
export const redactedExchangeSchema = z.strictObject({
  id: z.string().min(1).max(200),
  stepRef: z.string().min(1).max(200),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
  url: z.string().max(EVIDENCE_LIMITS.urlChars).refine(isMaskedUrl, 'Query values must be masked.'),
  status: z.int().min(0).max(599),
  contentType: z.string().max(200).optional(),
  startedAt: z.number().nonnegative(),
  durationMs: z.number().nonnegative(),
  requestBodyKeys: z.array(z.string().min(1).max(EVIDENCE_LIMITS.keyChars)).max(EVIDENCE_LIMITS.bodyKeys).optional(),
});
export type RedactedExchange = z.infer<typeof redactedExchangeSchema>;

/**
 * An operation kept from a spec. `bodyKeys` are the request body fields the spec declares, `statuses` the response
 * codes or families it declares ("201", "2xx"), and `example` the values the spec itself gives for a draft.
 */
export const specOperationSchema = z.strictObject({
  id: z.string().min(1).max(200),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
  pathTemplate: z.string().startsWith('/').max(500),
  operationId: z.string().max(200).optional(),
  summary: z.string().max(300).optional(),
  tags: z.array(z.string().max(100)).max(20).default([]),
  bodyKeys: z.array(z.string().max(EVIDENCE_LIMITS.keyChars)).max(EVIDENCE_LIMITS.bodyKeys).default([]),
  statuses: z.array(z.string().regex(/^[1-5](\d\d|xx)$/i)).max(30).default([]),
  example: z.strictObject({
    query: z.record(z.string(), z.string()).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().max(64 * 1024).optional(),
  }).optional(),
});
export type SpecOperation = z.infer<typeof specOperationSchema>;

/** Console to extension: which exchanges did the browser make during this step? An optional message of bridge protocol 1. */
export const evidenceCandidatesRequestSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_EVIDENCE_CANDIDATES'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  workspaceId: z.uuid(),
  stepRef: z.string().min(1).max(200),
});

export const evidenceCandidatesResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_EVIDENCE_CANDIDATES_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  /** needs_capture: the extension has nothing recorded for this step (capture is off or not available yet). */
  status: z.enum(['ready', 'needs_capture', 'sign_in_required', 'account_mismatch', 'workspace_unavailable', 'check_failed', 'incompatible']),
  exchanges: z.array(redactedExchangeSchema).max(EVIDENCE_LIMITS.exchanges),
});

export type EvidenceCandidatesRequest = z.infer<typeof evidenceCandidatesRequestSchema>;
export type EvidenceCandidatesResponse = z.infer<typeof evidenceCandidatesResponseSchema>;
