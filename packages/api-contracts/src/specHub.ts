import { z } from 'zod';
import { savedRequestContentSchema } from './savedRequest.ts';

/** Safety limits for Spec Hub parsing, storage, diffing, and test generation. */
export const SPEC_HUB_LIMITS = {
  maxBytes: 2 * 1024 * 1024,
  maxOperations: 200,
  maxRevisions: 50,
  maxFieldsDepth: 5,
  maxFieldsPerObject: 80,
  maxParamsPerOp: 60,
  maxResponsesPerOp: 30,
  maxTitleChars: 200,
  maxNoteChars: 500,
} as const;

export const specMethodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
export type SpecMethod = z.infer<typeof specMethodSchema>;

export const specIssueSeveritySchema = z.enum(['error', 'warning', 'info']);
export type SpecIssueSeverity = z.infer<typeof specIssueSeveritySchema>;

export const specValidationIssueSchema = z.strictObject({
  code: z.string().min(1).max(80),
  severity: specIssueSeveritySchema,
  message: z.string().min(1).max(600),
  location: z.string().max(300),
  method: specMethodSchema.optional(),
  pathTemplate: z.string().max(500).optional(),
});
export type SpecValidationIssue = z.infer<typeof specValidationIssueSchema>;

export const specValidationReportSchema = z.strictObject({
  valid: z.boolean(),
  errors: z.int().nonnegative(),
  warnings: z.int().nonnegative(),
  infos: z.int().nonnegative(),
  issues: z.array(specValidationIssueSchema),
});
export type SpecValidationReport = z.infer<typeof specValidationReportSchema>;

export interface SpecField {
  name: string;
  type: string;
  required: boolean;
  nullable?: boolean;
  format?: string;
  description?: string;
  enumValues?: string[];
  example?: string;
  children?: SpecField[];
}

export const specFieldSchema: z.ZodType<SpecField> = z.lazy(() =>
  z.strictObject({
    name: z.string().min(1).max(200),
    type: z.string().min(1).max(60),
    required: z.boolean(),
    nullable: z.boolean().optional(),
    format: z.string().max(60).optional(),
    description: z.string().max(500).optional(),
    enumValues: z.array(z.string().max(200)).max(50).optional(),
    example: z.string().max(500).optional(),
    children: z.array(specFieldSchema).max(SPEC_HUB_LIMITS.maxFieldsPerObject).optional(),
  }),
);

export const specParamLocationSchema = z.enum(['path', 'query', 'header', 'cookie']);
export type SpecParamLocation = z.infer<typeof specParamLocationSchema>;

export const specParamSchema = z.strictObject({
  name: z.string().min(1).max(200),
  in: specParamLocationSchema,
  required: z.boolean(),
  type: z.string().min(1).max(60),
  description: z.string().max(500).optional(),
  enumValues: z.array(z.string().max(200)).max(50).optional(),
  example: z.string().max(500).optional(),
});
export type SpecParam = z.infer<typeof specParamSchema>;

export const specResponseSchema = z.strictObject({
  status: z.string().regex(/^(default|[1-5](\d\d|xx))$/i),
  description: z.string().max(500).optional(),
  contentType: z.string().max(120).optional(),
  fields: z.array(specFieldSchema).max(SPEC_HUB_LIMITS.maxFieldsPerObject),
  exampleJson: z.string().max(64 * 1024).optional(),
});
export type SpecResponse = z.infer<typeof specResponseSchema>;

export const specSecuritySchemeSchema = z.strictObject({
  name: z.string().min(1).max(120),
  type: z.string().min(1).max(60),
  scheme: z.string().max(60).optional(),
  in: z.string().max(40).optional(),
  headerOrParamName: z.string().max(120).optional(),
  tokenUrl: z.string().max(1000).optional(),
  authorizationUrl: z.string().max(1000).optional(),
});
export type SpecSecurityScheme = z.infer<typeof specSecuritySchemeSchema>;

export const specOperationSnapshotSchema = z.strictObject({
  method: specMethodSchema,
  pathTemplate: z.string().startsWith('/').max(500),
  operationId: z.string().max(200).optional(),
  summary: z.string().max(300).optional(),
  description: z.string().max(1000).optional(),
  tags: z.array(z.string().max(100)).max(20),
  deprecated: z.boolean(),
  securityRequired: z.boolean(),
  securitySchemes: z.array(z.string().max(120)).max(20),
  parameters: z.array(specParamSchema).max(SPEC_HUB_LIMITS.maxParamsPerOp),
  requestBodyContentType: z.string().max(120).optional(),
  requestBodyRequired: z.boolean(),
  requestBodyFields: z.array(specFieldSchema).max(SPEC_HUB_LIMITS.maxFieldsPerObject),
  requestBodyExampleJson: z.string().max(64 * 1024).optional(),
  responses: z.array(specResponseSchema).max(SPEC_HUB_LIMITS.maxResponsesPerOp),
});
export type SpecOperationSnapshot = z.infer<typeof specOperationSnapshotSchema>;

export const specSnapshotSchema = z.strictObject({
  format: z.literal(1),
  specVersion: z.string().min(1).max(40),
  title: z.string().min(1).max(SPEC_HUB_LIMITS.maxTitleChars),
  version: z.string().min(1).max(80),
  description: z.string().max(2000).optional(),
  servers: z.array(z.string().max(1000)).max(20),
  securitySchemes: z.array(specSecuritySchemeSchema).max(30),
  operations: z.array(specOperationSnapshotSchema).max(SPEC_HUB_LIMITS.maxOperations),
});
export type SpecSnapshot = z.infer<typeof specSnapshotSchema>;

export const specChangeSeveritySchema = z.enum(['breaking', 'warning', 'non_breaking']);
export type SpecChangeSeverity = z.infer<typeof specChangeSeveritySchema>;

export const specChangeKindSchema = z.enum([
  'endpoint_added',
  'endpoint_removed',
  'endpoint_deprecated',
  'param_added',
  'param_removed',
  'param_required_changed',
  'param_type_changed',
  'request_field_added',
  'request_field_removed',
  'request_field_renamed',
  'request_field_required_changed',
  'request_field_type_changed',
  'response_status_added',
  'response_status_removed',
  'response_field_added',
  'response_field_removed',
  'response_field_renamed',
  'response_field_type_changed',
  'auth_added',
  'auth_removed',
]);
export type SpecChangeKind = z.infer<typeof specChangeKindSchema>;

export const specDiffChangeSchema = z.strictObject({
  id: z.string().min(1).max(400),
  kind: specChangeKindSchema,
  severity: specChangeSeveritySchema,
  method: specMethodSchema,
  pathTemplate: z.string().startsWith('/').max(500),
  status: z.string().max(20).optional(),
  paramLocation: specParamLocationSchema.optional(),
  fieldPath: z.string().max(300).optional(),
  oldName: z.string().max(200).optional(),
  newName: z.string().max(200).optional(),
  oldValue: z.string().max(200).optional(),
  newValue: z.string().max(200).optional(),
  summary: z.string().min(1).max(600),
});
export type SpecDiffChange = z.infer<typeof specDiffChangeSchema>;

export const specDiffReportSchema = z.strictObject({
  fromVersion: z.string().max(80),
  toVersion: z.string().max(80),
  summary: z.strictObject({
    breaking: z.int().nonnegative(),
    warning: z.int().nonnegative(),
    nonBreaking: z.int().nonnegative(),
  }),
  changes: z.array(specDiffChangeSchema),
});
export type SpecDiffReport = z.infer<typeof specDiffReportSchema>;

export const impactedRequestReasonSchema = z.strictObject({
  changeId: z.string().min(1).max(400),
  severity: specChangeSeveritySchema,
  area: z.enum(['endpoint', 'param', 'request_body', 'response_status', 'assertion', 'extraction', 'auth']),
  reason: z.string().min(1).max(600),
});
export type ImpactedRequestReason = z.infer<typeof impactedRequestReasonSchema>;

export const impactedRequestSchema = z.strictObject({
  requestId: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  method: z.string().min(1).max(20),
  url: z.string().max(4096),
  severity: specChangeSeveritySchema,
  reasons: z.array(impactedRequestReasonSchema),
  suiteIds: z.array(z.string().min(1).max(200)),
});
export type ImpactedRequest = z.infer<typeof impactedRequestSchema>;

export const impactedSuiteSchema = z.strictObject({
  suiteId: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  severity: specChangeSeveritySchema,
  impactedRequestIds: z.array(z.string().min(1).max(200)),
});
export type ImpactedSuite = z.infer<typeof impactedSuiteSchema>;

export const specImpactReportSchema = z.strictObject({
  totalImpactedRequests: z.int().nonnegative(),
  totalImpactedSuites: z.int().nonnegative(),
  breakingRequestCount: z.int().nonnegative(),
  requests: z.array(impactedRequestSchema),
  suites: z.array(impactedSuiteSchema),
});
export type SpecImpactReport = z.infer<typeof specImpactReportSchema>;

export const generatedTestCategorySchema = z.enum(['happy_path', 'negative_validation', 'unauthorized']);
export type GeneratedTestCategory = z.infer<typeof generatedTestCategorySchema>;

export const generatedTestDraftSchema = z.strictObject({
  id: z.string().min(1).max(300),
  name: z.string().min(1).max(200),
  category: generatedTestCategorySchema,
  expectedStatus: z.string().max(20),
  method: specMethodSchema,
  pathTemplate: z.string().startsWith('/').max(500),
  description: z.string().min(1).max(500),
  folderPath: z.array(z.string().max(200)).max(5),
  content: savedRequestContentSchema,
});
export type GeneratedTestDraft = z.infer<typeof generatedTestDraftSchema>;
