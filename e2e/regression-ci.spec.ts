import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildCiProject } from '../src/regression/ciExport';
import { addItems, newSuite, syncSuiteItems } from '../src/regression/suite';
import { authorizedTestCase } from '../server/scan/suite/__tests__/fixtures';

// Phase 7: the exported CI project runs unmodified with `npx playwright test`.
test.use({ headless: true });
const run = promisify(execFile);

let server: Server;
let appUrl = '';
let dir = '';
test.beforeAll(async () => {
  server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><title>t</title><button data-testid="go">Go</button><div data-testid="result"></div><script>document.querySelector('[data-testid=go]').onclick = () => { const r = document.querySelector('[data-testid=result]'); r.setAttribute('role','alert'); r.textContent = 'Done'; };</script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  appUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  // Inside the repo so that @playwright/test resolves from the repo's node_modules.
  mkdirSync(join(process.cwd(), '.replay-tmp'), { recursive: true });
  dir = mkdtempSync(join(process.cwd(), '.replay-tmp', 'ci-export-'));
});
test.afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the exported project runs with plain playwright test and writes the JUnit report', async () => {
  const cases = [authorizedTestCase('one', appUrl, { title: 'First journey' }), authorizedTestCase('two', appUrl, { title: 'Second journey' })];
  // A suite holds the test cases a person chose; none are added by themselves.
  const suite = syncSuiteItems(addItems(newSuite(), cases.map((c) => c.id)), cases);
  const { files } = buildCiProject(suite, cases);
  for (const f of files) {
    const target = join(dir, f.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, f.content);
  }
  const cli = join(process.cwd(), 'node_modules', '@playwright', 'test', 'cli.js');
  const out = await run('node', [cli, 'test'], { cwd: dir, env: { ...process.env, CI: '1' }, timeout: 120_000 }).catch((e) => e as { stdout: string; stderr: string });
  const text = `${(out as { stdout: string }).stdout}\n${(out as { stderr: string }).stderr}`;
  expect(text).toContain('2 passed');
  const junit = join(dir, 'results', 'junit.xml');
  expect(existsSync(junit)).toBe(true);
  expect(readFileSync(junit, 'utf8')).toContain('First journey');
});

test('TEST_ENV points the project at an environment file; a missing one fails clearly', async () => {
  // Recorded against an address that is down; the qa environment file holds the real one.
  const cases = [authorizedTestCase('env', 'http://127.0.0.1:9', { title: 'Env journey' })];
  const suite = syncSuiteItems(addItems(newSuite(), cases.map((c) => c.id)), cases);
  const project = mkdtempSync(join(process.cwd(), '.replay-tmp', 'ci-env-'));
  for (const f of buildCiProject(suite, cases).files) {
    mkdirSync(dirname(join(project, f.path)), { recursive: true });
    writeFileSync(join(project, f.path), f.content);
  }
  writeFileSync(join(project, 'environments', 'qa.json'), JSON.stringify({ BASE_URL: appUrl }));
  const cli = join(process.cwd(), 'node_modules', '@playwright', 'test', 'cli.js');
  const runWith = async (testEnv: string) => {
    const env: NodeJS.ProcessEnv = { ...process.env, CI: '1', TEST_ENV: testEnv };
    delete env.BASE_URL;
    const out = await run('node', [cli, 'test'], { cwd: project, env, timeout: 120_000 }).catch((e) => e as { stdout: string; stderr: string });
    return `${(out as { stdout: string }).stdout}\n${(out as { stderr: string }).stderr}`;
  };
  try {
    expect(await runWith('qa')).toContain('1 passed');
    expect(await runWith('uat')).toContain('TEST_ENV=uat: environments/uat.json does not exist');
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
