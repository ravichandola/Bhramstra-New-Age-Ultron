// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FullConfig, FullResult, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import EventsReporter, { testEndEvent } from './eventsReporter';

const ROOT = '/repo/tests/functional-regression';

/** A test as Playwright passes it to a reporter: only the parts the reporter reads. */
function fakeTest(over: { project?: string; retries?: number; title?: string } = {}): TestCase {
  const project = { type: 'project', project: () => ({ name: over.project ?? 'extension' }), parent: undefined };
  const describeSuite = { type: 'describe', parent: project };
  return {
    id: 'abc123',
    title: over.title ?? '@positive adds a mug',
    retries: over.retries ?? 0,
    parent: describeSuite,
    location: { file: `${ROOT}/extension/record.spec.ts`, line: 18, column: 3 },
    titlePath: () => ['', over.project ?? 'extension', 'extension/record.spec.ts', 'Extension: record', over.title ?? '@positive adds a mug'],
  } as unknown as TestCase;
}

function fakeResult(over: Partial<TestResult> = {}): TestResult {
  return { status: 'passed', duration: 1234, retry: 0, ...over } as TestResult;
}

describe('testEndEvent', () => {
  it('describes a passed test with its path from the suite folder and its project', () => {
    expect(testEndEvent(fakeTest(), fakeResult(), 4, ROOT)).toEqual({
      seq: 4, type: 'testEnd', id: 'abc123', title: 'Extension: record › @positive adds a mug',
      file: 'extension/record.spec.ts', line: 18, project: 'extension', status: 'passed', durationMs: 1234,
    });
  });

  it('keeps the error of a failed test without colour codes, cut to 4000 characters', () => {
    const message = `\u001b[31mExpected: 1\u001b[39m\n${'x'.repeat(5000)}`;
    const event = testEndEvent(fakeTest(), fakeResult({ status: 'failed', error: { message } }), 1, ROOT);
    expect(event).toMatchObject({ status: 'failed' });
    if (event.type !== 'testEnd') throw new Error('expected a testEnd event');
    expect(event.error?.startsWith('Expected: 1\n')).toBe(true);
    expect(event.error).toHaveLength(4000);
  });

  it('uses the error value when there is no message, and an unknown project counts as admin', () => {
    const event = testEndEvent(fakeTest({ project: 'other' }), fakeResult({ status: 'timedOut', error: { value: 'boom' } }), 2, ROOT);
    expect(event).toMatchObject({ project: 'admin', status: 'timedOut', error: 'boom' });
  });
});

describe('EventsReporter', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fr-events-'));
    file = join(dir, 'tests.ndjson');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const lines = () => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

  it('writes begin, each test and end as numbered JSON lines', () => {
    const reporter = new EventsReporter({ file, root: ROOT });
    reporter.onBegin({} as FullConfig, { allTests: () => [1, 2] } as unknown as Suite);
    reporter.onTestEnd(fakeTest(), fakeResult());
    reporter.onEnd({ status: 'passed' } as FullResult);
    expect(lines()).toEqual([
      { seq: 1, type: 'begin', total: 2 },
      expect.objectContaining({ seq: 2, type: 'testEnd', status: 'passed' }),
      { seq: 3, type: 'end', status: 'passed' },
    ]);
    expect(reporter.printsToStdio()).toBe(false);
  });

  it('skips a failed attempt that will be retried, and writes the last one', () => {
    const reporter = new EventsReporter({ file, root: ROOT });
    const test = fakeTest({ retries: 1 });
    reporter.onTestEnd(test, fakeResult({ status: 'failed', retry: 0 }));
    reporter.onTestEnd(test, fakeResult({ status: 'failed', retry: 1 }));
    expect(lines()).toEqual([expect.objectContaining({ seq: 1, status: 'failed' })]);
  });

  it('writes to tests.ndjson in FR_RUN_DIR when no file is given', () => {
    const before = process.env.FR_RUN_DIR;
    process.env.FR_RUN_DIR = dir;
    try {
      new EventsReporter({ root: ROOT }).onEnd({ status: 'interrupted' } as FullResult);
    } finally {
      if (before === undefined) delete process.env.FR_RUN_DIR;
      else process.env.FR_RUN_DIR = before;
    }
    expect(lines()).toEqual([{ seq: 1, type: 'end', status: 'interrupted' }]);
  });
});
