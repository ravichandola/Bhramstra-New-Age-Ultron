// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunReport } from '@bhramastra/api-contracts';
import { toJUnit } from './junit.ts';
import { buildPublishSummary } from './publish.ts';

const id = '11111111-1111-4111-8111-111111111111';
const step = (over: Partial<RunReport['rows'][0]['steps'][0]>) => ({ stepId: 's', requestId: id, name: 'Get <orders> & "more"', status: 'passed' as const, durationMs: 12, checks: [], ...over });
const report = (steps: RunReport['rows'][0]['steps']): RunReport => ({
  reportVersion: 1, tool: { name: 'bhramastra-api', version: '0.1.0' }, pack: { name: 'P' },
  suite: { id, name: 'Smoke', revision: 1, approved: true }, allowUnapproved: false,
  startedAt: '2027-01-08T09:00:00.000Z', durationMs: 50, outcome: 'failed',
  totals: { rows: 1, steps: steps.length, passed: 0, failed: 0, errors: 0, unknown: 0, skipped: 0 },
  rows: [{ index: 0, steps }],
});

const full = report([
  step({ stepId: 'a', status: 'failed', httpStatus: 500, checks: [{ label: 'status eq', verdict: 'failed', message: 'status was 500' }, { label: 'header x', verdict: 'not_checked', message: 'The variable v is not set.' }, { label: 'jsonPath $.id exists', verdict: 'passed' }] }),
  step({ stepId: 'b', status: 'unknown', message: 'dropped' }),
  step({ stepId: 'c', status: 'error', message: 'timed out' }),
  step({ stepId: 'd', status: 'skipped', message: 'Not run: an earlier step failed.' }),
  step({ stepId: 'e', status: 'failed', message: 'No checks are saved and the status was 503.' }),
]);

describe('toJUnit', () => {
  const xml = toJUnit(full);
  it('writes one testcase per step and per check, with the right kinds', () => {
    expect(xml.match(/<testcase /g)).toHaveLength(8);
    expect(xml).toContain('<failure message="status was 500" type="failure"/>');
    expect(xml).toContain('<skipped message="The variable v is not set."/>');
    expect(xml.match(/type="error"/g)).toHaveLength(2); // unknown and error
    expect(xml).toContain('name="Get &lt;orders&gt; &amp; &quot;more&quot;"');
  });
  it('counts in the header', () => {
    expect(xml).toMatch(/<testsuite [^>]*tests="8" failures="2" errors="2" skipped="2"/);
  });
  const hasXmllint = spawnSync('xmllint', ['--version']).status !== null;
  it.skipIf(!hasXmllint)('is valid against the vendored JUnit schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bhx-junit-'));
    const file = join(dir, 'junit.xml');
    writeFileSync(file, xml);
    const result = spawnSync('xmllint', ['--noout', '--schema', join(import.meta.dirname, '__fixtures__/junit.xsd'), file], { encoding: 'utf8' });
    expect(result.stderr).toContain('validates');
    expect(result.status).toBe(0);
  });
});

describe('buildPublishSummary', () => {
  it('keeps totals and failing steps only', () => {
    const summary = buildPublishSummary(full);
    expect(summary.failures.map((f) => f.stepId)).toEqual(['a', 'b', 'c', 'e']);
    expect(Object.keys(summary).sort()).toEqual(['durationMs', 'failures', 'outcome', 'reportVersion', 'startedAt', 'suite', 'tool', 'totals']);
  });
});
