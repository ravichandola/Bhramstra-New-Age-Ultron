/**
 * Benchmark for long test cases: builds and runs a replay of N click steps against a local page, and prints
 * build time, run time, the peak memory of this process (the companion's share) and of the whole tree
 * including the browser it starts.
 *
 *   node_modules/.bin/esbuild scripts/bench-long-replay.ts --bundle --platform=node --format=esm --packages=external \
 *     --outfile=.bench/bench.mjs && node .bench/bench.mjs 100 500 1000 2000
 *
 * Needs Chromium for Playwright. Nothing here is shipped.
 */
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { buildPlaywrightSpec } from '../src/services/exportService.ts';
import { replayBudgetMs, runReplay, type ReplayRequest } from '../server/scan/replay.ts';
import type { ActionItem, RecordingSession } from '../src/types/session.ts';

const PAGE = '<!doctype html><title>bench</title><button data-testid="go">Go</button><div data-testid="result"></div><script>let n=0;document.querySelector("[data-testid=go]").onclick=()=>{n++;document.querySelector("[data-testid=result]").textContent="Clicked "+n};</script>';

function request(origin: string, steps: number): ReplayRequest {
  const session = {
    id: 'bench', targetId: 't', targetLabel: 'Bench', origin, baseUrl: origin, entryRoute: '/', status: 'stopped',
    collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
  } as RecordingSession;
  const actions = Array.from({ length: steps }, (_, i) => ({
    id: `a${i}`, sessionId: 'bench', step: i + 1, kind: 'click', label: 'button "Go"', timestamp: (i + 1) * 1000,
    selector: '[data-testid="go"]', durationMs: 0, result: 'Clicked',
  })) as ActionItem[];
  return { session, actions, checkpoints: [] };
}

/** Resident memory, in MB, of this process and every descendant (the Playwright runner and the browser). */
function treeRssMb(): number {
  try {
    const out = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' });
    const rows = out.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
    const mine = new Set<number>([process.pid]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [pid, ppid] of rows) if (!mine.has(pid!) && mine.has(ppid!)) { mine.add(pid!); grew = true; }
    }
    return rows.filter(([pid]) => mine.has(pid!)).reduce((sum, [, , rss]) => sum + (rss ?? 0), 0) / 1024;
  } catch {
    return NaN;
  }
}

const server = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const addr = server.address();
const origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0);
console.log('steps  bodyKB  buildMs  runMs  budgetMs  peakTreeMB  companionMB  result');
for (const steps of sizes.length ? sizes : [100, 500, 1000, 2000]) {
  const req = request(origin, steps);
  const t0 = Date.now();
  const spec = buildPlaywrightSpec(req.session, req.actions, req.checkpoints);
  const buildMs = Date.now() - t0;
  let peak = 0;
  let own = 0;
  const timer = setInterval(() => { peak = Math.max(peak, treeRssMb()); own = Math.max(own, process.memoryUsage().rss / 1048576); }, 500);
  const result = await runReplay(req);
  clearInterval(timer);
  console.log([
    String(steps).padEnd(6), String(Math.round(JSON.stringify(req).length / 1024)).padEnd(7), String(buildMs).padEnd(8),
    String(result.durationMs).padEnd(6), String(replayBudgetMs(req)).padEnd(9), String(Math.round(peak)).padEnd(11), String(Math.round(own)).padEnd(12),
    result.passed ? `passed (${result.steps.length} steps, spec ${Math.round(spec.length / 1024)} KB)` : `FAILED ${result.error?.slice(0, 120)}`,
  ].join(' '));
}
server.close();
