import { describe, expect, it } from 'vitest';
import {
  CLI_EXIT,
  PACK_MANIFEST_VERSION,
  packFilePathSchema,
  packManifestSchema,
  packManifestVersionStatus,
  packSuiteFileSchema,
  publishSummarySchema,
  runReportSchema,
} from './pack.ts';

const id = '11111111-1111-4111-8111-111111111111';

describe('pack manifest version', () => {
  it.each([
    [PACK_MANIFEST_VERSION, 'current'],
    [PACK_MANIFEST_VERSION - 1, 'invalid'], // N-1 is 0 while N is 1: no earlier format exists yet
    [PACK_MANIFEST_VERSION + 1, 'newer'],
    [1.5, 'invalid'],
    ['1', 'invalid'],
    [undefined, 'invalid'],
  ])('reads %s as %s', (version, status) => {
    expect(packManifestVersionStatus(version)).toBe(status);
  });
});

describe('pack paths', () => {
  it.each(['requests/a.json', 'data/x.csv', 'suites/11111111-1111-4111-8111-111111111111.json'])('accepts %s', (p) => {
    expect(packFilePathSchema.safeParse(p).success).toBe(true);
  });
  it.each(['../requests/a.json', 'requests/../a.json', '/etc/passwd', 'requests/a/b.json', 'other/a.json', 'requests/a.txt', 'requests/.json'])('refuses %s', (p) => {
    expect(packFilePathSchema.safeParse(p).success).toBe(false);
  });
});

describe('manifest and suite file', () => {
  it('parses a minimal manifest and refuses an unknown key', () => {
    const base = { manifestVersion: 1, name: 'Checkout', requests: [], suites: [], environments: [] };
    expect(packManifestSchema.safeParse(base).success).toBe(true);
    expect(packManifestSchema.safeParse({ ...base, token: 'x' }).success).toBe(false);
  });
  it('keeps approval as a revision number or null', () => {
    const suite = { id, name: 'S', revision: 2, approvedRevision: 2, steps: [], dataFile: null };
    expect(packSuiteFileSchema.safeParse(suite).success).toBe(true);
    expect(packSuiteFileSchema.safeParse({ ...suite, approvedRevision: 0 }).success).toBe(false);
  });
});

describe('report schemas', () => {
  const totals = { rows: 1, steps: 1, passed: 1, failed: 0, errors: 0, unknown: 0, skipped: 0 };
  const report = {
    reportVersion: 1,
    tool: { name: 'bhramastra-api', version: '0.1.0' },
    pack: { name: 'Checkout' },
    suite: { id, name: 'S', revision: 1, approved: true },
    allowUnapproved: false,
    startedAt: '2027-01-08T09:00:00.000Z',
    durationMs: 12,
    outcome: 'passed',
    totals,
    rows: [{ index: 0, steps: [{ stepId: 's1', requestId: id, name: 'Get', status: 'passed', durationMs: 3, checks: [] }] }],
  };
  it('accepts a report and refuses an extra field', () => {
    expect(runReportSchema.safeParse(report).success).toBe(true);
    expect(runReportSchema.safeParse({ ...report, headers: [] }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...report, reportVersion: 2 }).success).toBe(false);
  });
  it('accepts a publish summary', () => {
    const summary = { reportVersion: 1, tool: report.tool, suite: { id, name: 'S', revision: 1 }, outcome: 'failed', startedAt: report.startedAt, durationMs: 1, totals, failures: [{ stepId: 's1', name: 'Get', status: 'failed', message: 'status was 500' }] };
    expect(publishSummarySchema.safeParse(summary).success).toBe(true);
  });
  it('has the four exit codes of the plan', () => {
    expect(CLI_EXIT).toEqual({ passed: 0, testFailures: 1, configuration: 2, toolError: 3 });
  });
});
