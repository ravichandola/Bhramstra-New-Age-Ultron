import {
  BarChart3, Database, ToggleRight, Zap, FileText, History, KeyRound, Layers, LayoutDashboard, ListChecks, Play, Plug, ScanLine, ShieldCheck, Users, type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { PageId, ScreenProps } from '../application/screen';
import type { FeatureId } from '../shared-kernel/features';
import { ActivityPage } from '../features/activity/ActivityPage';
import { ApiSuitesPage } from '../features/api-suites/ApiSuitesPage';
import { FeaturesPage } from '../features/feature-access/FeaturesPage';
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

/**
 * Every page of the sidebar, in its order. A new page is one entry here. `adminOnly` pages manage the workspace;
 * the others show the team's work and are open to every role. The database enforces the same.
 */
export const PAGES: ReadonlyArray<{ id: PageId; label: string; group?: PageGroup; icon: LucideIcon; adminOnly: boolean; feature?: FeatureId; Screen: ComponentType<ScreenProps> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, adminOnly: true, Screen: OverviewPage },
  { id: 'cases', feature: 'review', label: 'Test cases', group: 'Testing', icon: ListChecks, adminOnly: false, Screen: TestCaseListPage },
  { id: 'suites', feature: 'repository', label: 'Test suites', group: 'Testing', icon: Layers, adminOnly: false, Screen: SuitesPage },
  { id: 'runs', feature: 'runs', label: 'Test runs', group: 'Testing', icon: Play, adminOnly: false, Screen: RunsPage },
  { id: 'api-suites', feature: 'apiSuites', label: 'API suites', group: 'Testing', icon: Zap, adminOnly: false, Screen: ApiSuitesPage },
  { id: 'reports', feature: 'reports', label: 'Reports', group: 'Insights', icon: FileText, adminOnly: false, Screen: ReportsPage },
  { id: 'scans', feature: 'scan', label: 'Scans', group: 'Insights', icon: ScanLine, adminOnly: false, Screen: ScansPage },
  { id: 'metrics', feature: 'metrics', label: 'Team metrics', group: 'Insights', icon: BarChart3, adminOnly: false, Screen: MetricsPage },
  { id: 'members', label: 'Access and permissions', group: 'Manage', icon: Users, adminOnly: true, Screen: MembersPage },
  { id: 'features', label: 'Features', group: 'Manage', icon: ToggleRight, adminOnly: true, Screen: FeaturesPage },
  { id: 'connectors', feature: 'connectors', label: 'Connectors', group: 'Manage', icon: Plug, adminOnly: false, Screen: ConnectorsPage },
  { id: 'ci', label: 'CI tokens', group: 'Manage', icon: KeyRound, adminOnly: true, Screen: CiTokensPage },
  { id: 'rules', label: 'Sign-in and review rules', group: 'Manage', icon: ShieldCheck, adminOnly: true, Screen: ReviewRulesPage },
  { id: 'data', label: 'Data and region', group: 'Manage', icon: Database, adminOnly: true, Screen: DataRegionPage },
  { id: 'activity', label: 'Activity log', group: 'Manage', icon: History, adminOnly: true, Screen: ActivityPage },
];
