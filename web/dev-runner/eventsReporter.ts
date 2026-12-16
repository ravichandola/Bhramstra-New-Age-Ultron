import { appendFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import { FUNCTIONAL_AREAS, stripAnsi, type FunctionalArea, type TestEvent } from '../src/domain/functionalTests';

/** The longest error text kept per test; the HTML report has the rest. */
const MAX_ERROR = 4000;

/** The project a test belongs to, as one of the suite's areas. */
function areaOf(test: TestCase): FunctionalArea {
  let suite: Suite | undefined = test.parent;
  while (suite && suite.type !== 'project') suite = suite.parent;
  const name = suite?.project()?.name;
  return FUNCTIONAL_AREAS.find((a) => a === name) ?? 'admin';
}

/** The event for one finished test. Pure, so it can be tested without Playwright. */
export function testEndEvent(test: TestCase, result: TestResult, seq: number, root: string): TestEvent {
  const error = result.error?.message ?? result.error?.value;
  return {
    seq,
    type: 'testEnd',
    id: test.id,
    title: test.titlePath().slice(3).join(' › ') || test.title,
    file: relative(root, test.location.file).split('\\').join('/'),
    line: test.location.line,
    project: areaOf(test),
    status: result.status,
    durationMs: result.duration,
    ...(error ? { error: stripAnsi(error).slice(0, MAX_ERROR) } : {}),
  };
}

/**
 * Writes one JSON line per event to `<FR_RUN_DIR>/tests.ndjson`, so the dev server runner can show each result as it
 * happens. Lines are appended synchronously, so the file stays readable if the run is killed.
 */
export default class EventsReporter implements Reporter {
  private seq = 0;
  private readonly file: string;
  private readonly root: string;

  constructor(options: { file?: string; root?: string } = {}) {
    const dir = process.env.FR_RUN_DIR ?? '';
    this.file = options.file ?? join(dir, 'tests.ndjson');
    this.root = options.root ?? join(import.meta.dirname, '../../tests/functional-regression');
  }

  printsToStdio(): boolean {
    return false;
  }

  private write(event: TestEvent): void {
    appendFileSync(this.file, `${JSON.stringify(event)}\n`);
  }

  onBegin(_config: FullConfig, suite: Suite): void {
    this.write({ seq: ++this.seq, type: 'begin', total: suite.allTests().length });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    // A retried test reports each attempt; only the last one counts.
    if (result.status !== 'passed' && result.status !== 'skipped' && result.retry < test.retries) return;
    this.write(testEndEvent(test, result, ++this.seq, this.root));
  }

  onEnd(result: FullResult): void {
    this.write({ seq: ++this.seq, type: 'end', status: result.status });
  }
}
