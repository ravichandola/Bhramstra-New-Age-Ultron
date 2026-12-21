import { z } from 'zod';
import { assertionsSchema, extractionsSchema } from './assertions.ts';
import { profileAuthSchema } from './request.ts';
import { bridgeAuthSchema, bridgeDefinitionSchema } from './workbenchBridge.ts';

/** Limits for saved requests. The database repeats them as a backstop; keep the two in step. */
export const SAVED_REQUEST_LIMITS = {
  nameChars: 200,
  /** What the Console allows, measured as JSON text in UTF-8. */
  contentBytes: 256 * 1024,
  /** What the database allows: jsonb text adds spaces, so it has headroom. */
  serverContentBytes: 288 * 1024,
  folderDepth: 6,
  folders: 500,
  requests: 2_000,
  variables: 100,
} as const;

const limits = SAVED_REQUEST_LIMITS;

export const savedRequestNameSchema = z.string().trim().min(1).max(limits.nameChars);

/** Saved requests accept concrete secret-slot auth or a named environment auth profile reference. */
export const savedRequestAuthSchema = z.discriminatedUnion('type', [...bridgeAuthSchema.options, profileAuthSchema]);
export type SavedRequestAuth = z.infer<typeof savedRequestAuthSchema>;

/**
 * A request as saved. The definition has no id or revision: the content hash then means "this content", and a reader
 * rebuilds a `RequestDefinition` from the request id and the revision. Auth only names a secret or profile (never holds
 * its value), and multipart/binary bodies keep part names, file name hints and content types only (never file bytes).
 */
export const savedRequestContentSchema = z.strictObject({
  format: z.literal(1),
  definition: bridgeDefinitionSchema.omit({ id: true, revision: true }).extend({ auth: savedRequestAuthSchema }),
  /** Defaults for the `{{name}}` references in the definition. Values of credential-like names are saved empty. */
  variables: z.array(z.strictObject({ key: z.string().trim().min(1).max(256), value: z.string() })).max(limits.variables),
  /**
   * Checks on the response and values to keep for later requests. Left out when empty, so older revisions keep the
   * same content hash. They sit beside the definition (not in it) so an older extension, which checks the
   * definition strictly, can still send the request.
   */
  assertions: assertionsSchema.optional(),
  extractions: extractionsSchema.optional(),
}).superRefine((content, ctx) => {
  const names = content.variables.map((variable) => variable.key);
  if (names.some((name) => name.startsWith('$')) || new Set(names).size !== names.length) {
    ctx.addIssue({ code: 'custom', path: ['variables'], message: 'Variable names must be unique and cannot start with $.' });
  }
  if (savedContentBytes(content) > limits.contentBytes) {
    ctx.addIssue({ code: 'custom', message: 'The saved request is too large.' });
  }
});

export type SavedRequestContent = z.infer<typeof savedRequestContentSchema>;

/** The size the Console checks against `SAVED_REQUEST_LIMITS.contentBytes`. */
export function savedContentBytes(content: unknown): number {
  return new TextEncoder().encode(JSON.stringify(content)).byteLength;
}
