import { z } from 'zod';
import { specMethodSchema } from './specHub.ts';

/** Safety and storage limits for Mock Servers and the multi-service Simulator. */
export const MOCK_SERVER_LIMITS = {
  maxNameChars: 120,
  maxSlugChars: 64,
  maxDescriptionChars: 400,
  maxPathChars: 400,
  maxRoutesPerServer: 150,
  maxRulesPerRoute: 30,
  maxConditionsPerRule: 10,
  maxPresetsPerRoute: 15,
  maxHeadersPerResponse: 40,
  maxBodyChars: 128 * 1024,
  maxHistoryEntries: 200,
  maxHistoryBodyPreviewChars: 4 * 1024,
  maxDelayMs: 60_000,
  maxTimeoutMs: 60_000,
  maxServicesPerEnv: 25,
  maxScenariosPerEnv: 25,
  maxFlowsPerEnv: 20,
  maxFlowSteps: 20,
  maxStateKeys: 100,
  maxStateMutationsPerRule: 10,
  maxEdgesPerEnv: 60,
  maxRegexChars: 160,
} as const;

export const mockSlugSchema = z
  .string()
  .min(1)
  .max(MOCK_SERVER_LIMITS.maxSlugChars)
  .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'Slug must start with a letter or number and contain only letters, numbers, hyphens, or underscores.');

export const mockHeaderMapSchema = z.record(z.string().min(1).max(120), z.string().max(1000));
export type MockHeaderMap = z.infer<typeof mockHeaderMapSchema>;

export const mockResponseBehaviorSchema = z.strictObject({
  status: z.int().min(100).max(599),
  headers: mockHeaderMapSchema.default({ 'content-type': 'application/json' }),
  body: z.string().max(MOCK_SERVER_LIMITS.maxBodyChars),
  /** Fixed artificial delay in milliseconds. */
  delayMs: z.int().min(0).max(MOCK_SERVER_LIMITS.maxDelayMs).default(0),
  /** Optional random jitter upper bound in milliseconds (applied as [delayMs, delayMaxMs]). */
  delayMaxMs: z.int().min(0).max(MOCK_SERVER_LIMITS.maxDelayMs).optional(),
  /** When true, simulates a request timeout instead of returning immediately. */
  timeout: z.boolean().default(false),
  /** How long to wait before timing out (ms). */
  timeoutMs: z.int().min(100).max(MOCK_SERVER_LIMITS.maxTimeoutMs).default(10_000),
});
export type MockResponseBehavior = z.infer<typeof mockResponseBehaviorSchema>;

export const mockResponsePresetSchema = z.strictObject({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(100),
  kind: z.enum(['success', 'failure', 'timeout', 'custom']).default('custom'),
  response: mockResponseBehaviorSchema,
});
export type MockResponsePreset = z.infer<typeof mockResponsePresetSchema>;

export const mockConditionSourceSchema = z.enum(['header', 'query', 'path', 'body', 'state']);
export type MockConditionSource = z.infer<typeof mockConditionSourceSchema>;

export const mockConditionOperatorSchema = z.enum([
  'equals',
  'not_equals',
  'contains',
  'exists',
  'gt',
  'lt',
  'regex',
]);
export type MockConditionOperator = z.infer<typeof mockConditionOperatorSchema>;

export const mockConditionSchema = z.strictObject({
  id: z.string().min(1).max(80),
  source: mockConditionSourceSchema,
  /** Header name, query key, path param name, JSON path (e.g. `$.amount` or `payment.method`), or state key. */
  key: z.string().min(1).max(160),
  operator: mockConditionOperatorSchema,
  value: z.string().max(500).default(''),
});
export type MockCondition = z.infer<typeof mockConditionSchema>;

export const mockStateMutationOpSchema = z.enum(['set', 'increment', 'decrement', 'delete']);
export type MockStateMutationOp = z.infer<typeof mockStateMutationOpSchema>;

export const mockStateMutationSchema = z.strictObject({
  key: z.string().min(1).max(120),
  op: mockStateMutationOpSchema,
  /** Value for `set` / delta for `increment`/`decrement`. Supports `{{req.body.x}}` and dynamic tokens. */
  value: z.string().max(1000).default(''),
});
export type MockStateMutation = z.infer<typeof mockStateMutationSchema>;

export const mockRuleSchema = z.strictObject({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  enabled: z.boolean().default(true),
  matchMode: z.enum(['all', 'any']).default('all'),
  conditions: z.array(mockConditionSchema).max(MOCK_SERVER_LIMITS.maxConditionsPerRule),
  response: mockResponseBehaviorSchema,
  stateMutations: z.array(mockStateMutationSchema).max(MOCK_SERVER_LIMITS.maxStateMutationsPerRule).default([]),
});
export type MockRule = z.infer<typeof mockRuleSchema>;

export const mockRouteSchema = z.strictObject({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  description: z.string().max(MOCK_SERVER_LIMITS.maxDescriptionChars).default(''),
  enabled: z.boolean().default(true),
  method: specMethodSchema,
  /** Path template such as `/payments` or `/payments/:id` or `/payments/{id}`. */
  path: z.string().min(1).max(MOCK_SERVER_LIMITS.maxPathChars),
  /** Currently selected preset ID. When absent, uses `defaultResponse`. */
  activePresetId: z.string().max(80).optional(),
  presets: z.array(mockResponsePresetSchema).max(MOCK_SERVER_LIMITS.maxPresetsPerRoute).default([]),
  defaultResponse: mockResponseBehaviorSchema,
  rules: z.array(mockRuleSchema).max(MOCK_SERVER_LIMITS.maxRulesPerRoute).default([]),
  defaultStateMutations: z.array(mockStateMutationSchema).max(MOCK_SERVER_LIMITS.maxStateMutationsPerRule).default([]),
});
export type MockRoute = z.infer<typeof mockRouteSchema>;

export const mockServerConfigSchema = z.strictObject({
  id: z.string().min(1).max(80),
  workspaceId: z.string().min(1).max(120),
  name: z.string().min(1).max(MOCK_SERVER_LIMITS.maxNameChars),
  slug: mockSlugSchema,
  description: z.string().max(MOCK_SERVER_LIMITS.maxDescriptionChars).default(''),
  sourceSpecId: z.string().max(120).optional(),
  sourceSpecTitle: z.string().max(200).optional(),
  baseUrl: z.string().max(300).default('http://127.0.0.1:4010'),
  corsEnabled: z.boolean().default(true),
  /** Global delay added on top of every route delay. */
  globalDelayMs: z.int().min(0).max(MOCK_SERVER_LIMITS.maxDelayMs).default(0),
  routes: z.array(mockRouteSchema).max(MOCK_SERVER_LIMITS.maxRoutesPerServer).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MockServerConfig = z.infer<typeof mockServerConfigSchema>;

export const mockFaultKindSchema = z.enum(['none', 'delay', 'timeout', 'degraded', 'down']);
export type MockFaultKind = z.infer<typeof mockFaultKindSchema>;

export const mockHistoryEntrySchema = z.strictObject({
  id: z.string().min(1).max(80),
  timestamp: z.string(),
  method: z.string().min(1).max(16),
  path: z.string().max(1000),
  query: z.record(z.string(), z.string()).default({}),
  /** Sensitive headers are always redacted before entering history. */
  requestHeaders: z.record(z.string(), z.string()).default({}),
  requestBodyPreview: z.string().max(MOCK_SERVER_LIMITS.maxHistoryBodyPreviewChars).default(''),
  matchedRouteId: z.string().max(80).optional(),
  matchedRouteName: z.string().max(120).optional(),
  matchedRuleId: z.string().max(80).optional(),
  matchedRuleName: z.string().max(120).optional(),
  matchedPresetName: z.string().max(100).optional(),
  serviceId: z.string().max(80).optional(),
  serviceName: z.string().max(120).optional(),
  status: z.int().min(0).max(599),
  responseHeaders: z.record(z.string(), z.string()).default({}),
  responseBodyPreview: z.string().max(MOCK_SERVER_LIMITS.maxHistoryBodyPreviewChars).default(''),
  latencyMs: z.int().nonnegative(),
  simulatedDelayMs: z.int().nonnegative().default(0),
  fault: mockFaultKindSchema.default('none'),
  timedOut: z.boolean().default(false),
  stateChanges: z.array(z.string().max(200)).max(20).default([]),
});
export type MockHistoryEntry = z.infer<typeof mockHistoryEntrySchema>;

/** ─── 1.6 Multi-service Simulator contracts ─── */

export const simulatorServiceModeSchema = z.enum(['healthy', 'slow', 'degraded', 'down', 'timeout']);
export type SimulatorServiceMode = z.infer<typeof simulatorServiceModeSchema>;

export const simulatorServiceSchema = z.strictObject({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(MOCK_SERVER_LIMITS.maxNameChars),
  slug: mockSlugSchema,
  description: z.string().max(MOCK_SERVER_LIMITS.maxDescriptionChars).default(''),
  /** Gateway prefix routed to this service, e.g. `/payment`. */
  basePath: z.string().min(1).max(160),
  /** Optional role label such as `entrypoint` or `dependency`. */
  role: z.enum(['entrypoint', 'dependency']).default('dependency'),
  mode: simulatorServiceModeSchema.default('healthy'),
  /** Latency applied when `mode === 'slow'` (ms). */
  slowDelayMs: z.int().min(0).max(MOCK_SERVER_LIMITS.maxDelayMs).default(10_000),
  /** Failure probability (0-100) when `mode === 'degraded'`. */
  errorRatePercent: z.int().min(0).max(100).default(50),
  /** Status returned when degraded/down triggers. */
  errorStatus: z.int().min(400).max(599).default(503),
  errorBody: z.string().max(MOCK_SERVER_LIMITS.maxBodyChars).default('{"error":"Service unavailable"}'),
  routes: z.array(mockRouteSchema).max(MOCK_SERVER_LIMITS.maxRoutesPerServer).default([]),
});
export type SimulatorService = z.infer<typeof simulatorServiceSchema>;

export const simulatorEdgeSchema = z.strictObject({
  id: z.string().min(1).max(80),
  fromServiceId: z.string().min(1).max(80),
  toServiceId: z.string().min(1).max(80),
  label: z.string().max(80).default(''),
});
export type SimulatorEdge = z.infer<typeof simulatorEdgeSchema>;

export const simulatorScenarioServiceOverrideSchema = z.strictObject({
  serviceId: z.string().min(1).max(80),
  mode: simulatorServiceModeSchema,
  slowDelayMs: z.int().min(0).max(MOCK_SERVER_LIMITS.maxDelayMs).optional(),
  errorRatePercent: z.int().min(0).max(100).optional(),
  errorStatus: z.int().min(400).max(599).optional(),
  errorBody: z.string().max(MOCK_SERVER_LIMITS.maxBodyChars).optional(),
});
export type SimulatorScenarioServiceOverride = z.infer<typeof simulatorScenarioServiceOverrideSchema>;

export const simulatorScenarioPresetSchema = z.strictObject({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  description: z.string().max(MOCK_SERVER_LIMITS.maxDescriptionChars).default(''),
  initialState: z.record(z.string(), z.unknown()).default({}),
  overrides: z.array(simulatorScenarioServiceOverrideSchema).max(MOCK_SERVER_LIMITS.maxServicesPerEnv).default([]),
});
export type SimulatorScenarioPreset = z.infer<typeof simulatorScenarioPresetSchema>;

export const simulatorFlowStepSchema = z.strictObject({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  serviceId: z.string().min(1).max(80),
  method: specMethodSchema,
  /** Path relative to the service's `basePath`, e.g. `/charge`. */
  path: z.string().min(1).max(MOCK_SERVER_LIMITS.maxPathChars),
  headers: mockHeaderMapSchema.default({ 'content-type': 'application/json' }),
  body: z.string().max(MOCK_SERVER_LIMITS.maxBodyChars).default(''),
  /** When true, stops the flow if this step returns >= 400 or times out. */
  stopOnFailure: z.boolean().default(true),
  /** Optional status expectations to mark the step outcome. */
  expectedStatus: z.int().min(100).max(599).optional(),
});
export type SimulatorFlowStep = z.infer<typeof simulatorFlowStepSchema>;

export const simulatorFlowSchema = z.strictObject({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  description: z.string().max(MOCK_SERVER_LIMITS.maxDescriptionChars).default(''),
  steps: z.array(simulatorFlowStepSchema).max(MOCK_SERVER_LIMITS.maxFlowSteps).default([]),
});
export type SimulatorFlow = z.infer<typeof simulatorFlowSchema>;

export const simulatorEnvironmentSchema = z.strictObject({
  id: z.string().min(1).max(80),
  workspaceId: z.string().min(1).max(120),
  name: z.string().min(1).max(MOCK_SERVER_LIMITS.maxNameChars),
  slug: mockSlugSchema,
  description: z.string().max(MOCK_SERVER_LIMITS.maxDescriptionChars).default(''),
  baseUrl: z.string().max(300).default('http://127.0.0.1:4010'),
  corsEnabled: z.boolean().default(true),
  activeScenarioId: z.string().max(80).optional(),
  state: z.record(z.string(), z.unknown()).default({}),
  services: z.array(simulatorServiceSchema).max(MOCK_SERVER_LIMITS.maxServicesPerEnv).default([]),
  edges: z.array(simulatorEdgeSchema).max(MOCK_SERVER_LIMITS.maxEdgesPerEnv).default([]),
  scenarios: z.array(simulatorScenarioPresetSchema).max(MOCK_SERVER_LIMITS.maxScenariosPerEnv).default([]),
  flows: z.array(simulatorFlowSchema).max(MOCK_SERVER_LIMITS.maxFlowsPerEnv).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SimulatorEnvironment = z.infer<typeof simulatorEnvironmentSchema>;

export const mockRuntimeBundleSchema = z.strictObject({
  version: z.literal(1),
  kind: z.enum(['mock-server', 'simulator']),
  mockServer: mockServerConfigSchema.optional(),
  simulator: simulatorEnvironmentSchema.optional(),
});
export type MockRuntimeBundle = z.infer<typeof mockRuntimeBundleSchema>;
