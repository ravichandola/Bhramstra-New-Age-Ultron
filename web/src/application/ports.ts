import type { FeatureId } from '../shared-kernel/features';
import type { AccountSecurity, WorkspaceSecurity } from './security';
import type { IssueTracker } from '../shared-kernel/issues';
import type { LogEntry } from '../domain/activity';
import type { ConnectorSettings, JiraAppInfo, JiraIssueLink, JiraIssueTypeOption, JiraProjectOption, McpTokenInfo } from '../domain/connectors';
import type { FunctionalRun, FunctionalSpec, StartFunctionalRun, TestEvent } from '../domain/functionalTests';
import type { EmailResult, PendingInvite } from '../domain/invites';
import type { RunQueueView } from '../domain/runRequests';
import type { SharedSuite, SuiteCandidate } from '../domain/suite';
import type { CiToken, RunReport, TeamMetric, TeamRun, TeamScan } from '../domain/reports';
import type { DraftContent, ReviewDecision, SharedTestCase, TestCaseSummary, WaitingCase } from '../domain/testCase';
import type { Me, Person, Settings, Workspace, WorkspaceRole } from '../domain/workspace';
import type { ProviderId } from '../shared-kernel/providers';
import type { LibraryCase } from '../domain/stepLibrary';
import type { HistoryBodyRef, OpenedHistoryEntry, ShareHistoryInput, SharedHistoryEntry } from '../domain/apiHistory';
import type { DomainProof, HostedSecret, UsageDay } from '../domain/hostedAdmin';
import type { EnvironmentSaveInput, EnvironmentSaveOutcome, EnvironmentSummary, OpenedEnvironment } from '../domain/environments';
import type { OpenedRequest, RevisionSummary, SaveOutcome, SavedFolder, SavedTree } from '../domain/savedRequests';
import type { ApiRun, ApiRunComparison, ApiRunDetail, ApiRunEvent, ApiRunRunner } from '../domain/apiRuns';
import type { ApiSuiteRevision, ApiSuiteSaveOutcome, ApiSuiteSummary, OpenedApiSuite } from '../domain/apiSuites';
import type { CoverageRow, EvidenceLink, KeptOperation } from '../domain/evidence';
import type { SpecDocument, SpecFormat, SpecSummary } from '../domain/specHub';
import type { GitRepository, MockHistoryEntry, MockServerConfig, SimulatorEnvironment, SpecSnapshot, SpecValidationReport } from '@bhramastra/api-contracts';
import type { ReusableBlock } from '../shared-kernel/testCases';
import type { EvidenceExchangeSource } from '@bhramastra/api-core';
import type {
  SavedRequestContent, SuiteDefinition, BridgeDefinition, ExecutionEvent, WorkbenchAttachment, WorkbenchHelloResponse, WorkbenchOAuthStartRequest, WorkbenchPortReply, WorkbenchRunnerState,
} from '@bhramastra/api-contracts';

/**
 * What the screens need from the outside world. Screens depend on these interfaces only; the Supabase
 * implementation is chosen once, in main.tsx. Every rule is enforced by the database; these only ask it.
 */

export interface AuthGateway {
  currentUser(): Promise<Me | null>;
  /** Returns how to stop listening. */
  onChange(listener: (user: Me | null) => void): () => void;
  signOut(): Promise<void>;
  /** False when the provider's sign-in could not start. */
  signInWithProvider(provider: ProviderId): Promise<boolean>;
  /** A sentence for the person when it failed, else null. */
  signInWithPassword(email: string, password: string): Promise<string | null>;
}

export interface WorkspaceRepository {
  mine(): Promise<Workspace[]>;
  rename(workspaceId: string, name: string): Promise<void>;
  remove(workspaceId: string, confirmName: string): Promise<void>;
  settings(workspaceId: string): Promise<Settings>;
  saveSettings(workspaceId: string, patch: Partial<Settings>): Promise<Settings>;
  apiWorkbenchEnabled(workspaceId: string): Promise<boolean>;
  setApiWorkbenchEnabled(workspaceId: string, enabled: boolean): Promise<boolean>;
  activity(workspaceId: string, limit?: number): Promise<LogEntry[]>;
}

export interface MemberRepository {
  list(workspaceId: string): Promise<Person[]>;
  pendingInvites(workspaceId: string): Promise<PendingInvite[]>;
  /** Creates or renews the invites; returns the ones made (people who are already members are skipped). */
  invite(workspaceId: string, emails: string[], role: WorkspaceRole): Promise<PendingInvite[]>;
  /** Never throws: the invites are already saved. */
  emailInvites(workspaceId: string, inviteIds: string[]): Promise<EmailResult>;
  revokeInvite(id: string): Promise<void>;
  setRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void>;
  remove(workspaceId: string, userId: string): Promise<void>;
  transferOwnership(workspaceId: string, userId: string): Promise<void>;
}

export interface TestCaseRepository {
  /** All non-deleted test cases, newest first. */
  list(workspaceId: string): Promise<TestCaseSummary[]>;
  /** Null when it was deleted or never shared here. */
  get(workspaceId: string, id: string): Promise<SharedTestCase | null>;
  /** Submitted and not yet decided, oldest first. */
  waitingForReview(workspaceId: string): Promise<WaitingCase[]>;
  blocks(workspaceId: string): Promise<ReusableBlock[]>;
  /** The approved version of every case that has one, with its recording, for the step library. */
  library(workspaceId: string): Promise<LibraryCase[]>;
  /** Shares the block unless it is already there. The id to use, which changes if that one was deleted. */
  addBlock(workspaceId: string, block: ReusableBlock): Promise<string>;
  saveDraft(workspaceId: string, id: string, patch: DraftContent, expectedRevision: number): Promise<SharedTestCase>;
  /** A new draft revision of an approved case; the approved one stays runnable. */
  startRevision(workspaceId: string, id: string): Promise<SharedTestCase>;
  submit(workspaceId: string, id: string, expectedRevision: number): Promise<SharedTestCase>;
  review(workspaceId: string, id: string, decision: ReviewDecision, comment: string | null, expectedRevision: number): Promise<SharedTestCase>;
}

export interface ReportRepository {
  runs(workspaceId: string, limit?: number): Promise<TeamRun[]>;
  /** Null when the run was removed (for example by the retention rules). */
  runReport(workspaceId: string, runId: string): Promise<RunReport | null>;
  scans(workspaceId: string, limit?: number): Promise<TeamScan[]>;
  teamMetrics(workspaceId: string, days?: number): Promise<TeamMetric[]>;
  /** A link to a private file that works for five minutes. */
  fileLink(path: string): Promise<string>;
  /** The text of a stored file (a scan's HTML report). */
  fileText(path: string): Promise<string>;
}

/** The workspace's automation suites. The side panel picks up every change. */
export interface SuiteRepository {
  list(workspaceId: string): Promise<SharedSuite[]>;
  candidates(workspaceId: string): Promise<SuiteCandidate[]>;
  create(workspaceId: string, suite: Omit<SharedSuite, 'updatedAt'>): Promise<void>;
  /** Refused when the suite changed since `updatedAt`. */
  save(workspaceId: string, suite: SharedSuite): Promise<void>;
  remove(workspaceId: string, id: string): Promise<void>;
}

/** Asking for a suite to be run. The extension of the person who asked runs it. */
export interface RunRequestRepository {
  /** The signed-in person's requests, and whether their extension is listening. */
  queue(workspaceId: string): Promise<RunQueueView>;
  /** `testCaseIds` null runs the whole suite; `workers` is how many tests go at the same time. */
  request(workspaceId: string, suiteId: string, testCaseIds: string[] | null, workers: number): Promise<void>;
  cancel(workspaceId: string, id: string): Promise<void>;
  /**
   * Calls `onChange(true)` while the person's side panel is present on their run channel, `false` when it is
   * not or the channel cannot be joined. Returns a function that stops watching. Optional: without it, the
   * console goes by when the panel last asked for work.
   */
  watchRunner?(workspaceId: string, onChange: (live: boolean) => void): () => void;
}

export interface CiTokenRepository {
  list(workspaceId: string): Promise<CiToken[]>;
  /** The token is returned once; only its hash is kept. */
  create(workspaceId: string, name: string): Promise<{ id: string; token: string }>;
  revoke(workspaceId: string, id: string): Promise<void>;
}

export interface ConnectorRepository {
  settings(workspaceId: string): Promise<ConnectorSettings>;
  saveSettings(workspaceId: string, patch: Partial<ConnectorSettings>): Promise<ConnectorSettings>;
  jiraApp(workspaceId: string): Promise<JiraAppInfo>;
  saveJiraApp(workspaceId: string, clientId: string, clientSecret: string): Promise<void>;
  startJiraConnect(workspaceId: string): Promise<string>;
  finishJiraConnect(code: string, state: string): Promise<void>;
  chooseJiraSite(workspaceId: string, cloudId: string): Promise<void>;
  disconnectJira(workspaceId: string): Promise<void>;
  jiraMetadata(workspaceId: string, projectKey?: string): Promise<{ projects: JiraProjectOption[]; issueTypes: JiraIssueTypeOption[] }>;
  recentJiraIssues(workspaceId: string): Promise<JiraIssueLink[]>;
  listMcpTokens(workspaceId: string): Promise<McpTokenInfo[]>;
  createMcpToken(workspaceId: string, name: string): Promise<{ id: string; token: string; hint: string; expiresAt: string }>;
  revokeMcpToken(workspaceId: string, id: string): Promise<void>;
}

/** How this deployment was built. */
export interface AppConfig {
  /** False when the Supabase address or key is missing. */
  configured: boolean;
  region: string | null;
  /** Optional link to install the extension, used in the invite message. */
  extensionUrl: string | null;
  /** Where the ci-suites Edge Function answers. */
  ciSuitesUrl: string | null;
}

/** Which features are switched off, per person. Everything not listed is on. */
export interface FeatureRepository {
  mine(workspaceId: string): Promise<string[]>;
  /** For owners and admins: the switched-off features by user id. */
  access(workspaceId: string): Promise<Record<string, string[]>>;
  set(workspaceId: string, userId: string, feature: FeatureId, enabled: boolean): Promise<void>;
}

export type FunctionalRunnerErrorKind = 'busy' | 'invalid' | 'forbidden' | 'offline' | 'failed';

/** Why the local test runner refused or failed; `active` names the run that is going when it is busy. */
export class FunctionalRunnerError extends Error {
  constructor(readonly kind: FunctionalRunnerErrorKind, message: string, readonly active?: string) {
    super(message);
  }
}

/**
 * The functional regression suite's runner on this computer, served by `pnpm admin:dev` only
 * (docs/plans/2026-12-16-functional-tests-console.md).
 */
export interface FunctionalRunner {
  specs(): Promise<FunctionalSpec[]>;
  runs(limit?: number): Promise<{ active: string | null; runs: FunctionalRun[] }>;
  /** A run and the test events after `after`; null when the run is gone. */
  progress(id: string, after: number): Promise<{ run: FunctionalRun; events: TestEvent[]; next: number } | null>;
  start(request: StartFunctionalRun): Promise<FunctionalRun>;
  cancel(id: string): Promise<void>;
  reportUrl(id: string): string;
}

export type ExtensionConnectionStatus = WorkbenchHelloResponse['status'] | 'unavailable';

export interface WorkbenchSendInput {
  userId: string;
  workspaceId: string;
  definition: BridgeDefinition;
  variables: Record<string, string>;
  attachments?: WorkbenchAttachment[];
  allowedHosts?: string[];
  /** Which runner sends. Absent means the browser runner. */
  runner?: 'browser' | 'companion';
  /** Scopes the Computer runner's cookie jar. */
  environmentId?: string;
}

/** What a send reports, in order. The last one has `final: true`, or is one of the stopping kinds. */
export type WorkbenchSendUpdate =
  | { kind: 'approval_required'; origin: string }
  | { kind: 'approved' }
  | { kind: 'event'; event: ExecutionEvent; final: boolean }
  | { kind: 'refused'; reason: WorkbenchRefusal }
  | { kind: 'interrupted' }
  | { kind: 'unavailable' }
  | { kind: 'incompatible' }
  | { kind: 'invalid_request' };

export type WorkbenchRefusal = Extract<WorkbenchPortReply, { type: 'BHRAMASTRA_WORKBENCH_REFUSED' }>['reason'];

/** Which of the named secrets this person has set in the extension for one address. Names only, never values. */
export interface SecretStatusInput { userId: string; workspaceId: string; origin: string; names: string[] }
export interface SecretStatusResult { status: ExtensionConnectionStatus; set: string[] }
export interface SecretSetupInput { userId: string; workspaceId: string; origin: string; name: string }

/**
 * OAuth 2.0 token questions for one request's settings and API origin. The Console sends the compiled settings (the
 * client secret is a name) and gets a status. It never sends or receives a token, a code or a client secret.
 */
export interface OAuthInput {
  userId: string;
  workspaceId: string;
  /** The API the token is for. */
  origin: string;
  oauth: WorkbenchOAuthStartRequest['oauth'];
}
export type OAuthTokenState = 'none' | 'valid' | 'expired' | 'refreshable';
export interface OAuthStatusResult {
  status: ExtensionConnectionStatus | 'invalid_settings';
  token: OAuthTokenState;
  /** Milliseconds since the epoch, or null when the provider gave no lifetime. */
  expiresAt: number | null;
  scope?: string;
  /** The address to add to the OAuth client (authorization code). */
  redirectUri?: string;
}
export interface OAuthStartResult {
  status: ExtensionConnectionStatus | 'opened' | 'busy' | 'invalid_settings' | 'missing_secret' | 'oauth_not_approved' | 'oauth_token_failed' | 'oauth_token_unreachable';
  /** A secret's name (missing_secret) or an RFC 6749 error name (oauth_token_failed). */
  name?: string;
}

export interface WorkbenchConnection {
  check(userId: string, workspaceId: string): Promise<ExtensionConnectionStatus>;
  /** Which runners can send now. `unavailable` when the extension does not answer (an older one has no list). */
  runners?(): Promise<WorkbenchRunnerState[] | 'unavailable'>;
  /**
   * Asks the extension which secrets are set. An extension that does not answer is `incompatible`: it is older than
   * secrets (the caller only asks after `check` said ready). The Console never sends or receives a value.
   */
  secretStatus(input: SecretStatusInput): Promise<SecretStatusResult>;
  /** Opens the extension window where the person types the value. 'opened' or 'busy' when it was allowed. */
  openSecretSetup(input: SecretSetupInput): Promise<ExtensionConnectionStatus | 'opened' | 'busy'>;
  /** Where the token for these settings stands on this computer. `incompatible` is an extension older than OAuth 2.0. */
  oauthStatus(input: OAuthInput): Promise<OAuthStatusResult>;
  /** Client credentials get the token now ('ready'); authorization code opens the extension's sign-in window ('opened'). */
  oauthStart(input: OAuthInput): Promise<OAuthStartResult>;
  /** Forgets the token for these settings on this computer. */
  oauthClear(input: OAuthInput): Promise<ExtensionConnectionStatus | 'invalid_settings'>;
  /** Sends one request through the extension. `cancel` asks the extension to stop it. */
  send(input: WorkbenchSendInput, onUpdate: (update: WorkbenchSendUpdate) => void): { cancel(): void };
}

/** Kept spec operations and the evidence links a person confirmed (plan 16). */
export interface EvidenceRepository {
  operations(workspaceId: string): Promise<KeptOperation[]>;
  links(workspaceId: string, stepRef?: string): Promise<EvidenceLink[]>;
  confirm(workspaceId: string, input: { operationId: string; stepRef: string; confidence: number; reason: string; requestId?: string }): Promise<{ id: string }>;
  remove(workspaceId: string, linkId: string): Promise<void>;
  coverage(workspaceId: string): Promise<CoverageRow[]>;
}

/** API specifications and immutable revisions stored for Design & Build (Spec Hub). */
export interface SpecHubRepository {
  list(workspaceId: string): Promise<SpecSummary[]>;
  get(workspaceId: string, specId: string): Promise<SpecDocument | null>;
  create(workspaceId: string, input: {
    title: string;
    source: string;
    format: SpecFormat;
    note?: string;
    snapshot: SpecSnapshot;
    validation: SpecValidationReport;
    contentHash: string;
    createdByName?: string | null;
  }): Promise<SpecDocument>;
  saveRevision(workspaceId: string, specId: string, input: {
    source: string;
    format: SpecFormat;
    note?: string;
    snapshot: SpecSnapshot;
    validation: SpecValidationReport;
    contentHash: string;
    createdByName?: string | null;
  }): Promise<SpecDocument>;
  rename(workspaceId: string, specId: string, title: string): Promise<void>;
  remove(workspaceId: string, specId: string): Promise<void>;
}

/** Native Git repository state stored per workspace. Remote access tokens are never persisted here. */
export interface NativeGitRepository {
  load(workspaceId: string): Promise<GitRepository | null>;
  save(workspaceId: string, repo: GitRepository): Promise<GitRepository>;
  initStarter(workspaceId: string, authorName: string, authorEmail: string): Promise<GitRepository>;
  reset(workspaceId: string, authorName: string, authorEmail: string): Promise<GitRepository>;
}

/** Standalone Mock Servers and request history stored per workspace. */
export interface MockServerRepository {
  list(workspaceId: string): Promise<MockServerConfig[]>;
  save(workspaceId: string, server: MockServerConfig): Promise<MockServerConfig>;
  remove(workspaceId: string, serverId: string): Promise<void>;
  history(workspaceId: string, serverId: string): Promise<MockHistoryEntry[]>;
  saveHistory(workspaceId: string, serverId: string, entries: MockHistoryEntry[]): Promise<void>;
}

/** Multi-service Simulator environments and trace history stored per workspace. */
export interface SimulatorRepository {
  list(workspaceId: string): Promise<SimulatorEnvironment[]>;
  save(workspaceId: string, env: SimulatorEnvironment): Promise<SimulatorEnvironment>;
  remove(workspaceId: string, envId: string): Promise<void>;
  history(workspaceId: string, envId: string): Promise<MockHistoryEntry[]>;
  saveHistory(workspaceId: string, envId: string, entries: MockHistoryEntry[]): Promise<void>;
}

/** Saved API Workbench requests, in folders, each save an immutable revision. */
export interface SavedRequestRepository {
  tree(workspaceId: string): Promise<SavedTree>;
  createFolder(workspaceId: string, parentId: string | null, name: string): Promise<SavedFolder>;
  renameFolder(workspaceId: string, id: string, name: string): Promise<void>;
  /** Returns how many requests were deleted with it. */
  deleteFolder(workspaceId: string, id: string): Promise<number>;
  /** The head, or a given revision. */
  open(workspaceId: string, id: string, revision?: number): Promise<OpenedRequest>;
  create(workspaceId: string, folderId: string, name: string, content: SavedRequestContent): Promise<OpenedRequest>;
  /** Saves as the next revision when nobody saved since `expectedRevision`. */
  save(workspaceId: string, id: string, content: SavedRequestContent, expectedRevision: number): Promise<SaveOutcome>;
  rename(workspaceId: string, id: string, name: string): Promise<void>;
  move(workspaceId: string, id: string, folderId: string): Promise<void>;
  duplicate(workspaceId: string, id: string, name: string): Promise<OpenedRequest>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Newest first. Pass the oldest revision seen as `before` for the next page. */
  revisions(workspaceId: string, id: string, before?: number): Promise<RevisionSummary[]>;
}

/** API Workbench suites: ordered steps that pin saved-request revisions, each save an immutable revision. */
export interface ApiSuiteRepository {
  list(workspaceId: string): Promise<ApiSuiteSummary[]>;
  /** The head, or a given revision. */
  open(workspaceId: string, id: string, revision?: number): Promise<OpenedApiSuite>;
  create(workspaceId: string, name: string, definition: SuiteDefinition): Promise<OpenedApiSuite>;
  /** Saves as the next revision when nobody saved since `expectedRevision`. Never moves the approved revision. */
  save(workspaceId: string, id: string, definition: SuiteDefinition, expectedRevision: number): Promise<ApiSuiteSaveOutcome>;
  /** Needs a reviewer, admin or owner who did not write that revision. */
  approve(workspaceId: string, id: string, revision: number): Promise<OpenedApiSuite>;
  rename(workspaceId: string, id: string, name: string): Promise<void>;
  remove(workspaceId: string, id: string): Promise<void>;
  /** Newest first. Pass the oldest revision seen as `before` for the next page. */
  revisions(workspaceId: string, id: string, before?: number): Promise<ApiSuiteRevision[]>;
}

/** Runs of API suites: start, follow, cancel and compare. Progress is read with `eventsAfter` so a reload resumes. */
export interface ApiRunRepository {
  /** The same idempotency key from the same person returns the run that already exists (`deduplicated`). */
  start(workspaceId: string, input: { suiteId: string; revision: number; environmentId?: string; runner: ApiRunRunner; idempotencyKey: string }): Promise<ApiRun & { deduplicated: boolean }>;
  list(workspaceId: string, suiteId?: string, before?: string): Promise<ApiRun[]>;
  open(workspaceId: string, runId: string): Promise<ApiRunDetail>;
  eventsAfter(workspaceId: string, runId: string, afterSeq: number): Promise<{ run: ApiRun; events: ApiRunEvent[] }>;
  cancel(workspaceId: string, runId: string): Promise<ApiRun>;
  compare(workspaceId: string, runId: string): Promise<ApiRunComparison>;
}

export interface EnvironmentRepository {
  list(workspaceId: string): Promise<EnvironmentSummary[]>;
  get(workspaceId: string, id: string, revision?: number): Promise<OpenedEnvironment>;
  save(workspaceId: string, input: EnvironmentSaveInput): Promise<EnvironmentSaveOutcome>;
  remove(workspaceId: string, id: string): Promise<void>;
}

export interface HistoryRepository {
  settings(workspaceId: string): Promise<{ retentionDays: number }>;
  list(workspaceId: string, before?: string): Promise<SharedHistoryEntry[]>;
  get(workspaceId: string, id: string): Promise<OpenedHistoryEntry>;
  share(workspaceId: string, input: ShareHistoryInput): Promise<{ id: string }>;
  remove(workspaceId: string, id: string): Promise<void>;
}

/** Puts a response body into workspace Storage and returns the reference. Behind a port so tests use a fake. */
export interface HistoryBodyUploader {
  upload(workspaceId: string, bytes: Uint8Array, contentType: string): Promise<HistoryBodyRef>;
}

/** Admin-only hosted secrets, usage, retention and proof of domain control (plan 14). No method returns a secret value. */
export interface HostedAdminRepository {
  listSecrets(workspaceId: string, environmentId: string): Promise<HostedSecret[]>;
  /** Write-only: the value goes to the server and is not returned. */
  setSecret(workspaceId: string, environmentId: string, key: string, value: string): Promise<void>;
  deleteSecret(workspaceId: string, environmentId: string, key: string): Promise<void>;
  usage(workspaceId: string, days?: number): Promise<UsageDay[]>;
  retentionDays(workspaceId: string): Promise<number>;
  setRetentionDays(workspaceId: string, days: number): Promise<number>;
  listDomains(workspaceId: string): Promise<DomainProof[]>;
  startDomainProof(workspaceId: string, host: string): Promise<DomainProof>;
  removeDomain(workspaceId: string, host: string): Promise<void>;
}

export interface Services {
  accountSecurity?: AccountSecurity;
  workspaceSecurity?: WorkspaceSecurity;
  config: AppConfig;
  auth: AuthGateway;
  workspaces: WorkspaceRepository;
  members: MemberRepository;
  testCases: TestCaseRepository;
  reports: ReportRepository;
  suites: SuiteRepository;
  runRequests: RunRequestRepository;
  ciTokens: CiTokenRepository;
  connectors: ConnectorRepository;
  issues: IssueTracker;
  features: FeatureRepository;
  /** Only under `pnpm admin:dev`: runs the functional tests on this computer. */
  functional?: FunctionalRunner;
  workbenchConnection?: WorkbenchConnection;
  specHub?: SpecHubRepository;
  nativeGit?: NativeGitRepository;
  mockServers?: MockServerRepository;
  simulator?: SimulatorRepository;
  savedRequests: SavedRequestRepository;
  evidence: EvidenceRepository;
  /** Where redacted browser exchanges come from. Absent until the extension capture (Browser platform C2) is connected. */
  evidenceSource?: EvidenceExchangeSource;
  environments?: EnvironmentRepository;
  apiSuites?: ApiSuiteRepository;
  apiRuns?: ApiRunRepository;
  history?: HistoryRepository;
  /** Not wired yet: sharing a body needs the Storage bucket. Without it the body option stays off. */
  historyBodies?: HistoryBodyUploader;
  hostedAdmin?: HostedAdminRepository;
}
