import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RegressionRun } from '../../../../src/regression/types.ts';
import { buildBundle, findPreviousRun, readRunRecord, resolveRunFile, writeRunReports } from '../reportFiles.ts';
import { pruneRunFolders } from '../retention.ts';
import { buildZip, crc32 } from '../zip.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'bh-rep-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Reads a zip back by hand: central directory, inflate, crc. */
function readZip(zip: Buffer): Record<string, Buffer> {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  const out: Record<string, Buffer> = {};
  for (let i = 0; i < count; i += 1) {
    expect(zip.readUInt32LE(p)).toBe(0x02014b50);
    const method = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(body) : body;
    expect(crc32(data)).toBe(crc);
    out[name] = Buffer.from(data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe('zip', () => {
  it('writes an archive that reads back byte for byte', () => {
    const big = Buffer.from('abc'.repeat(5000));
    const files = readZip(buildZip([{ name: 'a.txt', data: Buffer.from('hello') }, { name: 'dir/big.txt', data: big }, { name: 'empty', data: Buffer.alloc(0) }]));
    expect(Object.keys(files)).toEqual(['a.txt', 'dir/big.txt', 'empty']);
    expect(files['a.txt']!.toString()).toBe('hello');
    expect(files['dir/big.txt']!.equals(big)).toBe(true);
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});

const run = (id: string, startedAt: number, status: 'failed' | 'passed' = 'failed', shot?: string): RegressionRun => ({
  id, suiteId: 'default-suite', startedAt, durationMs: 100, baseUrl: '', outcome: 'completed',
  summary: { total: 1, passed: status === 'passed' ? 1 : 0, failed: status === 'failed' ? 1 : 0, flaky: 0, skipped: 0 },
  results: [{
    testCaseId: 't1', title: 'Checkout', status, attempts: 1, durationMs: 50, error: 'boom',
    artifacts: shot ? [{ kind: 'screenshot', path: shot, attempt: 0 }, { kind: 'context', path: 'artifacts/t1/context.json', attempt: 0 }] : [],
  }],
});

describe('writeRunReports and bundle', () => {
  it('shows the failing test screenshot in the HTML report and writes JSON, JUnit and a record', () => {
    const runDir = join(dir, 'run-aaaaaaaa');
    mkdirSync(join(runDir, 'artifacts', 't1'), { recursive: true });
    writeFileSync(join(runDir, 'artifacts', 't1', 'screenshot.jpeg'), Buffer.from('JPEGDATA'));
    writeFileSync(join(runDir, 'artifacts', 't1', 'trace.zip'), Buffer.from('TRACE'));
    writeFileSync(join(runDir, 'artifacts', 't1', 'context.json'), JSON.stringify({ url: 'http://x/pay', consoleErrors: ['kaboom'], failedRequests: ['GET /a -> 500'] }));
    writeRunReports(runDir, run('run-aaaaaaaa', 1000, 'failed', 'artifacts/t1/screenshot.jpeg'), 'My suite');

    const html = readFileSync(join(runDir, 'report.html'), 'utf8');
    expect(html).toContain(`src="data:image/jpeg;base64,${Buffer.from('JPEGDATA').toString('base64')}"`);
    expect(html).toContain('kaboom');
    expect(html).toContain('GET /a -&gt; 500');
    expect(JSON.parse(readFileSync(join(runDir, 'report.json'), 'utf8')).results[0].artifacts[0].path).toBe('artifacts/t1/screenshot.jpeg');
    expect(readFileSync(join(runDir, 'report.xml'), 'utf8')).toContain('<failure');
    expect(readRunRecord(runDir)?.id).toBe('run-aaaaaaaa');

    // Something else in the folder (a stray file) is never put in the bundle.
    writeFileSync(join(runDir, 'secret-notes.txt'), 'nope');
    const files = readZip(buildBundle(runDir)!);
    expect(Object.keys(files).sort()).toEqual(['artifacts/t1/context.json', 'artifacts/t1/screenshot.jpeg', 'artifacts/t1/trace.zip', 'report.html', 'report.json', 'report.xml', 'run.json']);
    expect(files['artifacts/t1/trace.zip']!.toString()).toBe('TRACE');
  });

  it('does not embed a screenshot path that leaves the run folder', () => {
    const runDir = join(dir, 'run-bbbbbbbb');
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(dir, 'outside.jpeg'), 'OUTSIDE');
    writeRunReports(runDir, run('run-bbbbbbbb', 1, 'failed', '../outside.jpeg'), 'S');
    expect(readFileSync(join(runDir, 'report.html'), 'utf8')).not.toContain(Buffer.from('OUTSIDE').toString('base64'));
  });

  it('compares with the previous run of the same suite', () => {
    const a = join(dir, 'run-11111111');
    const b = join(dir, 'run-22222222');
    writeRunReports(a, run('run-11111111', 1000, 'failed'), 'S');
    const second = run('run-22222222', 2000, 'passed');
    const prev = findPreviousRun(dir, second);
    expect(prev?.id).toBe('run-11111111');
    writeRunReports(b, second, 'S', prev);
    expect(readFileSync(join(b, 'report.html'), 'utf8')).toMatch(/Fixed \(1\)/);
    expect(findPreviousRun(dir, run('run-11111111', 1000))).toBeUndefined();
  });

  it('has no bundle for an unknown run', () => {
    expect(buildBundle(join(dir, 'missing'))).toBeNull();
  });
});

describe('resolveRunFile', () => {
  it('only resolves paths inside the run folder', () => {
    const runDir = join(dir, 'r');
    expect(resolveRunFile(runDir, 'artifacts/t1/a.png')).toBe(join(runDir, 'artifacts', 't1', 'a.png'));
    for (const bad of ['../x', 'artifacts/../../x', '/etc/passwd', 'a\\b', 'a//b', '', './a', 'a/\0b']) expect(resolveRunFile(runDir, bad)).toBeNull();
  });
});

describe('pruneRunFolders', () => {
  const make = (name: string, ageDays: number, now: number) => {
    const p = join(dir, name);
    mkdirSync(p);
    const t = new Date(now - ageDays * 86_400_000);
    utimesSync(p, t, t);
  };

  it('keeps the newest 10 and drops anything older than 7 days, leaving other files alone', () => {
    const now = Date.now();
    for (let i = 0; i < 12; i += 1) make(`run-${String(i).padStart(8, '0')}`, i / 10, now);
    make('run-old00000', 9, now);
    mkdirSync(join(dir, 'not a run'));
    writeFileSync(join(dir, 'notes.txt'), 'x');
    const removed = pruneRunFolders(dir, { now });
    expect(removed.sort()).toEqual(['run-00000010', 'run-00000011', 'run-old00000']);
    expect(existsSync(join(dir, 'not a run'))).toBe(true);
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
    expect(existsSync(join(dir, 'run-00000000'))).toBe(true);
  });

  it('never removes the run in progress', () => {
    const now = Date.now();
    make('run-active00', 30, now);
    expect(pruneRunFolders(dir, { now, protect: ['run-active00'] })).toEqual([]);
    expect(pruneRunFolders(join(dir, 'missing'))).toEqual([]);
  });
});
