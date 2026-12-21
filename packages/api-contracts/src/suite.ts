import { z } from 'zod';
import { extractionsSchema } from './assertions.ts';
import { isCredentialName } from './credentialNames.ts';

/** Limits for suites. The database repeats them as a backstop; keep the two in step. */
export const SUITE_LIMITS = {
  nameChars: 200,
  steps: 100,
  dataRows: 1_000,
  dataColumns: 50,
  /** The data file as JSON text in UTF-8 (1 MB). */
  dataBytes: 1024 * 1024,
  cellChars: 10_000,
} as const;

/** A column becomes the variable `{{data.<column>}}`, so it is a plain identifier. */
export const dataColumnNameSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'A column name is letters, digits and underscores, and does not start with a digit.')
  .max(64)
  .refine((name) => !isCredentialName(name), {
    message: 'This column name looks like a credential. Keep secrets out of data files: use a secret reference instead.',
  });

/** One run per row. Every cell is text; a step reads it as `{{data.<column>}}`. */
export const dataSetSchema = z
  .strictObject({
    columns: z.array(dataColumnNameSchema).min(1).max(SUITE_LIMITS.dataColumns),
    rows: z.array(z.record(z.string(), z.string().max(SUITE_LIMITS.cellChars))).max(SUITE_LIMITS.dataRows),
  })
  .superRefine((data, ctx) => {
    if (new Set(data.columns).size !== data.columns.length) {
      ctx.addIssue({ code: 'custom', path: ['columns'], message: 'Column names must be unique.' });
    }
    const known = new Set(data.columns);
    if (data.rows.some((row) => Object.keys(row).some((key) => !known.has(key)))) {
      ctx.addIssue({ code: 'custom', path: ['rows'], message: 'A row has a column that is not in the header.' });
    }
    if (new TextEncoder().encode(JSON.stringify(data)).byteLength > SUITE_LIMITS.dataBytes) {
      ctx.addIssue({ code: 'custom', message: 'The data file is larger than 1 MB.' });
    }
  });
export type DataSet = z.infer<typeof dataSetSchema>;

/** A step runs one saved request at a pinned revision (ADR-010), never "whatever the head is". */
export const suiteStepSchema = z.strictObject({
  id: z.string().min(1).max(64),
  requestId: z.string().uuid(),
  requestRevision: z.number().int().min(1),
  /** An environment id to use for this step instead of the run's. */
  environmentOverride: z.string().min(1).max(64).optional(),
  /** The name of an auth profile of the environment (WB-EXT-05). */
  authProfile: z.string().min(1).max(200).optional(),
  onFail: z.enum(['stop', 'continue']),
  extractOverrides: extractionsSchema.optional(),
});
export type SuiteStep = z.infer<typeof suiteStepSchema>;

/** What one suite revision holds. No name or id: the revision's content hash then means this content only. */
export const suiteDefinitionSchema = z
  .strictObject({
    format: z.literal(1),
    steps: z.array(suiteStepSchema).max(SUITE_LIMITS.steps),
    data: dataSetSchema.nullable(),
  })
  .superRefine((suite, ctx) => {
    if (new Set(suite.steps.map((s) => s.id)).size !== suite.steps.length) {
      ctx.addIssue({ code: 'custom', path: ['steps'], message: 'Step ids must be unique.' });
    }
  });
export type SuiteDefinition = z.infer<typeof suiteDefinitionSchema>;

export const suiteNameSchema = z.string().trim().min(1).max(SUITE_LIMITS.nameChars);
