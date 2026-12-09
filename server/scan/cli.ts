import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FAULT_KINDS,
  THROTTLE_PROFILE_IDS,
  type DomainProfileId,
  type FaultKind,
  type ScanDiagnostics,
  type ScanRequest,
  type ThrottleProfileId,
} from '../../src/scan/contracts.ts';
import {
  buildScanReport,
  buildScanReportJson,
  buildScanReportMarkdown,
} from '../../src/scan/report.ts';
import { runDeepCrawl } from './crawler.ts';

const DIAGNOSTIC_ALIASES: Record<string, keyof ScanDiagnostics> = {
  performance: 'performance',
  perf: 'performance',
  'browser-issues': 'browserIssues',
  audits: 'browserIssues',
  network: 'network',
  accessibility: 'accessibility',
  a11y: 'accessibility',
};

/** Parses `--skip-diagnostics perf,network` into disabled flags; returns the unknown names it could not map. */
export function parseSkippedDiagnostics(value: string | boolean | undefined): {
  diagnostics: Partial<ScanDiagnostics>;
  unknown: string[];
} {
  const diagnostics: Partial<ScanDiagnostics> = {};
  const unknown: string[] = [];
  if (typeof value !== 'string') return { diagnostics, unknown };
  for (const raw of value.split(',')) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    const key = DIAGNOSTIC_ALIASES[name];
    if (key) diagnostics[key] = false;
    else unknown.push(name);
  }
  return { diagnostics, unknown };
}

/** Parses `--throttle slow_4g` (or `all`) into throttle profiles, and returns names it could not map. */
export function parseThrottle(value: string | boolean | undefined): { profiles: ThrottleProfileId[]; unknown: string[] } {
  if (typeof value !== 'string') return { profiles: [], unknown: [] };
  const wanted = new Set<ThrottleProfileId>();
  const unknown: string[] = [];
  for (const raw of value.split(',')) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    if (name === 'all') THROTTLE_PROFILE_IDS.forEach((p) => wanted.add(p));
    else if ((THROTTLE_PROFILE_IDS as readonly string[]).includes(name)) wanted.add(name as ThrottleProfileId);
    else unknown.push(name);
  }
  return { profiles: THROTTLE_PROFILE_IDS.filter((p) => wanted.has(p)), unknown };
}

/** Parses `--faults http_500,network_error` (or `all`) into fault kinds, and returns names it could not map. */
export function parseFaults(value: string | boolean | undefined): { faults: FaultKind[]; unknown: string[] } {
  if (typeof value !== 'string') return { faults: [], unknown: [] };
  const wanted = new Set<FaultKind>();
  const unknown: string[] = [];
  for (const raw of value.split(',')) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    if (name === 'all') FAULT_KINDS.forEach((k) => wanted.add(k));
    else if ((FAULT_KINDS as readonly string[]).includes(name)) wanted.add(name as FaultKind);
    else unknown.push(name);
  }
  return { faults: FAULT_KINDS.filter((k) => wanted.has(k)), unknown };
}

function parseArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

export async function runCli(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const url = typeof args.url === 'string' ? args.url : '';
  if (!url) {
    console.error(
      'Usage: scan:cli --url <seedUrl> [--domain generic|ecommerce|banking] [--target <targetProfileId>] [--max-pages 5|15] [--max-depth 3] [--allowed-origin <origin>] [--storage-state <path>] [--skip-diagnostics performance,browser-issues,network,accessibility] [--faults http_500,network_error|all] [--throttle slow_4g|all] [--offline] [--out-json <path>] [--out-md <path>]'
    );
    return 1;
  }

  const domain = (
    args.domain === 'ecommerce' || args.domain === 'banking' ? args.domain : 'generic'
  ) as DomainProfileId;
  const maxPages = typeof args['max-pages'] === 'string' ? Number(args['max-pages']) : 5;
  const maxDepth = typeof args['max-depth'] === 'string' ? Number(args['max-depth']) : 3;
  const targetProfileId = typeof args.target === 'string' ? args.target : undefined;
  const allowedOrigin =
    typeof args['allowed-origin'] === 'string'
      ? args['allowed-origin']
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const allowReadonlySeedTarget = args['allow-public-readonly'] === true;
  const storageStatePath =
    typeof args['storage-state'] === 'string' ? args['storage-state'] : undefined;

  const skipped = parseSkippedDiagnostics(args['skip-diagnostics']);
  if (skipped.unknown.length > 0) {
    console.error(
      `Unknown diagnostic(s): ${skipped.unknown.join(', ')}. Valid: performance, browser-issues, network, accessibility.`
    );
    return 1;
  }

  const faults = parseFaults(args.faults);
  if (faults.unknown.length > 0) {
    console.error(`Unknown fault(s): ${faults.unknown.join(', ')}. Valid: ${FAULT_KINDS.join(', ')}, all.`);
    return 1;
  }

  const throttle = parseThrottle(args.throttle);
  if (throttle.unknown.length > 0) {
    console.error(`Unknown throttle profile(s): ${throttle.unknown.join(', ')}. Valid: ${THROTTLE_PROFILE_IDS.join(', ')}, all.`);
    return 1;
  }

  const request: ScanRequest = {
    requestId: `cli-${Date.now()}`,
    mode: 'deep',
    targetUrl: url,
    domainProfileId: domain,
    targetProfileId,
    maxPages,
    maxDepth,
    checkInteractions: args['no-interactions'] !== true,
    diagnostics: skipped.diagnostics,
    resilience: faults.faults.length > 0 ? { faults: faults.faults } : undefined,
    throttling: throttle.profiles.length > 0 ? { profiles: throttle.profiles } : undefined,
    checkOffline: args.offline === true ? true : undefined,
  };

  const run = await runDeepCrawl(request, {
    extraAllowedOrigins: allowedOrigin,
    allowReadonlySeedTarget,
    storageStatePath,
  });

  const report = buildScanReport(run);
  const jsonText = buildScanReportJson(report);
  const mdText = buildScanReportMarkdown(report);

  if (typeof args['out-json'] === 'string') {
    await fs.mkdir(path.dirname(args['out-json']), { recursive: true });
    await fs.writeFile(args['out-json'], jsonText, 'utf8');
  }
  if (typeof args['out-md'] === 'string') {
    await fs.mkdir(path.dirname(args['out-md']), { recursive: true });
    await fs.writeFile(args['out-md'], mdText, 'utf8');
  }

  console.log(jsonText);
  return run.status === 'failed' ? 1 : 0;
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}
