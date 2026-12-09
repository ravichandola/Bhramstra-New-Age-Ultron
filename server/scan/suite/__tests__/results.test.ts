import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPlaywrightConfig, REPORTER_SOURCE, specFileName } from '../playwrightConfig.ts';
import { parseReporterLine, runEnvironment } from '../runner.ts';
import { aggregateAttempts, relativeArtifactPath, type RawAttempt } from '../results.ts';

const runDir = join('/tmp', 'runs', 'r1');
const entry = { testCaseId: 'tc1', title: 'Checkout' };
const attempt = (o: Partial<RawAttempt>): RawAttempt => ({ retry: 0, status: 'passed', durationMs: 100, ...o });

describe('aggregateAttempts', () => {
  it('passed on the first attempt is passed', () => {
    expect(aggregateAttempts(entry, [attempt({})], runDir)).toMatchObject({ status: 'passed', attempts: 1, durationMs: 100 });
  });

  it('passed only on a retry is flaky and keeps the first failure', () => {
    const r = aggregateAttempts(entry, [
      attempt({ retry: 1, status: 'passed' }),
      attempt({
        retry: 0, status: 'failed', error: '\u001b[31mexpect failed\u001b[39m',
        steps: [{ title: 'Step 1: ok', failed: false }, { title: 'Step 2: click', failed: true }],
        attachments: [{ name: 'screenshot', path: join(runDir, 'artifacts', 't1', 'test-failed-1.png') }],
      }),
    ], runDir);
    expect(r).toMatchObject({ status: 'flaky', attempts: 2, durationMs: 200, failedStep: 'Step 2: click', error: 'expect failed' });
    expect(r.artifacts).toEqual([{ kind: 'screenshot', path: 'artifacts/t1/test-failed-1.png', attempt: 0 }]);
  });

  it('failed on every attempt is failed, with screenshot and trace from both', () => {
    const files = (n: number) => [
      { name: 'screenshot', path: join(runDir, 'a', `s${n}.png`) },
      { name: 'trace', path: join(runDir, 'a', `t${n}.zip`) },
    ];
    const r = aggregateAttempts(entry, [
      attempt({ status: 'failed', error: 'x', attachments: files(0) }),
      attempt({ retry: 1, status: 'timedOut', error: 'y', attachments: files(1) }),
    ], runDir);
    expect(r.status).toBe('failed');
    expect(r.artifacts.map((a) => `${a.kind}:${a.attempt}`)).toEqual(['screenshot:0', 'trace:0', 'screenshot:1', 'trace:1']);
    expect(r.error).toBe('x');
  });

  it('skipped stays skipped, and coverage is read from the annotation', () => {
    expect(aggregateAttempts(entry, [attempt({ status: 'skipped' })], runDir).status).toBe('skipped');
    expect(aggregateAttempts(entry, [attempt({ annotations: [{ type: 'coverage', description: '2/5' }] })], runDir).coverage).toEqual({ asserted: 2, steps: 5 });
  });

  it('truncates a long error and ignores attachments outside the run folder', () => {
    const r = aggregateAttempts(entry, [
      attempt({ status: 'failed', error: 'e'.repeat(5000), attachments: [{ name: 'screenshot', path: '/etc/passwd' }, { name: 'trace', path: join(runDir, '..', 'other', 't.zip') }] }),
    ], runDir);
    expect(r.error).toHaveLength(2000);
    expect(r.artifacts).toEqual([]);
  });
});

describe('relativeArtifactPath', () => {
  it('only returns paths inside the run folder', () => {
    expect(relativeArtifactPath(runDir, join(runDir, 'a', 'b.png'))).toBe('a/b.png');
    expect(relativeArtifactPath(runDir, runDir)).toBeNull();
    expect(relativeArtifactPath(runDir, 'relative/x.png')).toBeNull();
  });
});

describe('parseReporterLine', () => {
  it('reads reporter lines and ignores everything else', () => {
    const line = `@@BH ${JSON.stringify({ type: 'attempt-end', file: '/w/t001.spec.ts', retry: 1, final: true, status: 'passed', durationMs: 12 })}`;
    expect(parseReporterLine(line)).toMatchObject({ type: 'attempt-end', retry: 1, final: true, status: 'passed', durationMs: 12 });
    expect(parseReporterLine('Running 3 tests using 1 worker')).toBeNull();
    expect(parseReporterLine('@@BH {not json')).toBeNull();
    expect(parseReporterLine('@@BH {"type":1}')).toBeNull();
  });
});

describe('playwright config and environment', () => {
  it('uses failure-only screenshot, retained trace, one retry, one worker and the reporter', () => {
    const cfg = buildPlaywrightConfig({ outputDir: '/runs/r1/artifacts', headless: true });
    expect(cfg).toContain(`outputDir: "/runs/r1/artifacts"`);
    expect(cfg).toContain(`screenshot: { mode: 'only-on-failure', fullPage: true }`);
    expect(cfg).toContain(`trace: 'retain-on-failure'`);
    expect(cfg).toContain('retries: 1');
    expect(cfg).toContain('workers: 1');
    expect(cfg).toContain('headless: true');
    expect(cfg).toContain('video: \'off\'');
    expect(cfg).not.toContain('storageState');
    expect(buildPlaywrightConfig({ outputDir: '/o', headless: false, storageState: '/home/u/.bhramastra/auth/x.json' })).toContain('storageState: "/home/u/.bhramastra/auth/x.json"');
  });

  it('adds a setup project that the tests depend on', () => {
    const cfg = buildPlaywrightConfig({ outputDir: '/o', headless: true, setup: { stateFile: '/auth/s.json' } });
    expect(cfg).toContain(`name: 'setup'`);
    expect(cfg).toContain(`dependencies: ['setup']`);
  });

  it('names spec files by position and never takes a name from the caller', () => {
    expect(specFileName(0)).toBe('t001.spec.ts');
    expect(specFileName(41)).toBe('t042.spec.ts');
  });

  it('the reporter source is valid JavaScript', () => {
    expect(() => new Function(REPORTER_SOURCE.replace('export default class', 'return class'))).not.toThrow();
  });

  it('strips address, login and input variables from the child environment', () => {
    const env = runEnvironment({ PATH: '/bin', BASE_URL: 'https://prod', AUTH_STATE_PATH: '/x', PARAM_1: 'v', UPLOAD_2: 'f', KEEP: '1' }, 'https://staging.example.com');
    expect(env).toMatchObject({ PATH: '/bin', KEEP: '1', BASE_URL: 'https://staging.example.com' });
    expect(env).not.toHaveProperty('AUTH_STATE_PATH');
    expect(env).not.toHaveProperty('PARAM_1');
    expect(env).not.toHaveProperty('UPLOAD_2');
    expect(runEnvironment({ BASE_URL: 'https://prod' }, undefined)).not.toHaveProperty('BASE_URL');
  });
});
