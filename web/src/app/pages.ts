import type { ComponentType } from 'react';
import type { PageId, ScreenProps } from '../application/screen';
import { ActivityPage } from '../features/activity/ActivityPage';
import { CiTokensPage } from '../features/ci-tokens/CiTokensPage';
import { ConnectorsPage } from '../features/connectors/ConnectorsPage';
import { DataRegionPage } from '../features/data-region/DataRegionPage';
import { MembersPage } from '../features/members/MembersPage';
import { MetricsPage } from '../features/metrics/MetricsPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { ReviewRulesPage } from '../features/review-rules/ReviewRulesPage';
import { RunsPage } from '../features/runs/RunsPage';
import { ScansPage } from '../features/scans/ScansPage';
import { TestCaseListPage } from '../features/test-cases/TestCaseListPage';

/** Every page of the sidebar. A new page is one entry here. */
export const PAGES: ReadonlyArray<{ id: PageId; label: string; adminOnly: boolean; Screen: ComponentType<ScreenProps> }> = [
  { id: 'overview', label: 'Overview', adminOnly: true, Screen: OverviewPage },
  { id: 'cases', label: 'Test cases', adminOnly: false, Screen: TestCaseListPage },
  { id: 'members', label: 'Members and invites', adminOnly: true, Screen: MembersPage },
  { id: 'runs', label: 'Regression runs', adminOnly: true, Screen: RunsPage },
  { id: 'scans', label: 'Scans', adminOnly: true, Screen: ScansPage },
  { id: 'metrics', label: 'Team metrics', adminOnly: true, Screen: MetricsPage },
  { id: 'ci', label: 'CI tokens', adminOnly: true, Screen: CiTokensPage },
  { id: 'connectors', label: 'Connectors', adminOnly: false, Screen: ConnectorsPage },
  { id: 'rules', label: 'Sign-in and review rules', adminOnly: true, Screen: ReviewRulesPage },
  { id: 'data', label: 'Data and region', adminOnly: true, Screen: DataRegionPage },
  { id: 'activity', label: 'Activity log', adminOnly: true, Screen: ActivityPage },
];
