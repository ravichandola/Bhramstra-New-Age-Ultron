import { z } from 'zod';
import { authProfileNameSchema } from './authProfileName.ts';
import { oauth2ValuesSchema } from './oauth2';

const name = z.string().trim().min(1);
const headerSafe = /^[\t\x20-\x7e\x80-\xff]*$/;
const partKey = z.string().trim().min(1).max(256).refine((value) => !/[\r\n\0]/.test(value));
const contentType = z.string().trim().min(1).max(256).refine((value) => headerSafe.test(value));
const httpToken = z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/);
const headerValue = z.string().refine((value) => !/[\r\n\0]/.test(value));

export const secretRefSchema = z.strictObject({ secret: name });

export const profileAuthSchema = z.strictObject({
  type: z.literal('profile'),
  values: z.strictObject({ name: authProfileNameSchema }),
});

const field = z.strictObject({ key: z.string(), value: z.string(), enabled: z.boolean() });
const header = field.extend({ key: name, value: headerValue });

export const authConfigSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('none') }),
  z.strictObject({
    type: z.literal('api_key'),
    values: z.strictObject({ location: z.enum(['header', 'query']), name, value: secretRefSchema }),
  }),
  z.strictObject({ type: z.literal('bearer'), values: z.strictObject({ token: secretRefSchema }) }),
  z.strictObject({
    type: z.literal('basic'),
    values: z.strictObject({ username: z.string(), password: secretRefSchema }),
  }),
  z.strictObject({ type: z.literal('oauth2'), values: oauth2ValuesSchema(secretRefSchema) }),
  profileAuthSchema,
]);

const auth = authConfigSchema;

const part = z.discriminatedUnion('kind', [
  field.extend({ kind: z.literal('text'), contentType: contentType.optional() }),
  z.strictObject({ kind: z.literal('file'), key: partKey, fileRef: partKey, enabled: z.boolean(), contentType: contentType.optional() }),
]);

const body = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none') }),
  z.strictObject({ kind: z.literal('raw'), mime: name, text: z.string() }),
  z.strictObject({ kind: z.literal('urlencoded'), fields: z.array(field) }),
  z.strictObject({ kind: z.literal('multipart'), parts: z.array(part) }),
  z.strictObject({ kind: z.literal('binary'), fileRef: partKey, contentType: contentType.optional() }),
]);

const milliseconds = z.int().positive();
export const timeoutsSchema = z.strictObject({
  connectMs: milliseconds,
  headersMs: milliseconds,
  totalMs: milliseconds,
});

// Resolve templates and validate the resulting HTTP destination before transport.
export const requestDefinitionSchema = z.strictObject({
  id: name,
  revision: z.int().positive(),
  method: httpToken,
  url: name,
  query: z.array(field),
  headers: z.array(header),
  auth,
  body,
  settings: z.strictObject({
    followRedirects: z.boolean(),
    maxRedirects: z.int().nonnegative().max(20),
    allowDowngrade: z.boolean().optional(),
    timeouts: timeoutsSchema,
  }),
  source: z.strictObject({
    kind: z.enum(['postman', 'openapi', 'curl', 'manual']),
    ref: name.optional(),
  }).optional(),
});

export type SecretRef = z.infer<typeof secretRefSchema>;
export type AuthConfig = z.infer<typeof authConfigSchema>;
export type Timeouts = z.infer<typeof timeoutsSchema>;
export type RequestDefinition = z.infer<typeof requestDefinitionSchema>;
