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

  it('a failure after the app asked for a sign-in the recording never had is reported as an expired login', () => {
    const r = aggregateAttempts(entry, [attempt({ status: 'failed', error: 'locator.click timed out', annotations: [{ type: 'session-expired', description: 'https://app.test/login' }] })], runDir);
    expect(r.error).toMatch(/^SESSION_EXPIRED: the app asked for a sign-in in the middle of the run/);
    expect(r.error).toContain('locator.click timed out');
    expect(aggregateAttempts(entry, [attempt({ status: 'failed', error: 'plain' })], runDir).error).toBe('plain');
  });

  it('a failure after a stand-in upload says the app may have refused the stand-in; a pass says nothing', () => {
    const upload = { type: 'upload', description: 'Stand-in file with the recorded name: avatar.jpg' };
    const r = aggregateAttempts(entry, [attempt({ status: 'failed', error: 'Text equals: Profile saved', annotations: [upload] })], runDir);
    expect(r.error).toBe('This run uploaded stand-in files, not the recorded ones (Stand-in file with the recorded name: avatar.jpg). The app may have refused them. Text equals: Profile saved');
    expect(aggregateAttempts(entry, [attempt({ annotations: [upload] })], runDir).error).toBeUndefined();
  });

  it('a run that landed on a site\'s captcha page says so instead of a bare timeout', () => {
    const error = 'page.waitForURL: Test ended. navigated to "https://www.google.com/sorry/index?continue=https://www.google.com/search%3Fq%3Dx"';
    const r = aggregateAttempts(entry, [attempt({ status: 'failed', error })], runDir);
    expect(r.error).toMatch(/^BOT_CHECK: the site showed its own captcha/);
    expect(r.error).toContain('google.com/sorry');
    expect(aggregateAttempts(entry, [attempt({ status: 'failed', error: 'expected /search' })], runDir).error).toBe('expected /search');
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
  it('takes screenshots in the spec (masked), retains the trace, one retry, one worker and the reporter', () => {
    const cfg = buildPlaywrightConfig({ outputDir: '/runs/r1/artifacts', headless: true });
    expect(cfg).toContain(`outputDir: "/runs/r1/artifacts"`);
    expect(cfg).toContain(`screenshot: 'off'`);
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

describe('executed steps', () => {
  const steps = [
    { title: 'Step 1: open', failed: false, durationMs: 40 },
    { title: 'Step 2: click Pay', failed: true, durationMs: 5000 },
  ];

  it('lists the steps that ran, in order, with their time', () => {
    const r = aggregateAttempts(entry, [attempt({ steps: [{ title: 'Step 1: open', failed: false, durationMs: 40 }, { title: 'Step 2: type', failed: false }] })], runDir);
    expect(r.steps).toEqual([
      { title: 'Step 1: open', status: 'passed', durationMs: 40 },
      { title: 'Step 2: type', status: 'passed' },
    ]);
  });

  it('takes the steps of the first failed attempt, so a passing retry does not hide the failure', () => {
    const r = aggregateAttempts(entry, [
      attempt({ retry: 0, status: 'failed', error: 'boom', steps }),
      attempt({ retry: 1, status: 'passed', steps: [{ title: 'Step 1: open', failed: false }] }),
    ], runDir);
    expect(r.status).toBe('flaky');
    expect(r.steps?.map((s) => s.status)).toEqual(['passed', 'failed']);
  });

  it('leaves the list out when nothing ran, and caps a very long one', () => {
    expect(aggregateAttempts(entry, [attempt({ status: 'skipped', steps: [] })], runDir).steps).toBeUndefined();
    const many = Array.from({ length: 400 }, (_, i) => ({ title: `Step ${i + 1}: ${'x'.repeat(500)}`, failed: false }));
    const r = aggregateAttempts(entry, [attempt({ steps: many })], runDir);
    expect(r.steps).toHaveLength(300);
    expect(r.steps![0]!.title.length).toBe(300);
  });
});

describe('steps joined with the spec plan', () => {
  const plan = JSON.stringify([
    { title: 'Step 1: Open', type: 'action', action: 'Open the page' },
    { title: 'Step 2: Enter the email', type: 'action', action: 'Enter the email', data: 'a@b.test', expected: 'It is accepted' },
    { title: 'Step 3: Check', type: 'check', action: 'Check the page', verify: 'Text equals: Hi', expected: 'A greeting' },
    { title: 'Step 4: Pay', type: 'action', action: 'Click Pay' },
    { title: 'Safety checks', type: 'safety', action: 'Watch the page', expected: 'No page error' },
  ]);
  const annotations = [{ type: 'steps', description: plan }];

  it('adds what each step did and expected, and marks the steps after a failure as not run', () => {
    const r = aggregateAttempts(entry, [attempt({
      status: 'failed', error: 'boom', annotations,
      steps: [{ title: 'Step 1: Open', failed: false, durationMs: 5 }, { title: 'Step 2: Enter the email', failed: false, durationMs: 9 }, { title: 'Step 3: Check', failed: true, durationMs: 700 }],
    })], runDir);
    expect(r.steps?.map((s) => [s.type, s.status])).toEqual([['action', 'passed'], ['action', 'passed'], ['check', 'failed'], ['action', 'not-run'], ['safety', 'not-run']]);
    expect(r.steps![1]).toEqual({ title: 'Step 2: Enter the email', status: 'passed', durationMs: 9, type: 'action', action: 'Enter the email', data: 'a@b.test', expected: 'It is accepted' });
    expect(r.steps![2]).toMatchObject({ verify: 'Text equals: Hi', expected: 'A greeting', durationMs: 700 });
    expect(r.steps![3]).not.toHaveProperty('durationMs');
    expect(r.failedStep).toBe('Step 3: Check');
  });

  it('a passing run has every planned step passed', () => {
    const ran = ['Step 1: Open', 'Step 2: Enter the email', 'Step 3: Check', 'Step 4: Pay', 'Safety checks'].map((title) => ({ title, failed: false, durationMs: 1 }));
    const r = aggregateAttempts(entry, [attempt({ annotations, steps: ran })], runDir);
    expect(r.steps?.every((s) => s.status === 'passed')).toBe(true);
    expect(r.steps).toHaveLength(5);
  });

  it('keeps a step the plan does not know, and works without a plan like before', () => {
    const r = aggregateAttempts(entry, [attempt({ annotations, steps: [{ title: 'Step 1: Open', failed: false }, { title: 'Extra', failed: false }] })], runDir);
    expect(r.steps?.at(-1)).toEqual({ title: 'Extra', status: 'passed' });
    const old = aggregateAttempts(entry, [attempt({ steps: [{ title: 'Step 1', failed: false }] })], runDir);
    expect(old.steps).toEqual([{ title: 'Step 1', status: 'passed' }]);
  });

  it('uses the plan of the first failed attempt', () => {
    const r = aggregateAttempts(entry, [
      attempt({ retry: 0, status: 'failed', error: 'x', annotations, steps: [{ title: 'Step 1: Open', failed: true }] }),
      attempt({ retry: 1, status: 'passed', annotations, steps: [{ title: 'Step 1: Open', failed: false }] }),
    ], runDir);
    expect(r.status).toBe('flaky');
    expect(r.steps![0]!.status).toBe('failed');
  });
});


describe('healed locators', () => {
  const heal = (o: Record<string, unknown>) => ({ type: 'bhramastra-heal', description: JSON.stringify(o) });

  it('carries the heals of a passing attempt into the result, one per action', () => {
    const r = aggregateAttempts(entry, [attempt({ annotations: [
      heal({ actionId: 'a1', candidateId: 'c2', selector: 'page.getByTestId("save")' }),
      heal({ actionId: 'a1', candidateId: 'c3', selector: 'x' }),
      { type: 'coverage', description: '1/2' },
    ] })], runDir);
    expect(r.healed).toEqual([{ actionId: 'a1', candidateId: 'c2', selector: 'page.getByTestId("save")' }]);
  });

  it('ignores malformed heal annotations', () => {
    const r = aggregateAttempts(entry, [attempt({ annotations: [
      { type: 'bhramastra-heal', description: 'not json' },
      { type: 'bhramastra-heal', description: '[1,2]' },
      heal({ actionId: 5, candidateId: 'c2', selector: 's' }),
      heal({ actionId: 'a1', candidateId: '', selector: 's' }),
      heal({ actionId: 'a'.repeat(500), candidateId: 'c', selector: 's' }),
      { type: 'bhramastra-heal' },
    ] })], runDir);
    expect(r.healed).toBeUndefined();
  });

  it('reports no heal for a failed test', () => {
    const r = aggregateAttempts(entry, [attempt({ status: 'failed', annotations: [heal({ actionId: 'a1', candidateId: 'c2', selector: 's' })] })], runDir);
    expect(r.healed).toBeUndefined();
  });
});
