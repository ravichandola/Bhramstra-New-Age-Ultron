import { z } from 'zod';

export const capabilitiesSchema = z.strictObject({
  runner: z.enum(['browser', 'companion', 'cloud', 'cli']),
  protocol: z.int().positive(),
  forbiddenHeaders: z.boolean(),
  redirectHops: z.boolean(),
  cookieJar: z.boolean(),
  phaseTiming: z.boolean(),
  http2: z.boolean(),
  maxBodyBytes: z.int().nonnegative(),
  privateNetwork: z.boolean(),
  cookieHeader: z.boolean().default(false),
  rawCapture: z.boolean().default(false),
  concurrentSends: z.boolean().default(false),
});

const status = z.int().min(100).max(599);
const redirectStatus = z.union([
  z.literal(301), z.literal(302), z.literal(303), z.literal(307), z.literal(308),
]);
const phase = z.enum(['wait', 'dns', 'tcp', 'tls', 'ttfb', 'transfer']);
const deadline = z.enum(['connect', 'headers', 'total']);

const timing = z.discriminatedUnion('state', [
  z.strictObject({ phase, state: z.literal('measured'), ms: z.number().nonnegative() }),
  z.strictObject({ phase, state: z.literal('reused') }),
  z.strictObject({ phase, state: z.literal('unavailable') }),
]);

const response = z.strictObject({
  outcome: z.literal('response'),
  status,
  truncated: z.boolean(),
});

const failure = z.discriminatedUnion('outcome', [
  z.strictObject({ outcome: z.literal('config_error'), code: z.string().min(1), name: z.string().min(1).optional() }),
  z.strictObject({ outcome: z.literal('response_unavailable'), reason: z.enum(['opaque_redirect', 'opaque_response']) }),
  z.strictObject({ outcome: z.literal('transport_error'), phase }),
  z.strictObject({ outcome: z.literal('timeout'), deadline }),
  z.strictObject({ outcome: z.literal('cancelled'), sent: z.boolean() }),
  z.strictObject({ outcome: z.literal('outcome_unknown') }),
  z.strictObject({ outcome: z.literal('tool_error'), traceId: z.string().min(1) }),
]);

export const executionResultSchema = z.discriminatedUnion('outcome', [response, failure]);

/** In-process-only raw exchange returned by `executeRaw`; never carried on bridge messages or events. */
export const rawExchangeSchema = z.strictObject({
  request: z.strictObject({
    method: z.string().min(1),
    url: z.string(),
    headers: z.array(z.tuple([z.string(), z.string()])),
    bodyPreview: z.string().optional(),
    bodyTruncated: z.boolean(),
  }),
  response: z.strictObject({
    status,
    headers: z.array(z.tuple([z.string(), z.string()])),
    bodyPreview: z.string(),
    bodyTruncated: z.boolean(),
  }).optional(),
});

const envelope = z.strictObject({ executionId: z.string().min(1), seq: z.int().positive() });

export const executionEventSchema = z.discriminatedUnion('type', [
  envelope.extend({ type: z.literal('accepted'), data: z.strictObject({}) }),
  envelope.extend({
    type: z.literal('warning'),
    data: z.discriminatedUnion('code', [
      z.strictObject({ code: z.literal('missing_variable'), name: z.string().min(1) }),
      z.strictObject({ code: z.literal('token_renewed') }),
    ]),
  }),
  envelope.extend({
    type: z.literal('redirect'),
    data: z.strictObject({
      status: redirectStatus,
      url: z.string(),
      hop: z.int().positive(),
      methodAfter: z.string().min(1).optional(),
      droppedHeaders: z.array(z.string()).optional(),
    }),
  }),
  envelope.extend({
    type: z.literal('headers'),
    data: z.strictObject({ status, headers: z.array(z.tuple([z.string(), z.string()])) }),
  }),
  envelope.extend({
    type: z.literal('preview_chunk'),
    data: z.strictObject({ text: z.string() }),
  }),
  envelope.extend({ type: z.literal('timing'), data: timing }),
  envelope.extend({ type: z.literal('completed'), data: response }),
  envelope.extend({ type: z.literal('error'), data: failure }),
]);

export type Capabilities = z.infer<typeof capabilitiesSchema>;
export type ExecutionEvent = z.infer<typeof executionEventSchema>;
export type ExecutionResult = z.infer<typeof executionResultSchema>;
export type RawExchange = z.infer<typeof rawExchangeSchema>;
