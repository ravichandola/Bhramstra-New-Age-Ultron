import { redactContext, redactResult } from '../../../src/regression/redact';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { buildJUnit, buildRunHtml, buildRunJson, type EvidenceContext, MAX_EMBEDDED_SCREENSHOTS, primaryScreenshot } from '../../../src/regression/report.ts';
import type { RegressionRun } from '../../../src/regression/types.ts';
import { buildZip, type ZipEntry } from './zip.ts';

export const REPORT_FILES = { html: 'report.html', json: 'report.json', xml: 'report.xml' } as const;
const RUN_RECORD = 'run.json';
const MAX_EMBED_BYTES = 1_500_000;
const MAX_CONTEXT_BYTES = 200_000;

/** The run as stored next to its evidence, so reports can be rebuilt and served after a restart. */
export function readRunRecord(runDir: string): RegressionRun | null {
  try {
    return JSON.parse(readFileSync(join(runDir, RUN_RECORD), 'utf8')) as RegressionRun;
  } catch {
    return null;
  }
}

/** The newest finished run of the same suite that started before this one. */
export function findPreviousRun(runsDir: string, run: Pick<RegressionRun, 'id' | 'suiteId' | 'startedAt'>): RegressionRun | undefined {
  let best: RegressionRun | undefined;
  let names: string[] = [];
  try {
    names = readdirSync(runsDir);
  } catch {
    return undefined;
  }
  for (const name of names) {
    if (name === run.id) continue;
    const rec = readRunRecord(join(runsDir, name));
    if (rec && rec.suiteId === run.suiteId && rec.startedAt < run.startedAt && (!best || rec.startedAt > best.startedAt)) best = rec;
  }
  return best;
}

function readSafe(file: string, maxBytes: number): Buffer | null {
  try {
    if (statSync(file).size > maxBytes) return null;
    return readFileSync(file);
  } catch {
    return null;
  }
}

/** Absolute path of an artifact inside the run folder, or null when the request tries to leave it. */
export function resolveRunFile(runDir: string, relative: string): string | null {
  if (!relative || relative.includes('\0') || relative.includes('\\') || relative.startsWith('/')) return null;
  const parts = relative.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  const root = resolve(runDir);
  const full = resolve(root, ...parts);
  return full.startsWith(root + sep) ? full : null;
}

export function writeRunReports(runDir: string, rawRun: RegressionRun, suiteName: string, rawPrevious?: RegressionRun): void {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  // Everything that reaches a report or the run record is redacted first (emails, phones, cards, tokens, passwords).
  const run: RegressionRun = { ...rawRun, results: rawRun.results.map(redactResult) };
  const previous = rawPrevious ? { ...rawPrevious, results: rawPrevious.results.map(redactResult) } : undefined;
  const screenshots: Record<string, string> = {};
  const contexts: Record<string, EvidenceContext> = {};
  for (const r of run.results) {
    if (r.status !== 'failed' && r.status !== 'flaky') continue;
    const shot = primaryScreenshot(r);
    if (shot && Object.keys(screenshots).length < MAX_EMBEDDED_SCREENSHOTS) {
      const file = resolveRunFile(runDir, shot.path);
      const bytes = file ? readSafe(file, MAX_EMBED_BYTES) : null;
      if (bytes) screenshots[shot.path] = `data:image/jpeg;base64,${bytes.toString('base64')}`;
    }
    const ctxRef = [...r.artifacts].filter((a) => a.kind === 'context').sort((a, b) => a.attempt - b.attempt)[0];
    const ctxFile = ctxRef ? resolveRunFile(runDir, ctxRef.path) : null;
    const ctxBytes = ctxFile ? readSafe(ctxFile, MAX_CONTEXT_BYTES) : null;
    if (ctxBytes) {
      try {
        const clean = redactContext(JSON.parse(ctxBytes.toString('utf8')) as EvidenceContext);
        contexts[r.testCaseId] = clean;
        // The copy kept in the run folder (and shared in the bundle) is the redacted one.
        if (ctxFile) writeFileSync(ctxFile, JSON.stringify(clean));
      } catch {
        // A damaged evidence file only loses that block.
      }
    }
  }
  const input = { run, suiteName, previous, screenshots, contexts };
  writeFileSync(join(runDir, RUN_RECORD), JSON.stringify(run));
  writeFileSync(join(runDir, REPORT_FILES.html), buildRunHtml(input));
  writeFileSync(join(runDir, REPORT_FILES.json), buildRunJson(input));
  writeFileSync(join(runDir, REPORT_FILES.xml), buildJUnit(input));
}

function walk(dir: string, prefix: string, out: ZipEntry[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const abs = join(dir, entry.name);
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(abs, name, out);
    else if (entry.isFile()) out.push({ name, data: readFileSync(abs) });
  }
}

/** Reports plus every screenshot, trace and context file of the run, for sharing with a developer. Nothing else. */
export function buildBundle(runDir: string): Buffer | null {
  if (!existsSync(runDir)) return null;
  const entries: ZipEntry[] = [];
  for (const name of [...Object.values(REPORT_FILES), RUN_RECORD]) {
    const file = join(runDir, name);
    if (existsSync(file)) entries.push({ name, data: readFileSync(file) });
  }
  const artifacts = join(runDir, 'artifacts');
  if (existsSync(artifacts)) walk(artifacts, 'artifacts', entries);
  return buildZip(entries);
}
