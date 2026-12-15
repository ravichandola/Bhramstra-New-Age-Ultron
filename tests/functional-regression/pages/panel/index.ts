import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { EXTENSION_PATH } from '../../../../e2e-backend/support';
import { ExportTab } from './ExportTab';
import { LoginScreen } from './LoginScreen';
import { MetricsTab } from './MetricsTab';
import { PanelShell } from './PanelShell';
import { RecordTab } from './RecordTab';
import { RepositoryTab } from './RepositoryTab';
import { ReviewTab } from './ReviewTab';
import { ScanTab } from './ScanTab';

export * from './PanelShell';

/**
 * The extension in its own Chromium profile, with the side panel open in a tab of the same window, and every
 * panel page object. `openApp` opens the web app under test in another tab of that window.
 */
export class ExtensionPanel {
  readonly login: LoginScreen;
  readonly shell: PanelShell;
  readonly record: RecordTab;
  readonly review: ReviewTab;
  readonly exporter: ExportTab;
  readonly repository: RepositoryTab;
  readonly scan: ScanTab;
  readonly metrics: MetricsTab;

  private constructor(readonly context: BrowserContext, readonly extensionId: string, readonly panel: Page) {
    this.login = new LoginScreen(panel);
    this.shell = new PanelShell(panel);
    this.record = new RecordTab(panel);
    this.review = new ReviewTab(panel);
    this.exporter = new ExportTab(panel);
    this.repository = new RepositoryTab(panel);
    this.scan = new ScanTab(panel);
    this.metrics = new MetricsTab(panel);
  }

  static async launch(): Promise<ExtensionPanel> {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: !process.env.HEADED,
      reducedMotion: 'reduce',
      acceptDownloads: true,
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionId = worker.url().split('/')[2] ?? '';
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 900 });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    return new ExtensionPanel(context, extensionId, panel);
  }

  /** Opens the app under test in a new tab and leaves the panel in place. */
  async openApp(url: string): Promise<Page> {
    const app = await this.context.newPage();
    await app.goto(url);
    return app;
  }

  /** Uses the panel without an account. */
  async asGuest(): Promise<this> {
    await this.login.continueAsGuest();
    await this.shell.expectReady();
    return this;
  }

  async signedInAs(email: string): Promise<this> {
    await this.login.signIn(email);
    await this.shell.expectSignedIn();
    return this;
  }

  async close(): Promise<void> {
    await this.context.close();
  }
}
