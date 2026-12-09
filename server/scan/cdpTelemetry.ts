import type { CDPSession, Page } from 'playwright';
import { resolveScanDiagnostics, type ScanDiagnostics } from '../../src/scan/contracts.ts';
import { startAuditsCollector, type AuditsCollector } from '../../src/scan/cdp/auditsCollector.ts';
import { collectAxObservations } from '../../src/scan/cdp/axCollector.ts';
import type { CdpTransport } from '../../src/scan/cdp/transport.ts';
import { startNetworkCollector, type NetworkCollector } from '../../src/scan/cdp/networkCollector.ts';
import { createPlaywrightTransport } from './cdpPlaywrightTransport.ts';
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

export async function attachCdpTelemetry(
  page: Page,
  diagnostics?: Partial<ScanDiagnostics>
): Promise<CdpTelemetrySession> {
  const enabled = resolveScanDiagnostics(diagnostics);
  let client: CDPSession | null = null;
  let profilerActive = false;
  let cpuProfilerActive = false;
  let cssTrackingActive = false;
  let audits: AuditsCollector | null = null;
  let network: NetworkCollector | null = null;
  let transport: CdpTransport | null = null;
  const cssSheetLengths = new Map<string, number>();

  try {
    client = await page.context().newCDPSession(page);
    await client.send('Performance.enable').catch(() => {});
    transport = createPlaywrightTransport(client);
    // Only start the collectors the user left enabled; each one costs time inside the scan budget.
    if (enabled.browserIssues) audits = await startAuditsCollector(transport).catch(() => null);
    if (enabled.network) network = await startNetworkCollector(transport).catch(() => null);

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

      // Read the AX tree while the page is still attached, before profilers are stopped.
      const ax = transport && enabled.accessibility ? await collectAxObservations(transport) : undefined;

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

      const telemetry = buildCdpCollectedTelemetry({
        perfMetrics: perfRes?.metrics,
        domCounters,
        jsCoverage,
        cssRuleUsage,
        cssSheetLengths,
        cpuProfile,
      });
      const auditsCollector = audits as AuditsCollector | null;
      const networkCollector = network as NetworkCollector | null;
      return {
        ...telemetry,
        ...(auditsCollector?.supported ? { auditIssues: auditsCollector.collect() } : {}),
        ...(networkCollector?.supported ? { network: networkCollector.collect() } : {}),
        ...(ax ? { ax } : {}),
      };
    } finally {
      await dispose();
    }
  };

  return { collect, dispose };
}
