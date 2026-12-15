import type { Page } from '@playwright/test';
import { ActivityPage } from './ActivityPage';
import { CiTokensPage } from './CiTokensPage';
import { ConnectorsPage } from './ConnectorsPage';
import { ConsoleShell } from './ConsoleShell';
import { ConsoleSignInPage } from './ConsoleSignInPage';
import { DataRegionPage } from './DataRegionPage';
import { FeaturesPage } from './FeaturesPage';
import { MetricsPage, ReportsPage, ScansPage } from './InsightsPages';
import { MembersPage } from './MembersPage';
import { NoWorkspacePage } from './NoWorkspacePage';
import { OverviewPage } from './OverviewPage';
import { RulesPage } from './RulesPage';
import { RunsPage } from './RunsPage';
import { SuitesPage } from './SuitesPage';
import { TestCaseDetailPage } from './TestCaseDetailPage';
import { TestCasesPage } from './TestCasesPage';

export * from './ConsoleShell';
export type { FeatureId } from './FeaturesPage';
export type { RoleLabel } from './MembersPage';

/** Every Admin Console page object for one browser page. */
export class AdminConsole {
  readonly signIn: ConsoleSignInPage;
  readonly shell: ConsoleShell;
  readonly noWorkspace: NoWorkspacePage;
  readonly overview: OverviewPage;
  readonly testCases: TestCasesPage;
  readonly testCase: TestCaseDetailPage;
  readonly suites: SuitesPage;
  readonly runs: RunsPage;
  readonly reports: ReportsPage;
  readonly scans: ScansPage;
  readonly metrics: MetricsPage;
  readonly members: MembersPage;
  readonly features: FeaturesPage;
  readonly connectors: ConnectorsPage;
  readonly ciTokens: CiTokensPage;
  readonly rules: RulesPage;
  readonly dataRegion: DataRegionPage;
  readonly activity: ActivityPage;

  constructor(readonly page: Page) {
    this.signIn = new ConsoleSignInPage(page);
    this.shell = new ConsoleShell(page);
    this.noWorkspace = new NoWorkspacePage(page);
    this.overview = new OverviewPage(page);
    this.testCases = new TestCasesPage(page);
    this.testCase = new TestCaseDetailPage(page);
    this.suites = new SuitesPage(page);
    this.runs = new RunsPage(page);
    this.reports = new ReportsPage(page);
    this.scans = new ScansPage(page);
    this.metrics = new MetricsPage(page);
    this.members = new MembersPage(page);
    this.features = new FeaturesPage(page);
    this.connectors = new ConnectorsPage(page);
    this.ciTokens = new CiTokensPage(page);
    this.rules = new RulesPage(page);
    this.dataRegion = new DataRegionPage(page);
    this.activity = new ActivityPage(page);
  }
}
