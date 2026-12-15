import { randomBytes } from 'node:crypto';
import {
  isActive, RUN_ID, stripAnsi, type FunctionalFailure, type FunctionalRun, type RunStatus, type StartFunctionalRun, type TestEvent,
} from '../src/domain/functionalTests';

/**
 * A run's record and how it changes. Pure apart from `newRunId` (random), so every transition is unit tested.
 * On disk a record also holds the child's process id and which dev server started it; the API never sends those.
 */
export interface StoredRun extends FunctionalRun {
  pid: number | null;
  instance: string;
}

const MAX_FAILURES = 50;
const MAX_MESSAGE_LINES = 6;
const MAX_MESSAGE = 1000;

/** `20261216T101530Z-k3f9qa`: the start time, so ids sort by time, and six random characters. */
export function newRunId(now: Date, random = randomBytes(6)): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return `${stamp}-${[...random].map((b) => letters[b % letters.length]).join('')}`;
}

export function newRun(id: string, request: StartFunctionalRun, now: Date, instance: string): StoredRun {
  return {
    version: 1, id, status: 'preparing', phase: null, phaseText: 'Getting ready', startedAt: now.toISOString(),
    finishedAt: null, durationMs: null, specs: request.specs, grep: request.grep, headed: request.headed, built: false,
    counts: { total: 0, done: 0, passed: 0, failed: 0, skipped: 0 }, failures: [], message: null, hasReport: false,
    pid: null, instance,
  };
}

/** The first lines of an error, without colour codes: enough to see what broke. */
export function shortMessage(text: string): string {
  return stripAnsi(text).split('\n').slice(0, MAX_MESSAGE_LINES).join('\n').trim().slice(0, MAX_MESSAGE);
}

/** Applies new events, in order, to a run record. */
export function applyEvents<T extends FunctionalRun>(run: T, events: readonly TestEvent[]): T {
  let next = run;
  for (const event of events) {
    if (event.type === 'begin') {
      next = { ...next, status: 'running', phase: 'tests', phaseText: null, counts: { ...next.counts, total: event.total } };
    } else if (event.type === 'testEnd') {
      const c = { ...next.counts, done: next.counts.done + 1 };
      if (event.status === 'passed') c.passed += 1;
      else if (event.status === 'skipped') c.skipped += 1;
      else c.failed += 1;
      let failures = next.failures;
      if (event.status !== 'passed' && event.status !== 'skipped' && failures.length < MAX_FAILURES) {
        const failure: FunctionalFailure = { title: event.title, file: event.file, line: event.line, message: shortMessage(event.error ?? event.status) };
        failures = [...failures, failure];
      }
      next = { ...next, counts: c, failures };
    }
  }
  return next;
}

/** Splits NDJSON into events. A last line without its newline is still being written, so it waits. */
export function parseNdjson(text: string): { events: TestEvent[]; rest: string } {
  const end = text.lastIndexOf('\n');
  const complete = end === -1 ? '' : text.slice(0, end);
  const events: TestEvent[] = [];
  for (const line of complete.split('\n')) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as TestEvent;
      if (typeof event.seq === 'number' && typeof event.type === 'string') events.push(event);
    } catch {
      // A broken line is skipped; the HTML report still has the test.
    }
  }
  return { events, rest: text.slice(end + 1) };
}

export interface Exit {
  code: number | null;
  cancelled: boolean;
  /** The end of the log, shown when the run stopped before its tests. */
  logTail: string;
  hasReport: boolean;
}

/** The record once the child has exited. */
export function finishRun<T extends FunctionalRun>(run: T, exit: Exit, now: Date): T {
  // The begin event (Playwright started its tests) is what moves a run to running.
  const reachedTests = run.status === 'running';
  let status: RunStatus;
  if (exit.cancelled) status = 'cancelled';
  else if (!reachedTests) status = 'error';
  else status = exit.code === 0 ? 'passed' : 'failed';
  const message = status === 'error' ? run.message ?? `The run stopped before the tests started.\n${exit.logTail}`.trim() : run.message;
  return {
    ...run, status, phaseText: null, finishedAt: now.toISOString(), durationMs: now.getTime() - Date.parse(run.startedAt),
    message, hasReport: exit.hasReport,
  };
}

/** A run that was going when its dev server stopped. */
export function markInterrupted<T extends FunctionalRun>(run: T, now: Date): T {
  if (!isActive(run)) return run;
  return {
    ...run, status: 'interrupted', phaseText: null, finishedAt: now.toISOString(),
    durationMs: now.getTime() - Date.parse(run.startedAt), message: run.message ?? 'The dev server stopped during this run.',
  };
}

/** Reads a record from disk. Anything unreadable becomes an error record instead of breaking the list. */
export function parseRunRecord(id: string, text: string): StoredRun {
  try {
    const value = JSON.parse(text) as Partial<StoredRun>;
    if (value.version === 1 && value.id === id && RUN_ID.test(id) && value.counts && Array.isArray(value.failures)) return value as StoredRun;
  } catch {
    // Falls through to the error record.
  }
  return {
    ...newRun(id, { specs: [], grep: null, headed: false, rebuild: false }, new Date(0), ''),
    startedAt: idTime(id), status: 'error', phaseText: null, message: 'This run record could not be read.',
  };
}

/** The start time written in a run id, for records that cannot be read. */
function idTime(id: string): string {
  const m = id.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z` : new Date(0).toISOString();
}

/** What the API sends: the record without the process id or dev server instance. */
export function publicRun(run: StoredRun): FunctionalRun {
  const { pid: _pid, instance: _instance, ...rest } = run;
  return rest;
}
