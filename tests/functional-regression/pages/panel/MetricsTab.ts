import type { Locator } from '@playwright/test';
import { PanelBase } from './PanelBase';

export type MetricsView = 'performance' | 'explore' | 'compare' | 'activity';

/** Metrics: Web Vitals and activity of the recordings. */
export class MetricsTab extends PanelBase {
  view(view: MetricsView): Locator {
    return this.id(`metrics-view-${view}`);
  }
  vital(name: 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB'): Locator {
    return this.id(`vital-card-${name}`);
  }
  get exportJson(): Locator {
    return this.id('export-vitals-json');
  }
  get exportCsv(): Locator {
    return this.id('export-vitals-csv');
  }
  get clearHistory(): Locator {
    return this.id('metrics-clear-history-btn');
  }

  async open(view: MetricsView): Promise<void> {
    await this.view(view).click();
  }
}
