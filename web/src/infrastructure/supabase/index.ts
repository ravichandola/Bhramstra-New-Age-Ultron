import { createIssueTracker } from '../../shared-kernel/issues';
import type { AppConfig, Services } from '../../application/ports';
import { appConfig } from '../config';
import { supabaseApiRunRepository } from './apiRunRepository';
import { supabaseApiSuiteRepository } from './apiSuiteRepository';
import { supabaseAuthGateway } from './authGateway';
import { supabaseAccountSecurity, supabaseWorkspaceSecurity } from './accountSecurity';
import { supabaseCiTokenRepository } from './ciTokenRepository';
import { supabaseConnectorRepository } from './connectorRepository';
import { supabaseEvidenceRepository } from './evidenceRepository';
import { supabaseEnvironmentRepository } from './environmentRepository';
import { supabaseHistoryRepository } from './historyRepository';
import { supabaseHostedAdminRepository } from './hostedAdminRepository';
import { supabaseFeatureRepository } from './featureRepository';
import { browserClient, type ClientProvider } from './client';
import { supabaseMemberRepository } from './memberRepository';
import { supabaseReportRepository } from './reportRepository';
import { supabaseSavedRequestRepository } from './savedRequestRepository';
import { supabaseRunRequestRepository } from './runRequestRepository';
import { supabaseSuiteRepository } from './suiteRepository';
import { supabaseTestCaseRepository } from './testCaseRepository';
import { supabaseWorkspaceRepository } from './workspaceRepository';
import { createLocalSpecHubRepository } from '../workbench/localSpecHubRepository';
import { createLocalNativeGitRepository } from '../workbench/localNativeGitRepository';
import { createLocalMockServerRepository, createLocalSimulatorRepository } from '../workbench/localMockRepository';

export function createSupabaseServices(db: ClientProvider = browserClient, config: AppConfig = appConfig): Services {
  return {
    config,
    auth: supabaseAuthGateway(db),
    accountSecurity: supabaseAccountSecurity(db),
    workspaceSecurity: supabaseWorkspaceSecurity(db),
    workspaces: supabaseWorkspaceRepository(db),
    members: supabaseMemberRepository(db),
    testCases: supabaseTestCaseRepository(db),
    reports: supabaseReportRepository(db),
    suites: supabaseSuiteRepository(db),
    runRequests: supabaseRunRequestRepository(db),
    ciTokens: supabaseCiTokenRepository(db),
    connectors: supabaseConnectorRepository(db),
    features: supabaseFeatureRepository(db),
    savedRequests: supabaseSavedRequestRepository(db),
    specHub: createLocalSpecHubRepository(),
    nativeGit: createLocalNativeGitRepository(),
    mockServers: createLocalMockServerRepository(),
    simulator: createLocalSimulatorRepository(),
    evidence: supabaseEvidenceRepository(db),
    environments: supabaseEnvironmentRepository(db),
    apiSuites: supabaseApiSuiteRepository(db),
    apiRuns: supabaseApiRunRepository(db),
    history: supabaseHistoryRepository(db),
    hostedAdmin: supabaseHostedAdminRepository(db),
    issues: createIssueTracker((body) => db().functions.invoke('jira', { body })),
  };
}
