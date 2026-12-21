import { z } from 'zod';
import { capabilitiesSchema } from './execution.ts';
import { workbenchExecuteSchema } from './workbenchBridge.ts';

/** Version of the `/v1/api/*` routes of the companion. A new field is added; an old one never changes meaning. */
export const COMPANION_API_PROTOCOL = 1;

/**
 * Body of `POST /v1/api/execute`. The extension builds it from a Console request it has already checked, so the
 * Console cannot pick `approvedOrigins` or `environmentId`. The response is NDJSON: one `ExecutionEvent` per line.
 */
export const companionExecuteSchema = z.strictObject({
  protocol: z.literal(COMPANION_API_PROTOCOL),
  /** Scopes the cookie jar: one jar per environment. */
  environmentId: z.string().min(1).max(128),
  /** Canonical origins the person approved in the extension for this send. The companion refuses any other, redirects included. */
  approvedOrigins: z.array(z.string().min(1).max(2048)).min(1).max(32),
  execute: workbenchExecuteSchema,
});

export const companionCancelSchema = z.strictObject({
  protocol: z.literal(COMPANION_API_PROTOCOL),
  executionId: z.uuid(),
});

/** `GET /v1/api/status`: what the Computer runner can do, and whether secrets can be read. */
export const companionApiStatusSchema = z.strictObject({
  protocol: z.literal(COMPANION_API_PROTOCOL),
  capabilities: capabilitiesSchema,
  keyring: z.enum(['available', 'unavailable']),
});

export type CompanionExecute = z.infer<typeof companionExecuteSchema>;
export type CompanionCancel = z.infer<typeof companionCancelSchema>;
export type CompanionApiStatus = z.infer<typeof companionApiStatusSchema>;
