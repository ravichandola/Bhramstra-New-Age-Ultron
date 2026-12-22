export {
  DYNAMIC_TOKEN_CATALOG,
  renderMockHeaders,
  renderMockTemplate,
} from './template.ts';
export type { TemplateContext } from './template.ts';

export {
  evaluateCondition,
  findMatchingRoute,
  findMatchingRule,
  matchPathTemplate,
  normalizePath,
} from './matcher.ts';
export type { NormalizedMockRequest, RouteMatchResult } from './matcher.ts';

export {
  generateMockServerFromOpenApiRaw,
  generateMockServerFromSnapshot,
  toMockSlug,
} from './fromSpec.ts';
export type { GenerateMockOptions } from './fromSpec.ts';

export {
  appendMockHistory,
  applyStateMutations,
  createStarterPaymentMockServer,
  executeMockRoutes,
  executeMockServerRequest,
  redactMockHeaders,
  resolveActiveBehavior,
} from './engine.ts';
export type {
  MockExecutionOptions,
  MockExecutionResult,
  MockIncomingRequest,
} from './engine.ts';

export {
  applySimulatorScenario,
  createStarterOrderSimulator,
  executeSimulatorRequest,
  resolveSimulatorService,
  runSimulatorFlow,
} from './simulator.ts';
export type {
  FlowRunSummary,
  FlowStepRunResult,
  SimulatorExecutionResult,
  SimulatorRouteResolution,
} from './simulator.ts';
