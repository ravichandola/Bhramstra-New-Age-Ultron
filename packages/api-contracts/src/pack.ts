import { z } from 'zod';
import { authProfilesSchema, environmentKindSchema, environmentValuesSchema } from './environment.ts';
import { savedRequestContentSchema } from './savedRequest.ts';
import { suiteStepSchema, SUITE_LIMITS } from './suite.ts';

/** The folder a pack lives in, inside a repository. */
export const PACK_DIR = 'bhramastra-api';
/** The manifest version this build writes. A reader accepts this one and the one before it (WB-IMP-05). */
export const PACK_MANIFEST_VERSION = 1;
/** The report version this build writes. */
export const REPORT_VERSION = 1;

export type ManifestVersionStatus = 'current' | 'previous' | 'newer' | 'invalid';

/** Says whether a CLI built for `PACK_MANIFEST_VERSION` can read a pack with this manifest version. */
export function packManifestVersionStatus(version: unknown): ManifestVersionStatus {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return 'invalid';
  if (version === PACK_MANIFEST_VERSION) return 'current';
  if (version === PACK_MANIFEST_VERSION - 1) return 'previous';
  return version > PACK_MANIFEST_VERSION ? 'newer' : 'invalid';
}

/** A path inside the pack: one of its four folders, one level deep, no traversal. */
export const packFilePathSchema = z.string().regex(/^(requests|suites|environments|data)\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(json|csv)$/);

const revision = z.int().min(1);
const entry = {
  id: z.uuid(),
  name: z.string().trim().min(1).max(SUITE_LIMITS.nameChars),
  revision,
  file: packFilePathSchema,
};

/** `pack.json`: what the pack holds, so a reader knows every file without listing the folder. */
export const packManifestSchema = z.strictObject({
  manifestVersion: z.int().min(1),
  name: z.string().trim().min(1).max(SUITE_LIMITS.nameChars),
  requests: z.array(z.strictObject(entry)).max(2_000),
  suites: z.array(z.strictObject({ ...entry, approvedRevision: revision.nullable() })).max(500),
  environments: z.array(z.strictObject(entry)).max(100),
});
export type PackManifest = z.infer<typeof packManifestSchema>;

export const packRequestFileSchema = z.strictObject({
  id: z.uuid(),
  name: entry.name,
  revision,
  content: savedRequestContentSchema,
});
export type PackRequestFile = z.infer<typeof packRequestFileSchema>;

/** A suite revision without its rows: the rows are a CSV file beside it (`dataFile`). */
export const packSuiteFileSchema = z.strictObject({
  id: z.uuid(),
  name: entry.name,
  revision,
  /** The revision a reviewer approved. The CLI refuses to run a suite unless it equals `revision`. */
  approvedRevision: revision.nullable(),
  steps: z.array(suiteStepSchema).max(SUITE_LIMITS.steps),
  dataFile: packFilePathSchema.nullable(),
});
export type PackSuiteFile = z.infer<typeof packSuiteFileSchema>;

/** Variables and secret names only. A secret is `{ "secret": "name" }`, its value comes from the CI job. */
export const packEnvironmentFileSchema = z.strictObject({
  id: z.uuid(),
  name: entry.name,
  revision,
  kind: environmentKindSchema,
  allowedHosts: z.array(z.string()).max(100),
  values: environmentValuesSchema,
  authProfiles: authProfilesSchema,
});
export type PackEnvironmentFile = z.infer<typeof packEnvironmentFileSchema>;

/** The exit codes of `bhramastra-api` (WB-CI-01). */
export const CLI_EXIT = { passed: 0, testFailures: 1, configuration: 2, toolError: 3 } as const;
export type CliExitCode = (typeof CLI_EXIT)[keyof typeof CLI_EXIT];

const stepStatus = z.enum(['passed', 'failed', 'error', 'unknown', 'skipped']);
const checkVerdict = z.enum(['passed', 'failed', 'not_checked']);
const short = (max: number) => z.string().max(max);

export const reportCheckSchema = z.strictObject({
  label: short(200),
  verdict: checkVerdict,
  message: short(500).optional(),
});

export const reportStepSchema = z.strictObject({
  stepId: short(64),
  requestId: z.uuid(),
  name: short(200),
  status: stepStatus,
  httpStatus: z.int().min(100).max(599).optional(),
  durationMs: z.number().nonnegative(),
  message: short(500).optional(),
  checks: z.array(reportCheckSchema).max(100),
});

export const reportTotalsSchema = z.strictObject({
  rows: z.int().nonnegative(),
  steps: z.int().nonnegative(),
  passed: z.int().nonnegative(),
  failed: z.int().nonnegative(),
  errors: z.int().nonnegative(),
  unknown: z.int().nonnegative(),
  skipped: z.int().nonnegative(),
});

/** The JSON report (WB-CI-02). Versioned: add fields only by raising `reportVersion`. */
export const runReportSchema = z.strictObject({
  reportVersion: z.literal(REPORT_VERSION),
  tool: z.strictObject({ name: z.literal('bhramastra-api'), version: short(40) }),
  pack: z.strictObject({ name: short(200) }),
  suite: z.strictObject({ id: z.uuid(), name: short(200), revision, approved: z.boolean() }),
  allowUnapproved: z.boolean(),
  startedAt: z.iso.datetime(),
  durationMs: z.number().nonnegative(),
  outcome: z.enum(['passed', 'failed', 'configuration', 'tool_error']),
  totals: reportTotalsSchema,
  rows: z.array(z.strictObject({ index: z.int().nonnegative(), steps: z.array(reportStepSchema) })),
});
export type RunReport = z.infer<typeof runReportSchema>;
export type ReportStep = z.infer<typeof reportStepSchema>;

/** What `--publish` sends: the totals and the failing steps, never a request, a response or a header. */
export const publishSummarySchema = z.strictObject({
  reportVersion: z.literal(REPORT_VERSION),
  tool: z.strictObject({ name: z.literal('bhramastra-api'), version: short(40) }),
  suite: z.strictObject({ id: z.uuid(), name: short(200), revision }),
  outcome: runReportSchema.shape.outcome,
  startedAt: z.iso.datetime(),
  durationMs: z.number().nonnegative(),
  totals: reportTotalsSchema,
  failures: z.array(z.strictObject({ stepId: short(64), name: short(200), status: stepStatus, message: short(200).optional() })).max(50),
});
export type PublishSummary = z.infer<typeof publishSummarySchema>;
