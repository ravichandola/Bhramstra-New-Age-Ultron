import { BarChart3, Cloud, Database, FileCode2, FlaskConical, GitBranch, Network, Server, ToggleRight, FileText, History, KeyRound, Layers, LayoutDashboard, ListChecks, ListTree, Link2, Play, Plug, ScanLine, ShieldCheck, Terminal, Users, type LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Services } from '../application/ports';
import type { PageId, ScreenProps } from '../application/screen';
import type { FeatureId } from '../shared-kernel/features';
import { ActivityPage } from '../features/activity/ActivityPage';
import { SecurityPage } from '../features/security/SecurityPage';
import { ApiSuitesPage } from '../features/api-suites/ApiSuitesPage';
import { EvidencePage } from '../features/api-evidence/EvidencePage';
import { SpecHubPage } from '../features/spec-hub/SpecHubPage';
import { NativeGitPage } from '../features/native-git/NativeGitPage';
import { MockServersPage } from '../features/mock-servers/MockServersPage';
import { SimulatorPage } from '../features/simulator/SimulatorPage';
import { HostedAdminPage } from '../features/api-workbench/hosted/HostedAdminPage';
import { WorkbenchPage } from '../features/api-workbench/WorkbenchPage';
import { FeaturesPage } from '../features/feature-access/FeaturesPage';
import { FunctionalTestsPage } from '../features/functional-tests/FunctionalTestsPage';
import { CiTokensPage } from '../features/ci-tokens/CiTokensPage';
import { ConnectorsPage } from '../features/connectors/ConnectorsPage';
import { DataRegionPage } from '../features/data-region/DataRegionPage';
import { MembersPage } from '../features/members/MembersPage';
import { MetricsPage } from '../features/metrics/MetricsPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { ReportsPage } from '../features/reports/ReportsPage';
import { ReviewRulesPage } from '../features/review-rules/ReviewRulesPage';
import { RunsPage } from '../features/runs/RunsPage';
import { ScansPage } from '../features/scans/ScansPage';
import { SuitesPage } from '../features/suites/SuitesPage';
import { TestCaseListPage } from '../features/test-cases/TestCaseListPage';

export type PageGroup = 'Testing' | 'Insights' | 'Manage';

export interface PageEntry {
  id: PageId;
  label: string;
  group?: PageGroup;
  icon: LucideIcon;
  adminOnly: boolean;
  feature?: FeatureId;
  /** A service the page cannot work without; the page is hidden when it is missing. */
  requires?: keyof Services;
  Screen: ComponentType<ScreenProps>;
}

/** Only under `pnpm admin:dev`: a build drops it (and the page's code) because import.meta.env.DEV is false. */
const DEV_PAGES: PageEntry[] = import.meta.env.DEV
  ? [{ id: 'functional', label: 'Functional tests', group: 'Testing', icon: FlaskConical, adminOnly: false, requires: 'functional', Screen: FunctionalTestsPage }]
  : [];

/**
 * Every page of the sidebar, in its order. A new page is one entry here. `adminOnly` pages manage the workspace;
 * the others show the team's work and are open to every role. The database enforces the same.
 */
export const PAGES: ReadonlyArray<PageEntry> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, adminOnly: true, Screen: OverviewPage },
  { id: 'cases', feature: 'review', label: 'Test cases', group: 'Testing', icon: ListChecks, adminOnly: false, Screen: TestCaseListPage },
  { id: 'suites', feature: 'repository', label: 'Test suites', group: 'Testing', icon: Layers, adminOnly: false, Screen: SuitesPage },
  { id: 'runs', feature: 'runs', label: 'Test runs', group: 'Testing', icon: Play, adminOnly: false, Screen: RunsPage },
  { id: 'workbench', label: 'API Workbench', group: 'Testing', icon: Terminal, adminOnly: false, Screen: WorkbenchPage },
  { id: 'spec-hub', label: 'Spec Hub', group: 'Testing', icon: FileCode2, adminOnly: false, requires: 'specHub', Screen: SpecHubPage },
  { id: 'native-git', label: 'Native Git', group: 'Testing', icon: GitBranch, adminOnly: false, requires: 'nativeGit', Screen: NativeGitPage },
  { id: 'mock-servers', label: 'Mock Servers', group: 'Testing', icon: Server, adminOnly: false, requires: 'mockServers', Screen: MockServersPage },
  { id: 'simulator', label: 'Simulator', group: 'Testing', icon: Network, adminOnly: false, requires: 'simulator', Screen: SimulatorPage },
  { id: 'api-suites', label: 'API suites', group: 'Testing', icon: ListTree, adminOnly: false, requires: 'apiSuites', Screen: ApiSuitesPage },
  { id: 'evidence', label: 'API evidence', group: 'Testing', icon: Link2, adminOnly: false, Screen: EvidencePage },
  ...DEV_PAGES,
  { id: 'reports', feature: 'reports', label: 'Reports', group: 'Insights', icon: FileText, adminOnly: false, Screen: ReportsPage },
  { id: 'scans', feature: 'scan', label: 'Scans', group: 'Insights', icon: ScanLine, adminOnly: false, Screen: ScansPage },
  { id: 'metrics', feature: 'metrics', label: 'Team metrics', group: 'Insights', icon: BarChart3, adminOnly: false, Screen: MetricsPage },
  { id: 'members', label: 'Access and permissions', group: 'Manage', icon: Users, adminOnly: true, Screen: MembersPage },
  { id: 'security', label: 'Security Center', group: 'Manage', icon: ShieldCheck, adminOnly: false, Screen: SecurityPage },
  { id: 'features', label: 'Features', group: 'Manage', icon: ToggleRight, adminOnly: true, Screen: FeaturesPage },
  { id: 'connectors', feature: 'connectors', label: 'Connectors', group: 'Manage', icon: Plug, adminOnly: false, Screen: ConnectorsPage },
  { id: 'ci', label: 'CI tokens', group: 'Manage', icon: KeyRound, adminOnly: true, Screen: CiTokensPage },
  { id: 'rules', label: 'Sign-in and review rules', group: 'Manage', icon: ShieldCheck, adminOnly: true, Screen: ReviewRulesPage },
  { id: 'data', label: 'Data and region', group: 'Manage', icon: Database, adminOnly: true, Screen: DataRegionPage },
  { id: 'activity', label: 'Activity log', group: 'Manage', icon: History, adminOnly: true, Screen: ActivityPage },
  { id: 'workbench-admin', label: 'Workbench hosted', group: 'Manage', icon: Cloud, adminOnly: true, requires: 'hostedAdmin', Screen: HostedAdminPage },
];
