import { z } from 'zod';
import { isCredentialName, looksLikeCredentialLiteral } from './credentialNames.ts';

/** Limits shared by the Console, the engine and the database check. */
export const ASSERTION_LIMITS = {
  assertions: 50,
  extractions: 20,
  schemaBytes: 64 * 1024,
  textLength: 1024,
  pathLength: 512,
  variableNameLength: 64,
} as const;

const text = z.string().max(ASSERTION_LIMITS.textLength);
const noCredential = (value: string) => !looksLikeCredentialLiteral(value);
const noCredentialMessage = { message: 'A check cannot hold a credential. Use a {{variable}} instead.' };
const jsonScalar = z.union([z.string().max(ASSERTION_LIMITS.textLength).refine(noCredential, noCredentialMessage), z.number().finite(), z.boolean(), z.null()]);
const headerName = z.string().trim().min(1).max(256).regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/);
const httpStatus = z.int().min(100).max(599);

export const statusAssertionSchema = z.union([
  z.strictObject({ type: z.literal('status'), op: z.literal('eq'), value: httpStatus }),
  z.strictObject({ type: z.literal('status'), op: z.literal('in'), values: z.array(httpStatus).min(1).max(20) }),
  z.strictObject({ type: z.literal('status'), op: z.literal('range'), min: httpStatus, max: httpStatus })
    .refine((spec) => spec.min <= spec.max, { message: 'min must not be above max' }),
]);

export const headerAssertionSchema = z.union([
  z.strictObject({ type: z.literal('header'), name: headerName, op: z.literal('exists') }),
  z.strictObject({
    type: z.literal('header'),
    name: headerName,
    op: z.enum(['eq', 'contains', 'matches']),
    value: text.min(1).refine(noCredential, noCredentialMessage),
  }).refine((spec) => !isCredentialName(spec.name), { message: 'A credential header can only be checked for existing.', path: ['op'] }),
]);

export const jsonPathAssertionSchema = z.union([
  z.strictObject({ type: z.literal('jsonPath'), path: z.string().min(1).max(ASSERTION_LIMITS.pathLength), op: z.literal('exists') }),
  z.strictObject({
    type: z.literal('jsonPath'),
    path: z.string().min(1).max(ASSERTION_LIMITS.pathLength),
    op: z.enum(['eq', 'neq', 'contains', 'matches', 'gt', 'gte', 'lt', 'lte']),
    value: jsonScalar,
  }),
]);

export const jsonSchemaAssertionSchema = z.strictObject({
  type: z.literal('jsonSchema'),
  schema: z.record(z.string(), z.unknown()).refine(
    (schema) => new TextEncoder().encode(JSON.stringify(schema)).length <= ASSERTION_LIMITS.schemaBytes,
    { message: 'schema is too large' },
  ),
});

export const responseTimeAssertionSchema = z.strictObject({
  type: z.literal('responseTime'),
  maxMs: z.int().positive().max(3_600_000),
});

export const bodyContainsAssertionSchema = z.strictObject({
  type: z.literal('bodyContains'),
  text: text.min(1).refine(noCredential, noCredentialMessage),
  caseSensitive: z.boolean(),
});

export const assertionSpecSchema = z.union([
  ...statusAssertionSchema.options,
  ...headerAssertionSchema.options,
  ...jsonPathAssertionSchema.options,
  jsonSchemaAssertionSchema,
  responseTimeAssertionSchema,
  bodyContainsAssertionSchema,
]);

export const variableNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(ASSERTION_LIMITS.variableNameLength);

export const extractionSpecSchema = z.strictObject({
  name: variableNameSchema,
  from: z.enum(['jsonPath', 'header', 'regex']),
  expr: z.string().min(1).max(ASSERTION_LIMITS.pathLength),
});

export const assertionsSchema = z.array(assertionSpecSchema).max(ASSERTION_LIMITS.assertions);
export const extractionsSchema = z.array(extractionSpecSchema).max(ASSERTION_LIMITS.extractions)
  .refine((list) => new Set(list.map((item) => item.name)).size === list.length, { message: 'extraction names must be unique' });

export type AssertionSpec = z.infer<typeof assertionSpecSchema>;
export type ExtractionSpec = z.infer<typeof extractionSpecSchema>;
export type AssertionVerdict = 'passed' | 'failed' | 'not_checked';
