import type { CDPSession, Page } from 'playwright';
import {
  buildCdpCollectedTelemetry,
  type CdpCollectedTelemetry,
  type CssRuleUsageEntry,
  type RawV8CpuProfile,
  type V8ScriptCoverage,
} from '../../src/collector/cdpParser.ts';

export type { CdpCollectedTelemetry };

export interface CdpTelemetrySession {
  collect: () => Promise<CdpCollectedTelemetry>;
  dispose: () => Promise<void>;
}

export async function attachCdpTelemetry(page: Page): Promise<CdpTelemetrySession> {
  let client: CDPSession | null = null;
  let profilerActive = false;
  let cpuProfilerActive = false;
  let cssTrackingActive = false;
  const cssSheetLengths = new Map<string, number>();

  try {
    client = await page.context().newCDPSession(page);
    await client.send('Performance.enable').catch(() => {});

    await client.send('Profiler.enable').catch(() => {});
    await client.send('Profiler.setSamplingInterval', { interval: 200 }).catch(() => {});
    await client
      .send('Profiler.start')
      .then(() => {
        cpuProfilerActive = true;
      })
      .catch(() => {});
    await client
      .send('Profiler.startPreciseCoverage', { callCount: false, detailed: true })
      .then(() => {
        profilerActive = true;
      })
      .catch(() => {});

    client.on(
      'CSS.styleSheetAdded',
      (ev: { header?: { styleSheetId?: string; length?: number } }) => {
        if (ev.header?.styleSheetId && typeof ev.header.length === 'number') {
          cssSheetLengths.set(ev.header.styleSheetId, ev.header.length);
        }
      }
    );
    await client.send('DOM.enable').catch(() => {});
    await client.send('CSS.enable').catch(() => {});
    await client
      .send('CSS.startRuleUsageTracking')
      .then(() => {
        cssTrackingActive = true;
      })
      .catch(() => {});
  } catch {
    client = null;
  }

  let disposed = false;

  const dispose = async () => {
    if (disposed || !client) return;
    disposed = true;
    await client.detach().catch(() => {});
  };

  const collect = async (): Promise<CdpCollectedTelemetry> => {
    if (!client || disposed) return { source: 'cdp' };

    try {
      const perfRes = (await client.send('Performance.getMetrics').catch(() => null)) as
        | { metrics?: Array<{ name: string; value: number }> }
        | null;

      const domCounters = (await client.send('Memory.getDOMCounters').catch(() => null)) as
        | { documents?: number; nodes?: number; jsEventListeners?: number }
        | null;

      let jsCoverage: V8ScriptCoverage[] | undefined;
      if (profilerActive) {
        const covRes = (await client
          .send('Profiler.takePreciseCoverage')
          .catch(() => null)) as { result?: V8ScriptCoverage[] } | null;
        await client.send('Profiler.stopPreciseCoverage').catch(() => {});
        jsCoverage = covRes?.result;
      }

      let cpuProfile: RawV8CpuProfile | undefined;
      if (cpuProfilerActive) {
        const profRes = (await client
          .send('Profiler.stop')
          .catch(() => null)) as { profile?: RawV8CpuProfile } | null;
        cpuProfilerActive = false;
        cpuProfile = profRes?.profile;
      }

      let cssRuleUsage: CssRuleUsageEntry[] | undefined;
      if (cssTrackingActive) {
        const cssRes = (await client
          .send('CSS.stopRuleUsageTracking')
          .catch(() => null)) as { ruleUsage?: CssRuleUsageEntry[] } | null;
        cssRuleUsage = cssRes?.ruleUsage;
      }

      return buildCdpCollectedTelemetry({
        perfMetrics: perfRes?.metrics,
        domCounters,
        jsCoverage,
        cssRuleUsage,
        cssSheetLengths,
        cpuProfile,
      });
    } finally {
      await dispose();
    }
  };

  return { collect, dispose };
}
