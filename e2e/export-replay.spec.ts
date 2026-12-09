import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlaywrightSpec } from '../src/services/exportService';

// Replay verification: the exported spec must actually pass when run by Playwright.
test.use({ headless: true });

const run = promisify(execFile);

const PAGE = `<!doctype html><title>t</title>
<button data-testid="add">Add to cart</button>
<p data-testid="total">Total: $5</p>
<div role="alert" aria-label="Saved" style="display:none">Saved</div>
<script>document.querySelector('[data-testid=add]').onclick=()=>{
  history.pushState({}, '', '/cart?id=1.2');
  document.querySelector('[role=alert]').style.display='block';
};</script>`;

let server: Server;
let baseUrl = '';
test.beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
test.afterAll(() => { server.close(); rmSync(join(process.cwd(), '.replay-tmp'), { recursive: true, force: true }); });

const plan = (steps: unknown[]) => ({
  version: 1, selector: '', selectedId: 'c0', frames: [], documentId: 'd',
  candidates: [{ id: 'c0', steps, matchCount: 1, fragile: false, reason: '' }],
});

async function runExported(spec: string, name: string) {
  const dir = join(process.cwd(), '.replay-tmp', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'exported.spec.ts'), spec);
  writeFileSync(join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test'; export default defineConfig({ testDir: '.', timeout: 15000, use: { headless: true } });`);
  try {
    await run('pnpm', ['exec', 'playwright', 'test', '--config', join(dir, 'playwright.config.ts')], {
      env: { ...process.env, BASE_URL: baseUrl }, encoding: 'utf8',
    });
    return { passed: true, output: '' };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { passed: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const session: any = { id: 's', origin: baseUrl || 'http://127.0.0.1', targetLabel: 'Replay', entryRoute: '/' };
const checkpoint = (id: string, kind: string, createdAt: number, extra: Record<string, unknown>): any => ({
  id, sessionId: 's', kind, selector: '#legacy', expectedValue: '', actualValue: '', status: 'pass', createdAt, ...extra,
});
const cpAction = (step: number, c: any): any => ({
  id: `cp${step}`, sessionId: 's', step, kind: 'checkpoint', label: 'cp', timestamp: c.createdAt, selector: c.selector, durationMs: 0, result: 'Passed',
});

test('exported spec with click + URL/text/visible checkpoints passes in a real browser', async () => {
  const click: any = { id: 'a1', sessionId: 's', step: 1, kind: 'click', label: 'Add to cart', timestamp: 100, selector: '#x', durationMs: 0, result: 'Clicked', locator: plan([{ kind: 'testId', value: 'add' }]) };
  const url = checkpoint('c1', 'url_matches', 200, { expectedValue: '/cart?id=1.2' });
  const visible = checkpoint('c2', 'visible', 210, { locator: plan([{ kind: 'role', role: 'alert', name: 'Saved' }]) });
  const text = checkpoint('c3', 'text_equals', 220, { expectedValue: 'Total: $5', locator: plan([{ kind: 'testId', value: 'total' }]) });
  const spec = buildPlaywrightSpec({ ...session, origin: baseUrl }, [click, cpAction(2, url), cpAction(3, visible), cpAction(4, text)], [url, visible, text]);
  const result = await runExported(spec, 'happy');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});

test('exported spec fails when a checkpoint no longer holds (assertions are real)', async () => {
  const text = checkpoint('c1', 'text_equals', 200, { expectedValue: 'Total: $999', locator: plan([{ kind: 'testId', value: 'total' }]) });
  const spec = buildPlaywrightSpec({ ...session, origin: baseUrl }, [cpAction(1, text)], [text]);
  const result = await runExported(spec, 'negative');
  expect(result.passed).toBe(false);
  // Must fail because of the assertion itself, not because the harness broke.
  expect(result.output).toContain('toHaveText');
  expect(result.output).toContain('Total: $999');
});
