import { z } from 'zod';
import { allowedHostPatternSchema } from './allowedHosts.ts';
import { capabilitiesSchema, executionEventSchema } from './execution.ts';
import { oauth2ValuesSchema } from './oauth2.ts';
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
  attachmentBytes: 25 * 1024 * 1024,
  attachmentMaxBase64Chars: Math.ceil((25 * 1024 * 1024) / 3) * 4,
  connectMs: 10_000,
  headersMs: 60_000,
  totalMs: 120_000,
} as const;

const limits = BRIDGE_LIMITS;

/**
 * The name a secret is saved under. Lower-case and short on purpose: a pasted token (mixed case, long) fails the
 * pattern instead of being saved as a "name". The database repeats this pattern.
 */
export const SECRET_NAME_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
export const secretNameSchema = z.string().regex(SECRET_NAME_PATTERN);
const secretSlot = z.strictObject({ secret: secretNameSchema });

/** Authentication over the bridge: a reference to a secret the extension holds, never a value. */
export const bridgeAuthSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('none') }),
  z.strictObject({ type: z.literal('bearer'), values: z.strictObject({ token: secretSlot }) }),
  z.strictObject({
    type: z.literal('api_key'),
    values: z.strictObject({
      location: z.enum(['header', 'query']),
      name: z.string().trim().min(1).max(limits.keyChars),
      value: secretSlot,
    }),
  }),
  z.strictObject({
    type: z.literal('basic'),
    values: z.strictObject({ username: z.string().max(limits.keyChars), password: secretSlot }),
  }),
  z.strictObject({ type: z.literal('oauth2'), values: oauth2ValuesSchema(secretSlot) }),
]);
export type BridgeAuth = z.infer<typeof bridgeAuthSchema>;

const accessStatus = workbenchHelloResponseSchema.shape.status;
const canonicalOrigin = z.string().max(256).refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
});

/** Which of these secrets are set on this computer for this address. Names only, never values. */
export const workbenchSecretStatusRequestSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_SECRET_STATUS'),
  version: z.int().positive(),
  userId: z.uuid(),
  workspaceId: z.uuid(),
  origin: canonicalOrigin,
  names: z.array(secretNameSchema).min(1).max(10),
});
export const workbenchSecretStatusResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_SECRET_STATUS_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  status: accessStatus,
  set: z.array(secretNameSchema).max(10),
});

/** Opens the extension window where the person types the value. The value never passes through the page. */
export const workbenchSecretSetupRequestSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_SECRET_SETUP'),
  version: z.int().positive(),
  userId: z.uuid(),
  workspaceId: z.uuid(),
  origin: canonicalOrigin,
  name: secretNameSchema,
});
export const workbenchSecretSetupResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_SECRET_SETUP_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  status: z.union([accessStatus, z.enum(['opened', 'busy'])]),
});

const oauthRequest = {
  version: z.int().positive(),
  userId: z.uuid(),
  workspaceId: z.uuid(),
  /** The API the token is for (the request's origin). The token endpoint is in `oauth.tokenUrl`. */
  origin: canonicalOrigin,
  /** The compiled settings. Nothing here is secret: the client secret is a name. */
  oauth: oauth2ValuesSchema(secretSlot),
};

/** Where the token for these settings stands on this computer. No token ever crosses the bridge. */
export const workbenchOAuthStatusRequestSchema = z.strictObject({ type: z.literal('BHRAMASTRA_WORKBENCH_OAUTH_STATUS'), ...oauthRequest });
export const workbenchOAuthStatusResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_OAUTH_STATUS_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  status: z.union([accessStatus, z.literal('invalid_settings')]),
  /** `refreshable`: expired, but a refresh token can get a new one on Send. */
  token: z.enum(['none', 'valid', 'expired', 'refreshable']),
  /** Milliseconds since the epoch, or null when the provider gave no lifetime. */
  expiresAt: z.number().nullable(),
  scope: z.string().max(1024).optional(),
  /** The address to add to the OAuth client, for authorization code. */
  redirectUri: z.string().max(512).optional(),
});

/**
 * Get a token. Client credentials fetch it now (`ready`); authorization code opens the extension's sign-in window
 * (`opened`). The reply holds a status, and a secret's name or an RFC 6749 error name, never a value.
 */
export const workbenchOAuthStartRequestSchema = z.strictObject({ type: z.literal('BHRAMASTRA_WORKBENCH_OAUTH_START'), ...oauthRequest });
export const workbenchOAuthStartResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_OAUTH_START_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  status: z.union([accessStatus, z.enum([
    'opened', 'busy', 'invalid_settings', 'missing_secret', 'oauth_not_approved', 'oauth_token_failed', 'oauth_token_unreachable',
  ])]),
  name: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional(),
});

/** Forget the token for these settings on this computer. */
export const workbenchOAuthClearRequestSchema = z.strictObject({ type: z.literal('BHRAMASTRA_WORKBENCH_OAUTH_CLEAR'), ...oauthRequest });
export const workbenchOAuthClearResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_OAUTH_CLEAR_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  status: z.union([accessStatus, z.literal('invalid_settings')]),
});

export type WorkbenchSecretStatusRequest = z.infer<typeof workbenchSecretStatusRequestSchema>;
export type WorkbenchSecretStatusResponse = z.infer<typeof workbenchSecretStatusResponseSchema>;
export type WorkbenchSecretSetupRequest = z.infer<typeof workbenchSecretSetupRequestSchema>;
export type WorkbenchSecretSetupResponse = z.infer<typeof workbenchSecretSetupResponseSchema>;
const row = <T extends { key: string; value: string }>(field: z.ZodType<T>) => z.array(field).max(limits.rows);
const mimeHeader = z.string().trim().min(1).max(limits.keyChars).refine((v) => /^[\t\x20-\x7e\x80-\xff]*$/.test(v));
const partKey = z.string().trim().min(1).max(limits.keyChars).refine((v) => !/[\r\n\0]/.test(v));

/** Exact decoded byte count for a validated RFC 4648 base64 string (padding required). */
export function base64ByteLength(value: string): number {
  if (value.length === 0) return 0;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

const bridgeMultipartPartSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('text'),
    key: z.string().max(limits.keyChars),
    value: z.string().max(limits.valueChars),
    enabled: z.boolean(),
    contentType: mimeHeader.optional(),
  }),
  z.strictObject({
    kind: z.literal('file'),
    key: partKey,
    fileRef: partKey,
    enabled: z.boolean(),
    contentType: mimeHeader.optional(),
  }),
]);

/** A request definition narrowed to what the browser runner accepts over the bridge: secret references and file metadata only (no bytes). */
export const bridgeDefinitionSchema = requestDefinitionSchema.extend({
  url: requestDefinitionSchema.shape.url.max(limits.urlChars),
  query: row(requestDefinitionSchema.shape.query.element.extend({
    key: z.string().max(limits.keyChars), value: z.string().max(limits.valueChars),
  })),
  headers: row(requestDefinitionSchema.shape.headers.element.extend({
    key: z.string().trim().min(1).max(limits.keyChars), value: z.string().max(limits.valueChars),
  }).refine((h) => !/[\r\n\0]/.test(h.value))),
  auth: bridgeAuthSchema,
  body: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('none') }),
    z.strictObject({ kind: z.literal('raw'), mime: mimeHeader, text: z.string().max(limits.bodyChars) }),
    z.strictObject({
      kind: z.literal('urlencoded'),
      fields: row(z.strictObject({ key: z.string().max(limits.keyChars), value: z.string().max(limits.valueChars), enabled: z.boolean() })),
    }),
    z.strictObject({ kind: z.literal('multipart'), parts: z.array(bridgeMultipartPartSchema).max(limits.rows) }),
    z.strictObject({ kind: z.literal('binary'), fileRef: partKey, contentType: mimeHeader.optional() }),
  ]),
  settings: requestDefinitionSchema.shape.settings.extend({
    timeouts: z.strictObject({
      connectMs: z.int().positive().max(limits.connectMs),
      headersMs: z.int().positive().max(limits.headersMs),
      totalMs: z.int().positive().max(limits.totalMs),
    }),
  }),
});

/** File bytes carried over the JSON execute port for one send only; never stored in saved requests or history. */
export const workbenchAttachmentSchema = z.strictObject({
  /** Index into `definition.body.parts` for multipart, or `0` for binary. */
  partIndex: z.int().nonnegative().max(limits.rows - 1),
  fileName: partKey,
  contentType: mimeHeader,
  size: z.int().nonnegative().max(limits.attachmentBytes),
  dataBase64: z.string().max(limits.attachmentMaxBase64Chars).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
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
  attachments: z.array(workbenchAttachmentSchema).max(limits.rows).optional(),
  /** Optional admin-set host allowlist from the active shared environment (narrows, never widens destination approval). */
  allowedHosts: z.array(allowedHostPatternSchema).max(limits.rows).optional(),
  /** Which runner sends. Absent means the browser runner, as before. The extension still asks the person to approve the destination. */
  runner: z.enum(['browser', 'companion']).optional(),
  /** Scopes the Computer runner's cookie jar. Absent means one shared jar. */
  environmentId: z.string().min(1).max(128).optional(),
}).superRefine((msg, ctx) => {
  const { attachments, definition } = msg;
  if (!attachments || attachments.length === 0) return;
  const seen = new Set<number>();
  let total = 0;
  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i]!;
    if (seen.has(att.partIndex)) {
      ctx.addIssue({ code: 'custom', path: ['attachments', i, 'partIndex'], message: 'Duplicate attachment part index.' });
    }
    seen.add(att.partIndex);
    if (base64ByteLength(att.dataBase64) !== att.size) {
      ctx.addIssue({ code: 'custom', path: ['attachments', i, 'size'], message: 'Attachment size does not match encoded bytes.' });
    }
    total += att.size;
    if (definition.body.kind === 'binary') {
      if (att.partIndex !== 0) {
        ctx.addIssue({ code: 'custom', path: ['attachments', i, 'partIndex'], message: 'Binary attachment must use part index 0.' });
      }
    } else if (definition.body.kind === 'multipart') {
      const target = definition.body.parts[att.partIndex];
      if (!target || target.kind !== 'file' || !target.enabled) {
        ctx.addIssue({ code: 'custom', path: ['attachments', i, 'partIndex'], message: 'Attachment must match an enabled file part.' });
      }
    } else {
      ctx.addIssue({ code: 'custom', path: ['attachments', i], message: 'Attachments require a multipart or binary body.' });
    }
  }
  if (total > limits.attachmentBytes) {
    ctx.addIssue({ code: 'custom', path: ['attachments'], message: 'Attachments exceed the 25 MB limit.' });
  }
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
export type WorkbenchAttachment = z.infer<typeof workbenchAttachmentSchema>;
export type WorkbenchExecute = z.infer<typeof workbenchExecuteSchema>;
export type WorkbenchPortRequest = z.infer<typeof workbenchPortRequestSchema>;
export type WorkbenchPortReply = z.infer<typeof workbenchPortReplySchema>;
export type WorkbenchOAuthStatusRequest = z.infer<typeof workbenchOAuthStatusRequestSchema>;
export type WorkbenchOAuthStatusResponse = z.infer<typeof workbenchOAuthStatusResponseSchema>;
export type WorkbenchOAuthStartRequest = z.infer<typeof workbenchOAuthStartRequestSchema>;
export type WorkbenchOAuthStartResponse = z.infer<typeof workbenchOAuthStartResponseSchema>;
export type WorkbenchOAuthClearRequest = z.infer<typeof workbenchOAuthClearRequestSchema>;
export type WorkbenchOAuthClearResponse = z.infer<typeof workbenchOAuthClearResponseSchema>;

/** Asks the extension which runners can send now, for the runner picker. Carries no account data. */
export const workbenchRunnersRequestSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_RUNNERS'),
  version: z.int().positive(),
});

export const workbenchRunnerStateSchema = z.strictObject({
  runner: z.enum(['browser', 'companion']),
  state: z.enum(['ready', 'unavailable']),
  /** What this runner can do; absent while it is unavailable. */
  capabilities: capabilitiesSchema.optional(),
  /** Whether the Computer runner can read secrets from the operating system's keyring. */
  keyring: z.enum(['available', 'unavailable']).optional(),
});

export const workbenchRunnersResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_RUNNERS_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  runners: z.array(workbenchRunnerStateSchema).max(4),
});

export type WorkbenchRunnersRequest = z.infer<typeof workbenchRunnersRequestSchema>;
export type WorkbenchRunnerState = z.infer<typeof workbenchRunnerStateSchema>;
export type WorkbenchRunnersResponse = z.infer<typeof workbenchRunnersResponseSchema>;
