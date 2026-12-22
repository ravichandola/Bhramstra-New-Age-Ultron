export { compileRequest } from './compile.ts';
export type { CompileResult } from './compile.ts';
export type { CompileDiagnostic, CompileOptions, CompileWarning } from './variables.ts';

export { materializeAuth } from './auth.ts';
export type {
  AuthDiagnostic, AuthResult, MaterializeOptions, OAuth2Values, SecretResolver, TokenProvider, TokenResult, TransportRequest,
} from './auth.ts';

export { createRunner } from './runner.ts';
export { encodeMultipart } from './multipart.ts';
export type {
  CookieStore, EventSink, ExecuteInput, ExecuteOverrides, RawExecutionResult, PhaseTiming, RunnerOptions, Transport, TransportAttachment, TransportResult,
} from './runner.ts';

export { createRedactor, createResponseRedactor } from './responseRedaction.ts';
export type { Redactor } from './responseRedaction.ts';

export { isCredentialName } from './credentialNames.ts';

export { DEFAULT_MAX_REDIRECTS, MAX_REDIRECT_LIMIT, headerValue, isRedirectStatus, resolveRedirectHop } from './redirects.ts';
export type { RedirectStatus, RedirectStepResult } from './redirects.ts';

export {
  applySetCookies, deleteCookie, isSafeCookiePair, isSameSite, matchCookies, parseSetCookie, redactCookieHeader, serializeCookieHeader,
} from './cookieJar.ts';
export type { CookieJarSnapshot, CookieSameSite, MatchCookieOptions, StoredCookie } from './cookieJar.ts';

export {
  OAUTH_TOKEN_LIMITS, base64Url, buildAuthorizeUrl, buildTokenRequest, createPkce, newState, oauthEndpointsOk,
  parseCallback, parseTokenResponse, pkceChallenge, settingsKey, usableUntil,
} from './oauth.ts';
export type {
  CallbackResult, EndpointCheck, OAuthSettings, TokenRequest, TokenRequestInput, TokenResponseResult, TokenSet,
} from './oauth.ts';

export { CONFIDENCE, matchStep, pathMatch, statusFamilyMatches } from './evidence/match.ts';
export type { Candidate, MatchContext } from './evidence/match.ts';

export { draftFromCandidate } from './evidence/draft.ts';
export type { DraftOptions, EvidenceDraft, TestDatum } from './evidence/draft.ts';
export { createFakeExchangeSource } from './evidence/source.ts';
export type { EvidenceExchangeSource, ExchangeSourceResult, FakeSourceOptions } from './evidence/source.ts';
export { checkDestination, checkRedirect, classifyAddress } from './destinationGuard.ts';
export type {
  BlockedRange, GuardAllowed, GuardOptions, GuardReason, GuardRefused, GuardResult, Resolver,
} from './destinationGuard.ts';

export { GATEWAY_LIMITS, createTokenBuckets, normalizeHost, validateGatewayRequest } from './gatewayLimits.ts';
export type { GatewayRequest, GatewayRequestResult, TakeResult, TokenBucketOptions } from './gatewayLimits.ts';

export { secretEnvName, shellQuote, shellQuoteFor, toCurl } from './export/toCurl.ts';
export type { CurlShell, ToCurlOptions } from './export/toCurl.ts';
export { POSTMAN_V2_1_SCHEMA, toPostmanCollection } from './export/toPostmanCollection.ts';
export type {
  PostmanCollectionV21,
  PostmanExportFolder,
  PostmanExportInput,
  PostmanExportRequest,
  PostmanFolderItem,
  PostmanKv,
  PostmanRequestItem,
  PostmanUrl,
} from './export/toPostmanCollection.ts';

export {
  createAssertionContext,
  createAssertionRegistry,
  checkResponse,
  createDefaultAssertionRegistry,
  evaluateAssertions,
  extractValues,
  looksLikeCredentialSource,
  parseJsonPath,
  queryJsonPath,
  safeRegex,
  validateJsonSchema,
} from './assertions/index.ts';
export type {
  AssertionContext,
  AssertionOutcome,
  AssertionRegistry,
  AssertionResponse,
  AssertionResult,
  AssertionSummary,
  AssertionType,
  CheckReport,
  CheckResponseInput,
  ExtractionResult,
  ParseResult,
  SchemaOutcome,
} from './assertions/index.ts';

export { dataFileToDataSet, expandDataRows, parseCsv, previewDataSet } from './suites/data.ts';
export type { DataFileResult, DataRun } from './suites/data.ts';

export { canonicalJson, checkPack, readPack, toCsv, writePack } from './pack/index.ts';
export type { LoadedPack, PackFiles, PackFinding, PackInput, PackSuiteInput, ReadPackResult } from './pack/index.ts';
export { createSentTransport, isRepeatSafe, runSuite } from './suites/run.ts';
export type {
  AssertionRecord, LoadedStep, ResumeEntry, RunEventType, RunSink, RunSuiteResult, RunVerdict, SentProbe, StepOutcome,
  StepRecord, StepVerdict, SuiteRunnerPorts,
} from './suites/run.ts';

export { MAX_SCHEDULE_MINUTES, MIN_SCHEDULE_MINUTES, dueSchedules, nextSlotAfter, validEveryMinutes } from './suites/schedule.ts';
export type { DueRun, ScheduleState } from './suites/schedule.ts';

export {
  analyzeSpecImpact,
  diffSpecSnapshots,
  extractFieldsFromSchema,
  generateTestsFromSpec,
  normalizeOpenApiSpec,
  requestMatchesEndpoint,
  snapshotToOpenApiObject,
  validateOpenApiSpec,
} from './specHub/index.ts';
export type { GenerateTestsOptions, ImpactCandidateRequest, ImpactCandidateSuite } from './specHub/index.ts';

export {
  normalizeAssertionVerdict,
  sanitizePayloadForEvidence,
  sanitizeUrlForEvidence,
  wrapUntrustedAiContext,
} from './evidence/safety.ts';
export type {
  AssertionEvalInput,
  OmittedReason,
  SafeAssertionVerdict,
  SafeEvidenceBody,
} from './evidence/safety.ts';
export {
  buildBranchWebUrl,
  buildCommitWebUrl,
  buildNewPullRequestUrl,
  closePullRequest,
  commitChanges,
  compareBranches,
  compareCommits,
  compareFileTrees,
  computeContentHash,
  computeLineDiff,
  computeWorkingDiff,
  createBranch,
  createGitRemoteClient,
  createPullRequest,
  createStarterRepository,
  deleteBranch,
  deleteWorkingFile,
  discardWorkingChanges,
  findMergeBase,
  getBranch,
  getBranchHistory,
  getCommit,
  getHeadCommit,
  isValidBranchName,
  isValidRepoPath,
  mergePullRequest,
  parseRemoteUrl,
  prTerminology,
  providerDisplayName,
  renameBranch,
  rerunPullRequestPipeline,
  resetBranchToCommit,
  revertCommit,
  reviewPullRequest,
  rollbackFileToCommit,
  runPipelineChecks,
  scanFileForSecrets,
  scanFilesForSecrets,
  switchBranch,
  toBranchSlug,
  upsertWorkingFile,
} from './nativeGit/index.ts';
export type {
  DiffableFile,
  GitRemoteClientOptions,
  ParsedRemoteUrl,
  RemoteBranchInfo,
  RemoteCallResult,
  RemoteCommitInfo,
  RemotePullRequestResult,
  WorkflowFailure,
  WorkflowResult,
} from './nativeGit/index.ts';

export {
  DYNAMIC_TOKEN_CATALOG,
  appendMockHistory,
  applySimulatorScenario,
  applyStateMutations,
  createStarterOrderSimulator,
  createStarterPaymentMockServer,
  evaluateCondition,
  executeMockRoutes,
  executeMockServerRequest,
  executeSimulatorRequest,
  findMatchingRoute,
  findMatchingRule,
  generateMockServerFromOpenApiRaw,
  generateMockServerFromSnapshot,
  matchPathTemplate,
  normalizePath,
  redactMockHeaders,
  renderMockHeaders,
  renderMockTemplate,
  resolveActiveBehavior,
  resolveSimulatorService,
  runSimulatorFlow,
  toMockSlug,
} from './mockServer/index.ts';
export type {
  FlowRunSummary,
  FlowStepRunResult,
  GenerateMockOptions,
  MockExecutionOptions,
  MockExecutionResult,
  MockIncomingRequest,
  NormalizedMockRequest,
  RouteMatchResult,
  SimulatorExecutionResult,
  SimulatorRouteResolution,
  TemplateContext,
} from './mockServer/index.ts';
