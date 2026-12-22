import { describe, expect, it } from 'vitest';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { createPreparer } from '../../features/regression/preparer';
import { buildCiProject } from '../ciExport';
import { addItems, newSuite, syncSuiteItems } from '../suite';
import { crc32Bytes, zipTextFiles } from '../zipStore';

const session = {
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as RecordingSession;
const act: ActionItem = {
  id: 'a', sessionId: 's1', step: 1, kind: 'click', label: 'button "Load"', timestamp: 1,
  selector: '[data-testid="load"]', durationMs: 0, result: 'Clicked',
};
const base = generateTestCase(session, [act], []);
const approved: TestCase = { ...base, id: 'tc1', title: 'Load the shop', status: 'approved', reviewer: 'Rita', decidedAt: 1, recording: snapshotRecording(session, [act], []) };
const draft: TestCase = { ...base, id: 'tc2', title: 'Draft one', status: 'draft' };

describe('buildCiProject', () => {
  const suite = { ...syncSuiteItems(addItems(newSuite(), [approved.id, draft.id]), [approved, draft]), baseUrl: 'https://staging.example.com' };
  const { files, skipped } = buildCiProject(suite, [approved, draft]);
  const get = (p: string) => files.find((f) => f.path === p)?.content ?? '';

  it('writes one spec per authorized test case and the project scaffolding', () => {
    expect(files.map((f) => f.path)).toEqual([
      'tests/001-load-the-shop.spec.ts',
      'package.json',
      'playwright.config.ts',
      'login.mjs',
      '.github/workflows/regression.yml',
      '.gitignore',
      'environments/example.json',
      'README.md',
    ]);
    expect(skipped).toEqual([]);
  });

  it('uses the regression spec with BASE_URL and AUTH_STATE_PATH overrides', () => {
    const spec = get('tests/001-load-the-shop.spec.ts');
    expect(spec).toContain('process.env.BASE_URL');
    expect(spec).toContain('process.env.AUTH_STATE_PATH');
    expect(spec).toContain(`p.on('pageerror'`);
  });

  it('is valid JSON, runs with plain npx playwright test and keeps secrets out', () => {
    const pkg = JSON.parse(get('package.json'));
    expect(pkg.devDependencies['@playwright/test']).toBeTruthy();
    expect(get('playwright.config.ts')).toContain(`testDir: './tests'`);
    expect(get('.gitignore')).toContain('auth.json');
    expect(get('README.md')).toContain('BASE_URL=https://staging.example.com npx playwright test');
    expect(get('.github/workflows/regression.yml')).toContain('npx playwright test');
  });

  it('leaves out an enabled item that has no stored recording', () => {
    const noRec: TestCase = { ...approved, id: 'tc3', title: 'Old one', recording: undefined };
    const s = { ...suite, items: [...suite.items, { testCaseId: 'tc3', order: 5, mode: 'isolated' as const, enabled: true }] };
    const out = buildCiProject(s, [approved, noRec]);
    expect(out.skipped).toEqual(['Old one']);
    expect(out.files.filter((f) => f.path.startsWith('tests/'))).toHaveLength(1);
  });
});

describe('buildCiProject with data rows', () => {
  const typed: ActionItem = { ...act, id: 'i', kind: 'input', label: 'Type "ABCDE1234F" in "PAN" field', inputValue: 'ABCDE1234F', selector: '#pan' };
  const secret: ActionItem = { ...act, id: 'k', kind: 'input', label: 'Type in "API key" field', inputValue: 'TEST_DATA.apiKey', dataRef: 'apiKey', selector: '#key' };
  const withVars = { ...session, testData: [{ name: 'apiKey', envName: 'TEST_API_KEY', kind: 'secret' as const, secret: true, fieldLabel: 'API key', defaultValue: '' }] };
  const recorded = generateTestCase(withVars, [typed, secret], []);
  const rows: TestCase = {
    ...recorded, id: 'tc9', title: 'Verify PAN', status: 'approved', reviewer: 'Rita', decidedAt: 1,
    recording: snapshotRecording(withVars, [typed, secret], []),
    dataSets: [
      { id: 'r1', name: 'Valid', enabled: true, values: { i: 'AAAAA1111A' } },
      { id: 'r2', name: 'Invalid', enabled: true, values: { i: 'BAD' } },
    ],
  };
  const suite = syncSuiteItems(addItems(newSuite(), [rows.id]), [rows]);
  const { files } = buildCiProject(suite, [rows], createPreparer());

  it('writes one spec per row, each with its own values', () => {
    const specs = files.filter((f) => f.path.startsWith('tests/'));
    expect(specs.map((f) => f.path)).toEqual(['tests/001-verify-pan-valid.spec.ts', 'tests/002-verify-pan-invalid.spec.ts']);
    expect(specs[0]!.content).toContain('"AAAAA1111A"');
    expect(specs[1]!.content).toContain('"BAD"');
  });

  it('still asks CI for the secrets the rows read from the environment', () => {
    const workflow = files.find((f) => f.path === '.github/workflows/regression.yml')!.content;
    expect(workflow).toContain('TEST_API_KEY');
  });
});

describe('zipTextFiles', () => {
  it('writes a valid store-only archive', () => {
    const zip = zipTextFiles([{ path: 'a/b.txt', content: 'hello' }, { path: 'c.txt', content: '' }], new Date(Date.UTC(2026, 0, 2, 3, 4, 6)));
    const v = new DataView(zip.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(v.getUint16(zip.length - 22 + 10, true)).toBe(2);
    const dec = new TextDecoder().decode(zip);
    expect(dec).toContain('a/b.txt');
    expect(dec).toContain('hello');
    expect(v.getUint32(14, true)).toBe(crc32Bytes(new TextEncoder().encode('hello')));
  });
  it('crc32 matches the known check value', () => {
    expect(crc32Bytes(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('data files and environments', () => {
  const typed = (id: string, step: number, field: string, value: string, over: Partial<ActionItem> = {}): ActionItem => ({
    id, sessionId: 's1', step, kind: 'input', label: `Enter "${value}" in "${field}" field`, inputValue: value, timestamp: step, selector: `#${id}`, durationMs: 0, result: 'Typed', ...over,
  });
  const actions = [typed('n', 1, 'Customer name', 'Asha, R'), typed('q', 2, 'Quantity', '3'), typed('d', 3, 'Delivery', '2026-12-11')];
  const recorded = { ...session, startedAt: new Date(2026, 11, 10).getTime() };
  const tc: TestCase = { ...generateTestCase(recorded, actions, []), id: 'tc3', title: 'Order', status: 'approved', reviewer: 'R', decidedAt: 1, recording: snapshotRecording(recorded, actions, []) };
  const suite = syncSuiteItems(addItems(newSuite(), [tc.id]), [tc]);
  const { files } = buildCiProject(suite, [tc]);
  const get = (p: string) => files.find((f) => f.path === p)?.content ?? '';

  it('ships a CSV per spec with a column per typed field and the recorded row; generated values start empty', () => {
    expect(get('data/001-order.csv')).toBe('Customer name,Quantity,Delivery\n"Asha, R",3,\n');
    const spec = get('tests/001-order.spec.ts');
    expect(spec).toContain('const DATA_ROWS = loadRows(process.env.DATA_FILE ?? "data/001-order.csv", ["Customer name","Quantity","Delivery"]);');
    expect(spec).toContain('for (const [rowIndex, row] of DATA_ROWS.entries()) {');
    expect(spec).toContain('.fill(pick(row, "Quantity", "3"));');
    expect(spec).toContain('.fill(pick(row, "Delivery", relativeDate(1, "YYYY-MM-DD")));');
  });

  it('loads TEST_ENV files in the config, without overriding real environment variables', () => {
    expect(get('playwright.config.ts')).toContain('process.env[key] ??= String(value);');
    expect(JSON.parse(get('environments/example.json'))).toEqual({ BASE_URL: 'https://qa.example.com' });
  });
});

describe('login helper', () => {
  const { files } = buildCiProject(syncSuiteItems(addItems(newSuite(), [approved.id]), [approved]), [approved]);
  const get = (p: string) => files.find((f) => f.path === p)?.content ?? '';
  it('opens installed Chrome without the automation switches in a fresh profile each time', () => {
    const script = get('login.mjs');
    expect(script).toContain("ignoreDefaultArgs: ['--enable-automation']");
    expect(script).toContain("'--disable-blink-features=AutomationControlled'");
    expect(script).toContain("['chrome', 'msedge', undefined]");
    expect(script).toContain("storageState({ path: 'auth.json' })");
    expect(script).toContain("mkdtempSync(join(tmpdir(), 'bhramastra-login-'))");
    expect(script).toContain('rmSync(profile, { recursive: true, force: true })');
    expect(get('.gitignore')).not.toContain('login-profile');
    expect(JSON.parse(get('package.json')).scripts.login).toBe('node login.mjs');
    expect(get('README.md')).toContain('node login.mjs');
  });
});
