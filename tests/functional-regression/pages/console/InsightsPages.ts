import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Reports of finished runs. */
export class ReportsPage extends ConsoleBasePage {
  readonly label = 'Reports';
}

/** Scans shared by the team. */
export class ScansPage extends ConsoleBasePage {
  readonly label = 'Scans';

  get rows(): Locator {
    return this.page.getByTestId('scan-row');
  }
  get report(): Locator {
    return this.page.getByTestId('scan-report');
  }
}

/** Team metrics: Web Vitals per page and review numbers. */
export class MetricsPage extends ConsoleBasePage {
  readonly label = 'Team metrics';

  get table(): Locator {
    return this.page.getByTestId('metrics-table');
  }
  get rows(): Locator {
    return this.page.getByTestId('metrics-row');
  }
  get period(): Locator {
    return this.page.getByLabel('Period');
  }

  async expectPage(path: string): Promise<void> {
    await expect(this.rows.filter({ hasText: path }).first()).toBeVisible();
  }
}
