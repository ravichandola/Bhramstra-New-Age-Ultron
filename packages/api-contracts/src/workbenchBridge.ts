import { z } from 'zod';
import { executionEventSchema } from './execution.ts';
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

/** A request definition narrowed to what the browser runner accepts over the bridge: secret references only, no files. */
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
export type WorkbenchOAuthStatusRequest = z.infer<typeof workbenchOAuthStatusRequestSchema>;
export type WorkbenchOAuthStatusResponse = z.infer<typeof workbenchOAuthStatusResponseSchema>;
export type WorkbenchOAuthStartRequest = z.infer<typeof workbenchOAuthStartRequestSchema>;
export type WorkbenchOAuthStartResponse = z.infer<typeof workbenchOAuthStartResponseSchema>;
export type WorkbenchOAuthClearRequest = z.infer<typeof workbenchOAuthClearRequestSchema>;
export type WorkbenchOAuthClearResponse = z.infer<typeof workbenchOAuthClearResponseSchema>;
