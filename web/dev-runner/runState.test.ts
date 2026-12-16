// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RUN_ID, type TestEvent } from '../src/domain/functionalTests';
import { applyEvents, finishRun, markInterrupted, newRun, newRunId, parseNdjson, parseRunRecord, publicRun, shortMessage } from './runState';

const START = new Date('2026-12-16T10:15:30.123Z');
const LATER = new Date('2026-12-16T10:16:30.123Z');
const request = { specs: ['admin/members.spec.ts'], grep: null, headed: false, rebuild: false };
const fresh = () => newRun('20261216T101530Z-abc123', request, START, 'server-1');

const testEnd = (seq: number, status: 'passed' | 'failed' | 'skipped' | 'timedOut', error?: string): TestEvent => ({
  seq, type: 'testEnd', id: `t${seq}`, title: `test ${seq}`, file: 'admin/members.spec.ts', line: seq, project: 'admin', status, durationMs: 5,
  ...(error ? { error } : {}),
});

describe('newRunId', () => {
  it('is the UTC start time and six characters, matching RUN_ID', () => {
    const id = newRunId(START, Buffer.from([0, 1, 25, 26, 35, 36]));
    expect(id).toBe('20261216T101530Z-abz09a');
    expect(RUN_ID.test(id)).toBe(true);
    expect(RUN_ID.test(newRunId(START))).toBe(true);
  });
});

describe('newRun', () => {
  it('starts as getting ready with the request and no counts', () => {
    expect(fresh()).toMatchObject({
      version: 1, status: 'preparing', phase: null, startedAt: START.toISOString(), specs: ['admin/members.spec.ts'],
      counts: { total: 0, done: 0, passed: 0, failed: 0, skipped: 0 }, pid: null, instance: 'server-1',
    });
  });
});

describe('applyEvents', () => {
  it('begin moves the run to its tests; each end counts', () => {
    const run = applyEvents(fresh(), [
      { seq: 1, type: 'begin', total: 4 }, testEnd(2, 'passed'), testEnd(3, 'skipped'), testEnd(4, 'failed', 'boom'), testEnd(5, 'timedOut'),
    ]);
    expect(run).toMatchObject({ status: 'running', phase: 'tests', phaseText: null, counts: { total: 4, done: 4, passed: 1, failed: 2, skipped: 1 } });
    expect(run.failures).toEqual([
      { title: 'test 4', file: 'admin/members.spec.ts', line: 4, message: 'boom' },
      { title: 'test 5', file: 'admin/members.spec.ts', line: 5, message: 'timedOut' },
    ]);
  });

  it('keeps the first lines of an error without colour codes', () => {
    const error = `\u001b[31mfirst\u001b[39m\n2\n3\n4\n5\n6\n7\n8`;
    const [failure] = applyEvents(fresh(), [testEnd(1, 'failed', error)]).failures;
    expect(failure?.message).toBe('first\n2\n3\n4\n5\n6');
    expect(shortMessage('x'.repeat(2000))).toHaveLength(1000);
  });

  it('keeps at most 50 failures but counts all of them', () => {
    const events = Array.from({ length: 60 }, (_, i) => testEnd(i + 1, 'failed'));
    const run = applyEvents(fresh(), events);
    expect(run.failures).toHaveLength(50);
    expect(run.counts.failed).toBe(60);
  });

  it('an end event changes nothing, and no events return the same record', () => {
    const run = fresh();
    expect(applyEvents(run, [])).toBe(run);
    expect(applyEvents(run, [{ seq: 1, type: 'end', status: 'passed' }])).toEqual(run);
  });
});

describe('parseNdjson', () => {
  it('reads complete lines and keeps a half-written last line for later', () => {
    const { events, rest } = parseNdjson('{"seq":1,"type":"begin","total":2}\n\n{"seq":2,"type":"te');
    expect(events).toEqual([{ seq: 1, type: 'begin', total: 2 }]);
    expect(rest).toBe('{"seq":2,"type":"te');
  });

  it('skips broken lines and lines that are not events', () => {
    expect(parseNdjson('not json\n{"a":1}\n{"seq":3,"type":"end","status":"passed"}\n')).toEqual({
      events: [{ seq: 3, type: 'end', status: 'passed' }], rest: '',
    });
    expect(parseNdjson('')).toEqual({ events: [], rest: '' });
  });
});

describe('finishRun', () => {
  const inTests = () => applyEvents(fresh(), [{ seq: 1, type: 'begin', total: 1 }]);
  const exit = { code: 0, cancelled: false, logTail: 'last lines', hasReport: true };

  it('passed when the tests ran and the child exited 0, with the duration', () => {
    expect(finishRun(inTests(), exit, LATER)).toMatchObject({ status: 'passed', finishedAt: LATER.toISOString(), durationMs: 60_000, hasReport: true, message: null });
  });

  it('failed when the tests ran and the child exited non-zero', () => {
    expect(finishRun(inTests(), { ...exit, code: 1 }, LATER).status).toBe('failed');
    expect(finishRun(inTests(), { ...exit, code: null }, LATER).status).toBe('failed');
  });

  it('error with the log tail when it stopped before the tests', () => {
    expect(finishRun(fresh(), { ...exit, code: 1, hasReport: false }, LATER)).toMatchObject({
      status: 'error', message: 'The run stopped before the tests started.\nlast lines', hasReport: false,
    });
  });

  it('error keeps a message set earlier (Docker, Supabase)', () => {
    const run = { ...fresh(), message: 'Docker is not installed.' };
    expect(finishRun(run, { ...exit, code: 1 }, LATER).message).toBe('Docker is not installed.');
  });

  it('cancelled wins over the exit code', () => {
    expect(finishRun(inTests(), { ...exit, code: 130, cancelled: true }, LATER).status).toBe('cancelled');
    expect(finishRun(fresh(), { ...exit, cancelled: true }, LATER).status).toBe('cancelled');
  });
});

describe('markInterrupted', () => {
  it('marks a going run interrupted and leaves a finished one alone', () => {
    expect(markInterrupted(fresh(), LATER)).toMatchObject({ status: 'interrupted', durationMs: 60_000, message: 'The dev server stopped during this run.' });
    const done = { ...fresh(), status: 'passed' as const };
    expect(markInterrupted(done, LATER)).toBe(done);
  });
});

describe('parseRunRecord', () => {
  const id = '20261216T101530Z-abc123';

  it('reads a good record', () => {
    expect(parseRunRecord(id, JSON.stringify(fresh()))).toEqual(fresh());
  });

  it.each([
    ['broken JSON', '{'],
    ['an empty file', ''],
    ['another version', JSON.stringify({ ...fresh(), version: 2 })],
    ['another id', JSON.stringify({ ...fresh(), id: '20261216T101530Z-zzzzzz' })],
    ['no counts', JSON.stringify({ ...fresh(), counts: undefined })],
  ])('turns %s into an error record dated by its id', (_name, text) => {
    expect(parseRunRecord(id, text)).toMatchObject({ id, status: 'error', message: 'This run record could not be read.', startedAt: '2026-12-16T10:15:30.000Z' });
  });
});

it('publicRun leaves out the process id and the server instance', () => {
  const run = publicRun({ ...fresh(), pid: 123 });
  expect(run).not.toHaveProperty('pid');
  expect(run).not.toHaveProperty('instance');
  expect(run.id).toBe('20261216T101530Z-abc123');
});
