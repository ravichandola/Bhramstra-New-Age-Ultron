import { z } from 'zod';
import { executionEventSchema } from './execution.ts';
import { requestDefinitionSchema } from './request.ts';

export const WORKBENCH_BRIDGE_VERSION = 1;

/** The current bridge only checks whether the extension is ready for this workspace. */
export const workbenchHelloRequestSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_HELLO'),
  version: z.int().positive(),
  userId: z.uuid(),
  workspaceId: z.uuid(),
});

export const workbenchHelloResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_HELLO_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  status: z.enum(['ready', 'sign_in_required', 'account_mismatch', 'workspace_unavailable', 'check_failed', 'incompatible']),
});

export type WorkbenchHelloRequest = z.infer<typeof workbenchHelloRequestSchema>;
export type WorkbenchHelloResponse = z.infer<typeof workbenchHelloResponseSchema>;

/** Limits for a request sent through the browser runner. The Console and the extension both apply them. */
export const BRIDGE_LIMITS = {
  urlChars: 8 * 1024,
  rows: 100,
  keyChars: 256,
  valueChars: 8 * 1024,
  variables: 100,
  variableChars: 64 * 1024,
  bodyChars: 2 * 1024 * 1024,
  connectMs: 10_000,
  headersMs: 60_000,
  totalMs: 120_000,
} as const;

const limits = BRIDGE_LIMITS;
const row = <T extends { key: string; value: string }>(field: z.ZodType<T>) => z.array(field).max(limits.rows);

/** A request definition narrowed to what the browser runner accepts over the bridge: no secrets, no files. */
export const bridgeDefinitionSchema = requestDefinitionSchema.extend({
  url: requestDefinitionSchema.shape.url.max(limits.urlChars),
  query: row(requestDefinitionSchema.shape.query.element.extend({
    key: z.string().max(limits.keyChars), value: z.string().max(limits.valueChars),
  })),
  headers: row(requestDefinitionSchema.shape.headers.element.extend({
    key: z.string().trim().min(1).max(limits.keyChars), value: z.string().max(limits.valueChars),
  }).refine((h) => !/[\r\n\0]/.test(h.value))),
  auth: z.strictObject({ type: z.literal('none') }),
  body: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('none') }),
    z.strictObject({ kind: z.literal('raw'), mime: z.string().trim().min(1).max(limits.keyChars), text: z.string().max(limits.bodyChars) }),
    z.strictObject({
      kind: z.literal('urlencoded'),
      fields: row(z.strictObject({ key: z.string().max(limits.keyChars), value: z.string().max(limits.valueChars), enabled: z.boolean() })),
    }),
  ]),
  settings: requestDefinitionSchema.shape.settings.extend({
    timeouts: z.strictObject({
      connectMs: z.int().positive().max(limits.connectMs),
      headersMs: z.int().positive().max(limits.headersMs),
      totalMs: z.int().positive().max(limits.totalMs),
    }),
  }),
});

const execution = { version: z.int().positive(), executionId: z.uuid() };
const variables = z.record(z.string().max(limits.keyChars), z.string().max(limits.variableChars))
  .refine((all) => Object.keys(all).length <= limits.variables);

export const workbenchExecuteSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_EXECUTE'),
  ...execution,
  userId: z.uuid(),
  workspaceId: z.uuid(),
  definition: bridgeDefinitionSchema,
  variables,
});

export const workbenchCancelSchema = z.strictObject({ type: z.literal('BHRAMASTRA_WORKBENCH_CANCEL'), ...execution });
export const workbenchPingSchema = z.strictObject({ type: z.literal('BHRAMASTRA_WORKBENCH_PING'), ...execution });

/** What the Console may send over an execution port. */
export const workbenchPortRequestSchema = z.discriminatedUnion('type', [
  workbenchExecuteSchema, workbenchCancelSchema, workbenchPingSchema,
]);

export const workbenchStateSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_STATE'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  executionId: z.uuid(),
  state: z.enum(['approval_required', 'approved']),
  origin: z.string().min(1),
});

export const workbenchEventSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_EVENT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  event: executionEventSchema,
});

export const workbenchRefusedSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_REFUSED'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  executionId: z.uuid(),
  reason: z.enum([
    'sign_in_required', 'account_mismatch', 'workspace_unavailable', 'check_failed', 'incompatible',
    'invalid_request', 'busy', 'approval_denied', 'approval_timeout', 'approval_busy',
  ]),
});

/** What the extension may send back over an execution port. */
export const workbenchPortReplySchema = z.discriminatedUnion('type', [
  workbenchStateSchema, workbenchEventSchema, workbenchRefusedSchema,
]);

export type BridgeDefinition = z.infer<typeof bridgeDefinitionSchema>;
export type WorkbenchExecute = z.infer<typeof workbenchExecuteSchema>;
export type WorkbenchPortRequest = z.infer<typeof workbenchPortRequestSchema>;
export type WorkbenchPortReply = z.infer<typeof workbenchPortReplySchema>;
