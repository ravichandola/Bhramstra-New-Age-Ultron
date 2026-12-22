import { z } from 'zod';
import { requestDefinitionSchema } from './request.ts';

export const httpHeaderNameSchema = requestDefinitionSchema.shape.method;
export const httpHeaderValueSchema = z.string().regex(/^[\t\x20-\x7e\x80-\xff]*$/);

export function parseHttpUrl(value: string): URL | undefined {
  const authority = /^https?:\/\/([^/?#\\]+)/i.exec(value)?.[1];
  if (!authority || /[{}@]/.test(authority) || /[\u0000-\u001f\u007f\\]/.test(value)) return;
  try {
    const url = new URL(value);
    return /[{}]/.test(url.hostname) ? undefined : url;
  } catch {
    return undefined;
  }
}

const field = z.strictObject({ kind: z.literal('text'), key: z.string(), value: z.string(), contentType: httpHeaderValueSchema.min(1).optional() });
const file = z.strictObject({ kind: z.literal('file'), key: z.string().min(1), fileRef: z.string().min(1), contentType: httpHeaderValueSchema.min(1).optional() });
const body = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('raw'), mime: httpHeaderValueSchema.min(1), text: z.string() }),
  z.strictObject({ kind: z.literal('urlencoded'), text: z.string() }),
  z.strictObject({ kind: z.literal('multipart'), parts: z.array(z.discriminatedUnion('kind', [field, file])) }),
  z.strictObject({ kind: z.literal('binary'), fileRef: z.string().min(1), contentType: httpHeaderValueSchema.min(1).optional() }),
]);

// Authentication credentials and file bytes are resolved by the runner.
export const compiledRequestSchema = z.strictObject({
  method: requestDefinitionSchema.shape.method,
  url: z.string().refine((value) => {
    const url = parseHttpUrl(value);
    return url !== undefined && url.href === value && !value.includes('#');
  }),
  headers: z.array(z.tuple([httpHeaderNameSchema, httpHeaderValueSchema])),
  auth: requestDefinitionSchema.shape.auth,
  body: body.optional(),
  settings: requestDefinitionSchema.shape.settings,
});

export type CompiledRequest = z.infer<typeof compiledRequestSchema>;
